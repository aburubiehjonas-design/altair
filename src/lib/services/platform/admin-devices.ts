/**
 * « Appareils connectés » du compte administrateur ALTAIR (Mon compte, v0.792, demande de Jonas du 22/12/2026 : voir où il est
 * connecté, comme sur WhatsApp). Super-administrateur seulement, droit relu en base à chaque appel.
 *
 * Un appareil = un navigateur (cookie « appareil », known_devices). Ses sessions ouvertes sont regroupées sur une ligne :
 * la sienne et les assistances ouvertes depuis cet appareil chez un client. Déconnecter un appareil les ferme toutes ; il
 * reste connu (« déjà utilisés »). L'oublier fait repartir l'alerte « nouvel appareil » à sa prochaine connexion.
 * Aucune position : seulement le navigateur, le système et l'adresse IP de la connexion.
 */
import { and, desc, eq, gt, inArray, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { hashToken } from "@/lib/services/core/auth";
import { deviceLabel, forgetKnownDevice } from "@/lib/services/account/login-devices";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";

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

/** Sessions ouvertes de l'administrateur : les siennes et ses assistances, regroupées par appareil. */
async function openGroups(adminUserId: string, dbx: DB | Tx, now: Date) {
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
    .where(and(or(eq(S.userId, adminUserId), eq(S.impersonatorUserId, adminUserId)), gt(S.expiresAt, now)))
    .orderBy(desc(S.createdAt));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = hashToken(`appareil:${r.deviceId ?? r.id}`);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return groups;
}

export async function listAdminDevices(
  adminUserId: string,
  currentSessionId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ connected: ConnectedDevice[]; past: PastDevice[] }> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const groups = await openGroups(adminUserId, dbx, now);
    const known = await dbx
      .select()
      .from(schema.knownDevices)
      .where(eq(schema.knownDevices.userId, adminUserId))
      .orderBy(desc(schema.knownDevices.lastSeenAt));
    const connected = [...groups].map(([ref, rows]): ConnectedDevice => {
      // La plus récente connexion de l'administrateur lui-même ; une assistance seule en tient lieu.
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

/**
 * Déconnecte un appareil (`ref`) ou tous les autres (`ref` null). La session en cours n'est jamais fermée ici (c'est le rôle
 * du bouton « Déconnexion »). Une assistance fermée est inscrite au journal du client, comme avec « Quitter ».
 * Rend le nombre d'appareils déconnectés.
 */
export async function disconnectAdminDevices(
  adminUserId: string,
  currentSessionId: string,
  ref: string | null,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<number> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const groups = [...(await openGroups(adminUserId, tx, new Date()))].filter(
        ([key, rows]) => (ref === null || key === ref) && !rows.some((r) => r.id === currentSessionId),
      );
      const rows = groups.flatMap(([, r]) => r);
      if (!rows.length) return 0;
      await tx.delete(S).where(
        inArray(
          S.id,
          rows.map((r) => r.id),
        ),
      );
      for (const r of rows.filter((x) => x.impersonator))
        await writeAudit(tx, {
          organizationId: r.organizationId,
          userId: adminUserId,
          action: "platform.assistance_end",
          entityType: "user",
          entityId: r.userId,
          ip: meta.ip,
          source: "assistance",
        });
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: ref === null ? "account.sessions_revoked" : "account.device_disconnected",
        entityType: "user",
        entityId: adminUserId,
        after: { devices: groups.map(([, r]) => deviceLabel(r[0]!.userAgent)) },
        ip: meta.ip,
      });
      return groups.length;
    });
  });
}

/** Oublie un appareil déjà utilisé et déconnecté ; un appareil encore connecté doit d'abord être déconnecté. */
export async function forgetAdminDevice(
  adminUserId: string,
  deviceId: string,
  meta: Meta & { userAgent: string | null },
  dbx: DB = defaultDb,
): Promise<boolean> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const open = [...(await openGroups(adminUserId, dbx, new Date())).values()].flat();
    if (open.some((r) => r.deviceId === deviceId)) return false;
    return forgetKnownDevice(adminUserId, deviceId, meta, dbx);
  });
}
