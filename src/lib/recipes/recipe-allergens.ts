/**
 * Allergènes d'une fiche technique : ceux des produits, des préparations (à toute profondeur) et ceux ajoutés par la cuisine,
 * avec ce qui reste à vérifier. Une seule lecture pour la matrice, la page des clients, la fiche, la fiche de fabrication et
 * les affiches : une liste vide ne veut dire « aucun allergène » que si tout a été vérifié (REG-002, C03-328).
 */
import { type AllergenCode, mergeAllergens } from "./allergens";

export interface RecipeAllergens {
  contains: AllergenCode[];
  traces: AllergenCode[];
  /** Composants aux allergènes non vérifiés, introuvables ou sans composition, par ordre alphabétique. */
  undeclared: string[];
}
export interface AllergenRecipe {
  recipe: { id: string; name: string; allergens: readonly string[]; allergenTraces: readonly string[] };
  lines: readonly { itemId: string | null; subRecipeId: string | null }[];
}
export interface AllergenItem {
  name: string;
  allergens: readonly string[];
  allergenTraces: readonly string[];
  allergensVerifiedAt: Date | null;
}

const unknown = (why: string): RecipeAllergens => ({ contains: [], traces: [], undeclared: [why] });

/** Allergènes d'un produit seul. */
export function itemAllergens(it: AllergenItem | undefined): RecipeAllergens {
  if (!it) return unknown("Produit introuvable");
  // Non vérifiés sur l'étiquette ou la fiche fournisseur : la liste peut être incomplète, même si un allergène est coché.
  return {
    ...mergeAllergens([{ contains: it.allergens, traces: it.allergenTraces }]),
    undeclared: it.allergensVerifiedAt ? [] : [it.name],
  };
}

/** Lecture des allergènes de chaque fiche ; un résultat déjà calculé est réutilisé. */
export function recipeAllergensReader(
  recipes: ReadonlyMap<string, AllergenRecipe>,
  items: ReadonlyMap<string, AllergenItem>,
): (recipeId: string) => RecipeAllergens {
  const memo = new Map<string, RecipeAllergens>();
  const walk = (id: string, seen: ReadonlySet<string>): RecipeAllergens => {
    const known = memo.get(id);
    if (known) return known;
    const g = recipes.get(id);
    // Fiche introuvable ou boucle : la composition est inconnue, donc jamais « sans allergène ».
    if (!g) return unknown("Sous-recette introuvable");
    if (seen.has(id)) return unknown(`${g.recipe.name} (composition en boucle)`);
    const next = new Set(seen).add(id);
    const parts = g.lines.map((l) =>
      l.itemId
        ? itemAllergens(items.get(l.itemId))
        : l.subRecipeId
          ? walk(l.subRecipeId, next)
          : unknown("Ligne sans produit"),
    );
    // Fiche sans aucun ingrédient (v0.383) : rien ne prouve que le plat est sans allergène.
    if (!parts.length) parts.push(unknown(`${g.recipe.name} (fiche technique sans ingrédient)`));
    const out: RecipeAllergens = {
      ...mergeAllergens([{ contains: g.recipe.allergens, traces: g.recipe.allergenTraces }, ...parts]),
      undeclared: [...new Set(parts.flatMap((p) => p.undeclared))].sort((a, b) => a.localeCompare(b, "fr")),
    };
    memo.set(id, out);
    return out;
  };
  return (id) => walk(id, new Set());
}

/** « Liste incomplète : allergènes pas encore vérifiés pour Farine T55, Beurre doux. » ; null quand tout est vérifié. */
export function uncheckedAllergens(a: {
  contains: readonly string[];
  traces: readonly string[];
  undeclared: readonly string[];
}): string | null {
  if (!a.undeclared.length) return null;
  const known = a.contains.length > 0 || a.traces.length > 0;
  return `${known ? "Liste incomplète : allergènes" : "Allergènes"} pas encore vérifiés pour ${a.undeclared.join(", ")}.`;
}
