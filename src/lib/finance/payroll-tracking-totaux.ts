/** Suivi de la masse salariale : totaux et avertissements. */
import { pluriel } from "@/lib/format/pluriel";
import { fmtPayrollHours } from "./payroll-cost";
import { type PayrollTrackingInput, PREMIUM_NOTE, acc, toAmounts } from "./payroll-tracking-commun";
import type { JourParJour } from "./payroll-tracking-groupes";
import type { CalculerLesCouts } from "./payroll-tracking-couts";
import type { LireLignes } from "./payroll-tracking-lignes";
import type { SituerLesHeures } from "./payroll-tracking-majorations";

/** Totaux de la période : prévu, réel, comparable, reste à faire, primes et repas. */
export function totaliser(
  input: PayrollTrackingInput,
  { days, add, addExtra, today, planned, actual, extras, known }: LireLignes & CalculerLesCouts & JourParJour,
) {
  // Totaux.
  const P = acc(),
    A = acc(),
    C = acc(),
    R = acc();
  for (const r of planned) {
    add(P, r);
    if (known(r)) add(C, r);
    // Reste à faire : les jours à venir, et les shifts d'aujourd'hui pas encore pointés (C19-076).
    if (r.date > today || (r.date === today && !known(r))) add(R, r);
  }
  for (const r of actual) add(A, r);
  const X = acc();
  for (const x of extras) {
    addExtra(P, x);
    addExtra(X, x);
    if (x.date <= today) {
      addExtra(A, x);
      addExtra(C, x);
    } else addExtra(R, x);
  }
  const pT = toAmounts(P),
    aT = toAmounts(A),
    cT = toAmounts(C),
    rT = toAmounts(R);
  const hasCoefficient = input.versions.some((v) => v.employerChargePct !== null);
  const draftMinutes = planned.filter((r) => !r.published).reduce((t, r) => t + r.minutes, 0);
  const unconfirmed = days.reduce((t, d) => t + d.unconfirmedMinutes, 0);

  return { P, A, C, R, X, pT, aT, cT, rT, hasCoefficient, draftMinutes, unconfirmed };
}
export type Totaliser = ReturnType<typeof totaliser>;

/** Ce que la personne doit savoir avant de lire les montants. */
export function avertir(
  input: PayrollTrackingInput,
  { P, A, draftMinutes, unconfirmed, premiumMinutes, sales }: LireLignes & SituerLesHeures & Totaliser,
) {
  const warnings: string[] = [];
  if (P.missing + A.missing > 0)
    warnings.push(
      `${fmtPayrollHours(Math.max(P.missing, A.missing))} sans taux horaire (contrat sans taux ni salaire mensuel, dirigeant, stagiaire ou aucun contrat ce jour-là) : non valorisées, masse salariale sous-estimée.`,
    );
  if (P.noCoef + A.noCoef > 0)
    warnings.push(
      "Coefficient de charges patronales non renseigné pour une partie des jours : masse salariale chargée « Donnée manquante » sur ces jours, seul le brut est affiché.",
    );
  if (draftMinutes > 0)
    warnings.push(
      `${fmtPayrollHours(draftMinutes)} planifiées dans une semaine non publiée : comptées dans le prévu, le planning peut encore changer.`,
    );
  if (unconfirmed > 0)
    warnings.push(
      `${fmtPayrollHours(unconfirmed)} planifiées sur des jours passés sans validation ni pointage : pas de réel pour ces heures (à valider dans le planning ou la pointeuse).`,
    );
  if (premiumMinutes > 0)
    warnings.push(`${fmtPayrollHours(premiumMinutes)} réalisées avec majoration. ${PREMIUM_NOTE}`);
  if (input.unvaluedMeals)
    warnings.push(
      `${pluriel(input.unvaluedMeals, "repas validé non valorisé", "repas validés non valorisés")} : valeur du repas (avantage en nature) non renseignée dans les paramètres de masse salariale.`,
    );
  if (input.pendingClock > 0)
    warnings.push(`${pluriel(input.pendingClock, "pointage à valider ignoré", "pointages à valider ignorés")}.`);
  if (!sales) warnings.push("Ventes non visibles avec votre rôle : ratios « Donnée manquante ».");

  return { warnings };
}
export type Avertir = ReturnType<typeof avertir>;
