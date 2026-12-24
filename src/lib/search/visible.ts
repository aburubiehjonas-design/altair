/**
 * Recherche (UX-05, v0.496) : un résultat ne mène jamais à une page masquée (module non choisi, côté Finance coupé) ni,
 * pour un restaurant, aux écrans réservés à la centrale d'achat. La permission de chaque famille est déjà vérifiée par
 * globalSearch ; ce filtre retire en plus les liens qui ramèneraient à l'accueil « page non disponible ».
 */
import { pathHidden, type ModuleView } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import type { SearchGroup } from "@/lib/services/core/search";

export function openSearchGroups(
  groups: readonly SearchGroup[],
  view: ModuleView | null,
  central: boolean,
): SearchGroup[] {
  const open = (href: string) =>
    (!view || !pathHidden(href.split("?")[0]!, view)) && (central || !isCentralPurchasingPath(href.split("?")[0]!));
  const shown = groups
    .map((g) => ({ ...g, items: g.items.filter((it) => open(it.href)) }))
    .filter((g) => g.items.length > 0);
  // Une date tapée : la journée en tête, sans les simples ressemblances (« hier » donnait d'abord « Mes fichiers »).
  const day = shown.find((g) => g.key === "jour");
  return day ? [day, ...shown.filter((g) => g !== day && !g.weak)] : shown;
}
