/**
 * Objectifs calculés depuis l'historique (FIN-BUDGET-002, v0.140.0) : la direction choisit une base (même mois de
 * l'année précédente, mois précédent, ou chaque jour J−364) et un pourcentage d'évolution ; ALTAIR en déduit le CA,
 * les couverts, les charges, le food cost, le beverage cost et le labor cost visés.
 *
 * Règles (pures, sans flottant) :
 *  - facteur jours f = jours du mois visé ÷ jours de la base (février, mois de 30/31 jours) ;
 *  - CA visé = CA de base × f × (1 + g) ; couverts visés = couverts de base × f × (1 + g), arrondis à l'unité ;
 *  - charges variables (food, beverage, salaires et cotisations) suivent le CA : ratios de la base conservés ;
 *  - autres charges (loyer, énergie, assurances…) = base × f, sans évolution ;
 *  - charges visées = autres charges × f + charges variables × f × (1 + g).
 * Une donnée de base absente donne un objectif « Donnée manquante » (null), jamais 0.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D, toDecimal } from "./decimal";

export type BudgetBasis = "last_year" | "previous_month";
export const BUDGET_BASES: readonly BudgetBasis[] = ["last_year", "previous_month"];
export const isBudgetBasis = (v: unknown): v is BudgetBasis =>
  typeof v === "string" && (BUDGET_BASES as readonly string[]).includes(v);
export const BUDGET_BASIS_LABEL: Record<BudgetBasis, string> = {
  last_year: "Même mois de l'année précédente",
  previous_month: "Mois précédent",
};

/** Pourcentage d'évolution accepté : de −90 % à +500 %, deux décimales au plus. */
export function parseGrowthPct(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const v = typedNumber(raw, "%").replace(/^\+/, "");
  if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(v)) return null;
  const d = toDecimal(v, "évolution");
  if (d.lt(-90) || d.gt(500)) return null;
  return d.toFixed(2);
}

export interface BudgetBase {
  revenueHt: string | null;
  covers: string | null;
  chargesHt: string | null;
  /** Montants HT des charges variables de la base (null : aucune charge de ce type sur la base). */
  food: string | null;
  beverage: string | null;
  payroll: string | null;
  /** CA HT nourriture et boissons de la base quand la caisse les distingue (C19-094) ; sinon le CA total sert de base. */
  foodRevenueHt?: string | null;
  drinksRevenueHt?: string | null;
  days: number;
}

export interface BudgetTargets {
  revenueHt: string | null;
  covers: number | null;
  chargesHt: string | null;
  foodCostPct: string | null;
  beverageCostPct: string | null;
  laborCostPct: string | null;
  /** Parts de calcul, pour l'explication affichée. */
  fixedChargesHt: string | null;
  variableChargesHt: string | null;
  dayFactor: string;
  missing: ("revenueHt" | "covers" | "chargesHt" | "foodCostPct" | "beverageCostPct" | "laborCostPct")[];
}

const dec = (v: string | null, label: string) => (v === null ? null : toDecimal(v, label));

export function targetsFromBase(base: BudgetBase, targetDays: number, growthPct: string): BudgetTargets {
  if (!Number.isInteger(targetDays) || targetDays < 1 || !Number.isInteger(base.days) || base.days < 1)
    throw new Error("Nombre de jours invalide");
  const g = toDecimal(growthPct, "évolution").div(100);
  const f = new D(targetDays).div(base.days);
  // Multiplier avant de diviser : 31 ÷ 30 est périodique, et 2 557,5 couverts devenaient 2 557,4999… arrondis à 2 557.
  const byDays = (x: D) => x.times(targetDays).div(base.days);
  const grown = (x: D) => byDays(x.times(g.plus(1)));
  const rev = dec(base.revenueHt, "CA de base");
  const revOk = rev !== null && rev.gt(0);
  const revenueHt = revOk ? grown(rev).toDecimalPlaces(2) : null;
  const covers = base.covers === null ? null : grown(toDecimal(base.covers, "couverts")).toDecimalPlaces(0).toNumber();
  const ratio = (v: string | null, label: string, sideHt: string | null = null) => {
    const x = dec(v, label);
    if (x === null || !revOk) return null;
    const side = dec(sideHt, "CA de la famille");
    return x
      .div(side?.gt(0) ? side : rev)
      .times(100)
      .toDecimalPlaces(2)
      .toFixed(2);
  };
  const variable = [base.food, base.beverage, base.payroll].reduce<D>(
    (a, v) => (v === null ? a : a.plus(toDecimal(v, "charge variable"))),
    new D(0),
  );
  const charges = dec(base.chargesHt, "charges de base");
  const fixed = charges === null ? null : D.max(charges.minus(variable), 0);
  const chargesHt = fixed === null ? null : byDays(fixed).plus(grown(variable)).toDecimalPlaces(2);
  const t = {
    revenueHt: revenueHt?.toFixed(2) ?? null,
    covers,
    chargesHt: chargesHt?.toFixed(2) ?? null,
    foodCostPct: ratio(base.food, "food", base.foodRevenueHt),
    beverageCostPct: ratio(base.beverage, "beverage", base.drinksRevenueHt),
    laborCostPct: ratio(base.payroll, "salaires"),
  };
  return {
    ...t,
    fixedChargesHt: fixed === null ? null : byDays(fixed).toDecimalPlaces(2).toFixed(2),
    variableChargesHt: charges === null ? null : grown(variable).toDecimalPlaces(2).toFixed(2),
    dayFactor: f.toDecimalPlaces(4).toFixed(4),
    missing: (Object.keys(t) as (keyof typeof t)[]).filter((x) => t[x] === null),
  };
}

/** Objectif du jour : CA du même jour de la semaine il y a 364 jours × (1 + g), au centime. null sans vente ce jour-là. */
export function dayTarget(baseRevenueHt: string | null, growthPct: string): string | null {
  if (baseRevenueHt === null) return null;
  return toDecimal(baseRevenueHt, "CA J−364")
    .times(toDecimal(growthPct, "évolution").div(100).plus(1))
    .toDecimalPlaces(2)
    .toFixed(2);
}
