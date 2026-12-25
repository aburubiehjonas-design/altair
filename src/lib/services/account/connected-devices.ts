/**
 * « Appareils connectés » de Mon compte (v0.796 pour l'administrateur ALTAIR ; ouvert à tous les comptes par l'audit 360° du
 * 23/12/2026) : chacun voit où SON compte est ouvert, et le ferme.
 *
 * Un appareil = un navigateur (cookie « appareil », known_devices). Ses sessions ouvertes sont regroupées sur une ligne ; pour
 * l'administrateur ALTAIR, aussi les assistances ouvertes depuis cet appareil chez un client. Déconnecter un appareil les ferme
 * toutes ; il reste connu (« déjà utilisés »). L'oublier fait repartir l'alerte « nouvel appareil » à sa prochaine connexion.
 * Aucune position : seulement le navigateur, le système et l'adresse IP de la connexion. Refusé pendant une assistance.
 */
import { deviceLabel as pushDeviceLabel } from "@/lib/notify/device-label";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { hashToken } from "@/lib/services/core/auth";
import { deviceLabel, forgetKnownDevice } from "@/lib/services/account/login-devices";
import { AccountError } from "@/lib/services/account/account";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";

type Meta = { ip: string | null };
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export type ConnectedDevice = {
  /** Repère opaque pour « Déconnecter » (jamais l'identifiant de session). */
  ref: string;
  label: string;
  current: boolean;
  connectedAt: Date;
  lastSeenAt: Date;
  ip: string | null;
  /** Fin de la session si l'appareil ne sert plus. */
  endsAt: Date;
  /** Clients ouverts en assistance depuis cet appareil. */
  assisting: string[];
};
export type PastDevice = { id: string; label: string; lastSeenAt: Date };

const S = schema.sessions;

/**
 * Sessions ouvertes par la personne : les siennes et, pour l'administrateur ALTAIR, ses assistances, regroupées par appareil.
 * Une assistance ouverte SUR son compte n'est pas un de ses appareils (elle est dans le journal du restaurant).
 */
async function openGroups(userId: string, dbx: DB | Tx, now: Date) {
  const rows = await dbx
    .select({
      id: S.id,
      deviceId: S.deviceId,
      userId: S.userId,
      impersonator: S.impersonatorUserId,
      createdAt: S.createdAt,
      lastSeenAt: S.lastSeenAt,
      expiresAt: S.expiresAt,
      ip: S.ip,
      userAgent: S.userAgent,
      organizationId: S.organizationId,
      org: schema.organizations.name,
    })
    .from(S)
    .leftJoin(schema.organizations, eq(schema.organizations.id, S.organizationId))
    .where(
      and(
        or(and(eq(S.userId, userId), isNull(S.impersonatorUserId)), eq(S.impersonatorUserId, userId)),
        gt(S.expiresAt, now),
        // Lecture d'un fichier dans une application (2 minutes) : pas un appareil.
        sql`coalesce(${S.userAgent}, '') not like 'ALTAIR, fichier%'`,
      ),
    )
    .orderBy(desc(S.createdAt));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = hashToken(`appareil:${r.deviceId ?? r.id}`);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return groups;
}

export async function listDevices(
  userId: string,
  currentSessionId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ connected: ConnectedDevice[]; past: PastDevice[] }> {
  assertNotAssistance((m) => new AccountError(m));
  return withoutTenant(async () => {
    const groups = await openGroups(userId, dbx, now);
    const known = await dbx
      .select()
      .from(schema.knownDevices)
      .where(eq(schema.knownDevices.userId, userId))
      .orderBy(desc(schema.knownDevices.lastSeenAt));
    const connected = [...groups].map(([ref, rows]): ConnectedDevice => {
      // La plus récente connexion de la personne elle-même ; une assistance seule en tient lieu.
      const main = rows.find((r) => !r.impersonator) ?? rows[0]!;
      const max = (d: Date[]) => new Date(Math.max(...d.map((x) => x.getTime())));
      return {
        ref,
        label: deviceLabel(main.userAgent),
        current: rows.some((r) => r.id === currentSessionId),
        connectedAt: main.createdAt,
        lastSeenAt: max(rows.map((r) => r.lastSeenAt ?? r.createdAt)),
        ip: main.ip,
        endsAt: max(rows.map((r) => r.expiresAt)),
        assisting: [...new Set(rows.filter((r) => r.impersonator).map((r) => r.org ?? "un client"))],
      };
    });
    connected.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
    const open = new Set([...groups.values()].flat().map((r) => r.deviceId));
    return {
      connected,
      past: known.filter((d) => !open.has(d.id)).map((d) => ({ id: d.id, label: d.label, lastSeenAt: d.lastSeenAt })),
    };
  });
}

/** Nom donné par un appareil à ses notifications quand il les active (web : navigateur ; application des stores : son nom). */
function nomNotifications(ua: string | null): string {
  const app = storeAppFromUserAgent(ua);
  return app ? `${app.storeName} sur ${/Android/.test(ua!) ? "Android" : "iPhone/iPad"}` : pushDeviceLabel(ua ?? "");
}

/**
 * Déconnecte un appareil (`ref`) ou tous les autres (`ref` null). La session en cours n'est jamais fermée ici (c'est le rôle
 * du bouton « Déconnexion »). Une assistance fermée est inscrite au journal du client, comme avec « Quitter ».
 * Les notifications de l'appareil sont coupées avec lui ; `keepPush` désigne celles d'ici, toujours gardées.
 * Rend le nombre d'appareils déconnectés.
 */
export async function disconnectDevices(
  userId: string,
  currentSessionId: string,
  ref: string | null,
  meta: Meta,
  dbx: DB = defaultDb,
  keepPush: { endpoint: string | null; id: string | null } = { endpoint: null, id: null },
): Promise<number> {
  assertNotAssistance((m) => new AccountError(m));
  return withoutTenant(async () => {
    return dbx.transaction(async (tx) => {
      const tous = [...(await openGroups(userId, tx, new Date()))];
      const ouverts = tous.flatMap(([, r]) => r);
      const groups = tous.filter(
        ([key, rows]) => (ref === null || key === ref) && !rows.some((r) => r.id === currentSessionId),
      );
      const rows = groups.flatMap(([, r]) => r);
      const P = schema.pushSubscriptions;
      const subs = await tx
        .select({ id: P.id, endpoint: P.endpoint, label: P.label })
        .from(P)
        .where(eq(P.userId, userId));
      // Un seul appareil : ses notifications sont reconnues par leur nom, sauf si un appareil resté connecté porte le même.
      const fermes = new Set(rows.map((r) => r.id));
      const restent = new Set(ouverts.filter((r) => !fermes.has(r.id)).map((r) => nomNotifications(r.userAgent)));
      const coupes = new Set(rows.map((r) => nomNotifications(r.userAgent)).filter((n) => !restent.has(n)));
      // Cet appareil a une ligne par société de la personne (v0.935) : toutes gardées, reconnues par son adresse.
      const here = new Set([keepPush.endpoint, subs.find((x) => x.id === keepPush.id)?.endpoint]);
      const mute = subs.filter((x) => !here.has(x.endpoint) && (ref === null || coupes.has(x.label))).map((x) => x.id);
      if (mute.length) await tx.delete(P).where(inArray(P.id, mute));
      if (!rows.length && !mute.length) return 0;
      if (rows.length)
        await tx.delete(S).where(
          inArray(
            S.id,
            rows.map((r) => r.id),
          ),
        );
      for (const r of rows.filter((x) => x.impersonator))
        await writeAudit(tx, {
          organizationId: r.organizationId,
          userId: userId,
          action: "platform.assistance_end",
          entityType: "user",
          entityId: r.userId,
          ip: meta.ip,
          source: "assistance",
        });
      await writeAudit(tx, {
        organizationId: null,
        userId: userId,
        action: ref === null ? "account.sessions_revoked" : "account.device_disconnected",
        entityType: "user",
        entityId: userId,
        after: { devices: groups.map(([, r]) => deviceLabel(r[0]!.userAgent)), notifications: mute.length },
        ip: meta.ip,
      });
      return groups.length;
    });
  });
}

/** Oublie un appareil déjà utilisé et déconnecté ; un appareil encore connecté doit d'abord être déconnecté. */
export async function forgetDevice(
  userId: string,
  deviceId: string,
  meta: Meta & { userAgent: string | null },
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertNotAssistance((m) => new AccountError(m));
  return withoutTenant(async () => {
    const open = [...(await openGroups(userId, dbx, new Date())).values()].flat();
    if (open.some((r) => r.deviceId === deviceId)) return false;
    return forgetKnownDevice(userId, deviceId, meta, dbx);
  });
}
