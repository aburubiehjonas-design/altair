/**
 * Groupes de chiffrage de l'inventaire (v0.255), tirés de la catégorie de la fiche produit :
 * liquide (boissons), solide alimentaire, solide non alimentaire (entretien, ménager, emballages…).
 * L'inventaire complet = somme des trois.
 */
import { Money } from "@/lib/finance";

export const INVENTORY_GROUPS = [
  { code: "liquide", label: "Liquide", hint: "Boissons" },
  { code: "solide_alimentaire", label: "Solide alimentaire", hint: "Denrées" },
  { code: "solide_non_alimentaire", label: "Solide non alimentaire", hint: "Produits ménagers, entretien, emballages" },
] as const;
export type InventoryGroup = (typeof INVENTORY_GROUPS)[number]["code"];

/** Catégorie de la fiche produit → groupe d'inventaire. Toute catégorie hors denrées et boissons est non alimentaire. */
export function inventoryGroupOf(category: string | null | undefined): InventoryGroup {
  if (category === "beverage") return "liquide";
  if (category === "food") return "solide_alimentaire";
  return "solide_non_alimentaire";
}

export const inventoryGroupLabel = (g: InventoryGroup) => INVENTORY_GROUPS.find((x) => x.code === g)!.label;

/** Catégories proposées sur la fiche produit, rangées par groupe d'inventaire. */
export const PRODUCT_CATEGORIES = [
  { code: "beverage", label: "Boissons (liquide)" },
  { code: "food", label: "Alimentaire (solide)" },
  { code: "cleaning_maintenance", label: "Produits ménagers et entretien (non alimentaire)" },
  { code: "other", label: "Autre non alimentaire (emballages, petit matériel…)" },
] as const;

/** Totaux par groupe et total complet ; une ligne sans valeur ne compte pas (et est signalée par `missing`). */
export function inventoryTotals(lines: { category: string; value: string | null }[]) {
  const by = new Map<InventoryGroup, { value: Money; lines: number; missing: number }>(
    INVENTORY_GROUPS.map((g) => [g.code, { value: Money.zero(), lines: 0, missing: 0 }]),
  );
  let total = Money.zero();
  for (const l of lines) {
    const g = by.get(inventoryGroupOf(l.category))!;
    g.lines += 1;
    if (l.value === null) {
      g.missing += 1;
      continue;
    }
    const v = Money.of(l.value);
    g.value = g.value.add(v);
    total = total.add(v);
  }
  return { total, groups: INVENTORY_GROUPS.map((g) => ({ ...g, ...by.get(g.code)! })) };
}

/** Options du champ « Catégorie » de la fiche produit ; une ancienne catégorie hors liste reste proposée pour ne pas la perdre. */
export function productCategories(current?: string | null): { code: string; label: string }[] {
  const list: { code: string; label: string }[] = PRODUCT_CATEGORIES.map((c) => ({ code: c.code, label: c.label }));
  if (current && !list.some((c) => c.code === current))
    list.push({ code: current, label: `${current} (non alimentaire)` });
  return list;
}
