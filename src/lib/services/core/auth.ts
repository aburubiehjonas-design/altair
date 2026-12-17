import { hash, verify } from "@node-rs/argon2";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { blockedBySuspension } from "@/lib/services/platform/platform";
import { mfaAvailableFor } from "@/lib/auth/permissions";
import { COMMON_PASSWORDS } from "@/lib/auth/common-passwords";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
/** Décision du porteur (05/12/2026) : 6 caractères minimum, sans autre règle de composition (ADR-205, K-320). */
export const MIN_PASSWORD_LENGTH = 6;

// Paramètres argon2id (OWASP Password Storage Cheat Sheet : m=19 MiB, t=2, p=1 minimum).
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function validatePasswordPolicy(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH)
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  if (pw.length > 256) return "Mot de passe trop long.";
  if (isTooCommon(pw)) return "Mot de passe trop facile à deviner. Ajoutez un mot ou quelques chiffres de plus.";
  return null;
}

/**
 * Refuse les mots de passe trop courants (v0.412, audit SEC-001, CNIL délibération 2022-100) : liste des plus utilisés,
 * un seul caractère répété (« aaaaaa ») et les suites simples (« 123456789 », « abcdef », « 987654 »). La longueur minimale
 * reste celle choisie par le porteur (6 caractères).
 */
export function isTooCommon(pw: string): boolean {
  const p = pw.toLowerCase();
  if (COMMON_PASSWORDS.has(p)) return true;
  if (/^(.)\1+$/.test(p)) return true;
  const codes = [...p].map((c) => c.codePointAt(0)!);
  const steps = new Set(codes.slice(1).map((c, i) => c - codes[i]!));
  return steps.size === 1 && (steps.has(1) || steps.has(-1));
}

export const hashPassword = (pw: string) => hash(pw, ARGON);
export const verifyPassword = (h: string, pw: string) => verify(h, pw).catch(() => false);

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Empreinte factice pour égaliser le temps de réponse quand l'e-mail est inconnu.
let dummyHash: Promise<string> | null = null;

export const THROTTLE_WINDOW_MINUTES = 15;
export const THROTTLE_MAX_FAILURES = 20;
export const MFA_TTL_MINUTES = 5;
export const MFA_MAX_ATTEMPTS = 5;

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; userId: string }
  | { ok: "mfa"; challengeToken: string; expiresAt: Date }
  | { ok: false; reason: "invalid" | "locked" | "disabled" | "throttled" | "unverified" | "suspended" };

type Meta = { ip: string | null; userAgent: string | null };

/**
 * Limitation de débit par adresse IP : nombre d'échecs récents (connexion, double authentification), tous comptes confondus.
 * Les demandes d'inscription et de renvoi du lien ne comptent pas : ce ne sont pas des échecs (elles ont leurs propres limites).
 */
export async function isThrottled(ip: string | null, dbx: DB = defaultDb): Promise<boolean> {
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
  return (row?.n ?? 0) >= THROTTLE_MAX_FAILURES;
}

/** Événements comptés par adresse IP : échecs de connexion ou de double authentification, demandes d'inscription et de renvoi du lien. */
export type ThrottleKind =
  | "login"
  | "login_account"
  | "mfa"
  | "signup"
  | "signup_resend"
  | "signup_siret"
  | "share"
  | "tablet_pair";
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

export async function recordFailure(ip: string | null, kind: ThrottleKind, dbx: DB = defaultDb): Promise<void> {
  if (!ip) return;
  await dbx.insert(schema.authThrottle).values({ ip, kind });
  // Purge opportuniste des entrées anciennes (la table ne sert qu'à la fenêtre courante).
  if (Math.random() < 0.05)
    await dbx.delete(schema.authThrottle).where(sql`${schema.authThrottle.createdAt} < now() - interval '1 day'`);
}

export async function createSession(userId: string, meta: Meta, dbx: DB = defaultDb) {
  const [firstMembership] = await dbx
    .select()
    .from(schema.memberships)
    .where(eq(schema.memberships.userId, userId))
    .orderBy(schema.memberships.createdAt)
    .limit(1);
  const token = randomBytes(32).toString("base64url");
  const ttlHours = Number(process.env.SESSION_TTL_HOURS ?? 12);
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
  await dbx.insert(schema.sessions).values({
    id: hashToken(token),
    userId,
    organizationId: firstMembership?.organizationId ?? null,
    expiresAt,
    ip: meta.ip,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  await dbx
    .update(schema.users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(schema.users.id, userId));
  await writeAudit(dbx, {
    organizationId: firstMembership?.organizationId ?? null,
    userId,
    action: "auth.login",
    entityType: "user",
    entityId: userId,
    ip: meta.ip,
  });
  return { ok: true as const, token, expiresAt, userId };
}

/**
 * Clé de verrouillage d'un couple (adresse saisie, adresse IP) : un tiers ne peut pas verrouiller un compte depuis une
 * autre connexion, et une adresse inconnue se comporte exactement comme une adresse existante.
 */
function accountKey(normalizedEmail: string, ip: string | null): string {
  return `acct:${createHash("sha256").update(normalizedEmail).digest("hex").slice(0, 32)}|${ip ?? "?"}`;
}

export async function login(email: string, password: string, meta: Meta, dbx: DB = defaultDb): Promise<LoginResult> {
  if (await isThrottled(meta.ip, dbx)) return { ok: false, reason: "throttled" };
  const normalized = email.trim().toLowerCase();
  const key = accountKey(normalized, meta.ip);
  // Identifiant : l'e-mail, ou le nom d'utilisateur choisi dans Mon compte (v0.303). Un nom d'utilisateur ne contient jamais « @ ».
  const [user] = await dbx
    .select()
    .from(schema.users)
    .where(
      normalized.includes("@")
        ? sql`lower(${schema.users.email}) = ${normalized}`
        : sql`lower(${schema.users.username}) = ${normalized}`,
    )
    .limit(1);
  // Le mot de passe est toujours vérifié (empreinte factice si l'adresse est inconnue) : même travail, même durée,
  // et aucun état du compte (désactivé, verrouillé) n'est annoncé avant un mot de passe correct.
  dummyHash ??= hashPassword("altair-dummy-password-0");
  const valid = user
    ? await verifyPassword(user.passwordHash, password)
    : (await verifyPassword(await dummyHash, password), false);
  const lockedHere = (await countRecent(key, "login_account", LOCK_MINUTES, dbx)) >= MAX_FAILED_LOGINS;
  if (lockedHere) return { ok: false, reason: "locked" };

  if (!user || !valid) {
    await recordFailure(meta.ip, "login", dbx);
    await dbx.insert(schema.authThrottle).values({ ip: key, kind: "login_account" });
    const lock = (await countRecent(key, "login_account", LOCK_MINUTES, dbx)) >= MAX_FAILED_LOGINS;
    if (user) {
      await dbx
        .update(schema.users)
        .set({ failedLoginCount: sql`${schema.users.failedLoginCount} + 1` })
        .where(eq(schema.users.id, user.id));
      await writeAudit(dbx, {
        organizationId: null,
        userId: user.id,
        action: lock ? "auth.locked" : "auth.failed",
        entityType: "user",
        entityId: user.id,
        ip: meta.ip,
      });
    }
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }
  if (user.disabledAt) return { ok: false, reason: "disabled" };
  // Inscription publique : plus de confirmation d'adresse depuis v0.201 (décision du porteur). Un compte d'avant encore en attente
  // est activé à sa première connexion réussie.
  if (user.emailVerificationPending) {
    await dbx.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, user.id));
    await writeAudit(dbx, {
      organizationId: null,
      userId: user.id,
      action: "auth.email_verification_skipped",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
    });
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
    await dbx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, user.id));
    await dbx.insert(schema.mfaChallenges).values({
      id: hashToken(challengeToken),
      userId: user.id,
      expiresAt,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    });
    await writeAudit(dbx, {
      organizationId: null,
      userId: user.id,
      action: "auth.mfa_required",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
    });
    return { ok: "mfa", challengeToken, expiresAt };
  }
  return createSession(user.id, meta, dbx);
}

export async function getSession(token: string, dbx: DB = defaultDb) {
  const [row] = await dbx
    .select({ session: schema.sessions, user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  if (!row || row.user.disabledAt) return null;
  return row;
}

export async function logout(token: string, dbx: DB = defaultDb): Promise<void> {
  await dbx.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token)));
}

export async function createUser(
  input: { email: string; displayName: string; password: string },
  dbx: DB = defaultDb,
): Promise<string> {
  const policy = validatePasswordPolicy(input.password);
  if (policy) throw new Error(policy);
  const [u] = await dbx
    .insert(schema.users)
    .values({
      email: input.email.trim().toLowerCase(),
      displayName: input.displayName.trim(),
      passwordHash: await hashPassword(input.password),
    })
    .returning({ id: schema.users.id });
  return u!.id;
}
