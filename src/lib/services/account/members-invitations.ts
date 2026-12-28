/** Invitations : nouvel accès, lien renvoyé, lien pour choisir un nouveau mot de passe. */
import { randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import { type AccessContext, ROLE_LABEL, type Role, assertPermission } from "@/lib/auth/permissions";
import { describeModuleRoles, moduleRolesOf } from "@/lib/auth/module-roles";
import { memberInvitationMail } from "@/lib/mail/messages";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { hashToken, insertUser } from "@/lib/services/core/auth";
import { teamMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { INVITE_DAYS } from "@/lib/services/team/employee-commun";
import {
  assertAttachable,
  hasMembershipOutside,
  createResetToken,
  RESET_ADMIN_HOURS,
} from "@/lib/services/account/password-reset";
import {
  inviteSchema,
  MemberError,
  assertCanHandle,
  assertWithinOwnRights,
  grantedBy,
  checkScope,
  moduleGrants,
  noticeAccess,
  opensAccess,
  noticeDirectionAccess,
  loadMember,
} from "@/lib/services/account/members-commun";

const FOREIGN_ACCOUNT =
  "Ce compte a aussi accès à une autre organisation : pour sa sécurité, la personne passe elle-même par « mot de passe oublié » sur la page de connexion.";

/** Pourquoi aucun lien n'a été créé : compte existant qui garde son mot de passe, ou compte partagé jamais activé (« mot de passe oublié »). */
export type NoLinkReason = "existing" | "shared_pending";
export type InviteResult =
  | { token: string; expiresAt: Date; emailed: boolean; reason: null }
  | { token: null; expiresAt: null; emailed: false; reason: NoLinkReason };

async function newInvite(tx: DB, ctx: AccessContext, user: { id: string; email: string; displayName: string }) {
  // Seuls les liens de cette organisation sont annulés : l'invitation d'une autre organisation reste valable.
  await tx
    .update(schema.accountInvites)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.accountInvites.userId, user.id),
        eq(schema.accountInvites.organizationId, ctx.organizationId),
        isNull(schema.accountInvites.usedAt),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await tx.insert(schema.accountInvites).values({
    organizationId: ctx.organizationId,
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: ctx.userId,
  });
  let emailed = false;
  const cfg = await teamMailConfig(ctx.organizationId, tx);
  if (cfg) {
    const [org] = await tx
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId));
    const [m] = await tx
      .select({
        role: schema.memberships.role,
        added: schema.memberships.permissionsAdded,
        removed: schema.memberships.permissionsRemoved,
      })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.organizationId, ctx.organizationId)));
    // Rôles par module : l'e-mail nomme les modules et le niveau (« HACCP · lecture, Achats · lecture et modification »).
    const roleText =
      m?.role === "module"
        ? describeModuleRoles(moduleRolesOf({ permissionsAdded: m.added, permissionsRemoved: m.removed }))
            .map((x) => x.label)
            .join(", ")
        : ROLE_LABEL[(m?.role ?? "viewer") as Role];
    emailed = await enqueueMail(
      tx,
      ctx.organizationId,
      {
        kind: "invitation",
        to: user.email,
        ...memberInvitationMail({
          name: user.displayName,
          organization: org?.name ?? "",
          role: roleText,
          link: `${cfg.appUrl}/bienvenue#jeton=${token}`,
          expiresAt,
          sender: cfg.senderName,
        }),
      },
      cfg,
    );
  }
  return { token, expiresAt, emailed };
}

/**
 * Invite un membre. Compte créé si l'e-mail est inconnu (mot de passe choisi via le lien). Un compte existant n'est ajouté que
 * s'il appartient à l'organisation (créé par elle, ou jamais utilisé) et n'a accès à aucune autre : sinon refus, car celle
 * qui l'a créé a pu choisir son mot de passe et la personne n'a rien accepté. Un compte déjà connecté garde son mot de passe (aucun lien).
 */
export async function inviteMember(
  ctx: AccessContext,
  input: z.input<typeof inviteSchema>,
  dbx: DB = defaultDb,
): Promise<InviteResult> {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  const d = inviteSchema.parse(input);
  assertCanHandle(ctx, d.role);
  assertWithinOwnRights(ctx, grantedBy(d));
  const ests = await checkScope(ctx, d, dbx);
  // Sans isolation : l'adresse peut être celle d'un compte d'une autre organisation, que ce restaurant ne voit pas
  // (C13-218) ; il faut le trouver pour le refuser clairement. Tout le reste est filtré sur ctx.organizationId.
  return withoutTenant(() => inviteUnscoped(ctx, d, ests, dbx));
}

function inviteUnscoped(ctx: AccessContext, d: z.output<typeof inviteSchema>, ests: string[], dbx: DB) {
  return dbx
    .transaction(async (tx) => {
      // Verrou sur le compte : deux organisations ne le reprennent pas en même temps.
      let [u] = await tx
        .select(userColumns)
        .from(schema.users)
        .where(sql`lower(${schema.users.email}) = ${d.email}`)
        .limit(1)
        .for("no key update");
      if (u) {
        const [m] = await tx
          .select({ id: schema.memberships.id })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.userId, u.id), eq(schema.memberships.organizationId, ctx.organizationId)));
        if (m) throw new MemberError("Cette personne est déjà membre : modifiez son rôle dans la liste.");
        if (u.disabledAt) throw new MemberError("Ce compte est désactivé.");
        // Compte d'une autre organisation : refusé. Compte jamais utilisé : l'organisation le reprend.
        if (await assertAttachable(tx, u, ctx.organizationId, (msg) => new MemberError(msg))) {
          await tx
            .update(schema.users)
            .set({ createdByOrganizationId: ctx.organizationId })
            .where(eq(schema.users.id, u.id));
        }
      }
      const created = !u;
      if (!u)
        u = await insertUser(tx, { email: d.email, displayName: d.name, createdByOrganizationId: ctx.organizationId });
      const user = u!;
      const [nm] = await tx
        .insert(schema.memberships)
        .values({
          userId: user.id,
          organizationId: ctx.organizationId,
          role: d.role,
          allEstablishments: d.allEstablishments,
          permissionsAdded: moduleGrants(d),
        })
        .returning({ id: schema.memberships.id });
      if (ests.length)
        await tx
          .insert(schema.membershipEstablishments)
          .values(ests.map((id) => ({ membershipId: nm!.id, establishmentId: id })));
      const invite: InviteResult =
        created || !user.lastLoginAt
          ? { ...(await newInvite(tx, ctx, user)), reason: null }
          : { token: null, expiresAt: null, emailed: false, reason: "existing" };
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "member.invite",
        entityType: "membership",
        entityId: nm!.id,
        after: {
          userId: user.id,
          role: d.role,
          ...(d.role === "module" ? { permissions: moduleGrants(d) } : {}),
          allEstablishments: d.allEstablishments,
          establishments: ests,
          created,
          invite: !!invite.token,
          emailed: invite.emailed,
          reason: invite.reason,
        },
      });
      // Compte déjà utilisé : aucun lien ne part, la personne ne savait pas qu'elle venait d'être ajoutée.
      if (invite.reason === "existing")
        await noticeAccess(
          tx,
          ctx,
          user.id,
          "Un accès vous est ouvert",
          d.role as Role,
          ests,
          " Connectez-vous avec votre mot de passe habituel.",
        );
      if (opensAccess(d.role, moduleGrants(d), [])) await noticeDirectionAccess(tx, ctx, user.displayName);
      return invite;
    })
    .catch((e: unknown) => {
      // Deux responsables invitent la même personne au même instant : le second l'apprend, rien n'est créé en double.
      if (((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code === "23505")
        throw new MemberError("Cette personne vient d'être ajoutée : rechargez la page.");
      throw e;
    });
}

/** Nouveau lien pour un membre qui ne s'est encore jamais connecté (l'ancien reste bon jusqu'à sa date de fin, v0.530). */
export async function resendInvite(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  return dbx.transaction(async (tx) => {
    // Accès verrouillé : retiré ou transmis au même instant, aucun lien ne part (C13-130).
    const m = await loadMember(ctx, membershipId, tx, true);
    if (m.lastLoginAt)
      throw new MemberError(
        "Cette personne s'est déjà connectée : elle utilise son mot de passe (« mot de passe oublié » sinon).",
      );
    if (await hasMembershipOutside(tx, m.m.userId, ctx.organizationId)) throw new MemberError(FOREIGN_ACCOUNT);
    const r = await newInvite(tx, ctx, { id: m.m.userId, email: m.email, displayName: m.displayName });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.reinvite",
      entityType: "membership",
      entityId: membershipId,
      after: { emailed: r.emailed },
    });
    return r;
  });
}

/**
 * Lien de nouveau mot de passe (24 h, une utilisation) pour un membre qui a oublié le sien : à lui transmettre directement.
 * Refusé pour un compte qui a aussi accès à une autre organisation (sinon un administrateur prendrait la main sur un compte qu'il ne gère pas).
 */
export async function memberResetLink(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  return dbx.transaction(async (tx) => {
    // Accès verrouillé : retiré ou devenu propriétaire au même instant, aucun lien n'est donné (C13-130).
    const m = await loadMember(ctx, membershipId, tx, true);
    // Compte partagé d'abord : lui conseiller un lien d'invitation serait faux (resendInvite le refuse aussi).
    if (await hasMembershipOutside(tx, m.m.userId, ctx.organizationId)) throw new MemberError(FOREIGN_ACCOUNT);
    if (!m.lastLoginAt)
      throw new MemberError(
        "Cette personne ne s'est jamais connectée : envoyez-lui plutôt un nouveau lien d'invitation.",
      );
    const r = await createResetToken(tx, ctx.organizationId, m.m.userId, ctx.userId, RESET_ADMIN_HOURS * 3_600_000);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.reset_link",
      entityType: "membership",
      entityId: membershipId,
    });
    return r;
  });
}
