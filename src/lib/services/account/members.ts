/**
 * Membres de l'organisation (administration) : inviter un responsable (gérant, comptable, chef…) avec son rôle et son périmètre,
 * changer son rôle ou ses établissements, renvoyer l'invitation, retirer l'accès.
 * Garde-fous : jamais sur soi-même ; le rôle Propriétaire ne se donne ni ne se retire ici ; un administrateur ne gère pas un autre administrateur.
 * Le lien d'invitation (7 jours, une seule utilisation) mène à /bienvenue, comme pour l'espace salarié.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { closeInvites } from "@/lib/services/account/close-invites";
import { eq, and, isNull, isNotNull, ne, sql, asc, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import {
  type AccessContext,
  type Role,
  ROLE_PERMISSIONS,
  hasPermission,
  memberSubject,
  assertPermission,
  effectivePermissions,
  type Permission,
} from "@/lib/auth/permissions";
import { MODULE_ROLES, moduleRolesOf, permissionsForModuleRoles } from "@/lib/auth/module-roles";
import { writeAudit } from "@/lib/services/core/audit";
import { tellAccessClosed } from "@/lib/services/team/depart-annonce";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { takeOverDevices } from "@/lib/services/account/tablets";
import {
  GRANTABLE_ROLES,
  withinOwnRights,
  withinCallerScope,
  memberSchema,
  MemberError,
  assertCanHandle,
  assertWithinOwnRights,
  grantedBy,
  checkScope,
  loadMember,
  assertAccessShown,
  moduleGrants,
  noticeAccess,
  opensAccess,
  noticeDirectionAccess,
  noticeDirectionLost,
} from "@/lib/services/account/members-commun";
import { normalizeCustom } from "@/lib/services/account/members-droits";

/** Rôles complets que cet appelant peut donner : l'administrateur reste au propriétaire, et jamais plus que ses propres droits. */
export const grantableRolesFor = (ctx: AccessContext): Role[] =>
  GRANTABLE_ROLES.filter((r) => (r !== "admin" || ctx.role === "owner") && withinOwnRights(ctx, ROLE_PERMISSIONS[r]));
/** Niveaux par module que cet appelant peut donner (les autres sont grisés : il n'a pas lui-même ces droits). */
export const grantableModuleLevelsFor = (ctx: AccessContext): Record<string, ("lecture" | "modification")[]> =>
  Object.fromEntries(
    MODULE_ROLES.map((d) => [
      d.code,
      (["lecture", "modification"] as const).filter((l) => withinOwnRights(ctx, l === "lecture" ? d.read : d.edit)),
    ]),
  );

/**
 * Personnes à qui demander un accès (UX-001) : prénom et nom des membres actifs qui gèrent les droits, sans e-mail ni rôle.
 * Ouvert à tout membre de l'organisation (c'est l'information affichée sur « Accès refusé »).
 */
export async function accessAdmins(ctx: AccessContext, dbx: DB = defaultDb): Promise<string[]> {
  const m = schema.memberships,
    u = schema.users;
  // Comptes actifs déjà connectés (pas une invitation jamais ouverte), propriétaire en premier.
  const rows = await dbx
    .select({ name: u.displayName, role: m.role, added: m.permissionsAdded, removed: m.permissionsRemoved })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(
      and(
        eq(m.organizationId, ctx.organizationId),
        isNull(u.disabledAt),
        isNotNull(u.lastLoginAt),
        ne(u.id, ctx.userId),
      ),
    )
    .orderBy(sql`${m.role} <> 'owner'`, asc(u.displayName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => (x.role === "owner" ? "0" : "1"),
        (x) => x.name,
      ),
    );
  return rows
    .filter((r) =>
      hasPermission(
        memberSubject({ role: r.role, permissionsAdded: r.added, permissionsRemoved: r.removed }),
        "members.manage",
      ),
    )
    .map((r) => r.name)
    .slice(0, 3);
}

/**
 * Membres limités à certains restaurants et qui ne voient pas celui-ci (C07-274). Zéro si l'on ne gère pas les accès. Les
 * salariés n'y sont pas comptés : ils ne voient que leur propre planning.
 */
export async function membresSansAcces(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "members.manage")) return 0;
  await requireEstablishment(ctx, establishmentId, dbx);
  const m = schema.memberships,
    l = schema.membershipEstablishments;
  const rows = await dbx
    .select({ id: m.id })
    .from(m)
    .innerJoin(schema.users, eq(schema.users.id, m.userId))
    .leftJoin(l, and(eq(l.membershipId, m.id), eq(l.establishmentId, establishmentId)))
    .where(
      and(
        eq(m.organizationId, ctx.organizationId),
        eq(m.allEstablishments, false),
        ne(m.role, "staff"),
        isNull(l.membershipId),
        isNull(schema.users.disabledAt),
      ),
    );
  return rows.length;
}

export async function listMembers(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  const m = schema.memberships,
    u = schema.users;
  const rows = await dbx
    .select({
      id: m.id,
      userId: u.id,
      name: u.displayName,
      email: u.email,
      role: m.role,
      permissionsAdded: m.permissionsAdded,
      permissionsRemoved: m.permissionsRemoved,
      all: m.allEstablishments,
      lastLoginAt: u.lastLoginAt,
      disabledAt: u.disabledAt,
      mfaAt: u.totpEnabledAt,
      createdBy: u.createdByOrganizationId,
      viaGroup: m.viaGroup,
    })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(eq(m.organizationId, ctx.organizationId))
    // Audit rôles RO-07 : le propriétaire en tête de liste, puis par nom.
    .orderBy(sql`${m.role} <> 'owner'`, asc(u.displayName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => (x.role === "owner" ? "0" : "1"),
        (x) => x.name,
      ),
    );
  const ids = rows.map((r) => r.id);
  const scopes = ids.length
    ? await dbx
        .select({
          membershipId: schema.membershipEstablishments.membershipId,
          id: schema.establishments.id,
          name: schema.establishments.name,
        })
        .from(schema.membershipEstablishments)
        .innerJoin(schema.establishments, eq(schema.establishments.id, schema.membershipEstablishments.establishmentId))
        .where(inArray(schema.membershipEstablishments.membershipId, ids))
    : [];
  const userIds = rows.map((r) => r.userId);
  const F = schema.employees;
  const fiches = userIds.length
    ? await dbx
        .select({ userId: F.userId, id: F.establishmentId, name: schema.establishments.name })
        .from(F)
        .innerJoin(schema.establishments, eq(schema.establishments.id, F.establishmentId))
        .where(and(eq(F.organizationId, ctx.organizationId), inArray(F.userId, userIds), isNull(F.archivedAt)))
    : [];
  /**
   * Restaurant de la fiche salarié quand l'accès ne le couvre pas : après une mutation, l'accès d'un responsable ne suit
   * pas, et cela n'était dit qu'une fois, à l'enregistrement (C07-295). Son nom reste tu à qui ne gère pas ce restaurant.
   */
  const ficheAilleurs = (userId: string, all: boolean, ests: { id: string }[]) => {
    const siennes = fiches.filter((f) => f.userId === userId);
    if (all || !siennes.length || siennes.some((f) => ests.some((e) => e.id === f.id))) return null;
    const vue = siennes.find((f) => ctx.establishmentIds === null || ctx.establishmentIds.includes(f.id));
    return vue?.name ?? "un autre restaurant";
  };
  // Invitation jamais ouverte, encore valable ou non : l'écran dit « expirée, à renvoyer » (C07-064).
  const invites = userIds.length
    ? await dbx
        .select({ userId: schema.accountInvites.userId, expiresAt: sql<Date>`max(${schema.accountInvites.expiresAt})` })
        .from(schema.accountInvites)
        .where(
          and(
            inArray(schema.accountInvites.userId, userIds),
            eq(schema.accountInvites.organizationId, ctx.organizationId),
            isNull(schema.accountInvites.usedAt),
          ),
        )
        .groupBy(schema.accountInvites.userId)
    : [];
  // Comptes qui ont aussi accès à une autre organisation : ni lien d'invitation ni lien de mot de passe depuis ici.
  const shared = userIds.length
    ? new Set(
        (
          await dbx
            .selectDistinct({ userId: m.userId })
            .from(m)
            .where(and(inArray(m.userId, userIds), ne(m.organizationId, ctx.organizationId)))
        ).map((r) => r.userId),
      )
    : new Set<string>();
  // `max()` rend un texte : remis en date pour l'écran.
  const inviteUntil = (userId: string) => {
    const at = invites.find((i) => i.userId === userId)?.expiresAt;
    return at ? new Date(at) : null;
  };
  return rows.map(({ createdBy, ...r }) => {
    const establishments = scopes.filter((s) => s.membershipId === r.id).map((s) => ({ id: s.id, name: s.name }));
    // Compte partagé créé ailleurs : sa dernière connexion et sa double authentification ne regardent pas cette organisation.
    const hidden = shared.has(r.userId) && createdBy !== ctx.organizationId && r.userId !== ctx.userId;
    return {
      ...r,
      role: r.role as Role,
      establishments,
      ficheAilleurs: ficheAilleurs(r.userId, r.all, establishments),
      lastLoginAt: hidden ? null : r.lastLoginAt,
      disabledAt: hidden ? null : r.disabledAt,
      mfaAt: hidden ? null : r.mfaAt,
      inviteUntil: inviteUntil(r.userId),
      self: r.userId === ctx.userId,
      mfa: !hidden && !!r.mfaAt,
      hidden,
      shared: shared.has(r.userId),
      /** Rôles par module (v0.251) : niveau de chaque module, sinon null. */
      moduleRoles: r.role === "module" ? moduleRolesOf(r) : null,
      editable:
        // Audit rôles RO-08 : l'accès d'un gérant de groupe est réglé par Admin ALTAIR (groupe d'établissements) ;
        // modifié ici, il serait remis tel quel à la prochaine mise à jour du groupe.
        !r.viaGroup &&
        r.userId !== ctx.userId &&
        r.role !== "owner" &&
        (r.role !== "admin" || ctx.role === "owner") &&
        withinOwnRights(
          ctx,
          effectivePermissions(r.role as Role, r.permissionsAdded ?? [], r.permissionsRemoved ?? []),
        ) &&
        withinCallerScope(
          ctx,
          r.all,
          establishments.map((e) => e.id),
        ),
      /** Seul le propriétaire ajoute ou retire des accès à une personne (jamais à un autre propriétaire ni à lui-même). */
      customizable: ctx.role === "owner" && !r.viaGroup && r.userId !== ctx.userId && r.role !== "owner",
    };
  });
}

/** Change le rôle et les restaurants d'un membre, puis ferme ses sessions. Faux si rien n'a changé. */
export async function updateMember(
  ctx: AccessContext,
  membershipId: string,
  input: z.input<typeof memberSchema>,
  dbx: DB = defaultDb,
  /** `accessFingerprint` de l'accès affiché. Absent (page chargée avant cette version) : pas de contrôle. */
  shown?: string,
): Promise<boolean> {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  const d = memberSchema.parse(input);
  assertCanHandle(ctx, d.role);
  assertWithinOwnRights(ctx, grantedBy(d));
  const ests = await checkScope(ctx, d, dbx);
  return dbx.transaction(async (tx) => {
    const before = await loadMember(ctx, membershipId, tx, true);
    const prev = await assertAccessShown(tx, before.m, shown);
    // Les accès personnalisés restent, ramenés au nouveau rôle (un ajout déjà compris dans le rôle disparaît).
    // Rôles par module : les droits sont exactement ceux des modules choisis ; en quittant ce rôle, ils ne suivent pas.
    // Mêmes modules (seul un restaurant change) : le réglage fin du propriétaire reste, il s'effaçait sans un mot (C12-270).
    const sameModules =
      d.role === "module" &&
      before.m.role === "module" &&
      moduleGrants(d).join() === permissionsForModuleRoles(moduleRolesOf(before.m)).join();
    const custom = sameModules
      ? { added: before.m.permissionsAdded as Permission[], removed: before.m.permissionsRemoved as Permission[] }
      : d.role === "module"
        ? { added: moduleGrants(d), removed: [] as Permission[] }
        : before.m.role === "module"
          ? { added: [] as Permission[], removed: [] as Permission[] }
          : normalizeCustom(d.role, before.m.permissionsAdded, before.m.permissionsRemoved);
    // Rien n'a changé : la personne n'est pas déconnectée pour rien (C07-018).
    const sameSet = (a: readonly string[] | null, b: readonly string[] | null) =>
      [...(a ?? [])].sort().join() === [...(b ?? [])].sort().join();
    if (
      d.role === before.m.role &&
      d.allEstablishments === before.m.allEstablishments &&
      sameSet(
        ests,
        prev.map((p) => p.id),
      ) &&
      sameSet(custom.added, before.m.permissionsAdded) &&
      sameSet(custom.removed, before.m.permissionsRemoved)
    )
      return false;
    await tx
      .update(schema.memberships)
      .set({
        role: d.role,
        allEstablishments: d.allEstablishments,
        permissionsAdded: custom.added,
        permissionsRemoved: custom.removed,
      })
      .where(eq(schema.memberships.id, membershipId));
    await tx
      .delete(schema.membershipEstablishments)
      .where(eq(schema.membershipEstablishments.membershipId, membershipId));
    if (ests.length)
      await tx
        .insert(schema.membershipEstablishments)
        .values(ests.map((id) => ({ membershipId, establishmentId: id })));
    // Les sessions ouvertes gardent l'ancien périmètre en cache : on les ferme pour appliquer les nouveaux droits.
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, before.m.userId), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.update",
      entityType: "membership",
      entityId: membershipId,
      before: {
        role: before.m.role,
        permissionsAdded: before.m.permissionsAdded,
        permissionsRemoved: before.m.permissionsRemoved,
        allEstablishments: before.m.allEstablishments,
        establishments: prev.map((p) => p.id),
      },
      after: {
        role: d.role,
        permissionsAdded: custom.added,
        permissionsRemoved: custom.removed,
        allEstablishments: d.allEstablishments,
        establishments: ests,
      },
    });
    await noticeAccess(tx, ctx, before.m.userId, "Vos accès ont changé", d.role as Role, ests);
    const opened = opensAccess(before.m.role, before.m.permissionsAdded, before.m.permissionsRemoved);
    const opens = opensAccess(d.role, custom.added, custom.removed);
    if (opens && !opened) await noticeDirectionAccess(tx, ctx, before.displayName);
    if (opened && !opens) await noticeDirectionLost(tx, ctx, before.displayName);
    return true;
  });
}

/** Retire l'accès à l'organisation : appartenance supprimée, liens d'invitation annulés, sessions fermées. Le compte et l'historique restent. */
export async function removeMember(
  ctx: AccessContext,
  membershipId: string,
  dbx: DB = defaultDb,
  /** Garder en service, à son propre nom, les tablettes ajoutées par ce membre (sinon elles s'arrêtent). */
  opts: { keepDevices?: boolean } = {},
) {
  // Audit rôles RO-05 : comme inviter ou modifier, supprimer un membre n'est pas un geste d'assistance de l'équipe ALTAIR.
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  await dbx.transaction(async (tx) => {
    const m = await loadMember(ctx, membershipId, tx, true);
    if (opts.keepDevices) await takeOverDevices(ctx, m.m.userId, tx);
    // Salarié avec des documents dans son espace : il apprend comment les garder.
    const files = await tx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, m.m.userId)));
    for (const f of files) await tellAccessClosed(tx, ctx.organizationId, { id: f.id, userId: m.m.userId }, true);
    await tx.delete(schema.memberships).where(eq(schema.memberships.id, membershipId));
    await closeInvites(tx, m.m.userId, ctx.organizationId);
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, m.m.userId), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.remove",
      entityType: "membership",
      entityId: membershipId,
      before: { userId: m.m.userId, role: m.m.role, email: m.email },
    });
    if (opensAccess(m.m.role, m.m.permissionsAdded, m.m.permissionsRemoved))
      await noticeDirectionLost(tx, ctx, m.displayName);
  });
}
