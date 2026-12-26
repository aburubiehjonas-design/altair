/** Les calculs de la fiche technique : coût, envoi au serveur et doutes sur les unités. */

import { D } from "@/lib/finance/decimal";
import { computeRecipeCost, type ItemContent } from "@/lib/finance/stock";
import { PORTION_UNIT, grossQuantity } from "@/lib/finance/recipe-graph";
import { recipeDoubt } from "@/lib/recipes/recipe-doubts";
import {
  type Line,
  type RecipeItemOption,
  type RecipeInitial,
  type SubRecipeOption,
  isNum,
  norm,
} from "./recipe-form-commun";

export type EnTete = Omit<RecipeInitial, "id" | "categoryId" | "steps" | "allergens" | "allergenTraces" | "lines"> & {
  categoryId: string;
};
/** Le produit ou la préparation d'une ligne. */
export type Trouver = (
  source: string,
) =>
  | { kind: "item" | "recipe"; item: RecipeItemOption | undefined; sub: undefined }
  | { kind: "item" | "recipe"; item: undefined; sub: SubRecipeOption | undefined };

/** Une préparation qui utilise déjà cette fiche (même indirectement) ne peut pas y être ajoutée. */
export function preparationsPossibles(subs: SubRecipeOption[], id: string | undefined): SubRecipeOption[] {
  if (!id) return subs;
  const blocked = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of subs)
      if (!blocked.has(r.id) && r.subIds.some((x) => blocked.has(x))) {
        blocked.add(r.id);
        grew = true;
      }
  }
  return subs.filter((r) => !blocked.has(r.id));
}

/** Aperçu par le même moteur que le serveur (decimal.js). */
export function calculerApercu(
  lines: Line[],
  head: EnTete,
  resolve: Trouver,
  contentOf: (it: RecipeItemOption) => ItemContent | null,
) {
  try {
    const costLines = lines.map((l) => {
      const r = resolve(l.source);
      const net = isNum(l.quantity) ? norm(l.quantity) : "0";
      const w = norm(l.waste);
      const quantity = /^\d{1,2}(\.\d{1,2})?$/.test(w) ? grossQuantity(net, w) : net;
      if (r.item)
        return {
          quantity,
          unit: l.unit,
          itemUnit: r.item.unit,
          unitPriceHt: r.item.price,
          itemContent: contentOf(r.item),
        };
      const sub = r.sub;
      if (!sub || !sub.totalCost) return { quantity, unit: l.unit, itemUnit: l.unit, unitPriceHt: null };
      if (l.unit === PORTION_UNIT)
        return {
          quantity,
          unit: l.unit,
          itemUnit: PORTION_UNIT,
          unitPriceHt: new D(sub.totalCost).div(sub.portions).toString(),
        };
      return {
        quantity,
        unit: l.unit,
        itemUnit: sub.yieldUnit ?? l.unit,
        unitPriceHt: sub.yieldQuantity ? new D(sub.totalCost).div(sub.yieldQuantity).toString() : null,
      };
    });
    return computeRecipeCost(
      costLines,
      isNum(head.portions) && !new D(norm(head.portions)).isZero() ? norm(head.portions) : "1",
      /^\d+(\.\d{1,2})?$/.test(norm(head.sellingPriceTtc)) ? norm(head.sellingPriceTtc) : null,
      head.vatRate,
    );
  } catch {
    return null;
  }
}

/** Ce qui part au serveur. */
export function donneesEnvoyees(
  head: EnTete,
  lines: Line[],
  steps: string[],
  extra: { contains: string[]; traces: string[] },
  effectiveFrom: string,
): string {
  return JSON.stringify({
    ...head,
    categoryId: head.categoryId || null,
    steps: steps.map((s) => s.trim()).filter(Boolean),
    allergens: extra.contains,
    allergenTraces: extra.traces,
    effectiveFrom: effectiveFrom || null,
    yieldQuantity: head.yieldQuantity.trim() || null,
    yieldUnit: head.yieldQuantity.trim() ? head.yieldUnit || null : null,
    targetMarginPct: head.targetMarginPct.trim() || null,
    lines: lines.map((l) => {
      const [kind, id] = l.source.split(":");
      return {
        itemId: kind === "item" ? id : null,
        subRecipeId: kind === "recipe" ? id : null,
        quantity: norm(l.quantity),
        unit: l.unit,
        wastePct: norm(l.waste) || null,
      };
    }),
  });
}

/** Une unité probablement fausse (250 kg pour 250 g), ou null. */
export function douteSur(head: EnTete, lines: Line[], resolve: Trouver) {
  const yields = isNum(head.yieldQuantity);
  return recipeDoubt({
    preparation: head.course === "preparation",
    portions: isNum(head.portions) ? norm(head.portions) : "0",
    yieldQuantity: yields ? norm(head.yieldQuantity) : null,
    yieldUnit: yields ? head.yieldUnit || "kg" : null,
    lines: lines.flatMap((l) => {
      const r = resolve(l.source);
      const name = r.item?.name ?? r.sub?.name;
      return name && isNum(l.quantity) ? [{ name, quantity: norm(l.quantity), unit: l.unit }] : [];
    }),
  });
}
