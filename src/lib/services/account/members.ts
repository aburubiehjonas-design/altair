/**
 * Membres de l'organisation (administration) : inviter un responsable (gérant, comptable, chef…) avec son rôle et son périmètre,
 * changer son rôle ou ses établissements, renvoyer l'invitation, retirer l'accès.
 * Garde-fous : jamais sur soi-même ; le rôle Propriétaire ne se donne ni ne se retire ici ; un administrateur ne gère pas un autre administrateur.
 * Le lien d'invitation (7 jours, une seule utilisation) mène à /bienvenue, comme pour l'espace salarié.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { ADRESSE_RESERVEE, estAdresseReservee } from "@/lib/format/adresse-mail";
import { createHash, randomBytes } from "node:crypto";
import { closeInvites } from "@/lib/services/account/close-invites";
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import {
  MFA_REQUIRED_ROLES,
  PERMISSIONS,
  ROLE_LABEL,
  ROLE_PERMISSIONS,
  assertPermission,
  effectivePermissions,
  hasPermission,
  memberSubject,
  type AccessContext,
  type Permission,
  type Role,
} from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { findProfile, profilePermissions } from "@/lib/auth/job-profiles";
import { withoutOrphans } from "@/lib/auth/permission-catalog";
import {
  MODULE_ROLES,
  accessGap,
  describeModuleRoles,
  moduleRolesOf,
  normalizeModuleRoles,
  permissionsForModuleRoles,
} from "@/lib/auth/module-roles";
import { memberInvitationMail } from "@/lib/mail/messages";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { debitStaysNote } from "@/lib/services/billing/accounts";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { tellAccessClosed } from "@/lib/services/team/depart-annonce";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { hashToken, insertUser } from "@/lib/services/core/auth";
import { teamMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { INVITE_DAYS } from "@/lib/services/team/employee-commun";
import {
  RESET_ADMIN_HOURS,
  assertAttachable,
  createResetToken,
  hasMembershipOutside,
} from "@/lib/services/account/password-reset";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { uneLigne } from "@/lib/platform/texte";
import { takeOverDevices } from "@/lib/services/account/tablets";
import { DomainError } from "@/lib/errors";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export class MemberError extends DomainError {}

const FOREIGN_ACCOUNT =
  "Ce compte a aussi accès à une autre organisation : pour sa sécurité, la personne passe elle-même par « mot de passe oublié » sur la page de connexion.";

/** Rôles qu'on peut donner depuis l'administration (le Propriétaire reste celui qui a créé l'organisation). */
export const GRANTABLE_ROLES = [
  "admin",
  "director",
  "manager",
  "rh",
  "controller",
  "purchasing",
  "accountant",
  "chef",
  "viewer",
  "staff",
  "cuisine",
] as const satisfies readonly Role[];
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

/**
 * `role: "module"` (v0.251) : rôles par module, un niveau par module dans `moduleRoles` (« lecture » ou « modification ») ;
 * la personne ne voit que ces modules (src/lib/auth/module-roles.ts).
 */
export const memberSchema = z
  .object({
    role: z.enum([...GRANTABLE_ROLES, "module"], { message: "Rôle invalide" }),
    moduleRoles: z.record(z.string(), z.string()).optional(),
    allEstablishments: z.boolean(),
    establishmentIds: z.array(z.string()).default([]),
  })
  .refine((d) => d.allEstablishments || d.establishmentIds.length > 0, {
    message: "Choisissez au moins un établissement",
    path: ["establishmentIds"],
  })
  .refine((d) => d.role !== "module" || permissionsForModuleRoles(normalizeModuleRoles(d.moduleRoles)).length > 0, {
    message: "Choisissez au moins un module (lecture seule ou lecture et modification)",
    path: ["moduleRoles"],
  });

/** Accès ajoutés d'un membre « rôles par module » (vide pour les autres rôles). */
const moduleGrants = (d: { role: string; moduleRoles?: Record<string, string> }) =>
  d.role === "module" ? permissionsForModuleRoles(normalizeModuleRoles(d.moduleRoles)) : [];

export const inviteSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).")
      .max(200)
      .refine((v) => !estAdresseReservee(v), ADRESSE_RESERVEE),
  })
  .and(memberSchema);

/** Un administrateur ne peut ni nommer ni modifier un autre administrateur : seul le propriétaire le peut. */
function assertCanHandle(ctx: AccessContext, role: Role) {
  if (role === "owner") throw new MemberError("Le propriétaire ne se modifie pas ici.");
  if (role === "admin" && ctx.role !== "owner")
    throw new MemberError("Seul le propriétaire peut gérer un administrateur.");
}

/**
 * Pas d'escalade (audit rôles 21/12, RO-01) : on ne donne, ne modifie ni ne supprime un accès plus large que le sien.
 * Le propriétaire et l'administrateur ont tous les droits : la règle ne change rien pour eux. Elle vise un membre à qui le
 * propriétaire a ajouté « Gérer les membres » sans lui donner tout le reste (il ne crée pas un Directeur, même pour un second compte).
 */
const BEYOND_OWN_RIGHTS =
  "Cet accès donne des droits que vous n'avez pas vous-même : demandez au propriétaire du compte.";
export const withinOwnRights = (ctx: AccessContext, perms: Iterable<string>) => {
  for (const p of perms) if (!hasPermission(ctx, p as Permission)) return false;
  return true;
};
function assertWithinOwnRights(ctx: AccessContext, perms: Iterable<string>) {
  if (!withinOwnRights(ctx, perms)) throw new MemberError(BEYOND_OWN_RIGHTS);
}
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
/** Droits que donne le rôle choisi dans le formulaire (rôle complet ou rôles par module). */
const grantedBy = (d: { role: Role | "module"; moduleRoles?: Record<string, string> }): readonly string[] =>
  d.role === "module" ? moduleGrants(d) : ROLE_PERMISSIONS[d.role];

/** Accès de direction : administrateur, directeur, ou toute personne qui peut ouvrir d'autres accès. */
const opensAccess = (role: string, added: readonly string[] | null, removed: readonly string[] | null) =>
  role === "admin" ||
  role === "director" ||
  effectivePermissions(role as Role, added ?? [], removed ?? []).has("members.manage");

/**
 * Accès de direction donné (C13-076) : une session laissée ouverte suffit pour s'en créer un second, qui survit au changement
 * de mot de passe. Le propriétaire l'apprend aussitôt.
 */
const noticeDirectionAccess = (tx: Parameters<typeof noticeOwners>[0], ctx: AccessContext, name: string) =>
  noticeOwners(tx, ctx.organizationId, {
    kind: "acces_direction",
    title: `Accès de direction donné à ${name}`,
    body: "Cette personne a maintenant des droits étendus sur votre compte. Si ce n'était pas voulu, retirez cet accès dans Réglages › Équipe et accès, puis changez votre mot de passe.",
    href: "/administration/membres",
  });

/** Accès de direction retiré par un collègue (C16-267) : l'ouverture s'annonçait, pas le retrait. Rien quand un propriétaire agit. */
const noticeDirectionLost = async (tx: Tx, ctx: AccessContext, name: string) =>
  ctx.role === "owner"
    ? undefined
    : noticeOwners(tx, ctx.organizationId, {
        kind: "acces_direction_retire",
        title: `Accès de direction retiré à ${name}`,
        body: "Cette personne n'a plus ses droits étendus sur votre compte. Si ce n'était pas voulu, rendez-lui son accès dans Réglages › Équipe et accès.",
        href: "/administration/membres",
      });

/** Un administrateur limité à certains établissements ne donne pas « tous les établissements » et reste dans son périmètre. */
async function checkScope(ctx: AccessContext, d: z.infer<typeof memberSchema>, dbx: DB) {
  if (d.allEstablishments && ctx.establishmentIds !== null)
    throw new MemberError("Vous ne pouvez donner accès qu'aux établissements de votre périmètre.");
  const ids = d.allEstablishments ? [] : [...new Set(d.establishmentIds)];
  for (const id of ids) {
    if (!isUuid(id)) throw new MemberError("Établissement invalide.");
    await requireEstablishment(ctx, id, dbx);
  }
  return ids;
}

/** Pourquoi aucun lien n'a été créé : compte existant qui garde son mot de passe, ou compte partagé jamais activé (« mot de passe oublié »). */
export type NoLinkReason = "existing" | "shared_pending";
export type InviteResult =
  | { token: string; expiresAt: Date; emailed: boolean; reason: null }
  | { token: null; expiresAt: null; emailed: false; reason: NoLinkReason };

/** Même règle que loadMember : un appelant limité à certains établissements ne gère pas un membre qui voit plus que lui. */
function withinCallerScope(ctx: AccessContext, all: boolean, establishmentIds: readonly string[]) {
  if (ctx.establishmentIds === null) return true;
  const allowed = new Set(ctx.establishmentIds);
  return !all && establishmentIds.every((id) => allowed.has(id));
}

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

/** `lock` (dans une transaction) : personne d'autre ne change ni ne retire cet accès avant la fin (C07-023). */
async function loadMember(ctx: AccessContext, membershipId: string, dbx: DB, lock = false) {
  if (!isUuid(membershipId)) throw new MemberError("Membre introuvable.", { code: "introuvable" });
  const query = dbx
    .select({
      m: schema.memberships,
      lastLoginAt: schema.users.lastLoginAt,
      email: schema.users.email,
      displayName: schema.users.displayName,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.organizationId, ctx.organizationId)));
  const [m] = await (lock ? query.for("no key update", { of: schema.memberships }) : query);
  if (!m) throw new MemberError("Membre introuvable.", { code: "introuvable" });
  if (m.m.userId === ctx.userId) throw new MemberError("Vous ne pouvez pas modifier votre propre accès.");
  if (m.m.viaGroup)
    throw new MemberError(
      "Cet accès vient d'un groupe d'établissements : il se règle avec l'équipe ALTAIR, qui l'a ouvert à votre demande.",
    );
  assertCanHandle(ctx, m.m.role as Role);
  assertWithinOwnRights(
    ctx,
    effectivePermissions(m.m.role as Role, m.m.permissionsAdded ?? [], m.m.permissionsRemoved ?? []),
  );
  if (ctx.establishmentIds !== null) {
    // Appelant limité à certains établissements : il ne gère pas un membre qui voit plus que lui.
    const own = await dbx
      .select({ id: schema.membershipEstablishments.establishmentId })
      .from(schema.membershipEstablishments)
      .where(eq(schema.membershipEstablishments.membershipId, membershipId));
    if (
      !withinCallerScope(
        ctx,
        m.m.allEstablishments,
        own.map((e) => e.id),
      )
    )
      throw new MemberError("Ce membre a accès à des établissements hors de votre périmètre.");
  }
  return m;
}

/**
 * Accès tel qu'il était affiché (C07-059). Une page restée ouverte renvoie tout l'accès : si quelqu'un l'a changé entre-temps,
 * l'enregistrer rendrait le rôle ou le restaurant qui vient d'être retiré.
 */
export const accessFingerprint = (a: {
  role: string;
  all: boolean;
  establishmentIds: readonly string[];
  added: readonly string[] | null;
  removed: readonly string[] | null;
}): string =>
  createHash("sha256")
    .update(
      JSON.stringify([a.role, a.all, ...[a.establishmentIds, a.added, a.removed].map((l) => [...(l ?? [])].sort())]),
    )
    .digest("hex")
    .slice(0, 16);

/** Refuse une page qui montre un accès changé depuis ; rend les établissements du membre. */
async function assertAccessShown(tx: DB, m: typeof schema.memberships.$inferSelect, shown?: string) {
  const prev = await tx
    .select({ id: schema.membershipEstablishments.establishmentId })
    .from(schema.membershipEstablishments)
    .where(eq(schema.membershipEstablishments.membershipId, m.id));
  const now = accessFingerprint({
    role: m.role,
    all: m.allEstablishments,
    establishmentIds: prev.map((p) => p.id),
    added: m.permissionsAdded,
    removed: m.permissionsRemoved,
  });
  if (shown && shown !== now) throw new MemberError(STALE_ACCESS);
  return prev;
}

const STALE_ACCESS =
  "L'accès de cette personne vient de changer : rechargez la page avant de l'enregistrer. Rien n'a été modifié.";

/** Prévient la personne : elle était déconnectée, ou ajoutée, sans savoir ce qui avait changé (C07-060). */
async function noticeAccess(
  tx: Tx,
  ctx: AccessContext,
  userId: string,
  title: string,
  role: Role,
  establishmentIds: readonly string[],
  after = "",
) {
  const E = schema.establishments;
  const names = establishmentIds.length
    ? (
        await tx
          .select({ name: E.name })
          .from(E)
          .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [...establishmentIds])))
          .orderBy(asc(E.name))
          .then((l) => rangerParNom(l, (x) => x.name))
      ).map((e) => e.name)
    : [];
  const where = names.length
    ? names.length > 3
      ? `${names.slice(0, 3).join(", ")} et ${names.length - 3} de plus`
      : names.join(", ")
    : "tous les restaurants";
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    category: "securite",
    kind: "acces_change",
    title,
    body: `${role === "module" ? "Accès par module" : `Rôle : ${ROLE_LABEL[role]}`}, pour ${where}.${after}`,
    href: "/profil",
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
          body: `L'équipe ALTAIR l'a fait à la demande de votre restaurant. Le nouveau propriétaire a tous les droits, l'ancien devient administrateur : retirez-le dans Membres s'il quitte le restaurant. Si ce n'était pas voulu, prévenez tout de suite l'équipe ALTAIR.${await debitStaysNote(tx, input.organizationId)}`,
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
        body: `Le nouveau propriétaire a tous les droits, l'ancien devient administrateur : retirez-le dans Membres s'il quitte le restaurant. Si ce n'était pas voulu, prévenez tout de suite l'équipe ALTAIR.${await debitStaysNote(tx, ctx.organizationId)}`,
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

/* ── Accès personnalisés par personne (propriétaire seulement) ─────────── */

const KNOWN = new Set<string>(PERMISSIONS);

/** Ramène des ajouts et retraits au rôle : on n'ajoute que ce que le rôle n'a pas, on ne retire que ce qu'il a. */
export function normalizeCustom(role: Role, added: readonly string[], removed: readonly string[]) {
  const base = new Set<string>(ROLE_PERMISSIONS[role]);
  return {
    added: [...new Set(added)].filter((p) => KNOWN.has(p) && !base.has(p)).sort() as Permission[],
    removed: [...new Set(removed)].filter((p) => KNOWN.has(p) && base.has(p)).sort() as Permission[],
  };
}

/** Accès d'un membre : droits de son rôle et accès ajoutés ou retirés. */
export async function getMemberAccess(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner") throw new MemberError("Seul le propriétaire personnalise les accès d'une personne.");
  const m = await loadMember(ctx, membershipId, dbx);
  const role = m.m.role as Role;
  const { base, added, removed } = accessGap(role, m.m.permissionsAdded, m.m.permissionsRemoved);
  return {
    id: m.m.id,
    name: m.displayName,
    email: m.email,
    role,
    roleDefaults: base,
    added,
    removed,
  };
}

/**
 * Le propriétaire fixe les droits exacts d'une personne : `granted` = toutes les cases cochées.
 * On enregistre l'écart avec le rôle (ajouts, retraits) pour qu'un droit ajouté plus tard au rôle reste suivi.
 */
export async function setMemberPermissions(
  ctx: AccessContext,
  membershipId: string,
  granted: readonly string[],
  dbx: DB = defaultDb,
  profile?: { code: string; label: string },
  expectedRole?: string,
  /** `accessFingerprint` de l'accès affiché : une page restée ouverte rendrait les droits retirés entre-temps (C07-070). */
  shown?: string,
) {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner") throw new MemberError("Seul le propriétaire personnalise les accès d'une personne.");
  return dbx.transaction(async (tx) => {
    const before = await loadMember(ctx, membershipId, tx, true);
    const role = before.m.role as Role;
    // Page ouverte avant un changement de rôle : ses cases décrivent l'ancien rôle et rendraient les droits retirés.
    if (expectedRole && expectedRole !== role)
      throw new MemberError(
        "Le rôle de cette personne vient de changer : rechargez la page avant de régler ses accès.",
      );
    await assertAccessShown(tx, before.m, shown);
    const want = withoutOrphans(granted.filter((p) => KNOWN.has(p)));
    const custom = normalizeCustom(
      role,
      [...want],
      ROLE_PERMISSIONS[role].filter((p) => !want.has(p)),
    );
    await tx
      .update(schema.memberships)
      .set({ permissionsAdded: custom.added, permissionsRemoved: custom.removed })
      .where(eq(schema.memberships.id, membershipId));
    // Les droits sont relus à chaque page : la personne n'a pas besoin de se reconnecter.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.permissions",
      entityType: "membership",
      entityId: membershipId,
      before: { added: before.m.permissionsAdded, removed: before.m.permissionsRemoved },
      after: profile ? { ...custom, profile } : custom,
    });
    // Des pages apparaissaient ou disparaissaient de son menu sans un mot (C18-066).
    const same = (x: readonly string[], y: readonly string[]) => [...x].sort().join() === [...y].sort().join();
    if (!same(custom.added, before.m.permissionsAdded) || !same(custom.removed, before.m.permissionsRemoved)) {
      const E = schema.membershipEstablishments;
      const ests = await tx.select({ id: E.establishmentId }).from(E).where(eq(E.membershipId, membershipId));
      await noticeAccess(
        tx,
        ctx,
        before.m.userId,
        "Vos accès ont changé",
        role,
        ests.map((x) => x.id),
        " Le propriétaire a réglé vos droits page par page : vos accès sont dans Mon compte.",
      );
    }
    if (
      opensAccess(role, custom.added, custom.removed) &&
      !opensAccess(role, before.m.permissionsAdded, before.m.permissionsRemoved)
    )
      await noticeDirectionAccess(tx, ctx, before.displayName);
    return custom;
  });
}

/** Applique un profil métier (MET-011) au membre : ses accès deviennent ceux du profil, modifiables ensuite case par case. */
export async function applyJobProfile(ctx: AccessContext, membershipId: string, code: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new MemberError(m));
  const m = await getMemberAccess(ctx, membershipId, dbx);
  const p = findProfile(code);
  if (!p) throw new MemberError("Profil métier inconnu.");
  if (p.role !== m.role)
    throw new MemberError(
      `Ce profil s'applique au rôle « ${ROLE_LABEL[p.role]} ». Changez d'abord le rôle de la personne.`,
    );
  return setMemberPermissions(ctx, membershipId, profilePermissions(p), dbx, { code: p.code, label: p.label }, m.role);
}

/** Revenir aux droits du rôle, ou des modules affichés, sans accès personnalisé. */
export async function resetMemberPermissions(
  ctx: AccessContext,
  membershipId: string,
  dbx: DB = defaultDb,
  /** `accessFingerprint` de l'accès affiché : les modules retirés entre-temps ne reviennent pas. */
  shown?: string,
) {
  assertNotAssistance((m) => new MemberError(m));
  const m = await getMemberAccess(ctx, membershipId, dbx);
  if (!m.roleDefaults.length)
    throw new MemberError("Cette personne n'a plus aucun module complet : choisissez ses modules dans « Accès ».");
  return setMemberPermissions(ctx, membershipId, m.roleDefaults, dbx, undefined, m.role, shown);
}
