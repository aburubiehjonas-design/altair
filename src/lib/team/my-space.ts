/**
 * Application salarié « Mon espace » (v0.276) : Espace salarié et Mon planning réunis. Règles pures.
 */
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isPlanningOnly } from "@/lib/team/access-parts";

/** Autres outils du compte (HACCP, service, pointage…) : lien vers ALTAIR, sauf pour un compte « Mon espace » seul. */
export function otherToolsHref(ctx: AccessContext): string | null {
  if (isPlanningOnly(ctx)) return null;
  if (hasPermission(ctx, "dashboard.view")) return "/";
  if (hasPermission(ctx, "haccp.view")) return "/haccp";
  // Audit UX v0.625 (A1) : le rôle « RH et planning » retrouve Équipe (avant : lien qui revenait vers son propre espace).
  if (hasPermission(ctx, "team.view")) return "/equipe";
  return "/moi/pointer";
}
