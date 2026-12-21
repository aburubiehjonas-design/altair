import { mfaAvailableFor } from "@/lib/auth/permissions";
/**
 * Sécurité du compte de l'utilisateur connecté : mot de passe, double authentification (TOTP),
 * codes de secours. Ces actions portent sur le propre compte de l'utilisateur : aucune permission
 * d'organisation n'est requise, mais chaque action sensible redemande le mot de passe actuel
 * et est inscrite au journal d'audit.
 */
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { open, seal } from "@/lib/auth/secret-box";
import { generateTotpSecret, otpauthUri, verifyTotp } from "@/lib/auth/totp";
import { writeAudit } from "@/lib/services/core/audit";
import {
  MFA_MAX_ATTEMPTS,
  createSession,
  hashPassword,
  hashToken,
  isThrottled,
  recordFailure,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/services/core/auth";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";

type Meta = { ip: string | null; userAgent: string | null };
export const RECOVERY_CODE_COUNT = 10;

export class AccountError extends DomainError {}

async function loadUser(userId: string, dbx: DB) {
  // Propre compte de la personne connectée, secrets compris (vérification du mot de passe et du code) : sous le rôle
  // propriétaire, car altair_tenant ne lit plus password_hash ni totp_secret_enc (K-644).
  const [u] = await withoutTenant(() => dbx.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1));
  if (!u || u.disabledAt) throw new AccountError("Compte introuvable ou désactivé.", { code: "introuvable" });
  return u;
}

async function requireCurrentPassword(user: { passwordHash: string }, password: string) {
  if (!(await verifyPassword(user.passwordHash, password))) throw new AccountError("Mot de passe actuel incorrect.");
}

export async function getSecurityStatus(userId: string, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  const remaining = await dbx
    .select({ id: schema.recoveryCodes.id })
    .from(schema.recoveryCodes)
    .where(and(eq(schema.recoveryCodes.userId, userId), isNull(schema.recoveryCodes.usedAt)));
  const sessions = await dbx
    .select({
      id: schema.sessions.id,
      createdAt: schema.sessions.createdAt,
      ip: schema.sessions.ip,
      userAgent: schema.sessions.userAgent,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), gt(schema.sessions.expiresAt, new Date())));
  return {
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    totpEnabledAt: u.totpEnabledAt,
    totpPending: !!u.totpSecretEnc && !u.totpEnabledAt,
    recoveryCodesRemaining: u.totpEnabledAt ? remaining.length : 0,
    passwordChangedAt: u.passwordChangedAt,
    lastLoginAt: u.lastLoginAt,
    sessions,
  };
}

/** Change le mot de passe et ferme toutes les autres sessions du compte. */
export async function changePassword(
  userId: string,
  input: { current: string; next: string; keepSessionId: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<void> {
  const u = await loadUser(userId, dbx);
  await requireCurrentPassword(u, input.current);
  const policy = validatePasswordPolicy(input.next);
  if (policy) throw new AccountError(policy);
  if (input.next === input.current) throw new AccountError("Le nouveau mot de passe doit être différent de l'actuel.");
  if (input.next.toLowerCase().includes(u.email.split("@")[0]!.toLowerCase()))
    throw new AccountError("Le mot de passe ne doit pas contenir votre adresse e-mail.");
  const passwordHash = await hashPassword(input.next);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({
        passwordHash,
        passwordChangedAt: new Date(),
        passwordMustChange: false,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, userId));
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, input.keepSessionId)));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.password_changed",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
  });
}

/** Nom d'utilisateur (v0.303) : 3 à 30 caractères, minuscules, chiffres, point, tiret, souligné ; jamais « @ » (l'e-mail se reconnaît à lui). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;

/**
 * Change l'e-mail et le nom d'utilisateur de connexion du compte (décision du porteur : aucun lien de validation).
 * Le mot de passe actuel est redemandé. Nom d'utilisateur vide = connexion par e-mail seulement.
 */
export async function changeLogin(
  userId: string,
  input: { current: string; email: string; username: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ emailChanged: boolean; usernameChanged: boolean }> {
  const u = await loadUser(userId, dbx);
  await requireCurrentPassword(u, input.current);
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200)
    throw new AccountError("Adresse e-mail invalide.");
  const username = input.username.trim().toLowerCase();
  if (username && !USERNAME_RE.test(username))
    throw new AccountError(
      "Nom d'utilisateur : 3 à 30 caractères, lettres minuscules sans accent, chiffres, point, tiret ou souligné (pas d'espace ni d'arobase).",
    );
  const emailChanged = email !== u.email.toLowerCase();
  const usernameChanged = (username || null) !== (u.username?.toLowerCase() ?? null);
  if (!emailChanged && !usernameChanged)
    throw new AccountError("Rien à changer : l'e-mail et le nom d'utilisateur sont déjà ceux-là.");
  if (emailChanged) {
    const [taken] = await dbx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(sql`lower(${schema.users.email}) = ${email}`, ne(schema.users.id, userId)))
      .limit(1);
    if (taken) throw new AccountError("Cette adresse e-mail est déjà utilisée par un autre compte ALTAIR.");
  }
  if (usernameChanged && username) {
    const [taken] = await dbx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(sql`lower(${schema.users.username}) = ${username}`, ne(schema.users.id, userId)))
      .limit(1);
    if (taken) throw new AccountError("Ce nom d'utilisateur est déjà pris : choisissez-en un autre.");
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({ email, username: username || null })
      .where(eq(schema.users.id, userId));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.login_changed",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
      before: { email: u.email, username: u.username },
      after: { email, username: username || null },
    });
  });
  return { emailChanged, usernameChanged };
}

/** Étape 1 : génère un secret (non actif tant qu'un code n'a pas été confirmé). */
export async function beginTotpEnrollment(userId: string, password: string, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!mfaAvailableFor(u.platformAdmin))
    throw new AccountError("La double authentification n'est pas proposée dans ALTAIR.");
  if (u.totpEnabledAt) throw new AccountError("La double authentification est déjà active.");
  await requireCurrentPassword(u, password);
  const secret = generateTotpSecret();
  await dbx
    .update(schema.users)
    .set({ totpSecretEnc: seal(secret), totpLastStep: null })
    .where(eq(schema.users.id, userId));
  return { secret, uri: otpauthUri(secret, u.email) };
}

/** Secret en attente (pour réafficher le QR code tant que l'activation n'est pas confirmée). */
export async function pendingTotp(userId: string, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!u.totpSecretEnc || u.totpEnabledAt) return null;
  const secret = open(u.totpSecretEnc);
  return { secret, uri: otpauthUri(secret, u.email) };
}

function newRecoveryCodes(): string[] {
  // 10 caractères base32 sans ambiguïté, présentés en deux groupes : ABCDE-FGHJK
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const b = randomBytes(10);
    const raw = Array.from(b, (x) => alphabet[x % alphabet.length]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}
const normalizeRecovery = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

async function replaceRecoveryCodes(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], userId: string) {
  const codes = newRecoveryCodes();
  await tx.delete(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, userId));
  await tx
    .insert(schema.recoveryCodes)
    .values(codes.map((c) => ({ userId, codeHash: hashToken(normalizeRecovery(c)) })));
  return codes;
}

/** Étape 2 : confirme avec un premier code, active la 2FA et renvoie les codes de secours (affichés une seule fois). */
export async function confirmTotpEnrollment(
  userId: string,
  code: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<string[]> {
  const u = await loadUser(userId, dbx);
  if (u.totpEnabledAt) throw new AccountError("La double authentification est déjà active.");
  if (!u.totpSecretEnc) throw new AccountError("Commencez par générer un QR code.");
  const step = verifyTotp(open(u.totpSecretEnc), code);
  if (step === null)
    throw new AccountError("Code incorrect. Vérifiez l'heure de votre téléphone et saisissez le code affiché.");
  return dbx.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({ totpEnabledAt: new Date(), totpLastStep: step })
      .where(eq(schema.users.id, userId));
    const codes = await replaceRecoveryCodes(tx, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.mfa_enabled",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return codes;
  });
}

export async function cancelTotpEnrollment(userId: string, dbx: DB = defaultDb) {
  await dbx
    .update(schema.users)
    .set({ totpSecretEnc: null, totpLastStep: null })
    .where(and(eq(schema.users.id, userId), isNull(schema.users.totpEnabledAt)));
}

export async function disableTotp(userId: string, password: string, meta: Meta, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!u.totpEnabledAt) throw new AccountError("La double authentification n'est pas active.");
  await requireCurrentPassword(u, password);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(schema.users.id, userId));
    await tx.delete(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, userId));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.mfa_disabled",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
  });
}

export async function regenerateRecoveryCodes(userId: string, password: string, meta: Meta, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!u.totpEnabledAt) throw new AccountError("La double authentification n'est pas active.");
  await requireCurrentPassword(u, password);
  return dbx.transaction(async (tx) => {
    const codes = await replaceRecoveryCodes(tx, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.recovery_codes_regenerated",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return codes;
  });
}

export type MfaResult =
  | { ok: true; token: string; expiresAt: Date; userId: string; usedRecoveryCode: boolean }
  | { ok: false; reason: "expired" | "invalid" | "throttled"; attemptsLeft?: number };

/** Deuxième étape de connexion : code TOTP à 6 chiffres ou code de secours. */
export async function completeMfaLogin(
  challengeToken: string,
  code: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<MfaResult> {
  if (await isThrottled(meta.ip, dbx)) return { ok: false, reason: "throttled" };
  const id = hashToken(challengeToken);
  // Un essai est réservé avant toute vérification, de façon atomique : des requêtes simultanées ne dépassent jamais le plafond.
  const [ch] = await dbx
    .update(schema.mfaChallenges)
    .set({ attempts: sql`${schema.mfaChallenges.attempts} + 1` })
    .where(
      and(
        eq(schema.mfaChallenges.id, id),
        gt(schema.mfaChallenges.expiresAt, new Date()),
        lt(schema.mfaChallenges.attempts, MFA_MAX_ATTEMPTS),
      ),
    )
    .returning();
  if (!ch) return { ok: false, reason: "expired" };
  const u = await loadUser(ch.userId, dbx).catch(logged("account", null));
  if (!u?.totpEnabledAt || !u.totpSecretEnc || !mfaAvailableFor(u.platformAdmin))
    return { ok: false, reason: "expired" };

  const trimmed = code.trim();
  let usedRecoveryCode = false;
  let accepted = false;
  if (/^\d{3}\s?\d{3}$/.test(trimmed)) {
    const step = verifyTotp(open(u.totpSecretEnc), trimmed, { lastStep: u.totpLastStep });
    if (step !== null) {
      // Mise à jour conditionnelle : deux requêtes simultanées ne peuvent pas consommer le même pas.
      const upd = await dbx
        .update(schema.users)
        .set({ totpLastStep: step })
        .where(
          and(
            eq(schema.users.id, u.id),
            u.totpLastStep === null ? isNull(schema.users.totpLastStep) : eq(schema.users.totpLastStep, u.totpLastStep),
          ),
        )
        .returning({ id: schema.users.id });
      accepted = upd.length === 1;
    }
  } else {
    const upd = await dbx
      .update(schema.recoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.recoveryCodes.userId, u.id),
          eq(schema.recoveryCodes.codeHash, hashToken(normalizeRecovery(trimmed))),
          isNull(schema.recoveryCodes.usedAt),
        ),
      )
      .returning({ id: schema.recoveryCodes.id });
    accepted = upd.length === 1;
    usedRecoveryCode = accepted;
  }

  if (!accepted) {
    const attempts = ch.attempts; // déjà compté par la réservation
    await recordFailure(meta.ip, "mfa", dbx);
    await writeAudit(dbx, {
      organizationId: null,
      userId: u.id,
      action: "auth.mfa_failed",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
    return attempts >= MFA_MAX_ATTEMPTS
      ? { ok: false, reason: "expired" }
      : { ok: false, reason: "invalid", attemptsLeft: MFA_MAX_ATTEMPTS - attempts };
  }
  await dbx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.id, id));
  if (usedRecoveryCode)
    await writeAudit(dbx, {
      organizationId: null,
      userId: u.id,
      action: "auth.recovery_code_used",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
  const s = await createSession(u.id, meta, dbx);
  return { ...s, usedRecoveryCode };
}

/** Ferme toutes les sessions du compte sauf la session courante. */
export async function revokeOtherSessions(userId: string, keepSessionId: string, meta: Meta, dbx: DB = defaultDb) {
  const del = await dbx
    .delete(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, keepSessionId)))
    .returning({ id: schema.sessions.id });
  await writeAudit(dbx, {
    organizationId: null,
    userId,
    action: "account.sessions_revoked",
    entityType: "user",
    entityId: userId,
    after: { count: del.length },
    ip: meta.ip,
  });
  return del.length;
}

/** Dernière version des nouveautés consultée par la personne (null : jamais). */
export async function seenRelease(userId: string, dbx: DB = defaultDb): Promise<string | null> {
  const [u] = await dbx.select({ v: schema.users.seenRelease }).from(schema.users).where(eq(schema.users.id, userId));
  return u?.v ?? null;
}

/** Note que la personne a vu les nouveautés de `version` (une seule écriture, et un seul journal, par version). */
export async function markReleaseSeen(
  ctx: { userId: string; organizationId: string },
  version: string,
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const rows = await dbx
    .update(schema.users)
    .set({ seenRelease: version })
    .where(
      and(eq(schema.users.id, ctx.userId), or(isNull(schema.users.seenRelease), ne(schema.users.seenRelease, version))),
    )
    .returning({ id: schema.users.id });
  if (!rows.length) return false;
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "user.release_seen",
    entityType: "user",
    entityId: ctx.userId,
    after: { version },
  });
  return true;
}

/**
 * Code à 6 chiffres redemandé au super-administrateur avant un geste grave de l'administration ALTAIR (audit admin AA-07,
 * v0.602) : supprimer ou suspendre un client, groupes d'établissements, inscriptions, boîte d'envoi. Code de l'application
 * d'authentification seulement (pas de code de secours), jamais deux fois le même pas (rejeu refusé), échecs comptés comme
 * à la connexion et inscrits au journal. Lève AccountError si le code est faux.
 */
export async function confirmAdminCode(
  userId: string,
  code: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
): Promise<void> {
  const trimmed = code.replace(/\s+/g, "");
  if (await isThrottled(meta.ip, dbx)) throw new AccountError("Trop d'essais : réessayez dans quelques minutes.");
  const u = await loadUser(userId, dbx).catch(logged("account", null));
  if (!u?.platformAdmin || !u.totpEnabledAt || !u.totpSecretEnc)
    throw new AccountError("Code de l'application d'authentification indisponible pour ce compte.");
  const step = /^\d{6}$/.test(trimmed)
    ? verifyTotp(open(u.totpSecretEnc), trimmed, { lastStep: u.totpLastStep })
    : null;
  const ok =
    step !== null &&
    (
      await dbx
        .update(schema.users)
        .set({ totpLastStep: step })
        .where(
          and(
            eq(schema.users.id, u.id),
            u.totpLastStep === null ? isNull(schema.users.totpLastStep) : eq(schema.users.totpLastStep, u.totpLastStep),
          ),
        )
        .returning({ id: schema.users.id })
    ).length === 1;
  if (ok) return;
  await recordFailure(meta.ip, "mfa", dbx);
  await writeAudit(dbx, {
    organizationId: null,
    userId: u.id,
    action: "auth.mfa_failed",
    entityType: "user",
    entityId: u.id,
    ip: meta.ip,
    after: { geste: "administration" },
  });
  throw new AccountError(
    "Code incorrect : rien n'a été fait. Tapez le code à 6 chiffres affiché maintenant dans votre application.",
  );
}
