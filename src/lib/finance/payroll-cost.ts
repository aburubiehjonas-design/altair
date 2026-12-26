/**
 * Masse salariale chargée ESTIMÉE (docs/regles/FINANCIAL_RULES.md §16, FIN-PAYROLL-001 à 003). Moteur pur, testé :
 * heures retenues par jour (validées, sinon pointées, sinon planning publié) × taux horaire brut du contrat en vigueur
 * ce jour-là × (1 + coefficient de charges patronales ÷ 100), coefficient saisi par l'établissement et versionné.
 * Aucun flottant, aucun arrondi intermédiaire : arrondi au centime sur les totaux seulement.
 * Ce n'est ni une paie ni une écriture comptable : les bulletins restent établis par le cabinet de paie ou
 * l'expert-comptable, la comptabilité dans Pennylane.
 */
import { EMPTY_SPLIT } from "@/lib/team/payroll";
import {
  type PayrollEstablishmentEstimate,
  type PayrollEstimate,
  type PayrollEstimateInput,
  weakestReliability,
} from "./payroll-cost-commun";
import {
  ajouterMajorations,
  ajouterPrimesEtConges,
  chiffrerHeures,
  etablissement,
  preparer,
  type Contexte,
} from "./payroll-cost-heures";
import { avertissements, coefficientRetenu, detailler, etat, injecter, masquer, montants } from "./payroll-cost-fiche";
import { totaliser } from "./payroll-cost-totaux";

export {
  type PayrollDayInput,
  type ChargeRateVersion,
  type PayrollNotes,
  type PayrollEstablishmentEstimate,
  type PayrollDetailRow,
  type PayrollEstimate,
  type PayrollBonusInput,
  PAID_LEAVE_PROVISION_PCT,
  type PayrollEstimateInput,
  PAYROLL_ESTIMATE_DISCLAIMER,
  PAYROLL_SOURCES,
  CHARGE_RATE_SOURCE,
  fmtPayrollHours,
  premiumMinutePct,
  chargeRateAt,
  payrollInjectable,
} from "./payroll-cost-commun";

/** Estimation d'un établissement. L'ordre des étapes compte : les avertissements suivent celui de l'affichage. */
function estimer(c: Contexte, est: string): PayrollEstablishmentEstimate {
  const e = etablissement(c, est);
  const h = chiffrerHeures(c, e);
  const maj = ajouterMajorations(c, e, h);
  const m = { h, maj, p: ajouterPrimesEtConges(c, e, h, maj) };
  const t = etat(e, m);
  const q = coefficientRetenu(c, e, m, t);
  const warnings = avertissements(c, e, m, t, q);
  const montant = montants(c, e, m, t, q, warnings);
  const injected = injecter(c, e, m, t, montant);
  const confidential = masquer(c, m, t, q, montant, warnings);
  detailler(c, e, m);
  const { grossHt, loadedHt } = montant;
  const { hours, monthlyConverted } = h;
  const { overtime } = maj;
  const { missingRate, draftMinutes, pendingClock, loadedRel } = t;
  const { shown, coefWarnings, coefficient } = q;
  return {
    establishmentId: est,
    grossHt,
    loadedHt,
    coefficient,
    chargeRate: shown,
    hours: confidential ? { validated: 0, clock: 0, planning: 0 } : hours,
    monthlyConvertedMinutes: confidential ? 0 : monthlyConverted,
    missingRate: confidential ? [] : missingRate,
    draftMinutes,
    pendingClock,
    overtime: confidential ? EMPTY_SPLIT : overtime,
    replacedDays: [...e.replaced].sort(),
    reliability: loadedRel,
    injected,
    confidential,
    warnings: [...warnings, ...coefWarnings],
  };
}

export function computePayrollEstimate(input: PayrollEstimateInput): PayrollEstimate {
  const c = preparer(input);
  const { overlap, expenses, detail } = c;
  const byEstablishment = c.ests.map((est) => estimer(c, est));
  const { grossHt, loadedHt, lacking, hasGrossAny, confidential, totalWarnings } = totaliser(byEstablishment, c.base);
  const injectedEsts = byEstablishment.filter((e) => e.injected);
  return {
    byEstablishment,
    grossHt,
    loadedHt,
    expenses,
    charges: overlap.kept,
    overlaps: overlap.overlaps,
    reliability: injectedEsts.length
      ? lacking
        ? "low"
        : weakestReliability(injectedEsts.map((e) => e.reliability))
      : "none",
    injected: injectedEsts.length > 0,
    hasGross: hasGrossAny,
    confidential,
    warnings: totalWarnings,
    ...(input.withDetail
      ? {
          detail: detail.sort(
            (a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.employeeId.localeCompare(b.employeeId),
          ),
        }
      : {}),
  };
}
