/**
 * Mot de passe oublié.
 * - Demande publique par e-mail : réponse identique que le compte existe ou non (pas d'énumération), limitation par adresse IP
 *   et 3 demandes par heure et par compte ; lien valable 1 heure, envoyé par la boîte Gmail d'une organisation dont la personne est membre.
 * - Lien donné par l'administrateur depuis Administration › Membres (valable 24 heures), quand l'e-mail n'est pas configuré.
 * Le nouveau mot de passe ferme toutes les sessions ; on se reconnecte ensuite (double authentification comprise). Aucune connexion automatique.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { passwordResetMail } from "@/lib/mail/messages";
import { writeAudit } from "./audit";
import { hashPassword, hashToken, isThrottled, recordFailure, validatePasswordPolicy } from "./auth";
import { activeMailConfig, enqueueMail } from "./mail";

export class ResetError extends Error {}
export const RESET_EMAIL_MINUTES = 60;
export const RESET_ADMIN_HOURS = 24;
export const RESET_MAX_PER_HOUR = 3;
type Meta = { ip: string | null; userAgent: string | null };

/**
 * Les comptes sont communs à toutes les organisations : un lien qui fixe le mot de passe (invitation, lien donné par un
 * administrateur) n'est jamais remis par une organisation pour un compte qui a accès à une autre organisation.
 */
export async function hasMembershipOutside(dbx: DB, userId: string, organizationId: string) {
  const [r] = await dbx.select({ id: schema.memberships.id }).from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), ne(schema.memberships.organizationId, organizationId))).limit(1);
  return !!r;
}

/**
 * Crée un jeton « reset ». Les autres liens « reset » du compte cessent de fonctionner, ainsi que les invitations de cette
 * organisation ; les invitations d'une autre organisation ne sont pas touchées.
 */
export async function createResetToken(tx: DB, organizationId: string, userId: string, createdBy: string, ttlMs: number) {
  await tx.update(schema.accountInvites).set({ usedAt: new Date() }).where(and(eq(schema.accountInvites.userId, userId), isNull(schema.accountInvites.usedAt),
    or(eq(schema.accountInvites.purpose, "reset"), eq(schema.accountInvites.organizationId, organizationId))));
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlMs);
  await tx.insert(schema.accountInvites).values({ organizationId, userId, tokenHash: hashToken(token), expiresAt, createdBy, purpose: "reset" });
  return { token, expiresAt };
}

/**
 * Demande publique. Renvoie toujours « ok » : l'appelant affiche le même message dans tous les cas.
 * `sent` sert seulement aux tests et au journal (jamais montré à l'utilisateur).
 */
export async function requestPasswordReset(email: string, meta: Meta, dbx: DB = defaultDb): Promise<{ ok: true; sent: boolean; organizationId?: string }> {
  if (await isThrottled(meta.ip, dbx)) return { ok: true, sent: false };
  const normalized = email.trim().toLowerCase().slice(0, 200);
  const [user] = normalized ? await dbx.select().from(schema.users).where(sql`lower(${schema.users.email}) = ${normalized}`).limit(1) : [];
  // Compte inconnu : compté comme un échec pour la limitation par IP (empêche de tester des adresses en masse).
  if (!user || user.disabledAt) { await recordFailure(meta.ip, "login", dbx); return { ok: true, sent: false }; }
  const [recent] = await dbx.select({ n: sql<number>`count(*)::int` }).from(schema.accountInvites)
    .where(and(eq(schema.accountInvites.userId, user.id), eq(schema.accountInvites.purpose, "reset"), gt(schema.accountInvites.createdAt, new Date(Date.now() - 3_600_000))));
  if ((recent?.n ?? 0) >= RESET_MAX_PER_HOUR) return { ok: true, sent: false };
  const orgs = await dbx.select({ organizationId: schema.memberships.organizationId }).from(schema.memberships).where(eq(schema.memberships.userId, user.id)).orderBy(asc(schema.memberships.createdAt));
  for (const { organizationId } of orgs) {
    const cfg = await activeMailConfig(organizationId, dbx);
    if (!cfg) continue;
    const sent = await dbx.transaction(async (tx) => {
      const { token, expiresAt } = await createResetToken(tx as unknown as DB, organizationId, user.id, user.id, RESET_EMAIL_MINUTES * 60_000);
      const ok = await enqueueMail(tx, organizationId, { kind: "invitation", to: user.email, ...passwordResetMail({ name: user.displayName, link: `${cfg.appUrl}/reinitialiser#jeton=${token}`, expiresAt, sender: cfg.senderName }) }, cfg);
      await writeAudit(tx, { organizationId, userId: user.id, action: "auth.reset_request", entityType: "user", entityId: user.id, ip: meta.ip, after: { emailed: ok } });
      return ok;
    });
    return { ok: true, sent, organizationId };
  }
  return { ok: true, sent: false };
}

async function loadReset(token: string, dbx: DB) {
  if (!token || token.length > 256) return null;
  const [r] = await dbx.select({ inv: schema.accountInvites, user: schema.users }).from(schema.accountInvites).innerJoin(schema.users, eq(schema.users.id, schema.accountInvites.userId))
    .where(eq(schema.accountInvites.tokenHash, hashToken(token))).limit(1);
  if (!r || r.inv.purpose !== "reset" || r.inv.usedAt || r.inv.expiresAt < new Date() || r.user.disabledAt) return null;
  // Lien remis par un administrateur : refusé si le compte a rejoint une autre organisation depuis (il passe par « mot de passe oublié »).
  if (r.inv.createdBy !== r.user.id && await hasMembershipOutside(dbx, r.user.id, r.inv.organizationId)) return null;
  return r;
}

export async function resetInfo(token: string, dbx: DB = defaultDb) {
  const r = await loadReset(token, dbx);
  return r ? { name: r.user.displayName, email: r.user.email } : null;
}

export async function completePasswordReset(token: string, password: string, meta: Meta, dbx: DB = defaultDb) {
  const policy = validatePasswordPolicy(password);
  if (policy) throw new ResetError(policy);
  const r = await loadReset(token, dbx);
  if (!r) throw new ResetError("Ce lien n'est plus valable. Refaites une demande de nouveau mot de passe.");
  const passwordHash = await hashPassword(password);
  await dbx.transaction(async (tx) => {
    const [used] = await tx.update(schema.accountInvites).set({ usedAt: new Date() }).where(and(eq(schema.accountInvites.id, r.inv.id), isNull(schema.accountInvites.usedAt))).returning({ id: schema.accountInvites.id });
    if (!used) throw new ResetError("Ce lien a déjà été utilisé.");
    await tx.update(schema.accountInvites).set({ usedAt: new Date() }).where(and(eq(schema.accountInvites.userId, r.user.id), isNull(schema.accountInvites.usedAt)));
    await tx.update(schema.users).set({ passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null }).where(eq(schema.users.id, r.user.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, r.user.id));
    await writeAudit(tx, { organizationId: r.inv.organizationId, userId: r.user.id, action: "auth.password_reset", entityType: "user", entityId: r.user.id, ip: meta.ip });
  });
}
