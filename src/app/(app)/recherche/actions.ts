"use server";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { openSearchGroups } from "@/lib/search/visible";
import { globalSearch, type SearchGroup } from "@/lib/services/core/search";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { todayParis } from "@/lib/web/scope";

/**
 * Recherche rapide (Ctrl K, UX-05) : mêmes droits que la page /recherche (« dashboard.view », organisation et
 * établissements de la personne). Rien pour une tablette, un compte « Mon planning seulement » ou une session expirée.
 */
export async function quickSearchAction(raw: string): Promise<SearchGroup[]> {
  const s = await currentSession();
  if (!s?.ctx || !s.org || s.tablet || isPlanningOnly(s.ctx) || !hasPermission(s.ctx, "dashboard.view")) return [];
  const { groups } = await globalSearch(s.ctx, typeof raw === "string" ? raw : "", todayParis());
  return openSearchGroups(groups, viewOf(s.org), isCentralPurchasing(s.user));
}
