/** Suivi de la masse salariale : montants affichés. */
import { D } from "./decimal";
import type { Figure, Reliability } from "./data-status";
import { PAYROLL_ESTIMATE_DISCLAIMER, PAYROLL_SOURCES, CHARGE_RATE_SOURCE } from "./payroll-cost";
import { type PayrollTrackingInput, TRACKING_NOT_INCLUDED, type Acc, weakestRel } from "./payroll-tracking-commun";
import type { Avertir, Totaliser } from "./payroll-tracking-totaux";
import type { LireLignes } from "./payroll-tracking-lignes";

/** Montants affichés : prévu, réel, écart, projection. */
export function montants(
  input: PayrollTrackingInput,
  { warnings, P, A, C, R, pT, aT, cT, rT, unconfirmed, base }: LireLignes & Totaliser & Avertir,
) {
  const relOf = (a: Acc, kind: "planned" | "actual"): Reliability =>
    a.valued === 0
      ? "none"
      : a.missing > 0 || (input.pendingClock > 0 && kind === "actual")
        ? "low"
        : kind === "planned" || unconfirmed > 0
          ? "medium"
          : "high";
  const fig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    reliability: Reliability,
    formula: string,
    extra: Partial<Figure> = {},
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit: "EUR",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : reliability,
    formula,
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
    evidence: [],
    warnings: [...warnings, TRACKING_NOT_INCLUDED, PAYROLL_ESTIMATE_DISCLAIMER],
    ...extra,
  });
  const coefNote =
    "× (1 + coefficient de charges patronales ÷ 100), version en vigueur le jour travaillé (à valider par l'expert-comptable)";
  const plannedLoaded = fig(
    "payroll_planned_loaded",
    "Masse salariale chargée prévue",
    pT.loaded,
    "forecast",
    relOf(P, "planned"),
    `Σ heures planifiées × taux horaire brut du contrat ${coefNote}`,
  );
  const plannedGross = fig(
    "payroll_planned_gross",
    "Masse salariale brute prévue",
    pT.gross,
    "forecast",
    relOf(P, "planned"),
    "Σ heures planifiées × taux horaire brut du contrat en vigueur le jour planifié",
  );
  const actualLoaded = fig(
    "payroll_actual_loaded",
    "Masse salariale chargée réelle estimée",
    aT.loaded,
    "estimated",
    relOf(A, "actual"),
    `Σ heures validées, sinon pointées × taux horaire brut du contrat ${coefNote}`,
  );
  const actualGross = fig(
    "payroll_actual_gross",
    "Masse salariale brute réelle estimée",
    aT.gross,
    "estimated",
    relOf(A, "actual"),
    "Σ heures validées, sinon pointées × taux horaire brut du contrat en vigueur le jour travaillé",
  );
  const comparablePlannedLoaded = fig(
    "payroll_comparable_planned",
    "Prévu sur les jours réalisés",
    cT.loaded,
    "forecast",
    relOf(C, "planned"),
    "Masse salariale chargée prévue, limitée aux personnes et aux jours où le réel est connu",
  );
  const varianceValue = aT.loaded !== null && cT.loaded !== null ? new D(aT.loaded).minus(cT.loaded).toFixed(2) : null;
  const variance = fig(
    "payroll_variance",
    "Écart réel − prévu",
    varianceValue,
    "estimated",
    weakestRel(relOf(A, "actual"), relOf(C, "planned")),
    "Masse salariale chargée réelle estimée − prévue, sur les mêmes personnes et les mêmes jours (positif : plus cher que prévu)",
  );
  const projValue =
    aT.loaded !== null && (rT.loaded !== null || (R.minutes === 0 && R.items === 0))
      ? new D(aT.loaded).plus(rT.loaded ?? "0").toFixed(2)
      : null;
  const projection = fig(
    "payroll_projection",
    "Projection fin de période",
    projValue,
    "forecast",
    weakestRel(relOf(A, "actual"), R.minutes ? "medium" : "high"),
    "Réel estimé à date + prévu (planning) des shifts d'aujourd'hui pas encore pointés et des jours restants de la période",
  );

  return {
    fig,
    coefNote,
    plannedLoaded,
    plannedGross,
    actualLoaded,
    actualGross,
    comparablePlannedLoaded,
    variance,
    projection,
  };
}
export type Montants = ReturnType<typeof montants>;
