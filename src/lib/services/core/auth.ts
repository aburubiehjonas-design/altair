import { hash, verify } from "@node-rs/argon2";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, or, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { userColumns } from "@/lib/db/user-columns";
import { writeAudit } from "@/lib/services/core/audit";
import { blockedBySuspension } from "@/lib/services/platform/platform";
import { mfaAvailableFor } from "@/lib/auth/permissions";
import { isTooCommon } from "@/lib/auth/mot-de-passe-facile";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";
import { ADRESSE_RESERVEE, estAdresseReservee } from "@/lib/format/adresse-mail";

/**
 * Seuils de protection de la connexion. Valeurs par défaut ci-dessous ; le serveur peut les remplacer par variables
 * d'environnement (ALTAIR_LOGIN_*) pour qu'elles ne soient pas connues depuis le dépôt public (retour du test d'intrusion
 * du 17/12/2026). Les messages affichés ne donnent jamais ces valeurs.
 */
function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}
export const MAX_FAILED_LOGINS = envInt("ALTAIR_LOGIN_MAX_FAILURES", 5);
export const LOCK_MINUTES = envInt("ALTAIR_LOGIN_LOCK_MINUTES", 15);
/**
 * 12 caractères minimum, sans autre règle de composition : choix du porteur du 17/12/2026 (audit SITE-07, CNIL délibération
 * 2022-100, mot de passe seul pour se connecter), qui remplace les 6 caractères du 05/12/2026 (ADR-205). Les mots de passe
 * déjà enregistrés restent valables : la règle vaut à la création et au changement.
 */
export const MIN_PASSWORD_LENGTH = 12;

// Paramètres argon2id (OWASP Password Storage Cheat Sheet : m=19 MiB, t=2, p=1 minimum).
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** En dessous, le début d'une adresse (« jo@ ») se retrouve par hasard dans un bon mot de passe : il n'est pas interdit. */
const ADRESSE_MIN = 4;

/** Ce que tout collègue connaît du compte : le premier essai de quelqu'un qui veut y entrer. */
export type Titulaire = { email?: string; username?: string | null; displayName?: string };
/** Un nom court (« Li Na ») se retrouve par hasard dans un bon mot de passe. */
const NOM_MIN = 8;
const lettresSeules = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^\p{L}]/gu, "");

/** Ce que le mot de passe reprend du compte (« votre adresse e-mail »…), ou null. */
export function identiteDansMotDePasse(pw: string, { email, username, displayName }: Titulaire): string | null {
  const bas = pw.toLowerCase();
  const debut = email?.split("@")[0]!.trim().toLowerCase() ?? "";
  if (debut.length >= ADRESSE_MIN && bas.includes(debut)) return "votre adresse e-mail";
  const identifiant = username?.trim().toLowerCase() ?? "";
  if (identifiant.length >= ADRESSE_MIN && bas.includes(identifiant)) return "votre nom d'utilisateur";
  // Prénom et nom, dans un sens ou dans l'autre, avec ou sans espace, accent ou chiffres (C18-068).
  const mots = (displayName ?? "").trim().split(/\s+/).map(lettresSeules).filter(Boolean);
  const lettres = lettresSeules(pw);
  if (
    mots.length > 1 &&
    [mots.join(""), [...mots.slice(1), mots[0]].join("")].some((n) => n.length >= NOM_MIN && lettres.includes(n))
  )
    return "votre prénom et votre nom";
  return null;
}

/** `titulaire` : le compte, dont l'e-mail, le nom d'utilisateur et le nom ne doivent pas se retrouver dans le mot de passe. */
export function validatePasswordPolicy(pw: string, titulaire: Titulaire = {}): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH)
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  if (pw.length > 256) return "Mot de passe trop long.";
  if (isTooCommon(pw))
    return "Mot de passe trop facile à deviner. Choisissez plutôt trois mots sans rapport entre eux.";
  const repris = identiteDansMotDePasse(pw, titulaire);
  return repris ? `Le mot de passe ne doit pas contenir ${repris}.` : null;
}

export const hashPassword = (pw: string) => hash(pw, ARGON);
export const verifyPassword = (h: string, pw: string) => verify(h, pw).catch(logged("auth", false));

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Empreinte factice pour égaliser le temps de réponse quand l'e-mail est inconnu.
let dummyHash: Promise<string> | null = null;

export const THROTTLE_WINDOW_MINUTES = envInt("ALTAIR_LOGIN_IP_WINDOW_MINUTES", 15);
/**
 * Échecs tolérés par adresse IP, tous identifiants confondus : un attaquant ne contourne pas le verrou d'un compte en
 * changeant d'identifiant (retour du test d'intrusion du 17/12/2026 : 20 → 10, plus un plafond sur 24 h).
 */
export const THROTTLE_MAX_FAILURES = envInt("ALTAIR_LOGIN_IP_MAX_FAILURES", 10);
export const THROTTLE_DAY_MAX_FAILURES = envInt("ALTAIR_LOGIN_IP_DAY_MAX_FAILURES", 40);
/**
 * Enlisement (« tarpit ») : chaque échec récent depuis la même adresse IP ou sur le même compte ralentit la réponse
 * suivante (0, 0, 1 s, 2 s, 4 s, puis 8 s au plus). Un script automatique devient très lent, un humain qui se trompe
 * une ou deux fois ne voit rien.
 */
export const TARPIT_MAX_MS = 8_000;
export function tarpitDelayMs(recentFailures: number): number {
  if (recentFailures < 2) return 0;
  return Math.min(TARPIT_MAX_MS, 1000 * 2 ** (recentFailures - 2));
}
export const MFA_TTL_MINUTES = 5;
export const MFA_MAX_ATTEMPTS = 5;

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; userId: string }
  | { ok: "mfa"; challengeToken: string; expiresAt: Date }
  | {
      ok: false;
      reason: "invalid" | "locked" | "protected" | "disabled" | "throttled" | "unverified" | "suspended";
      /** Alertes à envoyer après la réponse (audit sécurité S-02 / S-10) : compte visé, rafale sur la plateforme. */
      alert?: { accountUserId: string | null; burst: boolean };
      /** Enlisement : l'appelant attend ce délai avant de répondre (voir tarpitDelayMs). */
      delayMs?: number;
    };

/** `deviceToken` : contenu du cookie « appareil » (appareil déjà utilisé par ce compte, S-02). */
type Meta = { ip: string | null; userAgent: string | null; deviceToken?: string | null };

/**
 * Protection du compte toutes adresses IP confondues (audit sécurité S-02, v0.536). Le verrou par couple (adresse, IP) ne
 * suffit pas : un attaquant qui change d'IP essaie sans fin. Au-delà de ACCOUNT_GLOBAL_MAX_FAILURES échecs en
 * ACCOUNT_GLOBAL_WINDOW_MINUTES sur un même compte, seul un appareil déjà utilisé par ce compte (cookie « appareil ») peut
 * encore se connecter ; les autres attendent, ou passent par « Mot de passe oublié » (qui remet le compteur à zéro).
 * Le titulaire du compte est prévenu une fois par e-mail (alerte S-02).
 */
export const ACCOUNT_GLOBAL_MAX_FAILURES = 10;
export const ACCOUNT_GLOBAL_WINDOW_MINUTES = 60;
/** Rafale sur toute la plateforme (S-10) : échecs de connexion en 10 minutes qui déclenchent l'alerte au fondateur. */
export const PLATFORM_BURST_FAILURES = 50;
export const PLATFORM_BURST_MINUTES = 10;

/** Clé du compteur « toutes IP » : le compte s'il existe (e-mail ou nom d'utilisateur), sinon l'identifiant tapé. */
export function globalAccountKey(userId: string | null, normalizedLogin: string): string {
  return userId
    ? `acct-all:user:${userId}`
    : `acct-all:${createHash("sha256").update(normalizedLogin).digest("hex").slice(0, 32)}`;
}

/** Clé des essais du mot de passe actuel dans Mon compte (audit 360° C18-002). */
export const passwordCheckKey = (userId: string) => `acct-pw:user:${userId}`;
/** Essais par le lien « mot de passe oublié » : à part, car Mon compte y renvoie la personne qui a épuisé les siens (C18-065). */
export const resetCheckKey = (userId: string) => `reset-pw:user:${userId}`;

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Réserve le compte jusqu'à la fin de la transaction et dit si le mot de passe vérifié juste avant est toujours le sien. À appeler
 * en premier dans la transaction : même ordre partout, donc deux gestes simultanés s'attendent au lieu de se bloquer.
 */
export async function compteInchange(tx: Tx, userId: string, passwordHash: string): Promise<boolean> {
  const [u] = await tx
    .select({ passwordHash: schema.users.passwordHash, disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for("no key update");
  return !!u && !u.disabledAt && u.passwordHash === passwordHash;
}

/** Efface des essais comptés, toujours dans le même ordre : deux effacements simultanés ne se bloquent pas. */
export async function effacerEssais(dbx: DB | Tx, where: SQL | undefined): Promise<void> {
  const t = schema.authThrottle;
  await dbx.delete(t).where(inArray(t.id, dbx.select({ id: t.id }).from(t).where(where).orderBy(t.id).for("update")));
}

/** Remet à zéro le compteur « toutes IP » d'un compte (nouveau mot de passe choisi par le lien reçu par e-mail). */
export async function clearAccountFailures(
  userId: string,
  dbx: DB | Tx = defaultDb,
  logins: (string | null | undefined)[] = [],
  /** Essais par le lien reçu : gardés quand le lien n'a pas encore servi. */
  garderEssaisDuLien = false,
): Promise<void> {
  const t = schema.authThrottle;
  await effacerEssais(
    dbx,
    or(
      and(eq(t.ip, globalAccountKey(userId, "")), eq(t.kind, "login_global")),
      and(eq(t.ip, passwordCheckKey(userId)), eq(t.kind, "account_password")),
      garderEssaisDuLien ? undefined : and(eq(t.ip, resetCheckKey(userId)), eq(t.kind, "account_password")),
      // Verrous par couple (identifiant, IP) de cet e-mail ou nom d'utilisateur : le titulaire qui vient de prouver qu'il
      // reçoit ses e-mails peut se reconnecter tout de suite.
      ...logins
        .filter((l): l is string => !!l)
        .map((l) =>
          and(
            sql`starts_with(${t.ip}, ${accountKey(l.trim().toLowerCase(), null).replace(/\|\?$/, "|")})`,
            eq(t.kind, "login_account"),
          ),
        ),
    ),
  );
}

export type AccountLock = "verrou" | "protection" | "reseau";

/**
 * Personnes refusées parce que leur connexion Internet (Wi-Fi du restaurant) est bloquée par les essais ratés des autres,
 * avec les adresses IP encore bloquées (C14-279). Sans cela, l'administrateur ne voyait rien : le compte, lui, va bien.
 */
export async function refusParReseau(userIds: string[], dbx: DB = defaultDb): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!userIds.length) return out;
  const l = schema.auditLog;
  const rows = await dbx
    .selectDistinct({ userId: l.userId, ip: l.ip })
    .from(l)
    .where(
      and(
        eq(l.action, "auth.throttled"),
        gt(l.createdAt, new Date(Date.now() - 24 * 3_600_000)),
        inArray(l.userId, userIds),
      ),
    );
  const blocked = new Map<string, boolean>();
  for (const { userId, ip } of rows) {
    if (!userId || !ip) continue;
    if (!blocked.has(ip)) blocked.set(ip, await isThrottled(ip, dbx));
    if (blocked.get(ip)) out.set(userId, [...(out.get(userId) ?? []), ip]);
  }
  return out;
}

/** Écrit le refus au journal, une fois par quart d'heure pour la même personne et la même connexion. */
async function noterRefusReseau(userId: string, ip: string, dbx: DB): Promise<void> {
  const l = schema.auditLog;
  const [recent] = await dbx
    .select({ id: l.id })
    .from(l)
    .where(
      and(
        eq(l.action, "auth.throttled"),
        eq(l.userId, userId),
        eq(l.ip, ip),
        gt(l.createdAt, new Date(Date.now() - THROTTLE_WINDOW_MINUTES * 60_000)),
      ),
    )
    .limit(1);
  if (recent) return;
  await writeAudit(dbx, {
    organizationId: null,
    userId,
    action: "auth.throttled",
    entityType: "user",
    entityId: userId,
    ip,
  });
}

/** Débloque des connexions Internet : efface leurs échecs récents, ceux que compte `isThrottled`. */
export async function debloquerReseaux(ips: string[], dbx: DB | Tx = defaultDb): Promise<void> {
  if (!ips.length) return;
  const t = schema.authThrottle;
  await effacerEssais(dbx, and(inArray(t.ip, ips), inArray(t.kind, FAILURE_KINDS)));
}

/**
 * Connexion bloquée en ce moment, par compte (Admin ALTAIR › Comptes) : « verrou » après trop d'essais depuis une même
 * connexion, « protection » quand le compte est visé depuis plusieurs adresses IP, « reseau » quand la connexion Internet
 * de la personne est bloquée par les essais des autres. Mêmes compteurs et seuils que `login`.
 */
export async function accountLocks(
  users: { id: string; email: string; username: string | null }[],
  dbx: DB = defaultDb,
): Promise<Map<string, AccountLock>> {
  const out = new Map<string, AccountLock>();
  if (!users.length) return out;
  for (const id of (
    await refusParReseau(
      users.map((u) => u.id),
      dbx,
    )
  ).keys())
    out.set(id, "reseau");
  const t = schema.authThrottle;
  const rows = await dbx
    .select({ key: t.ip, kind: t.kind, n: sql<number>`count(*)::int` })
    .from(t)
    .where(
      sql`(${t.kind} = 'login_account' AND ${t.createdAt} > ${new Date(Date.now() - LOCK_MINUTES * 60_000)})
        OR (${t.kind} = 'login_global' AND ${t.createdAt} > ${new Date(Date.now() - ACCOUNT_GLOBAL_WINDOW_MINUTES * 60_000)})`,
    )
    .groupBy(t.ip, t.kind)
    .having(sql`count(*) >= ${Math.min(MAX_FAILED_LOGINS, ACCOUNT_GLOBAL_MAX_FAILURES)}`);
  if (!rows.length) return out;
  for (const u of users) {
    const global = rows.find((r) => r.kind === "login_global" && r.key === globalAccountKey(u.id, ""));
    if ((global?.n ?? 0) >= ACCOUNT_GLOBAL_MAX_FAILURES) {
      out.set(u.id, "protection");
      continue;
    }
    const prefixes = [u.email, u.username]
      .filter((l): l is string => !!l)
      .map((l) => accountKey(l.trim().toLowerCase(), null).replace(/\|\?$/, "|"));
    if (
      rows.some(
        (r) => r.kind === "login_account" && r.n >= MAX_FAILED_LOGINS && prefixes.some((x) => r.key.startsWith(x)),
      )
    )
      out.set(u.id, "verrou");
  }
  return out;
}

/** Personnes reconnues sur un même navigateur (ordinateur du bureau) : une de plus fait oublier la moins récente. */
export const JETONS_PAR_NAVIGATEUR = 5;
/** Jetons du cookie « appareil », un par personne, séparés par un point ; ce qui n'en est pas un est ignoré. */
export const jetonsAppareil = (cookie: string | null | undefined): string[] =>
  (cookie ?? "")
    .slice(0, 1000)
    .split(".")
    .filter((j) => /^[A-Za-z0-9_-]{20,100}$/.test(j))
    .slice(0, JETONS_PAR_NAVIGATEUR);
/** Le jeton de la personne qui se connecte en tête, ceux des autres derrière. */
export const cookieAppareil = (jeton: string, autres: readonly string[]): string =>
  [jeton, ...autres.filter((j) => j !== jeton)].slice(0, JETONS_PAR_NAVIGATEUR).join(".");

async function isKnownDevice(userId: string, cookie: string | null | undefined, dbx: DB): Promise<boolean> {
  const jetons = jetonsAppareil(cookie);
  if (!jetons.length) return false;
  const [d] = await dbx
    .select({ id: schema.knownDevices.id })
    .from(schema.knownDevices)
    .where(and(eq(schema.knownDevices.userId, userId), inArray(schema.knownDevices.tokenHash, jetons.map(hashToken))))
    .limit(1);
  return !!d;
}

/**
 * Limitation de débit par adresse IP : nombre d'échecs récents (connexion, double authentification), tous comptes confondus.
 * `own` : essais déjà réservés par l'appelant, non comptés (connexion).
 * Les demandes d'inscription et de renvoi du lien ne comptent pas : ce ne sont pas des échecs (elles ont leurs propres limites).
 */
export async function isThrottled(ip: string | null, dbx: DB = defaultDb, own = 0): Promise<boolean> {
  if (!ip) return false;
  const since = new Date(Date.now() - THROTTLE_WINDOW_MINUTES * 60_000);
  const [row] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.authThrottle)
    .where(
      and(
        eq(schema.authThrottle.ip, ip),
        inArray(schema.authThrottle.kind, FAILURE_KINDS),
        gt(schema.authThrottle.createdAt, since),
      ),
    );
  if ((row?.n ?? 0) - own >= THROTTLE_MAX_FAILURES) return true;
  const [day] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.authThrottle)
    .where(
      and(
        eq(schema.authThrottle.ip, ip),
        inArray(schema.authThrottle.kind, FAILURE_KINDS),
        gt(schema.authThrottle.createdAt, new Date(Date.now() - 24 * 3_600_000)),
      ),
    );
  return (day?.n ?? 0) - own >= THROTTLE_DAY_MAX_FAILURES;
}

/** Événements comptés par adresse IP : échecs de connexion ou de double authentification, demandes d'inscription et de renvoi du lien. */
export type ThrottleKind =
  | "login"
  | "login_account"
  | "login_global"
  | "mfa"
  | "signup"
  | "signup_resend"
  | "signup_siret"
  | "share"
  | "booking_next_day"
  | "tablet_pair"
  | "account_password";
/** Types comptés comme échecs par isThrottled. */
const FAILURE_KINDS: ThrottleKind[] = ["login", "mfa"];

/** Nombre d'événements d'un type depuis une adresse IP sur la période donnée (limites propres à l'inscription). */
export async function countRecent(
  ip: string | null,
  kind: ThrottleKind,
  minutes: number,
  dbx: DB = defaultDb,
): Promise<number> {
  if (!ip) return 0;
  const [row] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.authThrottle)
    .where(
      and(
        eq(schema.authThrottle.ip, ip),
        eq(schema.authThrottle.kind, kind),
        gt(schema.authThrottle.createdAt, new Date(Date.now() - minutes * 60_000)),
      ),
    );
  return row?.n ?? 0;
}

/** Événements d'un type sur toute la plateforme (toutes adresses IP) sur la période donnée. */
export async function countAll(kind: ThrottleKind, minutes: number, dbx: DB = defaultDb): Promise<number> {
  const [row] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.authThrottle)
    .where(
      and(
        eq(schema.authThrottle.kind, kind),
        gt(schema.authThrottle.createdAt, new Date(Date.now() - minutes * 60_000)),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Prend une place sous une limite « tant de demandes par connexion », de façon atomique (audit 360°, chantier 13, tour 8) :
 * compter puis enregistrer plus tard laissait passer toute une rafale envoyée au même instant. `null` : limite atteinte.
 * Sinon, une fonction qui rend la place, à appeler si la demande est finalement refusée. Sans adresse IP : pas de limite.
 */
export async function reserverPlace(
  ip: string | null,
  kind: string,
  minutes: number,
  max: number,
  dbx: DB = defaultDb,
): Promise<(() => Promise<void>) | null> {
  if (!ip) return async () => undefined;
  const t = schema.authThrottle;
  const id = await dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`limite:${kind}:${ip}`}, 0))`);
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(and(eq(t.ip, ip), eq(t.kind, kind), gt(t.createdAt, new Date(Date.now() - minutes * 60_000))));
    if ((n?.n ?? 0) >= max) return null;
    // Heure de l'écriture, pas celle du début de la transaction : une rafale attend son tour sur le verrou.
    const [row] = await tx
      .insert(t)
      .values({ ip, kind, createdAt: sql`clock_timestamp()` })
      .returning({ id: t.id });
    return row!.id;
  });
  if (id === null) return null;
  return async () => void (await dbx.delete(t).where(eq(t.id, id)));
}

/** `reserverPlace` autour d'un travail : la place est rendue si le travail échoue (demande refusée, saisie impossible). */
export async function sousLimite<T>(
  limite: { ip: string | null; kind: string; minutes: number; max: number; refus: () => Error },
  dbx: DB,
  travail: (rendre: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const rendre = await reserverPlace(limite.ip, limite.kind, limite.minutes, limite.max, dbx);
  if (!rendre) throw limite.refus();
  try {
    return await travail(rendre);
  } catch (e) {
    await rendre();
    throw e;
  }
}

export async function recordFailure(ip: string | null, kind: ThrottleKind, dbx: DB = defaultDb): Promise<void> {
  if (!ip) return;
  await dbx.insert(schema.authThrottle).values({ ip, kind });
  // Purge opportuniste des entrées anciennes (la table ne sert qu'à la fenêtre courante).
  if (Math.random() < 0.05) await effacerEssais(dbx, sql`${schema.authThrottle.createdAt} < now() - interval '1 day'`);
}

/**
 * Durée d'une session (AP-05, audit applis v0.571, choix de Jonas du 18/12) : 30 jours dans une application des stores,
 * prolongés à chaque usage (au plus une écriture par jour) ; 12 heures ailleurs (`SESSION_TTL_HOURS`).
 */
export const APP_SESSION_DAYS = 30;
const DAY_MS = 86_400_000;
export function sessionTtlMs(userAgent: string | null | undefined): number {
  return storeAppFromUserAgent(userAgent)
    ? APP_SESSION_DAYS * DAY_MS
    : Number(process.env.SESSION_TTL_HOURS ?? 12) * 3_600_000;
}

type SessionOuverte = { ok: true; token: string; expiresAt: Date; userId: string };

/** Ouvre une session juste après la vérification du mot de passe ; `null` s'il a été changé entre-temps (rien n'est ouvert). */
export const createVerifiedSession = (
  user: { id: string; passwordHash: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<SessionOuverte | null> =>
  // Empreinte lisible seulement sous le rôle propriétaire (K-644).
  withoutTenant(() => ouvrirSession(user.id, meta, dbx, user.passwordHash));

export async function createSession(userId: string, meta: Meta, dbx: DB = defaultDb): Promise<SessionOuverte> {
  return (await withoutTenant(() => ouvrirSession(userId, meta, dbx)))!;
}

async function ouvrirSession(
  userId: string,
  meta: Meta,
  dbx: DB,
  passwordHash?: string,
): Promise<SessionOuverte | null> {
  const [firstMembership] = await dbx
    .select()
    .from(schema.memberships)
    .where(eq(schema.memberships.userId, userId))
    .orderBy(schema.memberships.createdAt)
    .limit(1);
  const token = randomBytes(32).toString("base64url");
  const [who] = await dbx
    .select({ platformAdmin: schema.users.platformAdmin })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  const now = Date.now();
  // Administrateur ALTAIR (audit admin AA-07, v0.602) : la session s'arrête après 1 h sans activité et 8 h au plus, même
  // depuis une application des stores. Le cookie vit 8 h, la base décide (expiration glissante relue par getSession).
  const admin = !!who?.platformAdmin;
  const expiresAt = new Date(now + (admin ? ADMIN_SESSION_MAX_HOURS * 3_600_000 : sessionTtlMs(meta.userAgent)));
  const ouverte = await dbx.transaction(async (tx) => {
    if (passwordHash !== undefined && !(await compteInchange(tx, userId, passwordHash))) return false;
    await tx.insert(schema.sessions).values({
      id: hashToken(token),
      userId,
      organizationId: firstMembership?.organizationId ?? null,
      expiresAt: admin ? adminSessionExpiry(new Date(now), new Date(now)) : expiresAt,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    });
    await tx
      .update(schema.users)
      .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(schema.users.id, userId));
    await writeAudit(tx, {
      organizationId: firstMembership?.organizationId ?? null,
      userId,
      action: "auth.login",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return true;
  });
  return ouverte ? { ok: true, token, expiresAt, userId } : null;
}

/**
 * Session de quelques instants pour un fichier ouvert dans le navigateur du téléphone depuis une application des stores
 * (route /ouvrir/<jeton>, v0.590) : créée par le serveur pour lire ce seul fichier avec les droits de la personne, jamais
 * donnée au navigateur, effacée dès la réponse lue (2 minutes au plus). Pas de journal « connexion » : la lecture du
 * fichier est journalisée par sa propre route.
 */
export async function createFileReadSession(
  userId: string,
  organizationId: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await withoutTenant(() =>
    dbx.insert(schema.sessions).values({
      id: hashToken(token),
      userId,
      organizationId,
      expiresAt: new Date(Date.now() + 2 * 60_000),
      ip: meta.ip,
      userAgent: "ALTAIR, fichier ouvert depuis une application",
    }),
  );
  return token;
}

/**
 * Clé de verrouillage d'un couple (adresse saisie, adresse IP) : un tiers ne peut pas verrouiller un compte depuis une
 * autre connexion, et une adresse inconnue se comporte exactement comme une adresse existante.
 */
function accountKey(normalizedEmail: string, ip: string | null): string {
  return `acct:${createHash("sha256").update(normalizedEmail).digest("hex").slice(0, 32)}|${ip ?? "?"}`;
}

export async function login(email: string, password: string, meta: Meta, dbx: DB = defaultDb): Promise<LoginResult> {
  const normalized = email.trim().toLowerCase();
  const key = accountKey(normalized, meta.ip);
  // Identifiant : l'e-mail, ou le nom d'utilisateur choisi dans Mon compte (v0.303). Un nom d'utilisateur ne contient jamais « @ ».
  // Empreinte du mot de passe : lisible seulement sous le rôle propriétaire (K-644), la connexion n'a pas d'organisation liée.
  const [user] = await withoutTenant(() =>
    dbx
      .select()
      .from(schema.users)
      .where(
        normalized.includes("@")
          ? sql`lower(${schema.users.email}) = ${normalized}`
          : sql`lower(${schema.users.username}) = ${normalized}`,
      )
      .limit(1),
  );
  // Un essai est réservé AVANT de vérifier le mot de passe, puis rendu s'il était bon (chantier 13, C13-006) : des dizaines
  // d'essais envoyés au même instant ne dépassent plus la limite, chacun voit les essais déjà réservés par les autres.
  const gkey = globalAccountKey(user?.id ?? null, normalized);
  const reserved = await dbx
    .insert(schema.authThrottle)
    .values([
      { ip: key, kind: "login_account" },
      { ip: gkey, kind: "login_global" },
      ...(meta.ip ? [{ ip: meta.ip, kind: "login" }] : []),
    ])
    .returning({ id: schema.authThrottle.id, kind: schema.authThrottle.kind });
  const reservedIds = reserved.map((r) => r.id);
  const globalId = reserved.find((r) => r.kind === "login_global")!.id;
  const release = (...kinds: ThrottleKind[]) =>
    effacerEssais(
      dbx,
      and(
        inArray(schema.authThrottle.id, reservedIds),
        kinds.length ? inArray(schema.authThrottle.kind, kinds) : undefined,
      ),
    );
  /** Rang exact de cet essai parmi ceux du compte : un seul atteint le seuil, même quand plusieurs arrivent ensemble. */
  const firstOverGlobal = async () => {
    const T = schema.authThrottle;
    const [row] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(T)
      .where(
        and(
          eq(T.ip, gkey),
          eq(T.kind, "login_global"),
          gt(T.createdAt, new Date(Date.now() - ACCOUNT_GLOBAL_WINDOW_MINUTES * 60_000)),
          sql`(${T.createdAt}, ${T.id}) <= (SELECT o.created_at, o.id FROM auth_throttle o WHERE o.id = ${globalId})`,
        ),
      );
    return row?.n === ACCOUNT_GLOBAL_MAX_FAILURES;
  };
  // Essais des autres, le sien non compté.
  const throttled = await isThrottled(meta.ip, dbx, 1);
  // Wi-Fi partagé du restaurant (AP-05, audit applis v0.571) : quand l'adresse IP est bloquée par les échecs d'autres
  // personnes, un appareil déjà utilisé par ce compte (témoin « appareil ») passe encore ; un inconnu reste bloqué.
  if (throttled && !(user && (await isKnownDevice(user.id, meta.deviceToken, dbx)))) {
    await release();
    if (user) await noterRefusReseau(user.id, meta.ip!, dbx);
    return { ok: false, reason: "throttled", delayMs: TARPIT_MAX_MS };
  }
  const lockedHere = (await countRecent(key, "login_account", LOCK_MINUTES, dbx)) - 1 >= MAX_FAILED_LOGINS;
  const globalBefore = (await countRecent(gkey, "login_global", ACCOUNT_GLOBAL_WINDOW_MINUTES, dbx)) - 1;
  // Le mot de passe est toujours vérifié (empreinte factice si l'adresse est inconnue) : même travail, même durée,
  // et aucun état du compte (désactivé, verrouillé) n'est annoncé avant un mot de passe correct.
  dummyHash ??= hashPassword("altair-dummy-password-0");
  const valid = user
    ? await verifyPassword(user.passwordHash, password)
    : (await verifyPassword(await dummyHash, password), false);
  // Enlisement : délai d'après les échecs récents depuis cette IP et sur ce compte (le plus élevé des deux).
  const slow = async () => {
    const delayMs = tarpitDelayMs(
      Math.max(
        await countRecent(meta.ip, "login", THROTTLE_WINDOW_MINUTES, dbx),
        await countRecent(gkey, "login_global", ACCOUNT_GLOBAL_WINDOW_MINUTES, dbx),
      ),
    );
    return delayMs ? { delayMs } : {};
  };
  if (lockedHere) {
    // Un essai sur un couple verrouillé compte seulement pour l'IP : changer d'identifiant ne remet rien à zéro.
    await release("login_account", "login_global");
    return { ok: false, reason: "locked", ...(await slow()) };
  }
  // S-02 : compte visé depuis plusieurs adresses IP. Un appareil déjà utilisé par ce compte passe toujours.
  const protectedNow =
    globalBefore >= ACCOUNT_GLOBAL_MAX_FAILURES && !(user && (await isKnownDevice(user.id, meta.deviceToken, dbx)));

  if (!user || !valid || protectedNow) {
    // Rafale sur la plateforme (S-10) : l'appelant prévient le fondateur (une fois par heure au plus).
    const burst = (await countAll("login", PLATFORM_BURST_MINUTES, dbx)) >= PLATFORM_BURST_FAILURES;
    // Seuil franchi à cet essai : le titulaire est prévenu une seule fois par fenêtre, même sous une rafale où plusieurs
    // essais lisent le même compte (le plus ancien essai au-delà du seuil prévient, C13-012).
    const accountUserId = user && (await firstOverGlobal()) ? user.id : null;
    const alert = accountUserId || burst ? { accountUserId, burst } : undefined;
    if (protectedNow) {
      // Compte protégé : l'essai compte pour le compte entier, pas pour le couple (identifiant, adresse IP).
      await release("login_account");
      if (user)
        await writeAudit(dbx, {
          organizationId: null,
          userId: user.id,
          action: "auth.protected",
          entityType: "user",
          entityId: user.id,
          ip: meta.ip,
        });
      return { ok: false, reason: "protected", ...(await slow()), ...(alert ? { alert } : {}) };
    }
    const lock = (await countRecent(key, "login_account", LOCK_MINUTES, dbx)) >= MAX_FAILED_LOGINS;
    if (user) {
      await dbx.transaction(async (tx) => {
        await tx
          .update(schema.users)
          .set({ failedLoginCount: sql`${schema.users.failedLoginCount} + 1` })
          .where(eq(schema.users.id, user.id));
        await writeAudit(tx, {
          organizationId: null,
          userId: user.id,
          action: lock ? "auth.locked" : "auth.failed",
          entityType: "user",
          entityId: user.id,
          ip: meta.ip,
        });
      });
    }
    return { ok: false, reason: lock ? "locked" : "invalid", ...(await slow()), ...(alert ? { alert } : {}) };
  }
  await release();
  if (user.disabledAt) return { ok: false, reason: "disabled" };
  // Inscription publique (v0.685, décision du porteur du 20/12/2026) : adresse e-mail à confirmer par le lien reçu avant la
  // première connexion. Dit seulement après le bon mot de passe : la réponse ne révèle rien à qui ne le connaît pas.
  if (user.emailVerificationPending) {
    await writeAudit(dbx, {
      organizationId: null,
      userId: user.id,
      action: "auth.unverified",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
    });
    return { ok: false, reason: "unverified" };
  }
  // Organisation(s) suspendue(s) par la plateforme : connexion refusée avec un message explicatif (dit après le bon mot de passe).
  if (await blockedBySuspension(user.id, dbx)) {
    await writeAudit(dbx, {
      organizationId: null,
      userId: user.id,
      action: "auth.suspended",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
    });
    return { ok: false, reason: "suspended" };
  }

  // Double authentification retirée (DEC-2FA-OFF) : plus de code demandé, même si un secret reste enregistré,
  // sauf pour le compte administrateur de la plateforme (ADR-2FA-ADMIN) : code à 6 chiffres à chaque connexion.
  if (mfaAvailableFor(user.platformAdmin) && user.totpEnabledAt) {
    const challengeToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + MFA_TTL_MINUTES * 60_000);
    const demande = await withoutTenant(() =>
      dbx.transaction(async (tx) => {
        if (!(await compteInchange(tx, user.id, user.passwordHash))) return false;
        await tx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, user.id));
        await tx.insert(schema.mfaChallenges).values({
          id: hashToken(challengeToken),
          userId: user.id,
          expiresAt,
          ip: meta.ip,
          userAgent: meta.userAgent?.slice(0, 300) ?? null,
        });
        await writeAudit(tx, {
          organizationId: null,
          userId: user.id,
          action: "auth.mfa_required",
          entityType: "user",
          entityId: user.id,
          ip: meta.ip,
        });
        return true;
      }),
    );
    return demande ? { ok: "mfa", challengeToken, expiresAt } : { ok: false, reason: "invalid" };
  }
  // Mot de passe changé pendant la vérification : celui qui vient d'être tapé n'est plus le bon.
  return (await createVerifiedSession(user, meta, dbx)) ?? { ok: false, reason: "invalid" };
}

/** Rythme d'écriture de l'activité d'une session (jamais une écriture par requête). */
export const SEEN_EVERY_MS = 5 * 60_000;

/** `veille` : page relue toute seule sur un écran laissé ouvert. Ce n'est pas une activité : la session n'est pas prolongée. */
export async function getSession(token: string, dbx: DB = defaultDb, veille = false) {
  // Sans isolation : une session se lit par son seul jeton. Relue dans une requête déjà liée à un restaurant (rendu après une
  // action, retour de l'administrateur depuis un client), le compte peut ne pas en être membre (RLS, migration 0291).
  const [row] = await withoutTenant(() =>
    dbx
      .select({ session: schema.sessions, user: userColumns })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
      .limit(1),
  );
  if (!row || row.user.disabledAt) return null;
  if (veille) return row;
  // Dernière activité, pour « Appareils connectés » : au plus une écriture toutes les 5 minutes par session, et jamais une page
  // refusée si l'écriture échoue.
  const stale = () => Date.now() - (row.session.lastSeenAt ?? row.session.createdAt).getTime() > SEEN_EVERY_MS;
  const noter = (set: { lastSeenAt: Date; expiresAt?: Date }) =>
    withoutTenant(() => dbx.update(schema.sessions).set(set).where(eq(schema.sessions.id, row.session.id)));
  const noteSeen = async (more: { expiresAt?: Date } = {}) => {
    const set = { lastSeenAt: new Date(), ...more };
    try {
      await noter(set);
      Object.assign(row.session, set);
    } catch (e) {
      console.error("[session] activité", e);
    }
  };
  // Session de l'administrateur ALTAIR (hors assistance) : 1 h de plus à chaque passage, jamais plus de 8 h après la connexion.
  // Écrite au plus une fois toutes les 5 minutes (pas une écriture par requête).
  // La dernière activité (page « Appareils connectés ») est notée au même rythme, assistance comprise.
  if (row.user.platformAdmin || row.session.impersonatorUserId) {
    const now = new Date();
    const next = row.session.impersonatorUserId
      ? row.session.expiresAt
      : adminSessionExpiry(row.session.createdAt, now);
    const extend = next.getTime() - row.session.expiresAt.getTime() > SEEN_EVERY_MS;
    const seen = now.getTime() - (row.session.lastSeenAt ?? row.session.createdAt).getTime() > SEEN_EVERY_MS;
    if (extend || seen) {
      const set = { lastSeenAt: now, ...(extend ? { expiresAt: next } : {}) };
      await noter(set);
      Object.assign(row.session, set);
    }
  } else if (storeAppFromUserAgent(row.session.userAgent)) {
    // Session d'une application des stores : prolongée à l'usage (jamais une session d'assistance).
    const want = appSessionExpiry(row.session.createdAt, new Date());
    if (want.getTime() - row.session.expiresAt.getTime() > DAY_MS) await noteSeen({ expiresAt: want });
    else if (stale()) await noteSeen();
  } else if (stale()) await noteSeen();
  return row;
}

/**
 * Applications des stores (ADR-331) : 30 jours prolongés à l'usage, mais jamais plus de 90 jours après la connexion
 * (audit cyber v0.610, CY-06) : un témoin volé ou un téléphone perdu ne garde pas l'accès indéfiniment.
 */
export const APP_SESSION_MAX_DAYS = 90;
export function appSessionExpiry(createdAt: Date, now: Date): Date {
  return new Date(
    Math.min(createdAt.getTime() + APP_SESSION_MAX_DAYS * DAY_MS, now.getTime() + APP_SESSION_DAYS * DAY_MS),
  );
}

/** Administrateur ALTAIR (audit admin AA-07, v0.602) : 1 h sans activité, 8 h au plus après la connexion. */
export const ADMIN_SESSION_IDLE_MINUTES = 60;
export const ADMIN_SESSION_MAX_HOURS = 8;
export function adminSessionExpiry(createdAt: Date, now: Date): Date {
  return new Date(
    Math.min(
      createdAt.getTime() + ADMIN_SESSION_MAX_HOURS * 3_600_000,
      now.getTime() + ADMIN_SESSION_IDLE_MINUTES * 60_000,
    ),
  );
}

/**
 * Pendant une assistance (2 h au plus), la session de l'administrateur n'est pas utilisée : elle est gardée jusqu'à la fin
 * prévue de l'assistance (toujours dans la limite des 8 h), pour que « Quitter » le ramène à l'administration.
 */
export async function keepAdminSessionUntil(token: string, until: Date, dbx: DB = defaultDb): Promise<Date | null> {
  // Sans isolation : l'appel vient parfois d'un client en assistance, dont l'administrateur n'est pas membre (migration 0325).
  const [row] = await withoutTenant(() =>
    dbx
      .update(schema.sessions)
      .set({
        expiresAt: sql`least(${schema.sessions.createdAt} + make_interval(hours => ${ADMIN_SESSION_MAX_HOURS}), ${until.toISOString()}::timestamptz)`,
      })
      .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
      .returning({ expiresAt: schema.sessions.expiresAt }),
  );
  return row?.expiresAt ?? null;
}

export async function logout(token: string, dbx: DB = defaultDb): Promise<void> {
  await withoutTenant(() => dbx.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token))));
}

/**
 * Seule écriture d'un nouveau compte dans `users` (audit d'architecture ARC-26, v0.620) : inscription, installation, membre
 * invité, salarié, gérant de groupe, compte technique d'une tablette passent tous par ici (un test d'architecture l'impose).
 * E-mail en minuscules sans espaces, nom sans espaces autour. Sans mot de passe ni empreinte : mot de passe aléatoire
 * inconnu de tous (la personne choisit le sien par le lien d'invitation ou de réinitialisation).
 * Interne : l'appelant a vérifié le droit et écrit son propre journal d'audit.
 */
export async function insertUser(
  dbx: DB,
  input: {
    email: string;
    displayName: string;
    password?: string;
    passwordHash?: string;
    disabled?: boolean;
    createdByOrganizationId?: string | null;
    emailVerificationPending?: boolean;
  },
) {
  // Seuls les comptes techniques (désactivés) portent une adresse réservée (C13-117).
  if (!input.disabled && estAdresseReservee(input.email)) throw new DomainError(ADRESSE_RESERVEE);
  const passwordHash =
    input.passwordHash ?? (await hashPassword(input.password ?? randomBytes(32).toString("base64url")));
  const [u] = await dbx
    .insert(schema.users)
    .values({
      email: input.email.trim().toLowerCase(),
      displayName: input.displayName.trim(),
      passwordHash,
      ...(input.disabled ? { disabledAt: new Date() } : {}),
      ...(input.createdByOrganizationId !== undefined
        ? { createdByOrganizationId: input.createdByOrganizationId }
        : {}),
      ...(input.emailVerificationPending !== undefined
        ? { emailVerificationPending: input.emailVerificationPending }
        : {}),
    })
    .returning(userColumns);
  return u!;
}

export async function createUser(
  input: { email: string; displayName: string; password: string },
  dbx: DB = defaultDb,
): Promise<string> {
  const policy = validatePasswordPolicy(input.password);
  if (policy) throw new Error(policy);
  return (await insertUser(dbx, input)).id;
}
