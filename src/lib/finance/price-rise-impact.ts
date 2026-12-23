import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";
import type { Figure, Period } from "./data-status";
import { addDays } from "./recurrence";
import { ANNUAL_IMPACT_DISCLAIMER } from "./price-rise";
import type { RecipeCost } from "./stock";

/**
 * Alertes de hausse de prix (v0.397, lot Achats 5) : surcoût annuel total, effet d'une hausse sur une fiche technique,
 * fournisseur moins cher connu. Calculs exacts (decimal.js) ; tout est une estimation de gestion, jamais un résultat comptable.
 */

/** Surcoût annuel total des hausses en alerte : somme des impacts connus ; une hausse sans impact chiffrable est signalée, jamais comptée 0. */
export function totalRiseImpact(
  impacts: readonly Figure[],
  today: string,
  isDemo: boolean,
  computedAt?: string,
): Figure {
  const period: Period = { from: addDays(today, -364), to: today };
  const known = impacts.filter((f) => f.value !== null);
  const unknown = impacts.length - known.length;
  const base = {
    key: "purchases.annual_rise_total",
    label: "Surcoût annuel des hausses en alerte (à volume constant)",
    unit: "EUR" as const,
    period,
    formula: "Somme, pour chaque produit en hausse, de (P1 − P0) × quantité nette achetée sur 12 mois",
    sources: ["Factures d'achat, réceptions et mercuriales — module ALTAIR Achats"],
    lastSyncAt: null,
    computedAt: computedAt ?? new Date().toISOString(),
    validation: "not_validated" as const,
    evidence: [],
    isDemo,
  };
  if (!known.length)
    return {
      ...base,
      value: null,
      status: "missing",
      reliability: "none",
      warnings: [
        impacts.length
          ? "Aucune quantité achetée sur 12 mois pour les produits en hausse."
          : "Aucune hausse en alerte.",
        ANNUAL_IMPACT_DISCLAIMER,
      ],
    };
  const sum = known.reduce((acc, f) => acc.add(Money.of(f.value!)), Money.zero());
  const low = known.some((f) => f.reliability !== "high");
  return {
    ...base,
    value: sum.round().toFixed(),
    status: "estimated",
    reliability: unknown || low ? "medium" : "high",
    warnings: [
      ...(unknown
        ? [`${pluriel(unknown, "produit")} en hausse sans quantité achetée sur 12 mois : hors du compte.`]
        : []),
      "À volume constant.",
      ANNUAL_IMPACT_DISCLAIMER,
    ],
  };
}

export interface RecipeRiseImpact {
  /** Coût matière par portion avant (prix de référence P0) et après (prix actuel P1). */
  costBefore: Money;
  costAfter: Money;
  extraPerPortion: Money;
  /** Marge brute HT par portion et coût matière en % : null pour une préparation sans prix de vente. */
  marginBefore: Money | null;
  marginAfter: Money | null;
  foodCostBefore: D | null;
  foodCostAfter: D | null;
}

/** Effet d'une hausse sur une fiche : null si la fiche n'a pas de coût calculable (prix manquant, boucle) ou si son coût ne change pas. */
export function recipeRiseImpact(before: RecipeCost, after: RecipeCost): RecipeRiseImpact | null {
  if (!before.costPerPortion || !after.costPerPortion) return null;
  const extra = after.costPerPortion.sub(before.costPerPortion);
  if (extra.isZero()) return null;
  return {
    costBefore: before.costPerPortion,
    costAfter: after.costPerPortion,
    extraPerPortion: extra,
    marginBefore: before.marginPerPortionHt,
    marginAfter: after.marginPerPortionHt,
    foodCostBefore: before.foodCostPct,
    foodCostAfter: after.foodCostPct,
  };
}

/**
 * Fournisseur moins cher connu : meilleure offre commandable d'un AUTRE fournisseur que celui de la hausse, strictement
 * moins chère que le prix actuel ramené à la même base (par kg, par L…). null si aucune.
 */
export function cheaperSupplier<
  T extends { supplierId: string; supplierName: string; normalized: D | null; excluded: boolean },
>(
  offers: readonly T[],
  current: { supplierId: string | null; supplierName: string | null; normalized: DecimalInput | null },
): (T & { normalized: D; gapPct: D }) | null {
  if (current.normalized === null) return null;
  const cur = toDecimal(current.normalized, "prix actuel");
  if (!cur.gt(0)) return null;
  const same = (o: T) =>
    (current.supplierId !== null && o.supplierId === current.supplierId) ||
    (current.supplierName !== null &&
      o.supplierName.trim().toLowerCase() === current.supplierName.trim().toLowerCase());
  let best: (T & { normalized: D }) | null = null;
  for (const o of offers) {
    if (o.excluded || o.normalized === null || same(o) || !o.normalized.lt(cur)) continue;
    if (!best || o.normalized.lt(best.normalized)) best = o as T & { normalized: D };
  }
  return best
    ? { ...best, gapPct: best.normalized.minus(cur).div(cur).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP) }
    : null;
}
