/**
 * Type de plat deviné à l'import (fichier de fiches ou carte de la caisse), modifiable ensuite. La catégorie du fichier passe
 * d'abord ; sinon le début du nom : « Moules au vin blanc » est un plat, pas une boisson, et « Entrecôte sauce poivre » n'est pas
 * une préparation de base (qui disparaissait de l'analyse de la carte).
 */
import { normalizeLabel } from "@/lib/finance/document-match";

export type GuessedCourse = "entree" | "plat" | "dessert" | "boisson" | "accompagnement" | "preparation";

const words = (list: string) => new RegExp(`\\b(${list})\\b`);
const RULES: [RegExp, GuessedCourse][] = [
  [
    words(
      "desserts?|patisseries?|glaces?|sorbets?|gateaux?|tartes?|tartelettes?|fondant|tiramisu|mousse|creme brulee|cafe gourmand|salade de fruits",
    ),
    "dessert",
  ],
  [
    words(
      "boissons?|vins?|bieres?|cocktails?|mocktails?|softs?|cafes?|thes?|aperitifs?|digestifs?|eaux?|jus|sodas?|spiritueux|champagnes?|alcools?|chocolat chaud|expresso|cappuccino|pression|cidres?|whiskys?|rhums?|gins?|vodkas?|spritz|mojitos?|punch",
    ),
    "boisson",
  ],
  [words("entrees?|starters?|soupes?|veloutes?|salades? verte|salades? entree|tapas|a partager"), "entree"],
  [words("accompagnements?|garnitures?|frites|purees?|supplements?"), "accompagnement"],
];
const CATEGORY_RULES: [RegExp, GuessedCourse][] = [
  ...RULES,
  [words("salades?"), "entree"],
  [words("legumes?"), "accompagnement"],
  [words("preparations?|bases?|fonds?|sauces?|appareils?"), "preparation"],
  [words("plats?|viandes?|poissons?|pizzas?|burgers?|pates|grillades?"), "plat"],
];
const BASE =
  /^(preparation|base|fonds?|sauce|pate (a|brisee|sablee|feuilletee|levee)|appareil|bouillon|fumet|coulis)\b/;
const ALCOHOL = words(
  "vins?|bieres?|cocktails?|champagnes?|cremants?|proseccos?|cidres?|spiritueux|alcools?|digestifs?|whiskys?|rhums?|gins?|vodkas?|cognacs?|armagnacs?|spritz|mojitos?|punch",
);

const match = (rules: [RegExp, GuessedCourse][], text: string) => rules.find(([re]) => re.test(text))?.[1] ?? null;

/** Début du nom, avant la garniture ou la cuisson : « Magret, jus au thym » → « magret ». */
const head = (name: string) =>
  normalizeLabel(name.split(/[,(/+]/)[0]!).split(
    / (?:aux?|a la|a l|avec|et|sauce|sur|en|facon|flambee?s?|marinee?s?) /,
  )[0]!;

export function guessCourseOf(r: {
  name: string;
  category: string | null;
  sellingPriceTtc?: string | null;
  yieldQuantity?: string | null;
}): GuessedCourse {
  const start = head(r.name);
  // « Café gourmand » rangé avec les cafés : le nom tranche.
  if (/^(cafe gourmand|salade de fruits)\b/.test(normalizeLabel(r.name))) return "dessert";
  const byCategory = r.category ? match(CATEGORY_RULES, normalizeLabel(r.category)) : null;
  if (byCategory) return byCategory;
  // Un prix de vente : le plat est à la carte, donc jamais une préparation de base.
  if (!r.sellingPriceTtc && (BASE.test(start) || r.yieldQuantity)) return "preparation";
  if (/\bburgers?\b/.test(start)) return "plat";
  return match(RULES, start) ?? "plat";
}

/** Boisson alcoolisée (TVA 20 % sur place) d'après la catégorie ou le début du nom ; « sans alcool » n'en est pas une. */
export const isAlcoholicDrink = (r: { name: string; category: string | null }): boolean => {
  const text = normalizeLabel(`${r.category ?? ""} ${head(r.name)}`);
  return (
    guessCourseOf(r) === "boisson" &&
    ALCOHOL.test(text) &&
    !/sans alcool|softs?\b/.test(normalizeLabel(`${r.category ?? ""} ${r.name}`))
  );
};
