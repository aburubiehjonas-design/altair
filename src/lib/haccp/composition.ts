/**
 * Composition d'une étiquette (INCO) tirée des fiches techniques, à part de `kitchen-labels.ts` : seul le serveur la calcule,
 * et les écrans téléchargeaient le calcul décimal pour rien (appli HACCP, tour 236).
 */
import { D } from "@/lib/finance/decimal";
import { normalizeAllergens } from "@/lib/recipes/allergens";
import type { KitchenLabelIngredient } from "@/lib/db/schema";

/** Équivalent en grammes pour l'ordre décroissant (liquides à densité 1) ; null = unité non pondérable (pièce, portion). */
const GRAMS: Record<string, string> = { kg: "1000", g: "1", L: "1000", cl: "10", ml: "1" };
export function gramsOf(quantity: string, unit: string): D | null {
  const f = GRAMS[unit];
  return f ? new D(quantity).times(f) : null;
}

export interface CompositionRecipe {
  id: string;
  name: string;
  allergens: readonly string[];
  lines: readonly {
    itemId: string | null;
    subRecipeId: string | null;
    quantity: string;
    unit: string;
    position?: number;
  }[];
}
export interface CompositionItem {
  name: string;
  allergens: readonly string[];
  /** Allergènes vérifiés sur l'emballage ou la fiche du fournisseur. */
  verified: boolean;
}

/**
 * Liste des ingrédients d'une fiche, sous-recettes détaillées entre parenthèses, dans l'ordre décroissant des quantités
 * (les ingrédients non pondérables gardent l'ordre de la fiche, après les autres). Les allergènes ajoutés à la main sur une
 * fiche sont rattachés à la préparation. Profondeur limitée (boucle impossible).
 */
export function buildComposition(
  recipeId: string,
  recipes: ReadonlyMap<string, CompositionRecipe>,
  items: ReadonlyMap<string, CompositionItem>,
  depth = 0,
): KitchenLabelIngredient[] {
  const r = recipes.get(recipeId);
  if (!r || depth > 5) return [];
  const rows = r.lines.map((l, i) => {
    const g = gramsOf(l.quantity, l.unit);
    if (l.itemId) {
      const it = items.get(l.itemId);
      return {
        i,
        g,
        node: {
          name: it?.name ?? "Ingrédient",
          allergens: normalizeAllergens(it?.allergens ?? []),
          ...(it?.verified ? {} : { toCheck: true }),
        } as KitchenLabelIngredient,
      };
    }
    const sub = recipes.get(l.subRecipeId!);
    const parts = buildComposition(l.subRecipeId!, recipes, items, depth + 1);
    return {
      i,
      g,
      node: {
        name: sub?.name ?? "Préparation",
        allergens: normalizeAllergens(sub?.allergens ?? []),
        // Sous-recette sans ingrédient : rien ne dit ce qu'elle contient.
        ...(parts.length ? { parts } : { toCheck: true }),
      } as KitchenLabelIngredient,
    };
  });
  rows.sort((a, b) => {
    if (a.g && b.g) return b.g.cmp(a.g) || a.i - b.i;
    if (a.g) return -1;
    if (b.g) return 1;
    return a.i - b.i;
  });
  return rows.map((x) => x.node);
}
