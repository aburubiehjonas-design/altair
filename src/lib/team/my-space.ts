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
  return "/moi/pointer";
}

/** Anciennes pages de l'Espace salarié et leur place dans « Mon espace ». */
export const MY_SPACE_REDIRECTS: Record<string, string> = {
  "/moi": "/mon-planning",
  "/moi/profil": "/mon-planning/moi",
};
