/**
 * Mise en place (audit 60 métiers A-45, v0.562) : fiches techniques × couverts prévus → préparations de base à faire et
 * produits à sortir, sous-recettes déroulées quand leur rendement est connu dans la même unité. Calcul pur, en décimal.
 */
import { D } from "@/lib/finance/decimal";

export type ProdRecipe = {
  id: string;
  name: string;
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
};
export type ProdLine = {
  recipeId: string;
  itemId: string | null;
  subRecipeId: string | null;
  quantity: string;
  unit: string;
  wastePct?: string | null;
};
export type ProdItem = { id: string; name: string };

export type ProductionResult = {
  /** Préparations de base à faire (sous-recettes), dans l'unité où les plats les demandent. */
  preparations: { recipeId: string; name: string; quantity: string; unit: string }[];
  /** Produits bruts à sortir (plats et préparations confondus). */
  products: { itemId: string; name: string; quantity: string; unit: string }[];
  /** Préparations dont le rendement est inconnu ou dans une autre unité : leurs produits ne sont pas comptés. */
  unknownYield: string[];
};

const key = (id: string, unit: string) => `${id}|${unit}`;
const round = (d: InstanceType<typeof D>) => d.toDecimalPlaces(3).toString();

export function productionList(
  recipes: ProdRecipe[],
  lines: ProdLine[],
  items: ProdItem[],
  plan: { recipeId: string; servings: number }[],
): ProductionResult {
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const itemName = new Map(items.map((i) => [i.id, i.name]));
  const linesBy = new Map<string, ProdLine[]>();
  for (const l of lines) linesBy.set(l.recipeId, [...(linesBy.get(l.recipeId) ?? []), l]);
  const preps = new Map<string, { recipeId: string; qty: InstanceType<typeof D>; unit: string }>();
  const prods = new Map<string, { itemId: string; qty: InstanceType<typeof D>; unit: string }>();
  const unknown = new Set<string>();

  const walk = (recipeId: string, factor: InstanceType<typeof D>, seen: Set<string>) => {
    if (seen.has(recipeId)) return;
    const next = new Set(seen).add(recipeId);
    for (const l of linesBy.get(recipeId) ?? []) {
      // Quantité de la fiche : nette si une perte est indiquée ; à sortir = brute = nette ÷ (1 − perte).
      let q = new D(l.quantity).mul(factor);
      if (l.wastePct && new D(l.wastePct).gt(0) && new D(l.wastePct).lt(100))
        q = q.div(new D(1).minus(new D(l.wastePct).div(100)));
      if (l.itemId) {
        const k = key(l.itemId, l.unit);
        const cur = prods.get(k);
        prods.set(k, { itemId: l.itemId, unit: l.unit, qty: cur ? cur.qty.plus(q) : q });
      } else if (l.subRecipeId) {
        const sub = recipeById.get(l.subRecipeId);
        if (!sub) continue;
        const k = key(sub.id, l.unit);
        const cur = preps.get(k);
        preps.set(k, { recipeId: sub.id, unit: l.unit, qty: cur ? cur.qty.plus(q) : q });
        if (sub.yieldQuantity && sub.yieldUnit === l.unit && new D(sub.yieldQuantity).gt(0))
          walk(sub.id, q.div(new D(sub.yieldQuantity)), next);
        else unknown.add(sub.name);
      }
    }
  };
  for (const p of plan) {
    const r = recipeById.get(p.recipeId);
    if (!r || !Number.isInteger(p.servings) || p.servings <= 0) continue;
    const portions = new D(r.portions);
    walk(r.id, new D(p.servings).div(portions.gt(0) ? portions : 1), new Set());
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");
  return {
    preparations: [...preps.values()]
      .map((p) => ({
        recipeId: p.recipeId,
        name: recipeById.get(p.recipeId)!.name,
        quantity: round(p.qty),
        unit: p.unit,
      }))
      .sort(byName),
    products: [...prods.values()]
      .map((p) => ({
        itemId: p.itemId,
        name: itemName.get(p.itemId) ?? "Produit",
        quantity: round(p.qty),
        unit: p.unit,
      }))
      .sort(byName),
    unknownYield: [...unknown].sort((a, b) => a.localeCompare(b, "fr")),
  };
}
