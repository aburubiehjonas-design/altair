/**
 * Alerte gardée avant son envoi (nuit, rappels réunis, nouvel essai) : les droits ont pu changer entre-temps. Elle ne part que si
 * la personne tient encore un droit de son sujet et entre encore dans le restaurant nommé par son lien (C13-156).
 */
import type { DB } from "@/lib/db/pool";
import { canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";

import { categoryOf } from "@/lib/notify/catalog";
import { loadAccessContext } from "@/lib/services/core/access";
import { isUuid } from "@/lib/services/core/scope";

export interface AlerteGardee {
  organizationId: string;
  userId: string | null;
  category: string;
  payload: { href?: string | null } | null;
}

/** Un contrôle pour toute une passe : chaque accès n'est lu qu'une fois. */
export function controleDesAlertes(dbx: DB) {
  const lus = new Map<string, Promise<AccessContext | null>>();
  return async (a: AlerteGardee): Promise<boolean> => {
    if (!a.userId) return true;
    const cle = `${a.organizationId} ${a.userId}`;
    if (!lus.has(cle)) lus.set(cle, loadAccessContext(a.userId, a.organizationId, dbx));
    const ctx = await lus.get(cle)!;
    // Pas de membre : tablette du restaurant, ou accès retiré que l'envoi vérifie déjà.
    if (!ctx) return true;
    const { needs } = categoryOf(a.category);
    if (needs?.length && !needs.some((p) => hasPermission(ctx, p))) return false;
    const est = new URLSearchParams(a.payload?.href?.split(/[?#]/)[1] ?? "").get("e");
    return !est || !isUuid(est) || canAccessEstablishment(ctx, est);
  };
}
