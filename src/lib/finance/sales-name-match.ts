/**
 * Liaison par le nom (audit « chiffres complets », 20/12/2026) : un produit vendu en caisse et une fiche technique qui portent
 * le même nom sont proposés ensemble, pour que la marge par plat et le stock théorique se remplissent sans choisir chaque
 * plat à la main. Règle stricte, sans devinette : même nom une fois les accents, la casse, la ponctuation et les espaces
 * retirés ; une seule fiche possible (deux fiches du même nom = rien n'est proposé) ; les préparations de base ne sont
 * jamais proposées (on ne vend pas une sauce seule). Moteur pur.
 */
import { pushTo } from "@/lib/cache/memo";
import { normalizeLabelKey } from "./sales-metrics-commun";

/** Clé de comparaison : clé de libellé ALTAIR, ponctuation retirée (« Burger-maison. » = « burger maison »). */
export const nameMatchKey = (s: string) =>
  normalizeLabelKey(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export interface NameMatchProduct {
  key: string;
  label: string;
  code: string | null;
}
export interface NameMatchRecipe {
  id: string;
  name: string;
  course: string | null;
}
export interface NameMatch {
  key: string;
  label: string;
  code: string | null;
  recipeId: string;
  recipeName: string;
}

/** Produits vendus sans fiche → fiche du même nom, quand il n'y en a qu'une. */
export function matchSoldProductsByName(
  products: readonly NameMatchProduct[],
  recipes: readonly NameMatchRecipe[],
): NameMatch[] {
  const byKey = new Map<string, NameMatchRecipe[]>();
  for (const r of recipes) {
    if (r.course === "preparation") continue;
    const k = nameMatchKey(r.name);
    if (!k) continue;
    pushTo(byKey, k, r);
  }
  const out: NameMatch[] = [];
  for (const p of products) {
    const k = nameMatchKey(p.label);
    const found = k ? byKey.get(k) : undefined;
    if (!found || found.length !== 1) continue;
    out.push({ key: p.key, label: p.label, code: p.code, recipeId: found[0]!.id, recipeName: found[0]!.name });
  }
  return out;
}
