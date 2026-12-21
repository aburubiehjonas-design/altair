/**
 * Valeurs nutritionnelles d'une fiche technique (v0.764) : chaque ingrédient est ramené en grammes (kg, g ; L, cl, ml
 * comptés 1 ml = 1 g, signalé ; unité achetée au compte avec sa contenance), puis multiplié par les valeurs Ciqual de son
 * aliment. Les sous-recettes sont dépliées à la part utilisée (portion ou rendement), comme pour le coût.
 * Estimation à partir d'ingrédients crus : la cuisson (eau, matière grasse) n'est pas comptée, la page le dit.
 */
import { D } from "@/lib/finance/decimal";
import { convertQuantity, isMeasureUnit, type ItemContent } from "@/lib/finance/stock";
import { MAX_RECIPE_DEPTH, PORTION_UNIT, type GraphRecipe } from "@/lib/finance/recipe-graph";
import { computeNutrition, type Nutrient, type Nutrition, type NutritionLine } from "@/lib/public-data/ciqual";

export interface NutritionItem {
  unit: string;
  content?: ItemContent | null;
  per100g: Record<Nutrient, string | null> | null;
  belowThreshold?: readonly Nutrient[];
}

const WEIGHT = new Set(["kg", "g"]);
const VOLUME = new Set(["L", "cl", "ml"]);

/** Grammes d'une quantité, ou null si l'unité ne se ramène pas à un poids. */
export function gramsOf(
  quantity: string,
  unit: string,
  item: Pick<NutritionItem, "unit" | "content">,
): { grams: D; fromVolume: boolean } | null {
  if (WEIGHT.has(unit)) return { grams: convertQuantity(quantity, unit, "kg").times(1000), fromVolume: false };
  if (VOLUME.has(unit)) return { grams: convertQuantity(quantity, unit, "L").times(1000), fromVolume: true };
  if (unit === item.unit && !isMeasureUnit(unit) && item.content) {
    const total = new D(quantity).times(item.content.quantity).toString();
    return gramsOf(total, item.content.unit, { unit: item.content.unit });
  }
  return null;
}

/** Valeurs nutritionnelles d'une fiche (null si la fiche est introuvable, en boucle ou trop imbriquée). */
export function recipeNutrition(
  recipeId: string,
  recipes: ReadonlyMap<string, GraphRecipe>,
  items: ReadonlyMap<string, NutritionItem>,
): Nutrition | null {
  const root = recipes.get(recipeId);
  if (!root) return null;
  const out: NutritionLine[] = [];
  let broken = false;
  const walk = (r: GraphRecipe, factor: D, depth: number, path: Set<string>) => {
    if (depth > MAX_RECIPE_DEPTH) {
      broken = true;
      return;
    }
    for (const l of r.lines) {
      if (l.itemId) {
        const it = items.get(l.itemId);
        const g = it ? gramsOf(l.quantity, l.unit, it) : null;
        out.push({
          grams: g ? g.grams.times(factor).toString() : null,
          fromVolume: g?.fromVolume,
          per100g: it?.per100g ?? null,
          belowThreshold: it?.belowThreshold,
        });
        continue;
      }
      const sub = l.subRecipeId ? recipes.get(l.subRecipeId) : undefined;
      if (!sub || path.has(sub.id)) {
        broken = broken || !!sub;
        out.push({ grams: null, per100g: null });
        continue;
      }
      let part: D | null = null;
      if (l.unit === PORTION_UNIT) part = new D(l.quantity).div(sub.portions);
      else if (sub.yieldQuantity && sub.yieldUnit) {
        try {
          part = convertQuantity(l.quantity, l.unit, sub.yieldUnit).div(sub.yieldQuantity);
        } catch {
          part = null;
        }
      }
      if (!part) {
        out.push({ grams: null, per100g: null });
        continue;
      }
      walk(sub, factor.times(part), depth + 1, new Set([...path, sub.id]));
    }
  };
  walk(root, new D(1), 1, new Set([root.id]));
  return broken ? null : computeNutrition(out, root.portions);
}
