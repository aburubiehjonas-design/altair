/**
 * Alerte de connexion depuis un nouvel appareil (P0 §24, ADR-181).
 *
 * Chaque navigateur reçoit, à la connexion, un cookie « appareil » (jeton aléatoire de 32 octets, 400 jours, httpOnly) ;
 * un par personne qui s'y connecte, cinq au plus : l'ordinateur du bureau partagé reste reconnu pour chacun (C18-074) ;
 * seule son empreinte SHA-256 est gardée dans known_devices, avec le navigateur et le système lus dans l'en-tête
 * User-Agent et la dernière adresse IP. Aucune géolocalisation, aucune empreinte matérielle.
 *
 * Connexion réussie (mot de passe, puis double authentification s'il y en a une) depuis un appareil inconnu du compte :
 * - tout premier appareil du compte (première connexion, ou premier passage après la mise en service) : appris sans alerte ;
 * - sinon : notification « Sécurité du compte » (cloche toujours, e-mail et téléphone selon les préférences) avec la date,
 *   l'appareil et l'adresse IP, et le lien vers Profil › Appareils pour oublier l'appareil et fermer les autres sessions.
 * L'alerte part par le centre de notifications de l'organisation active du compte (sa boîte Gmail) ; jamais par une autre.
 */
import { withoutTenant } from "@/lib/db/tenant";
import { randomBytes } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { cookieAppareil, hashToken, jetonsAppareil } from "@/lib/services/core/auth";
import { societeDuCompte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { dateFr } from "@/lib/format/premier-du-mois";

type Meta = { ip: string | null; userAgent: string | null };
const K = schema.knownDevices;
/** Au-delà, les appareils les plus anciens sont oubliés (un compte partagé sur des tablettes ne grossit pas sans fin). */
export const MAX_DEVICES_PER_USER = 30;

/** « Chrome sur Windows », « ALTAIR - HACCP sur iPhone »… à partir de l'en-tête User-Agent (lecture approximative, jamais bloquante). */
/** « depuis Safari sur iPhone », « depuis un iPhone », « depuis un appareil inconnu » : jamais « depuis Appareil inconnu ». */
export function depuisAppareil(ua: string | null | undefined): string {
  const label = deviceLabel(ua);
  if (label === "Appareil inconnu") return "depuis un appareil inconnu";
  return /^(?:iPhone|iPad|Mac|Chromebook)$/.test(label) ? `depuis un ${label}` : `depuis ${label}`;
}

export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  const app = storeAppFromUserAgent(s);
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /OPR\/|Opera/.test(s)
      ? "Opera"
      : /SamsungBrowser/.test(s)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(s)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(s)
            ? "Chrome"
            : /Safari\//.test(s)
              ? "Safari"
              : null;
  const os = /iPhone/.test(s)
    ? "iPhone"
    : /iPad/.test(s)
      ? "iPad"
      : /Android/.test(s)
        ? "Android"
        : /Windows/.test(s)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(s)
            ? "Mac"
            : /CrOS/.test(s)
              ? "Chromebook"
              : /Linux/.test(s)
                ? "Linux"
                : null;
  // Une application des stores : son nom plutôt que celui du navigateur caché dedans. Un iPad s'y présente comme un Mac.
  if (app) return `${app.storeName} sur ${os === "Mac" ? "iPad" : (os ?? "téléphone")}`;
  if (browser && os) return `${browser} sur ${os}`;
  return browser ?? os ?? "Appareil inconnu";
}

const parisDateTime = (d: Date) =>
  dateFr({ timeZone: "Europe/Paris", dateStyle: "full", timeStyle: "short" }).format(d);

export interface DeviceCheck {
  /** Contenu à (re)poser dans le cookie « appareil » : le jeton de cette personne, puis ceux des autres. */
  token: string;
  /** Appareil dans known_devices, relié à la session (page « Appareils connectés »). */
  deviceId: string;
  /** Appareil vu pour la première fois sur ce compte. */
  isNew: boolean;
  /** Une alerte a été envoyée (cloche, et e-mail selon les préférences). */
  alerted: boolean;
  /** Organisation dont la boîte Gmail doit envoyer l'e-mail en file (null : aucun e-mail). */
  mailOrganizationId: string | null;
}

/**
 * À appeler juste après une connexion réussie (session créée). `cookieToken` : jeton du cookie « appareil » présenté par le
 * navigateur (null s'il n'en a pas). Ne lève jamais d'erreur pour la personne : une alerte manquée est journalisée.
 */
export async function noteLoginDevice(
  userId: string,
  cookieToken: string | null,
  meta: Meta,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<DeviceCheck> {
  const label = deviceLabel(meta.userAgent);
  const jetons = jetonsAppareil(cookieToken);
  for (const jeton of jetons) {
    const [known] = await dbx
      .update(K)
      .set({ lastSeenAt: now, lastIp: meta.ip, label })
      .where(and(eq(K.userId, userId), eq(K.tokenHash, hashToken(jeton))))
      .returning({ id: K.id });
    if (known)
      return {
        token: cookieAppareil(jeton, jetons),
        deviceId: known.id,
        isNew: false,
        alerted: false,
        mailOrganizationId: null,
      };
  }
  // Jamais le jeton d'une autre personne : elle pourrait se faire passer ensuite pour l'appareil de celle-ci.
  const jeton = randomBytes(32).toString("base64url");
  const token = cookieAppareil(jeton, jetons);
  return dbx.transaction(async (tx) => {
    // Verrou du compte : deux connexions simultanées depuis deux nouveaux appareils ne sont pas toutes deux « le premier ».
    // « no key » : le journal d'audit (clé étrangère vers users) écrit pendant ce temps n'attend pas ce verrou, sinon les deux
    // connexions se bloquaient l'une l'autre (« deadlock », K-806).
    await tx.execute(sql`select 1 from ${schema.users} where ${schema.users.id} = ${userId} for no key update`);
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(K)
      .where(eq(K.userId, userId));
    const first = n === 0;
    const [row] = await tx
      .insert(K)
      .values({
        userId,
        tokenHash: hashToken(jeton),
        label,
        lastIp: meta.ip,
        firstSeenAt: now,
        lastSeenAt: now,
        alertedAt: first ? null : now,
      })
      .returning({ id: K.id });
    // Les plus anciens au-delà de la limite sont oubliés.
    const extra = await tx
      .select({ id: K.id })
      .from(K)
      .where(and(eq(K.userId, userId), ne(K.id, row!.id)))
      .orderBy(desc(K.lastSeenAt))
      .offset(MAX_DEVICES_PER_USER - 1);
    for (const e of extra) await tx.delete(K).where(eq(K.id, e.id));
    const org = await societeDuCompte(userId, tx);
    await writeAudit(tx, {
      organizationId: org,
      userId,
      action: first ? "auth.device_learned" : "auth.new_device",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
      after: { device: label },
    });
    if (first || !org) return { token, deviceId: row!.id, isNew: true, alerted: false, mailOrganizationId: null };
    const when = parisDateTime(now);
    const where = meta.ip ? ` depuis l'adresse IP ${meta.ip}` : "";
    const r = await dispatchNotification(tx, org, [userId], {
      category: "securite",
      kind: "connexion_nouvel_appareil",
      title: `Nouvelle connexion à votre compte : ${label}`,
      body: `Connexion le ${when}${where}. Si c'était vous, rien à faire. Sinon, changez votre mot de passe dans Mon compte : les autres connexions se ferment aussitôt.`,
      href: "/profil",
      email: ({ firstName, cfg }) => ({
        subject: "Nouvelle connexion à votre compte ALTAIR",
        text: [
          `Bonjour ${firstName},`,
          "",
          `Votre compte ALTAIR vient d'être ouvert depuis un appareil jamais utilisé${label === "Appareil inconnu" ? "" : ` : ${label}`}, le ${when}${where}.`,
          "",
          "Si c'était vous, il n'y a rien à faire.",
          "Si ce n'était pas vous : changez tout de suite votre mot de passe dans Mon compte, les autres connexions se ferment aussitôt :",
          `${cfg.appUrl}/profil`,
          "",
          "Pour votre sécurité, ALTAIR ne vous demandera jamais votre mot de passe par e-mail.",
          "",
          cfg.senderName,
        ].join("\n"),
      }),
    });
    return {
      token,
      deviceId: row!.id,
      isNew: true,
      alerted: r.inApp + r.email + r.push > 0,
      mailOrganizationId: r.email ? org : null,
    };
  });
}

/** Relie la session qui vient de s'ouvrir à son appareil (page « Appareils connectés »). */
export async function linkSessionDevice(sessionToken: string, deviceId: string, dbx: DB = defaultDb): Promise<void> {
  await withoutTenant(() =>
    dbx
      .update(schema.sessions)
      .set({ deviceId })
      .where(eq(schema.sessions.id, hashToken(sessionToken))),
  );
}

/** Appareils connus du compte (Profil › Appareils), le plus récent en premier. */
export async function listKnownDevices(userId: string, currentToken: string | null, dbx: DB = defaultDb) {
  const current = new Set(jetonsAppareil(currentToken).map(hashToken));
  const rows = await dbx.select().from(K).where(eq(K.userId, userId)).orderBy(desc(K.lastSeenAt));
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    lastIp: r.lastIp,
    firstSeenAt: r.firstSeenAt,
    lastSeenAt: r.lastSeenAt,
    current: current.has(r.tokenHash),
  }));
}

/** Oublie un appareil : la prochaine connexion depuis celui-ci déclenchera de nouveau l'alerte. */
export async function forgetKnownDevice(
  userId: string,
  deviceId: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(deviceId)) return false;
  const del = await dbx.transaction(async (tx) => {
    const del = await tx
      .delete(K)
      .where(and(eq(K.id, deviceId), eq(K.userId, userId)))
      .returning({ label: K.label });
    if (del.length)
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "account.device_forgotten",
        entityType: "user",
        entityId: userId,
        ip: meta.ip,
        after: { device: del[0]!.label },
      });
    return del;
  });
  return del.length > 0;
}
