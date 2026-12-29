import type { AccessContext } from "@/lib/auth/permissions";
import {
  DEFAULT_TARGET_MARGIN_PCT,
  recipeItemOptions,
  subRecipeOptions,
  type getRecipe,
} from "@/lib/services/purchasing/recipes-lecture";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { D, FR_VAT_RATES } from "@/lib/finance";
import type { RecipeInitial } from "./recipe-form-commun";

/** Décimal stocké → saisie française sans zéros inutiles (2.5000 → « 2,5 »). */
export const frDecimal = (v: string) =>
  (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",");

/** `lines` : lignes de la fiche modifiée, pour garder ses ingrédients archivés dans la liste. */
export async function recipeFormOptions(
  ctx: AccessContext,
  lines: readonly { archived: boolean; line: { itemId: string | null; subRecipeId: string | null } }[] = [],
) {
  const old = lines.filter((l) => l.archived);
  const [items, subs, cats] = await Promise.all([
    recipeItemOptions(
      ctx,
      undefined,
      old.flatMap((l) => l.line.itemId ?? []),
    ),
    subRecipeOptions(
      ctx,
      undefined,
      old.flatMap((l) => l.line.subRecipeId ?? []),
    ),
    listRecipeCategories(ctx),
  ]);
  return {
    items,
    subs,
    defaultMarginPct: DEFAULT_TARGET_MARGIN_PCT,
    categories: cats.map((c) => ({ id: c.id, key: c.key, name: c.name, icon: c.icon })),
  };
}

export const EMPTY_RECIPE: RecipeInitial = {
  name: "",
  course: "plat",
  categoryId: null,
  portions: "1",
  sellingPriceTtc: "",
  vatRate: "0.10",
  method: "",
  yieldQuantity: "",
  yieldUnit: "",
  targetMarginPct: "",
  steps: [],
  allergens: [],
  allergenTraces: [],
  lines: [],
};

export function recipeInitial(data: NonNullable<Awaited<ReturnType<typeof getRecipe>>>): RecipeInitial {
  const r = data.recipe;
  return {
    id: r.id,
    name: r.name,
    course: r.course,
    categoryId: r.categoryId,
    portions: frDecimal(r.portions),
    sellingPriceTtc: r.sellingPriceTtc ? frDecimal(r.sellingPriceTtc) : "",
    vatRate: FR_VAT_RATES.find((x) => new D(x.rate).eq(r.vatRate))?.rate ?? r.vatRate,
    method: r.method ?? "",
    yieldQuantity: r.yieldQuantity ? frDecimal(r.yieldQuantity) : "",
    yieldUnit: r.yieldUnit ?? "",
    targetMarginPct: r.targetMarginPct ? frDecimal(r.targetMarginPct) : "",
    steps: r.steps ?? [],
    allergens: r.allergens,
    allergenTraces: r.allergenTraces,
    lines: data.lines.map((l) => ({
      itemId: l.line.itemId,
      subRecipeId: l.line.subRecipeId,
      quantity: frDecimal(l.line.quantity),
      unit: l.line.unit,
      wastePct: l.line.wastePct ? frDecimal(l.line.wastePct) : "",
    })),
  };
}
