/**
 * Application salarié « Mon espace » (v0.276) : Espace salarié et Mon planning réunis. Règles pures.
 */
import { storeAppAllows, type StoreAppDef } from "@/lib/pwa/store-apps";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isPlanningOnly } from "@/lib/team/access-parts";

/** Autres outils du compte (HACCP, service, pointage…) : lien vers ALTAIR, sauf pour un compte « Mon espace » seul. */
export function otherToolsHref(ctx: AccessContext, app: StoreAppDef | null = null): string | null {
  if (isPlanningOnly(ctx)) return null;
  // Application des stores : elle ne montre que son module. « Mes autres outils » y menait un cuisinier (planning et HACCP)
  // à « Cette page appartient à un autre module » : le lien n'apparaît que s'il ouvre vraiment une page.
  if (app) {
    if (!hasPermission(ctx, "team.view")) return null;
    return hasPermission(ctx, "dashboard.view") ? "/" : storeAppAllows(app, "/equipe") ? "/equipe" : null;
  }
  if (hasPermission(ctx, "dashboard.view")) return "/";
  if (hasPermission(ctx, "haccp.view")) return "/haccp";
  // Audit UX v0.625 (A1) : le rôle « RH et planning » retrouve Équipe (avant : lien qui revenait vers son propre espace).
  if (hasPermission(ctx, "team.view")) return "/equipe";
  return "/moi/pointer";
}
