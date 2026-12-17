/**
 * Qui peut supprimer un établissement, une société ou une participation (Administration), ADR-133.
 *
 * - Établissement et société (effacement définitif de toutes les données) : le propriétaire avec accès à tous les
 *   établissements, et le super-administrateur de la plateforme (users.platform_admin, relu en base à chaque appel)
 *   UNIQUEMENT dans une organisation de test (organizations.is_test, la société « TEST » qui exploite ALTAIR) où il est
 *   connecté (ctx.organizationId). Dans une organisation cliente ou de démonstration, il n'a que les droits de son rôle :
 *   un client qui l'invite (assistance) ne lui donne jamais le droit d'effacer ses données.
 *   Le rôle « Administrateur » a structure.manage dans la matrice (créer, modifier), mais PAS la suppression : effacer tout
 *   un restaurant ou une société est une décision du propriétaire, et un administrateur ne peut de toute façon pas
 *   modifier le propriétaire (members.ts). Choix conservé depuis la v0.78.
 * - Participation (simple lien entre deux sociétés, aucune donnée métier) : même droit que pour la créer, structure.manage
 *   (propriétaire, administrateur), avec accès à tous les établissements, ou le super-administrateur dans une organisation de test.
 */
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { isPlatformAdminInTestOrg } from "@/lib/services/platform/platform";

/** Le super-administrateur agit comme un propriétaire avec accès complet, uniquement dans une organisation de test (is_test). */
export async function canDeleteStructure(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  if (ctx.role === "owner" && ctx.establishmentIds === null) return true;
  return isPlatformAdminInTestOrg(ctx, dbx);
}

export async function assertCanDeleteStructure(ctx: AccessContext, dbx: DB = defaultDb): Promise<void> {
  if (await canDeleteStructure(ctx, dbx)) return;
  assertPermission(ctx, "structure.manage");
  throw new PermissionDeniedError("structure.manage");
}

export async function canDeleteHolding(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  if (hasPermission(ctx, "structure.manage") && ctx.establishmentIds === null) return true;
  return isPlatformAdminInTestOrg(ctx, dbx);
}

/** Contexte élargi à tous les établissements de l'organisation (même organisation). À n'utiliser qu'après assertCanDeleteStructure. */
export function fullScope(ctx: AccessContext): AccessContext {
  return { ...ctx, establishmentIds: null };
}

export const DELETE_RIGHT_MESSAGE =
  "Seul le propriétaire du compte (avec accès à tous les établissements) peut supprimer un établissement ou une société.";
