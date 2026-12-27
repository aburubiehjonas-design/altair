/** Écart de stock (FIN-STOCK-006) : totaux en Figures « estimées », avertissements et rotation en valeur. Aucune lecture en base. */
import { pluriel } from "@/lib/format/pluriel";
import {
  Money,
  turnover,
  valuationLabel,
  type DataStatus,
  type Figure,
  type Period,
  type Reliability,
} from "@/lib/finance";
import { sumLosses } from "@/lib/stock/food-cost";
import { THEORETICAL_MENTION } from "@/lib/services/purchasing/sales-recipes";
import {
  isClosingIncomplete,
  uncountedCloseWarning,
  uncountedPurchaseWarnings,
  unitChangedWarning,
  weakest,
  type GapRow,
} from "@/lib/services/purchasing/ecart-stock-commun";
import type { Consumption, Theoretical } from "@/lib/services/purchasing/ecart-stock-lignes";

const eurFigure = (
  key: string,
  label: string,
  value: Money | null,
  period: Period,
  formula: string,
  sources: string[],
  reliability: Reliability,
  isDemo: boolean,
  warnings: string[] = [],
  status: DataStatus = "estimated",
): Figure => ({
  key,
  label,
  value: value ? value.toFixed() : null,
  unit: "EUR",
  status: value === null ? "missing" : status,
  reliability: value === null ? "none" : reliability,
  formula,
  sources,
  period,
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings,
  isDemo,
});

export function gapFigures({
  rows,
  cons,
  theo,
  method,
  coverage,
  period,
  periodDays,
  emptyDays,
  isDemo,
  staffMeals,
}: {
  rows: GapRow[];
  cons: Consumption;
  theo: Theoretical;
  method: Parameters<typeof valuationLabel>[0];
  coverage: Figure;
  period: Period;
  periodDays: number;
  /** Jours d'ouverture habituels sans aucune vente reçue (C19-127). */
  emptyDays: number;
  isDemo: boolean;
  /** Avertissement des repas du personnel, vide s'il n'y en a pas. */
  staffMeals: string[];
}) {
  const a = cons.opening,
    b = cons.closing,
    t = theo.theoretical;
  const aLines = new Map(a.lines.map((l) => [l.line.itemId, l]));
  const sum = (pick: (r: GapRow) => Money | null, filter: (r: GapRow) => boolean = () => true) => {
    const xs = rows.filter((r) => !r.uncountedAtClose && filter(r)).map(pick);
    const valued = xs.filter((x): x is Money => x !== null);
    // Aucune ligne, ou aucune ligne valorisée : « Donnée manquante », jamais 0 (CLAUDE.md).
    return {
      total: valued.length ? Money.sum(valued).round() : null,
      unvalued: xs.length - valued.length,
      n: xs.length,
    };
  };
  const rel = weakest([coverage.reliability, ...rows.map((r) => r.reliability)]);
  const label = valuationLabel(method);
  const sources = [
    "Inventaires validés (quantités et coûts figés)",
    "Factures d'achat et réceptions",
    "Pertes déclarées",
    "Ventes × fiches techniques",
  ];
  const excluded = rows.filter((r) => r.uncountedAtClose),
    changed = excluded.filter((r) => r.unitChanged).length,
    uncounted = excluded.length - changed;
  // Plus de la moitié des produits du début non recomptés ou convertis : l'inventaire de fin est partiel, aucun total n'est fiable.
  const closingIncomplete = isClosingIncomplete(excluded.length, aLines.size);
  const countWarnings = [
    ...uncountedCloseWarning(uncounted, b.inv.countDate),
    ...unitChangedWarning(changed),
    ...uncountedPurchaseWarnings(rows),
  ];
  const unvaluedWarn = (u: number) => [
    ...countWarnings,
    ...(u ? [`${pluriel(u, "ligne sans coût connu exclue", "lignes sans coût connu exclues")} du total.`] : []),
  ];
  const actualT = sum((r) => r.values.actual),
    lostT = sumLosses(
      rows.filter((r) => !r.uncountedAtClose).map((r) => ({ hasLoss: !r.lost.isZero(), values: r.values })),
    );
  const theoT = sum(
      (r) => r.values.theoretical,
      (r) => r.covered,
    ),
    unexT = sum(
      (r) => r.values.unexplained,
      (r) => r.covered,
    );
  const noSales = t.byItem === null;
  // Ventes présentes mais aucune associée à une fiche (ni déclarée hors stock) : rien n'est mesuré, l'écart n'est pas 0.
  const noCoverage = !noSales && t.coverage.coveredHt.isZero();
  const theoMissing = noSales || noCoverage || theoT.total === null,
    unexMissing = noSales || noCoverage || unexT.total === null;
  const noCovWarn =
    noCoverage || !theoT.n
      ? [
          "Aucune vente de la période associée à une fiche : associer les produits vendus à leurs fiches (Menus > Ventes ↔ fiches).",
        ]
      : [];
  // Au moins un cinquième des jours sans ventes reçues : l'écart ne dit plus rien de la cuisine, ni alerte ni « moins bon ».
  const salesIncomplete = !unexMissing && emptyDays * 5 >= periodDays;
  const gapRel: Reliability = !noSales && emptyDays ? weakest([rel, "low"]) : rel;
  const emptyWarn =
    !noSales && emptyDays
      ? [
          `Aucune vente reçue sur ${pluriel(emptyDays, "jour d'ouverture habituel", "jours d'ouverture habituels")} : si le restaurant était ouvert, l'écart est surestimé.`,
        ]
      : [];
  const figures = {
    actual: eurFigure(
      "gap.actual",
      "Consommation réelle valorisée",
      closingIncomplete ? null : actualT.total,
      period,
      `Σ (stock initial + entrées − stock final) × coût unitaire (${label}, figé à l'inventaire final)`,
      sources,
      rel,
      isDemo,
      unvaluedWarn(actualT.unvalued),
    ),
    theoretical: eurFigure(
      "gap.theoretical",
      "Consommation théorique valorisée",
      theoMissing || closingIncomplete ? null : theoT.total,
      period,
      "Σ ventes × fiches (produits couverts) × coût unitaire",
      sources,
      gapRel,
      isDemo,
      [...emptyWarn, THEORETICAL_MENTION, ...(noSales ? [] : noCovWarn), ...unvaluedWarn(theoT.unvalued)],
    ),
    lost: eurFigure(
      "gap.lost",
      "Pertes déclarées valorisées",
      closingIncomplete ? null : lostT.value,
      period,
      "Σ pertes non annulées × coût unitaire",
      sources,
      rel,
      isDemo,
      unvaluedWarn(lostT.unvalued),
    ),
    unexplained: eurFigure(
      "gap.unexplained",
      "Écart inexpliqué",
      unexMissing || closingIncomplete ? null : unexT.total,
      period,
      "Σ (réel − pertes − théorique) × coût unitaire, produits couverts par les fiches",
      sources,
      gapRel,
      isDemo,
      [
        ...emptyWarn,
        ...(noSales ? ["Aucune vente importée sur la période."] : noCovWarn),
        "Positif = plus consommé qu'attendu (portions, gaspillage non déclaré, vol, ventes non importées).",
        ...staffMeals,
        ...unvaluedWarn(unexT.unvalued),
      ],
    ),
    coverage,
  };
  const valueTurn = turnover(
    cons.total.consumption.amount,
    a.inv.totalValue ?? "0",
    b.inv.totalValue ?? "0",
    periodDays,
  );
  // Inventaire de fin partiel : la consommation est surestimée comme les autres totaux, la rotation aussi (C03-296).
  const rotation = closingIncomplete ? null : valueTurn.rotation;
  const rotationFigure: Figure = {
    key: "gap.rotation",
    label: "Rotation du stock (en valeur)",
    value: rotation?.toFixed(2) ?? null,
    unit: "count",
    status: rotation === null ? "missing" : "estimated",
    reliability: rotation === null ? "none" : "medium",
    formula:
      "Consommation réelle valorisée (par catégorie) ÷ ((valeur inventaire initial + valeur inventaire final) ÷ 2)",
    sources: ["Inventaires validés", "Factures d'achat"],
    period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: closingIncomplete
      ? countWarnings
      : valueTurn.daysOfStock
        ? [
            `Soit ${valueTurn.daysOfStock.toString().replace(".", ",")} jours de stock sur ${periodDays} jours.`,
            // Un produit pas recompté vaut 0 dans l'inventaire de fin : la rotation est trop rapide, il faut le dire (C12-197).
            ...countWarnings,
          ]
        : ["Stock moyen nul ou consommation négative : rotation non calculable."],
    isDemo,
  };
  return {
    figures,
    closingIncomplete,
    /** Trop de jours sans ventes reçues pour juger l'écart (C19-127). */
    salesIncomplete,
    uncountedAtClose: uncounted,
    countWarnings,
    rotation: { ...valueTurn, figure: rotationFigure },
  };
}
