/** Ce que reçoit la fiche technique, et la lecture des nombres tapés. */

import { typedNumber } from "@/lib/format/nombre-saisi";
import { D } from "@/lib/finance/decimal";
import { type ItemContent } from "@/lib/finance/stock";

export type RecipeCategoryOption = { id: string; key: string | null; name: string; icon: string };

/** `content` : contenance d'une unité achetée au compte (1 bouteille = 75 cl), saisie ou lue dans le nom. */
export type RecipeItemOption = {
  id: string;
  name: string;
  unit: string;
  content?: ItemContent | null;
  price: string | null;
  allergens: string[];
  allergenTraces: string[];
  /** Ce qui reste à vérifier sur les étiquettes (lui-même, ou ses composants). */
  allergensToCheck: string[];
};
export type SubRecipeOption = {
  id: string;
  name: string;
  units: string[];
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  totalCost: string | null;
  subIds: string[];
  allergens: string[];
  allergenTraces: string[];
  /** Ce qui reste à vérifier sur les étiquettes (lui-même, ou ses composants). */
  allergensToCheck: string[];
};
export type Line = { key: number; source: string; quantity: string; unit: string; waste: string };
export type RecipeInitial = {
  id?: string;
  name: string;
  course: string;
  categoryId: string | null;
  portions: string;
  sellingPriceTtc: string;
  vatRate: string;
  method: string;
  yieldQuantity: string;
  yieldUnit: string;
  targetMarginPct: string;
  steps: string[];
  allergens: string[];
  allergenTraces: string[];
  lines: { itemId: string | null; subRecipeId: string | null; quantity: string; unit: string; wastePct?: string }[];
};

export const norm = (v: string) => typedNumber(v, "€%");
export const isNum = (v: string) => /^\d+(\.\d+)?$/.test(norm(v));
export const pct = (d: D) => `${d.toString().replace(".", ",").replace(/^-/, "−")} %`;
let seq = 1;
/** Une clé par ligne d'ingrédient, stable tant que la page est ouverte. */
export const nouvelleCle = () => seq++;
