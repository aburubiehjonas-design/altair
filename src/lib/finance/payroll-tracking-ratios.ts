/** Suivi de la masse salariale : ventes, ratios, seuil, primes et repas. */
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import type { Figure } from "./data-status";
import { PAYROLL_ESTIMATE_DISCLAIMER, PAYROLL_SOURCES, CHARGE_RATE_SOURCE } from "./payroll-cost";
import { type PayrollTrackingInput, TRACKING_NOT_INCLUDED, toAmounts, ratio } from "./payroll-tracking-commun";
import type { JourParJour } from "./payroll-tracking-groupes";
import type { LireLignes } from "./payroll-tracking-lignes";
import type { Montants } from "./payroll-tracking-chiffres";
import type { Totaliser } from "./payroll-tracking-totaux";

/** Ventes, ratios masse salariale sur chiffre d'affaires et seuil d'alerte. */
export function ratiosSurLesVentes(
  input: PayrollTrackingInput,
  { days, base, window, workedDates, sales }: LireLignes & JourParJour,
) {
  const salesDays = sales ? window.filter((d) => sales.has(d)) : [];
  const salesValue = salesDays.length ? Money.sum(salesDays.map((d) => Money.of(sales!.get(d)!))).toFixed() : null;
  const salesHt: Figure = {
    ...base,
    key: "sales_ht",
    label: "Chiffre d'affaires HT importé",
    value: salesValue,
    unit: "EUR",
    status: salesValue ? "real_unvalidated" : "missing",
    reliability: salesValue ? "medium" : "none",
    formula: "Σ ventes HT importées sur les jours de la période",
    sources: ["Ventes importées — module ALTAIR Ventes"],
    evidence: [],
    warnings: salesValue
      ? [`${pluriel(salesDays.length, "jour")} avec des ventes sur ${window.length}.`]
      : [sales ? "Aucune vente importée sur la période." : "Ventes non visibles avec votre rôle."],
  };
  // Ratios sur les jours qui ont à la fois le réel chargé et le CA (sinon le ratio mélangerait des jours différents).
  const both = days.filter(
    (d) => workedDates.has(d.date) && d.unconfirmedMinutes === 0 && d.actual?.loaded != null && d.salesHt !== null,
  );
  const sumOf = (xs: (string | null)[]) => Money.sum(xs.map((x) => Money.of(x!))).toFixed();
  const ratioA = both.length
    ? ratio(sumOf(both.map((d) => d.actual!.loaded)), sumOf(both.map((d) => d.salesHt)))
    : null;
  const bothP = days.filter((d) => d.planned.loaded !== null && d.salesHt !== null);
  const ratioP = bothP.length
    ? ratio(sumOf(bothP.map((d) => d.planned.loaded)), sumOf(bothP.map((d) => d.salesHt)))
    : null;
  const pctFig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    formula: string,
    n: number,
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit: "percent",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : "low",
    formula,
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE, "Ventes importées — module ALTAIR Ventes"],
    evidence: [],
    warnings:
      value === null
        ? [
            "Il faut, sur au moins un jour, la masse salariale chargée (heures toutes validées ou pointées) et des ventes importées.",
          ]
        : [`Calculé sur ${pluriel(n, "jour")} qui ont les deux.`, TRACKING_NOT_INCLUDED],
  });
  const ratioActual = pctFig(
    "labor_ratio_actual",
    "Masse salariale / CA (réel)",
    ratioA,
    "estimated",
    "Σ masse salariale chargée réelle estimée ÷ Σ CA HT importé × 100, jours complets (toutes les heures planifiées validées ou pointées) qui ont les deux",
    both.length,
  );
  const ratioPlanned = pctFig(
    "labor_ratio_planned",
    "Masse salariale / CA (planning)",
    ratioP,
    "forecast",
    "Σ masse salariale chargée prévue ÷ Σ CA HT importé × 100, jours qui ont les deux",
    bothP.length,
  );
  const threshold: Figure = {
    ...base,
    key: "labor_alert_pct",
    label: "Seuil d'alerte masse salariale / CA",
    value: input.threshold ? new D(input.threshold.pct).toFixed(2) : null,
    unit: "percent",
    status: input.threshold ? "estimated" : "missing",
    reliability: input.threshold ? "medium" : "none",
    formula: "Seuil saisi dans les paramètres de masse salariale, sinon objectif coût du personnel du budget du mois",
    sources: [
      input.threshold?.source === "budget"
        ? "Budget du mois (objectif coût du personnel)"
        : "Paramètres de masse salariale",
    ],
    evidence: [],
    warnings: input.threshold
      ? []
      : ["Aucun seuil ni objectif coût du personnel au budget : aucune alerte (ALTAIR n'invente pas de seuil)."],
  };

  return { salesHt, sumOf, ratioActual, ratioPlanned, threshold };
}

/** Primes et avantages en nature. */
export function primesEtRepas({ fig, coefNote, X, extras }: LireLignes & Totaliser & Montants) {
  const xT = toAmounts(X);
  const primes = extras.filter((x) => x.kind === "prime").length,
    meals = extras.filter((x) => x.kind === "repas").length;
  const extrasFig = fig(
    "payroll_extras",
    "Primes et avantages en nature",
    extras.length ? xT.loaded : null,
    "estimated",
    extras.length ? (X.noCoef ? "low" : "medium") : "medium",
    `Σ primes saisies (+ 10 % de congés payés) + cotisations patronales sur les repas validés (avantage en nature), ${coefNote}`,
    {
      warnings: extras.length
        ? [
            `${pluriel(primes, "prime")}, ${pluriel(meals, "service")} avec repas.`,
            "Valeur du repas et traitement des primes à valider par l'expert-comptable.",
            PAYROLL_ESTIMATE_DISCLAIMER,
          ]
        : ["Aucune prime saisie ni repas valorisé sur la période."],
    },
  );

  return { extrasFig };
}
