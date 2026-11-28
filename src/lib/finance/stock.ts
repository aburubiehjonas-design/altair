import { D, toDecimal, FinancialInputError, type DecimalInput } from "./decimal";
import { Money } from "./money";
import { assertKnownVatRate } from "./vat";

/**
 * Stocks et fiches techniques (FINANCIAL_RULES §10).
 * Aucun arrondi intermédiaire : les coûts sont arrondis au centime à l'affichage ou au stockage final.
 */

const FACTORS: Record<string, { base: string; factor: string }> = {
  kg: { base: "kg", factor: "1" }, g: { base: "kg", factor: "0.001" },
  L: { base: "L", factor: "1" }, cl: { base: "L", factor: "0.01" },
};

/** Unités dans lesquelles on peut exprimer une quantité d'un article acheté dans `itemUnit`. */
export function compatibleUnits(itemUnit: string): string[] {
  const f = FACTORS[itemUnit];
  return f ? Object.entries(FACTORS).filter(([, v]) => v.base === f.base).map(([u]) => u) : [itemUnit];
}

/** Convertit une quantité vers l'unité d'achat (g → kg, cl → L). Refuse les unités incompatibles. */
export function convertQuantity(quantity: DecimalInput, from: string, to: string): D {
  const q = toDecimal(quantity, "quantité");
  if (from === to) return q;
  const a = FACTORS[from], b = FACTORS[to];
  if (!a || !b || a.base !== b.base) throw new FinancialInputError(`Unités incompatibles : ${from} → ${to}`);
  return q.times(a.factor).div(b.factor);
}

export interface RecipeLineCost { quantity: string; unit: string; itemUnit: string; unitPriceHt: string | null }
export interface RecipeCost {
  /** null si au moins un ingrédient n'a pas de prix connu (« Donnée manquante »). */
  totalCost: Money | null;
  costPerPortion: Money | null;
  lineCosts: (Money | null)[];
  missingPrices: number;
  sellingPriceHt: Money | null;
  /** Coût matière ÷ prix de vente HT × 100, arrondi à 0,1. */
  foodCostPct: D | null;
  marginPerPortionHt: Money | null;
  /** Coefficient multiplicateur : prix de vente HT ÷ coût matière par portion, arrondi à 0,01. */
  coefficient: D | null;
}

export function computeRecipeCost(lines: readonly RecipeLineCost[], portions: DecimalInput, sellingPriceTtc: string | null, vatRate: DecimalInput): RecipeCost {
  const p = toDecimal(portions, "portions");
  if (p.lte(0)) throw new FinancialInputError("Le nombre de portions doit être positif.");
  const rate = assertKnownVatRate(vatRate);
  const lineCosts = lines.map((l) => (l.unitPriceHt === null ? null : Money.of(convertQuantity(l.quantity, l.unit, l.itemUnit).times(toDecimal(l.unitPriceHt, "prix")))));
  const missingPrices = lineCosts.filter((c) => c === null).length;
  const totalCost = missingPrices || !lines.length ? null : Money.sum(lineCosts as Money[]);
  const costPerPortion = totalCost ? totalCost.div(p) : null;
  const sellingPriceHt = sellingPriceTtc ? Money.of(sellingPriceTtc).div(new D(1).plus(rate)) : null;
  const ok = costPerPortion && sellingPriceHt && !sellingPriceHt.isZero();
  return {
    totalCost, costPerPortion, lineCosts, missingPrices, sellingPriceHt,
    foodCostPct: ok ? costPerPortion!.amount.div(sellingPriceHt!.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP) : null,
    marginPerPortionHt: ok ? sellingPriceHt!.sub(costPerPortion!) : null,
    coefficient: ok && !costPerPortion!.isZero() ? sellingPriceHt!.amount.div(costPerPortion!.amount).toDecimalPlaces(2, D.ROUND_HALF_UP) : null,
  };
}

/** Valeur d'une ligne d'inventaire : quantité × coût unitaire, arrondie au centime. */
export function inventoryLineValue(quantity: DecimalInput, unitCost: DecimalInput | null): Money | null {
  return unitCost === null ? null : Money.of(toDecimal(quantity, "quantité").times(toDecimal(unitCost, "coût"))).round();
}

/** Consommation réelle = stock initial + achats de la période − stock final. */
export function consumption(opening: Money, purchases: Money, closing: Money): Money {
  return opening.add(purchases).sub(closing);
}
