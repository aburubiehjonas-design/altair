/** Équipe et accès : règles partagées par les membres, les invitations, les droits et le transfert de propriété. */
import { rangerParNom } from "@/lib/format/ordre";
import { estAdresseReservee, ADRESSE_RESERVEE } from "@/lib/format/adresse-mail";
import { createHash } from "node:crypto";
import { eq, and, inArray, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import {
  type Role,
  type AccessContext,
  hasPermission,
  type Permission,
  ROLE_PERMISSIONS,
  effectivePermissions,
  ROLE_LABEL,
} from "@/lib/auth/permissions";
import { permissionsForModuleRoles, normalizeModuleRoles } from "@/lib/auth/module-roles";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export class MemberError extends DomainError {}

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
export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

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
export const moduleGrants = (d: { role: string; moduleRoles?: Record<string, string> }) =>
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
export function assertCanHandle(ctx: AccessContext, role: Role) {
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
export function assertWithinOwnRights(ctx: AccessContext, perms: Iterable<string>) {
  if (!withinOwnRights(ctx, perms)) throw new MemberError(BEYOND_OWN_RIGHTS);
}
/** Droits que donne le rôle choisi dans le formulaire (rôle complet ou rôles par module). */
export const grantedBy = (d: { role: Role | "module"; moduleRoles?: Record<string, string> }): readonly string[] =>
  d.role === "module" ? moduleGrants(d) : ROLE_PERMISSIONS[d.role];

/** Accès de direction : administrateur, directeur, ou toute personne qui peut ouvrir d'autres accès. */
export const opensAccess = (role: string, added: readonly string[] | null, removed: readonly string[] | null) =>
  role === "admin" ||
  role === "director" ||
  effectivePermissions(role as Role, added ?? [], removed ?? []).has("members.manage");

/**
 * Accès de direction donné (C13-076) : une session laissée ouverte suffit pour s'en créer un second, qui survit au changement
 * de mot de passe. Le propriétaire l'apprend aussitôt.
 */
export const noticeDirectionAccess = (tx: Parameters<typeof noticeOwners>[0], ctx: AccessContext, name: string) =>
  noticeOwners(tx, ctx.organizationId, {
    kind: "acces_direction",
    title: `Accès de direction donné à ${name}`,
    body: "Cette personne a maintenant des droits étendus sur votre compte. Si ce n'était pas voulu, retirez cet accès dans Réglages › Équipe et accès, puis changez votre mot de passe.",
    href: "/administration/membres",
  });

/** Accès de direction retiré par un collègue (C16-267) : l'ouverture s'annonçait, pas le retrait. Rien quand un propriétaire agit. */
export const noticeDirectionLost = async (tx: Tx, ctx: AccessContext, name: string) =>
  ctx.role === "owner"
    ? undefined
    : noticeOwners(tx, ctx.organizationId, {
        kind: "acces_direction_retire",
        title: `Accès de direction retiré à ${name}`,
        body: "Cette personne n'a plus ses droits étendus sur votre compte. Si ce n'était pas voulu, rendez-lui son accès dans Réglages › Équipe et accès.",
        href: "/administration/membres",
      });

/** Un administrateur limité à certains établissements ne donne pas « tous les établissements » et reste dans son périmètre. */
export async function checkScope(ctx: AccessContext, d: z.infer<typeof memberSchema>, dbx: DB) {
  if (d.allEstablishments && ctx.establishmentIds !== null)
    throw new MemberError("Vous ne pouvez donner accès qu'aux établissements de votre périmètre.");
  const ids = d.allEstablishments ? [] : [...new Set(d.establishmentIds)];
  for (const id of ids) {
    if (!isUuid(id)) throw new MemberError("Établissement invalide.");
    await requireEstablishment(ctx, id, dbx);
  }
  return ids;
}

/** Même règle que loadMember : un appelant limité à certains établissements ne gère pas un membre qui voit plus que lui. */
export function withinCallerScope(ctx: AccessContext, all: boolean, establishmentIds: readonly string[]) {
  if (ctx.establishmentIds === null) return true;
  const allowed = new Set(ctx.establishmentIds);
  return !all && establishmentIds.every((id) => allowed.has(id));
}

/** `lock` (dans une transaction) : personne d'autre ne change ni ne retire cet accès avant la fin (C07-023). */
export async function loadMember(ctx: AccessContext, membershipId: string, dbx: DB, lock = false) {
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
export async function assertAccessShown(tx: DB, m: typeof schema.memberships.$inferSelect, shown?: string) {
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
export async function noticeAccess(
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
