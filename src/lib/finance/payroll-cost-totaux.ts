/** Masse salariale estimée : totaux de tous les établissements. */
import { pluriel } from "@/lib/format/pluriel";
import { Money } from "./money";
import type { Figure, Reliability } from "./data-status";
import {
  type PayrollEstablishmentEstimate,
  PAYROLL_ESTIMATE_DISCLAIMER,
  PAYROLL_SOURCES,
  CHARGE_RATE_SOURCE,
  PAYROLL_NOT_DISCLOSED,
  COEFFICIENT_MISSING,
  weakestReliability,
} from "./payroll-cost-commun";
import type { Contexte } from "./payroll-cost-heures";

/** Totaux brut et chargé, masqués dès qu'un établissement l'est. */
export function totaliser(byEstablishment: PayrollEstablishmentEstimate[], base: Contexte["base"]) {
  const confidential = byEstablishment.some((e) => e.confidential);
  const hasGrossAny = byEstablishment.some((e) => e.confidential || e.grossHt.value !== null);
  const withGross = byEstablishment.filter((e) => e.grossHt.value !== null);
  const withLoaded = byEstablishment.filter((e) => e.loadedHt.value !== null);
  const lacking =
    withGross.filter((e) => e.loadedHt.value === null).length +
    byEstablishment.filter((e) => e.confidential && !e.injected).length;
  const sum = (xs: PayrollEstablishmentEstimate[], k: "grossHt" | "loadedHt") =>
    Money.sum(xs.map((e) => Money.of(e[k].value!))).toFixed();
  const totalRel = (xs: PayrollEstablishmentEstimate[], k: "grossHt" | "loadedHt"): Reliability =>
    !xs.length ? "none" : k === "loadedHt" && lacking ? "low" : weakestReliability(xs.map((e) => e[k].reliability));
  const totalWarnings = [
    ...(lacking
      ? [
          `${pluriel(lacking, "établissement")} sans coefficient de charges patronales : leur masse salariale chargée est « Donnée manquante » et n'est pas injectée.`,
        ]
      : []),
    ...[...new Set(byEstablishment.flatMap((e) => e.warnings))],
  ];
  const grossHt: Figure = {
    ...base,
    key: "payroll_gross",
    label: "Masse salariale brute estimée",
    value: withGross.length ? sum(withGross, "grossHt") : null,
    unit: "EUR",
    status: withGross.length ? "estimated" : "missing",
    reliability: totalRel(withGross, "grossHt"),
    formula: withGross[0]?.grossHt.formula ?? "Σ heures retenues × taux horaire brut du contrat",
    sources: PAYROLL_SOURCES,
    evidence: [...new Set(withGross.flatMap((e) => e.grossHt.evidence))],
    warnings: withGross.length
      ? [
          ...[...new Set(byEstablishment.flatMap((e) => e.warnings))].filter(
            (w) => !w.startsWith("Coefficient") && w !== COEFFICIENT_MISSING,
          ),
          PAYROLL_ESTIMATE_DISCLAIMER,
        ]
      : ["Aucune heure de travail avec un salaire horaire sur la période."],
  };
  const loadedHt: Figure = {
    ...base,
    key: "payroll_loaded",
    label: "Masse salariale chargée estimée",
    value: withLoaded.length ? sum(withLoaded, "loadedHt") : null,
    unit: "EUR",
    status: withLoaded.length ? "estimated" : "missing",
    reliability: totalRel(withLoaded, "loadedHt"),
    formula:
      "Masse salariale brute estimée × (1 + coefficient de charges patronales ÷ 100), coefficient en vigueur le jour travaillé, + cotisations patronales sur les repas validés (à valider par l'expert-comptable)",
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
    evidence: [...new Set(withLoaded.flatMap((e) => e.loadedHt.evidence))],
    warnings: withLoaded.length
      ? [...totalWarnings, PAYROLL_ESTIMATE_DISCLAIMER]
      : withGross.length
        ? [COEFFICIENT_MISSING]
        : grossHt.warnings,
  };
  if (confidential) {
    // Un total qui inclut un établissement masqué permettrait de retrouver son montant par différence.
    const grossEsts = byEstablishment.filter((e) => e.confidential || e.grossHt.value !== null);
    const loadedEsts = byEstablishment.filter((e) => e.injected || e.loadedHt.value !== null);
    Object.assign(grossHt, {
      value: null,
      status: grossEsts.length ? "estimated" : "missing",
      reliability: weakestReliability(grossEsts.map((e) => e.grossHt.reliability)),
      evidence: [],
      warnings: [PAYROLL_NOT_DISCLOSED, PAYROLL_ESTIMATE_DISCLAIMER],
    });
    Object.assign(loadedHt, {
      value: null,
      status: loadedEsts.length ? "estimated" : "missing",
      reliability: loadedEsts.length
        ? lacking
          ? "low"
          : weakestReliability(loadedEsts.map((e) => e.reliability))
        : "none",
      evidence: [],
      warnings: [PAYROLL_NOT_DISCLOSED, ...(lacking ? [COEFFICIENT_MISSING] : []), PAYROLL_ESTIMATE_DISCLAIMER],
    });
  }
  return { grossHt, loadedHt, lacking, hasGrossAny, confidential, totalWarnings };
}
