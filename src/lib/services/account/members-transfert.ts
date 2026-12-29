/** Transfert de la propriété d'une organisation à un autre membre. */
import { eq, inArray, and, sql, isNull } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, MFA_REQUIRED_ROLES } from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { debitStaysNote } from "@/lib/services/billing/accounts";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { uneLigne } from "@/lib/platform/texte";
import { type Tx, MemberError, isUuid } from "@/lib/services/account/members-commun";

type Place = { id: string; userId: string };

/** `next` devient propriétaire de tout le restaurant, les anciens propriétaires administrateurs ; leurs sessions ici se ferment. */
async function passOwnership(tx: Tx, organizationId: string, next: Place, previous: readonly Place[]) {
  const M = schema.memberships,
    full = { allEstablishments: true, permissionsAdded: [], permissionsRemoved: [] };
  // Gérant d'un groupe devenu propriétaire : l'accès est le sien (C14-269). Resté « venu du groupe », il était effacé avec le
  // groupe, le restaurant n'avait plus de propriétaire, et aucun e-mail d'abonnement ne lui parvenait.
  await tx
    .update(M)
    .set({ role: "owner", ...full, viaGroup: false })
    .where(eq(M.id, next.id));
  await tx.delete(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, next.id));
  if (previous.length)
    await tx
      .update(M)
      .set({ role: "admin", ...full })
      .where(
        inArray(
          M.id,
          previous.map((p) => p.id),
        ),
      );
  await tx
    .delete(schema.sessions)
    .where(
      and(
        inArray(schema.sessions.userId, [next.userId, ...previous.map((p) => p.userId)]),
        eq(schema.sessions.organizationId, organizationId),
      ),
    );
}

/**
 * Propriétaire changé par l'administration ALTAIR (C14-264) : restaurant vendu, propriétaire parti ou injoignable. Lui seul
 * pouvait transférer la direction, et une assistance ne le peut pas. La personne choisie est déjà membre et s'est déjà
 * connectée ; motif obligatoire ; ancien et nouveau propriétaires prévenus.
 */
export async function transferOwnershipByAltair(
  adminUserId: string,
  input: { organizationId: string; userId: string; reason: string },
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ name: string }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const reason = uneLigne(input.reason).slice(0, 200);
  if (reason.length < 5) throw new MemberError("Dites qui l'a demandé et comment (5 caractères au moins).");
  if (!isUuid(input.organizationId) || !isUuid(input.userId))
    throw new MemberError("Membre introuvable.", { code: "introuvable" });
  const M = schema.memberships,
    U = schema.users,
    O = schema.organizations;
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const members = await tx
        .select({
          id: M.id,
          userId: M.userId,
          role: M.role,
          name: U.displayName,
          ready: sql<boolean>`${U.disabledAt} IS NULL AND ${U.lastLoginAt} IS NOT NULL`,
          platformAdmin: U.platformAdmin,
        })
        .from(M)
        .innerJoin(U, eq(U.id, M.userId))
        .innerJoin(O, eq(O.id, M.organizationId))
        .where(and(eq(M.organizationId, input.organizationId), isNull(O.deletedAt), eq(O.isTest, false)))
        .orderBy(M.id)
        .for("no key update", { of: M });
      const next = members.find((m) => m.userId === input.userId);
      if (!next) throw new MemberError("Membre introuvable.", { code: "introuvable" });
      if (members.some((m) => m.platformAdmin))
        throw new MemberError("Le compte d'un administrateur ALTAIR ne se change pas d'ici.");
      if (next.role === "owner") throw new MemberError("Cette personne est déjà propriétaire.");
      if (!next.ready) throw new MemberError("Cette personne doit s'être connectée au moins une fois.");
      const previous = members.filter((m) => m.role === "owner");
      await passOwnership(tx, input.organizationId, next, previous);
      await writeAudit(tx, {
        organizationId: input.organizationId,
        userId: adminUserId,
        action: "platform.client_owner",
        entityType: "membership",
        entityId: next.id,
        reason,
        before: { owner: previous.map((p) => p.userId), role: next.role },
        after: { owner: next.userId, previousOwnerRole: "admin" },
        ip: meta.ip,
      });
      await noticeOwners(
        tx,
        input.organizationId,
        {
          kind: "direction_transferee",
          title: `Direction transférée à ${next.name}`,
          body: `L'équipe ALTAIR l'a fait à la demande de votre restaurant. Le nouveau propriétaire a tous les droits, l'ancien devient administrateur : retirez-le dans Réglages › Équipe et accès s'il quitte le restaurant. Si ce n'était pas voulu, prévenez tout de suite l'équipe ALTAIR.${await debitStaysNote(tx, input.organizationId)}`,
          href: "/administration/membres",
        },
        previous.map((p) => p.userId),
      );
      return { name: next.name };
    }),
  );
}

/**
 * Transférer la direction (UX-002, v0.413) : en un clic, un membre déjà connecté devient propriétaire (tous les établissements,
 * accès personnalisés retirés) et l'ancien propriétaire devient administrateur. Seul le propriétaire avec accès complet le fait.
 * Les sessions des deux comptes dans cette organisation sont fermées : les nouveaux droits s'appliquent à la reconnexion.
 */
export async function transferOwnership(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner" || ctx.establishmentIds !== null)
    throw new MemberError("Seul le propriétaire transfère la direction.");
  if (!isUuid(membershipId)) throw new MemberError("Membre introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    // Les membres se verrouillent dans le même ordre que chez l'administration ALTAIR : deux transferts au même instant se
    // bloquaient l'un l'autre, et l'un finissait en « Erreur technique » (C14-272).
    await tx
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, ctx.organizationId))
      .orderBy(schema.memberships.id)
      .for("no key update");
    const [t] = await tx
      .select({
        m: schema.memberships,
        lastLoginAt: schema.users.lastLoginAt,
        disabledAt: schema.users.disabledAt,
        name: schema.users.displayName,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!t) throw new MemberError("Membre introuvable.", { code: "introuvable" });
    if (t.m.userId === ctx.userId) throw new MemberError("Vous êtes déjà le propriétaire.");
    if (t.disabledAt || !t.lastLoginAt)
      throw new MemberError("Cette personne doit s'être connectée au moins une fois.");
    const [me] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, ctx.userId), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!me || me.role !== "owner") throw new MemberError("Seul le propriétaire transfère la direction.");
    await passOwnership(tx, ctx.organizationId, t.m, [me]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.transfer_ownership",
      entityType: "membership",
      entityId: t.m.id,
      before: { owner: ctx.userId, role: t.m.role },
      after: { owner: t.m.userId, previousOwnerRole: "admin" },
    });
    await noticeOwners(
      tx,
      ctx.organizationId,
      {
        kind: "direction_transferee",
        title: `Direction transférée à ${t.name}`,
        body: `Le nouveau propriétaire a tous les droits, l'ancien devient administrateur : retirez-le dans Réglages › Équipe et accès s'il quitte le restaurant. Si ce n'était pas voulu, prévenez tout de suite l'équipe ALTAIR.${await debitStaysNote(tx, ctx.organizationId)}`,
        href: "/administration/membres",
      },
      [ctx.userId],
    );
    return { name: t.name };
  });
}

/* ───────────── Double authentification imposée à la direction ───────────── */

export async function getMfaPolicy(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const [o] = await dbx
    .select({ requireMfa: schema.organizations.requireMfa, isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  // Organisation réelle : toujours obligatoire pour la direction, quel que soit l'ancien réglage.
  return { requireMfa: o ? !o.isDemo || o.requireMfa : false, isDemo: o?.isDemo ?? false, roles: MFA_REQUIRED_ROLES };
}

/**
 * Impose (ou non) la double authentification aux rôles de direction. Pour l'imposer, il faut l'avoir soi-même activée
 * et que le serveur puisse chiffrer les secrets ; les comptes concernés sans double authentification ne voient plus que leur profil.
 */
export async function setRequireMfa(ctx: AccessContext, requireMfa: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  if (!requireMfa) {
    const [o] = await dbx
      .select({ isDemo: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId));
    if (!o?.isDemo)
      throw new MemberError(
        "La double authentification est obligatoire pour la direction : elle ne peut pas être retirée.",
      );
  }
  if (requireMfa) {
    if (!encryptionAvailable())
      throw new MemberError(
        "La double authentification n'est pas disponible sur ce serveur (clé de chiffrement absente).",
      );
    const [me] = await dbx
      .select({ at: schema.users.totpEnabledAt })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.userId));
    if (!me?.at)
      throw new MemberError("Activez d'abord la double authentification sur votre propre compte (Mon compte).");
  }
  await dbx.transaction(async (tx) => {
    await tx.update(schema.organizations).set({ requireMfa }).where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "org.require_mfa",
      entityType: "organization",
      entityId: ctx.organizationId,
      after: { requireMfa },
    });
  });
}
