/**
 * Ratio matière (v0.393, lot 4 Achats) : ce que la cuisine et le bar ont réellement consommé, rapporté au chiffre
 * d'affaires HT de la même période, comparé à ce que les ventes × fiches techniques auraient dû consommer.
 *
 * - Consommation matière = alimentaire (solide alimentaire) + boissons (liquide). Le non alimentaire (entretien, emballages)
 *   n'entre pas dans le ratio matière : c'est une charge d'exploitation, montrée à part.
 * - Ratio réel = consommation matière réelle ÷ CA HT × 100 ; ratio théorique = consommation théorique ÷ CA HT × 100.
 * - CA absent (aucune vente de caisse sur la période) : ratios « Donnée manquante », jamais 0 ni une valeur inventée.
 * Estimation de gestion : Pennylane reste la comptabilité officielle, Cashpad la caisse officielle.
 */
import { pluriel } from "@/lib/format/pluriel";
import { D, Money, type DataStatus, type Figure, type Period, type Reliability } from "@/lib/finance";
import { inventoryGroupOf, type InventoryGroup } from "./inventory-groups";

export const MATIERE_GROUPS: readonly InventoryGroup[] = ["solide_alimentaire", "liquide"];

export interface FoodCostRow {
  category: string;
  covered: boolean;
  /** Faux : aucune perte déclarée sur ce produit, son prix inconnu ne manque pas au total des pertes. */
  hasLoss?: boolean;
  values: {
    opening: Money | null;
    purchased: Money | null;
    closing: Money | null;
    actual: Money | null;
    lost: Money | null;
    theoretical: Money | null;
    unexplained: Money | null;
  };
}

export interface FoodCostSales {
  /** CA HT de la période ; null = aucune vente connue. */
  amountHt: Money | null;
  /** Jours avec au moins une vente, sur `periodDays`. */
  daysWithSales: number;
  sources: string[];
  lastSyncAt: string | null;
}

export type Sum = { value: Money | null; unvalued: number; n: number };
const sumOf = (xs: (Money | null)[]): Sum => {
  const valued = xs.filter((x): x is Money => x !== null);
  return { value: valued.length ? Money.sum(valued).round() : null, unvalued: xs.length - valued.length, n: xs.length };
};

/**
 * Pertes déclarées : seuls les produits qui en ont comptent. Une perte au prix inconnu disparaissait derrière les produits sans
 * perte, et le total affichait « 0,00 € » (C03-344) : il devient « Donnée manquante ». Aucune perte du tout : 0 € est vrai.
 */
export function sumLosses(rows: readonly { hasLoss?: boolean; values: { lost: Money | null } }[]): Sum {
  const lost = rows.filter((r) => r.hasLoss !== false);
  if (rows.length && !lost.length) return { value: Money.zero(), unvalued: 0, n: rows.length };
  return sumOf(lost.map((r) => r.values.lost));
}

export interface GroupLine {
  group: InventoryGroup;
  opening: Sum;
  purchased: Sum;
  closing: Sum;
  actual: Sum;
  lost: Sum;
  /** Produits couverts par une fiche seulement. */
  theoretical: Sum;
  unexplained: Sum;
}

/** Totaux par groupe d'inventaire (liquide, solide alimentaire, non alimentaire), valorisés au coût unitaire de l'inventaire final. */
export function foodCostByGroup(rows: readonly FoodCostRow[]): GroupLine[] {
  const groups: InventoryGroup[] = ["solide_alimentaire", "liquide", "solide_non_alimentaire"];
  return groups.map((group) => {
    const rs = rows.filter((r) => inventoryGroupOf(r.category) === group);
    const cov = rs.filter((r) => r.covered);
    return {
      group,
      opening: sumOf(rs.map((r) => r.values.opening)),
      purchased: sumOf(rs.map((r) => r.values.purchased)),
      closing: sumOf(rs.map((r) => r.values.closing)),
      actual: sumOf(rs.map((r) => r.values.actual)),
      lost: sumLosses(rs),
      theoretical: sumOf(cov.map((r) => r.values.theoretical)),
      unexplained: sumOf(cov.map((r) => r.values.unexplained)),
    };
  });
}

/** Pourcentage arrondi à 0,1 point (demi au-dessus) ; null si une donnée manque ou si le CA n'est pas strictement positif. */
export function ratioPct(part: Money | null, revenue: Money | null): D | null {
  if (part === null || revenue === null || !revenue.amount.gt(0)) return null;
  return part.amount.div(revenue.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP);
}

const fig = (
  key: string,
  label: string,
  value: string | null,
  unit: Figure["unit"],
  period: Period,
  formula: string,
  sources: string[],
  reliability: Reliability,
  isDemo: boolean,
  warnings: string[],
  status: DataStatus = "estimated",
  lastSyncAt: string | null = null,
): Figure => ({
  key,
  label,
  value,
  unit,
  status: value === null ? "missing" : status,
  reliability: value === null ? "none" : reliability,
  formula,
  sources,
  period,
  lastSyncAt,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings,
  isDemo,
});

const RANK: Reliability[] = ["high", "medium", "low", "none"];
const weakest = (xs: Reliability[]) =>
  xs.reduce<Reliability>((w, r) => (RANK.indexOf(r) > RANK.indexOf(w) ? r : w), "high");

/**
 * Figures du ratio matière. `sales` = null quand l'utilisateur n'a pas le droit de voir les ventes (le chiffre d'affaires
 * n'est alors ni lu ni affiché). `theoreticalMissing` = aucune vente associée à une fiche (théorique non mesurable).
 */
export function foodCostFigures(input: {
  rows: readonly FoodCostRow[];
  sales: FoodCostSales | null;
  period: Period;
  periodDays: number;
  stockReliability: Reliability;
  theoreticalMissing: boolean;
  isDemo: boolean;
  /** Avertissements du stock à montrer sur chaque chiffre (produits non recomptés exclus, etc.). */
  extraStockWarnings?: readonly string[];
  /** Inventaire de fin partiel (plus de la moitié des produits non recomptés) : chiffres du stock « Donnée manquante ». */
  closingIncomplete?: boolean;
}) {
  const { period, periodDays, isDemo } = input;
  const groups = foodCostByGroup(input.rows);
  const matiere = groups.filter((g) => MATIERE_GROUPS.includes(g.group));
  const merge = (pick: (g: GroupLine) => Sum): Sum => {
    const xs = matiere.map(pick);
    const valued = xs.map((s) => s.value).filter((x): x is Money => x !== null);
    return {
      value: valued.length ? Money.sum(valued) : null,
      unvalued: xs.reduce((n, s) => n + s.unvalued, 0),
      n: xs.reduce((n, s) => n + s.n, 0),
    };
  };
  const gone: Sum = { value: null, unvalued: 0, n: 0 };
  const merged = (pick: (g: GroupLine) => Sum) => (input.closingIncomplete ? gone : merge(pick));
  const actual = merged((g) => g.actual),
    theoretical = merged((g) => g.theoretical),
    allLost = merged((g) => g.lost),
    // Cuisine au prix inconnu et bar sans perte : 0 € ne serait vrai que pour le bar.
    lost = allLost.unvalued && allLost.value?.isZero() ? { ...allLost, value: null } : allLost;
  const food = groups.find((g) => g.group === "solide_alimentaire")!,
    drinks = groups.find((g) => g.group === "liquide")!;
  const stockSources = [
    "Inventaires validés (début et fin de période)",
    "Réceptions et factures d'achat",
    "Pertes déclarées",
  ];
  const extra = input.extraStockWarnings ?? [];
  const unvaluedWarn = (s: Sum) => [
    ...extra,
    ...(s.unvalued
      ? [`${pluriel(s.unvalued, "produit sans coût connu exclu", "produits sans coût connu exclus")} du total.`]
      : []),
  ];

  const salesWarnings: string[] = [];
  let salesReliability: Reliability = "high";
  const revenue = input.sales?.amountHt ?? null;
  if (input.sales && revenue === null) salesWarnings.push("Aucune vente de caisse : Cashpad pas encore branché.");
  if (input.sales && revenue !== null && input.sales.daysWithSales < periodDays) {
    salesWarnings.push(`Ventes connues sur ${pluriel(input.sales.daysWithSales, "jour")} sur ${periodDays}.`);
    if (input.sales.daysWithSales * 2 < periodDays) salesReliability = "low";
    else salesReliability = "medium";
  }
  const revenueFigure = input.sales
    ? fig(
        "foodcost.revenue",
        "Chiffre d'affaires HT",
        revenue?.toFixed() ?? null,
        "EUR",
        period,
        "Σ ventes HT de la caisse sur la période (jours après l'inventaire initial, jusqu'à l'inventaire final inclus)",
        input.sales.sources.length
          ? input.sales.sources
          : ["Ventes de caisse (Cashpad, non branché) ou fichier de ventes importé"],
        salesReliability,
        isDemo,
        salesWarnings,
        "real_unvalidated",
        input.sales.lastSyncAt,
      )
    : null;

  const rel = weakest([input.stockReliability, salesReliability]);
  const actualRatio = input.sales ? ratioPct(actual.value, revenue) : null;
  const theoRatio = input.sales && !input.theoreticalMissing ? ratioPct(theoretical.value, revenue) : null;
  const gapPts = actualRatio !== null && theoRatio !== null ? actualRatio.minus(theoRatio) : null;
  const ratioSources = [...stockSources, "Chiffre d'affaires HT de la caisse"];
  const noSalesRight = input.sales ? [] : ["Réservé à la direction (chiffre d'affaires)."];

  return {
    groups,
    revenue: revenueFigure,
    actual: fig(
      "foodcost.actual",
      "Consommation matière réelle",
      actual.value?.toFixed() ?? null,
      "EUR",
      period,
      "Σ alimentaire + boissons (stock initial + entrées − stock final) × coût unitaire de l'inventaire final",
      stockSources,
      input.stockReliability,
      isDemo,
      unvaluedWarn(actual),
    ),
    food: fig(
      "foodcost.food",
      "Dont alimentaire",
      input.closingIncomplete ? null : (food.actual.value?.toFixed() ?? null),
      "EUR",
      period,
      "Σ solide alimentaire (stock initial + entrées − stock final) × coût unitaire",
      stockSources,
      input.stockReliability,
      isDemo,
      unvaluedWarn(food.actual),
    ),
    drinks: fig(
      "foodcost.drinks",
      "Dont boissons",
      input.closingIncomplete ? null : (drinks.actual.value?.toFixed() ?? null),
      "EUR",
      period,
      "Σ liquide (stock initial + entrées − stock final) × coût unitaire",
      stockSources,
      input.stockReliability,
      isDemo,
      unvaluedWarn(drinks.actual),
    ),
    lost: fig(
      "foodcost.lost",
      "Pertes déclarées (matière)",
      lost.value?.toFixed() ?? null,
      "EUR",
      period,
      "Σ pertes non annulées alimentaire + boissons × coût unitaire",
      stockSources,
      input.stockReliability,
      isDemo,
      unvaluedWarn(lost),
    ),
    actualRatio: fig(
      "foodcost.ratio_actual",
      "Ratio matière réel",
      actualRatio?.toFixed(1) ?? null,
      "percent",
      period,
      "Consommation matière réelle ÷ chiffre d'affaires HT × 100",
      ratioSources,
      rel,
      isDemo,
      [...noSalesRight, ...extra, ...salesWarnings],
    ),
    theoreticalRatio: fig(
      "foodcost.ratio_theoretical",
      "Ratio matière théorique",
      theoRatio?.toFixed(1) ?? null,
      "percent",
      period,
      "Consommation théorique (ventes × fiches techniques, produits couverts) ÷ chiffre d'affaires HT × 100",
      [...ratioSources, "Ventes × fiches techniques"],
      weakest([rel, "medium"]),
      isDemo,
      [...noSalesRight, ...(input.theoreticalMissing ? ["Aucune vente reliée à une fiche technique."] : [])],
    ),
    gapPts: fig(
      "foodcost.gap_pts",
      "Écart réel − théorique (points)",
      gapPts?.toFixed(1) ?? null,
      "percent",
      period,
      "Ratio matière réel − ratio matière théorique",
      ratioSources,
      weakest([rel, "medium"]),
      isDemo,
      ["Positif = plus consommé que prévu par les fiches."],
    ),
  };
}
