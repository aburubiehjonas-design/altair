/**
 * Membres de l'organisation (administration) : inviter un responsable (gérant, comptable, chef…) avec son rôle et son périmètre,
 * changer son rôle ou ses établissements, renvoyer l'invitation, retirer l'accès.
 * Garde-fous : jamais sur soi-même ; le rôle Propriétaire ne se donne ni ne se retire ici ; un administrateur ne gère pas un autre administrateur.
 * Le lien d'invitation (7 jours, une seule utilisation) mène à /bienvenue, comme pour l'espace salarié.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { MFA_REQUIRED_ROLES, ROLE_LABEL, assertPermission, type AccessContext, type Role } from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { memberInvitationMail } from "@/lib/mail/messages";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { hashPassword, hashToken } from "./auth";
import { activeMailConfig, enqueueMail } from "./mail";
import { INVITE_DAYS } from "./employee-space";
import { RESET_ADMIN_HOURS, createResetToken } from "./password-reset";

export class MemberError extends Error {}

/** Rôles qu'on peut donner depuis l'administration (le Propriétaire reste celui qui a créé l'organisation). */
export const GRANTABLE_ROLES = ["admin", "director", "manager", "accountant", "chef", "viewer", "staff", "cuisine"] as const satisfies readonly Role[];
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

export const memberSchema = z.object({
  role: z.enum(GRANTABLE_ROLES, { message: "Rôle invalide" }),
  allEstablishments: z.boolean(),
  establishmentIds: z.array(z.string()).default([]),
}).refine((d) => d.allEstablishments || d.establishmentIds.length > 0, { message: "Choisissez au moins un établissement", path: ["establishmentIds"] });

export const inviteSchema = z.object({
  name: z.string().trim().min(2, "Nom obligatoire").max(120),
  email: z.string().trim().toLowerCase().email("E-mail invalide").max(200),
}).and(memberSchema);

/** Un administrateur ne peut ni nommer ni modifier un autre administrateur : seul le propriétaire le peut. */
function assertCanHandle(ctx: AccessContext, role: Role) {
  if (role === "owner") throw new MemberError("Le propriétaire ne se modifie pas ici.");
  if (role === "admin" && ctx.role !== "owner") throw new MemberError("Seul le propriétaire peut gérer un administrateur.");
}

async function checkScope(ctx: AccessContext, d: z.infer<typeof memberSchema>, dbx: DB) {
  const ids = d.allEstablishments ? [] : [...new Set(d.establishmentIds)];
  for (const id of ids) { if (!isUuid(id)) throw new MemberError("Établissement invalide."); await requireEstablishment(ctx, id, dbx); }
  return ids;
}

export async function listMembers(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const m = schema.memberships, u = schema.users;
  const rows = await dbx.select({ id: m.id, userId: u.id, name: u.displayName, email: u.email, role: m.role, all: m.allEstablishments, lastLoginAt: u.lastLoginAt, disabledAt: u.disabledAt, mfaAt: u.totpEnabledAt })
    .from(m).innerJoin(u, eq(u.id, m.userId)).where(eq(m.organizationId, ctx.organizationId)).orderBy(asc(u.displayName));
  const ids = rows.map((r) => r.id);
  const scopes = ids.length ? await dbx.select({ membershipId: schema.membershipEstablishments.membershipId, id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.membershipEstablishments).innerJoin(schema.establishments, eq(schema.establishments.id, schema.membershipEstablishments.establishmentId))
    .where(inArray(schema.membershipEstablishments.membershipId, ids)) : [];
  const userIds = rows.map((r) => r.userId);
  const invites = userIds.length ? await dbx.select({ userId: schema.accountInvites.userId, expiresAt: sql<Date>`max(${schema.accountInvites.expiresAt})` }).from(schema.accountInvites)
    .where(and(inArray(schema.accountInvites.userId, userIds), eq(schema.accountInvites.organizationId, ctx.organizationId), isNull(schema.accountInvites.usedAt), sql`${schema.accountInvites.expiresAt} > now()`))
    .groupBy(schema.accountInvites.userId) : [];
  return rows.map((r) => ({
    ...r, role: r.role as Role, establishments: scopes.filter((s) => s.membershipId === r.id).map((s) => ({ id: s.id, name: s.name })),
    pendingInviteUntil: invites.find((i) => i.userId === r.userId)?.expiresAt ?? null, self: r.userId === ctx.userId, mfa: !!r.mfaAt,
    editable: r.userId !== ctx.userId && r.role !== "owner" && (r.role !== "admin" || ctx.role === "owner"),
  }));
}

async function newInvite(tx: DB, ctx: AccessContext, user: { id: string; email: string; displayName: string }) {
  await tx.update(schema.accountInvites).set({ usedAt: new Date() }).where(and(eq(schema.accountInvites.userId, user.id), isNull(schema.accountInvites.usedAt)));
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await tx.insert(schema.accountInvites).values({ organizationId: ctx.organizationId, userId: user.id, tokenHash: hashToken(token), expiresAt, createdBy: ctx.userId });
  let emailed = false;
  const cfg = await activeMailConfig(ctx.organizationId, tx);
  if (cfg) {
    const [org] = await tx.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
    const [m] = await tx.select({ role: schema.memberships.role }).from(schema.memberships).where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.organizationId, ctx.organizationId)));
    emailed = await enqueueMail(tx, ctx.organizationId, { kind: "invitation", to: user.email, ...memberInvitationMail({ name: user.displayName, organization: org?.name ?? "", role: ROLE_LABEL[(m?.role ?? "viewer") as Role], link: `${cfg.appUrl}/bienvenue#jeton=${token}`, expiresAt, sender: cfg.senderName }) }, cfg);
  }
  return { token, expiresAt, emailed };
}

/**
 * Invite un membre. Compte créé si l'e-mail est inconnu (mot de passe choisi via le lien) ; un compte existant qui s'est déjà
 * connecté est simplement ajouté à l'organisation et garde son mot de passe (aucun lien : impossible de prendre la main sur son compte).
 */
export async function inviteMember(ctx: AccessContext, input: z.input<typeof inviteSchema>, dbx: DB = defaultDb): Promise<{ token: string | null; expiresAt: Date | null; emailed: boolean }> {
  assertPermission(ctx, "members.manage");
  const d = inviteSchema.parse(input);
  assertCanHandle(ctx, d.role);
  const ests = await checkScope(ctx, d, dbx);
  return dbx.transaction(async (tx) => {
    let [u] = await tx.select().from(schema.users).where(sql`lower(${schema.users.email}) = ${d.email}`).limit(1);
    if (u) {
      const [m] = await tx.select({ id: schema.memberships.id }).from(schema.memberships).where(and(eq(schema.memberships.userId, u.id), eq(schema.memberships.organizationId, ctx.organizationId)));
      if (m) throw new MemberError("Cette personne est déjà membre : modifiez son rôle dans la liste.");
      if (u.disabledAt) throw new MemberError("Ce compte est désactivé.");
    }
    const created = !u;
    if (!u) [u] = await tx.insert(schema.users).values({ email: d.email, displayName: d.name, passwordHash: await hashPassword(randomBytes(32).toString("base64url")) }).returning();
    const user = u!;
    const [nm] = await tx.insert(schema.memberships).values({ userId: user.id, organizationId: ctx.organizationId, role: d.role, allEstablishments: d.allEstablishments }).returning({ id: schema.memberships.id });
    if (ests.length) await tx.insert(schema.membershipEstablishments).values(ests.map((id) => ({ membershipId: nm!.id, establishmentId: id })));
    const invite = created || !user.lastLoginAt ? await newInvite(tx as unknown as DB, ctx, user) : { token: null, expiresAt: null, emailed: false };
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "member.invite", entityType: "membership", entityId: nm!.id,
      after: { userId: user.id, role: d.role, allEstablishments: d.allEstablishments, establishments: ests, created, invite: !!invite.token, emailed: invite.emailed } });
    return invite;
  });
}

async function loadMember(ctx: AccessContext, membershipId: string, dbx: DB) {
  if (!isUuid(membershipId)) throw new MemberError("Membre introuvable.");
  const [m] = await dbx.select({ m: schema.memberships, lastLoginAt: schema.users.lastLoginAt, email: schema.users.email, displayName: schema.users.displayName })
    .from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.organizationId, ctx.organizationId)));
  if (!m) throw new MemberError("Membre introuvable.");
  if (m.m.userId === ctx.userId) throw new MemberError("Vous ne pouvez pas modifier votre propre accès.");
  assertCanHandle(ctx, m.m.role as Role);
  return m;
}

export async function updateMember(ctx: AccessContext, membershipId: string, input: z.input<typeof memberSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const before = await loadMember(ctx, membershipId, dbx);
  const d = memberSchema.parse(input);
  assertCanHandle(ctx, d.role);
  const ests = await checkScope(ctx, d, dbx);
  await dbx.transaction(async (tx) => {
    const prev = await tx.select({ id: schema.membershipEstablishments.establishmentId }).from(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, membershipId));
    await tx.update(schema.memberships).set({ role: d.role, allEstablishments: d.allEstablishments }).where(eq(schema.memberships.id, membershipId));
    await tx.delete(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, membershipId));
    if (ests.length) await tx.insert(schema.membershipEstablishments).values(ests.map((id) => ({ membershipId, establishmentId: id })));
    // Les sessions ouvertes gardent l'ancien périmètre en cache : on les ferme pour appliquer les nouveaux droits.
    await tx.delete(schema.sessions).where(and(eq(schema.sessions.userId, before.m.userId), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "member.update", entityType: "membership", entityId: membershipId,
      before: { role: before.m.role, allEstablishments: before.m.allEstablishments, establishments: prev.map((p) => p.id) }, after: { role: d.role, allEstablishments: d.allEstablishments, establishments: ests } });
  });
}

/** Nouveau lien pour un membre qui ne s'est encore jamais connecté (l'ancien lien cesse de fonctionner). */
export async function resendInvite(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const m = await loadMember(ctx, membershipId, dbx);
  if (m.lastLoginAt) throw new MemberError("Cette personne s'est déjà connectée : elle utilise son mot de passe (« mot de passe oublié » sinon).");
  return dbx.transaction(async (tx) => {
    const r = await newInvite(tx as unknown as DB, ctx, { id: m.m.userId, email: m.email, displayName: m.displayName });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "member.reinvite", entityType: "membership", entityId: membershipId, after: { emailed: r.emailed } });
    return r;
  });
}

/** Lien de nouveau mot de passe (24 h, une utilisation) pour un membre qui a oublié le sien : à lui transmettre directement. */
export async function memberResetLink(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const m = await loadMember(ctx, membershipId, dbx);
  if (!m.lastLoginAt) throw new MemberError("Cette personne ne s'est jamais connectée : envoyez-lui plutôt un nouveau lien d'invitation.");
  return dbx.transaction(async (tx) => {
    const r = await createResetToken(tx as unknown as DB, ctx.organizationId, m.m.userId, ctx.userId, RESET_ADMIN_HOURS * 3_600_000);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "member.reset_link", entityType: "membership", entityId: membershipId });
    return r;
  });
}

/** Retire l'accès à l'organisation : appartenance supprimée, liens d'invitation annulés, sessions fermées. Le compte et l'historique restent. */
export async function removeMember(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const m = await loadMember(ctx, membershipId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.memberships).where(eq(schema.memberships.id, membershipId));
    await tx.update(schema.accountInvites).set({ usedAt: new Date() }).where(and(eq(schema.accountInvites.userId, m.m.userId), eq(schema.accountInvites.organizationId, ctx.organizationId), isNull(schema.accountInvites.usedAt)));
    await tx.delete(schema.sessions).where(and(eq(schema.sessions.userId, m.m.userId), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "member.remove", entityType: "membership", entityId: membershipId, before: { userId: m.m.userId, role: m.m.role, email: m.email } });
  });
}



/* ───────────── Double authentification imposée à la direction ───────────── */

export async function getMfaPolicy(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const [o] = await dbx.select({ requireMfa: schema.organizations.requireMfa, isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  return { requireMfa: o?.requireMfa ?? false, isDemo: o?.isDemo ?? false, roles: MFA_REQUIRED_ROLES };
}

/**
 * Impose (ou non) la double authentification aux rôles de direction. Pour l'imposer, il faut l'avoir soi-même activée
 * et que le serveur puisse chiffrer les secrets ; les comptes concernés sans double authentification ne voient plus que leur profil.
 */
export async function setRequireMfa(ctx: AccessContext, requireMfa: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  if (requireMfa) {
    if (!encryptionAvailable()) throw new MemberError("La double authentification n'est pas disponible sur ce serveur (clé de chiffrement absente).");
    const [me] = await dbx.select({ at: schema.users.totpEnabledAt }).from(schema.users).where(eq(schema.users.id, ctx.userId));
    if (!me?.at) throw new MemberError("Activez d'abord la double authentification sur votre propre compte (Mon profil).");
  }
  await dbx.transaction(async (tx) => {
    await tx.update(schema.organizations).set({ requireMfa }).where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "org.require_mfa", entityType: "organization", entityId: ctx.organizationId, after: { requireMfa } });
  });
}
