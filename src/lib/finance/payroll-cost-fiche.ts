/** Masse salariale estimée : montants, fiabilité et explications d'un établissement. */
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import type { Figure, Reliability } from "./data-status";
import {
  PAID_LEAVE_PROVISION_PCT,
  PAYROLL_ESTIMATE_DISCLAIMER,
  PAYROLL_NOT_INCLUDED,
  PAYROLL_SOURCES,
  CHARGE_RATE_SOURCE,
  PAYROLL_NOT_DISCLOSED,
  COEFFICIENT_MISSING,
  fmtPayrollHours,
  ddmm,
  pctLabel,
  chargeRateAt,
} from "./payroll-cost-commun";
import type { Contexte, Etablissement, Heures, Majorations, Primes } from "./payroll-cost-heures";

/** Ce qui a été calculé pour un établissement. */
export interface Mesures {
  h: Heures;
  maj: Majorations;
  p: Primes;
}

/** Heures sans taux, notes et fiabilité. */
export function etat(e: Etablissement, { h, maj, p }: Mesures) {
  const { note } = e;
  const { hours, missing, valued, monthlyConverted, noCoefMinutes } = h;
  const { overtime } = maj;
  const { bonusTotal, bonusWithoutCoef } = p;
  const missingRate = [...missing.entries()]
    .map(([employeeId, minutes]) => ({ employeeId, minutes }))
    .sort((a, b) => b.minutes - a.minutes);
  const draftMinutes = note?.draftMinutes ?? 0,
    pendingClock = note?.pendingClock ?? 0,
    superseded = note?.supersededMinutes ?? 0;
  // C19-247 : une prime versée un jour sans aucune heure est une dépense de ce jour ; elle manquait à sa ligne et comptait
  // seulement dans le total de la période.
  const hasGross = valued > 0 || bonusTotal.gt(0);
  const loadedOk = hasGross && noCoefMinutes === 0 && !bonusWithoutCoef;
  const anyOvertime = overtime.complementary + overtime.ot10 + overtime.ot20 + overtime.ot50 > 0;

  const grossRel: Reliability = !hasGross
    ? "none"
    : missingRate.length || pendingClock > 0
      ? "low"
      : hours.planning > 0 || monthlyConverted > 0 || anyOvertime
        ? "medium"
        : "high";
  const loadedRel: Reliability = loadedOk ? grossRel : "none";
  return { missingRate, draftMinutes, pendingClock, superseded, hasGross, loadedOk, anyOvertime, grossRel, loadedRel };
}

export type Etat = ReturnType<typeof etat>;

/** Coefficient de charges affiché et ses avertissements. */
export function coefficientRetenu(c: Contexte, e: Etablissement, { h, p }: Mesures, t: Etat) {
  const { period, base, input } = c;
  const { est } = e;
  const { usedVersions, valued, noCoefMinutes } = h;
  const { bonusWithoutCoef } = p;
  const { hasGross } = t;
  // Coefficient : version en vigueur à la fin de la période (ou la dernière utilisée), toutes les versions utilisées citées.
  const atEnd = chargeRateAt(input.versions, est, period.to);
  const used = [...usedVersions.values()].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  const shown = atEnd ?? used.at(-1) ?? null;
  const coefWarnings: string[] = [];
  // Le coefficient affiché n'est pas toujours celui des heures faites : changé après le dernier jour travaillé, il laissait croire
  // que tout avait été calculé avec lui (C12-328).
  const versions = used.length && atEnd && !usedVersions.has(atEnd.effectiveFrom) ? [...used, atEnd] : used;
  // Un même taux enregistré deux fois n'est pas un changement (C11-195 : « différents : 31 %, 31 % »).
  const cites = versions.filter(
    (v, i) => i === 0 || !new D(v.employerChargePct!).eq(versions[i - 1]!.employerChargePct!),
  );
  if (cites.length > 1)
    coefWarnings.push(
      `Coefficients différents sur la période : ${cites.map((v) => `${pctLabel(v.employerChargePct!)} à partir du ${ddmm(v.effectiveFrom)}`).join(", ")} (appliqués jour par jour).`,
    );
  if (hasGross && noCoefMinutes > 0)
    coefWarnings.push(
      noCoefMinutes === valued
        ? COEFFICIENT_MISSING
        : `${fmtPayrollHours(noCoefMinutes)} travaillées avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`,
    );
  else if (bonusWithoutCoef)
    coefWarnings.push(`Prime versée avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`);
  const coefficient: Figure = {
    ...base,
    key: "employer_charge_pct",
    label: "Coefficient de charges patronales",
    value: shown?.employerChargePct ? new D(shown.employerChargePct).toFixed(2) : null,
    unit: "percent",
    status: shown?.employerChargePct ? "estimated" : "missing",
    reliability: shown?.employerChargePct ? "low" : "none",
    formula: "Pourcentage du brut saisi par l'établissement, version en vigueur le jour travaillé",
    sources: [CHARGE_RATE_SOURCE],
    evidence: shown ? [`parametre-masse-salariale:${est}:${shown.effectiveFrom}`] : [],
    warnings: shown?.employerChargePct
      ? [`À valider par l'expert-comptable${shown.sourceNote ? ` — ${shown.sourceNote}` : ""}.`, ...coefWarnings]
      : [
          `Coefficient de charges patronales : Donnée manquante — à renseigner (taux fourni par l'expert-comptable ou le cabinet de paie, ALTAIR ne propose aucun taux par défaut).`,
        ],
  };
  return { shown, coefWarnings, coefficient };
}

export type Coefficient = ReturnType<typeof coefficientRetenu>;

/** Ce qui est compté, ignoré ou manquant dans les heures. */
function avertirHeures(e: Etablissement, { h, maj }: Mesures, t: Etat) {
  const { replaced } = e;
  const { hours, monthlyConverted } = h;
  const { overtime, premium } = maj;
  const { missingRate, draftMinutes, pendingClock, superseded, anyOvertime } = t;
  const warnings: string[] = [];
  if (draftMinutes > 0)
    warnings.push(`${fmtPayrollHours(draftMinutes)} planifiées dans une semaine non publiée, non comptées.`);
  if (superseded > 0)
    warnings.push(
      `${fmtPayrollHours(superseded)} planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement le même jour.`,
    );
  if (pendingClock > 0)
    warnings.push(
      `${pluriel(pendingClock, "pointage à valider ignoré", "pointages à valider ignorés")} : à valider dans la pointeuse.`,
    );
  if (missingRate.length)
    warnings.push(
      `${fmtPayrollHours(missingRate.reduce((t, m) => t + m.minutes, 0))} sans taux horaire (${pluriel(missingRate.length, "salarié")} : contrat sans taux ni salaire mensuel, dirigeant, stagiaire ou aucun contrat ce jour-là) : Donnée manquante pour ces heures, masse salariale sous-estimée.`,
    );
  if (hours.planning > 0)
    warnings.push(`${fmtPayrollHours(hours.planning)} reprises du planning publié (ni validées, ni pointées).`);
  if (monthlyConverted > 0)
    warnings.push(
      `${fmtPayrollHours(monthlyConverted)} valorisées au salaire mensuel converti à la durée hebdomadaire du contrat (salaire ÷ (heures × 52 ÷ 12)).`,
    );
  if (anyOvertime) {
    const parts = [
      overtime.complementary ? `${fmtPayrollHours(overtime.complementary)} complémentaires` : null,
      overtime.ot10 ? `${fmtPayrollHours(overtime.ot10)} à +10 %` : null,
      overtime.ot20 ? `${fmtPayrollHours(overtime.ot20)} à +20 %` : null,
      overtime.ot50 ? `${fmtPayrollHours(overtime.ot50)} à +50 %` : null,
    ].filter(Boolean);
    warnings.push(
      `Heures au-delà de 35 h ou complémentaires : ${parts.join(", ")} ; majorations valorisées${premium.gt(0) ? ` (${Money.of(premium).round().toFixed().replace(".", ",")} € brut)` : ""}.`,
    );
  }
  if (replaced.size)
    warnings.push(`${pluriel(replaced.size, "jour remplacé")} par une charge « salaires et cotisations » saisie.`);
  return warnings;
}

/** Avertissements de l'établissement, dans l'ordre d'affichage. */
export function avertissements(c: Contexte, e: Etablissement, m: Mesures, t: Etat, q: Coefficient) {
  const { input } = c;
  const { note } = e;
  const { leave, bonusTotal, mealTotal, mealCharges } = m.p;
  const { hasGross } = t;
  const { shown, coefWarnings } = q;
  const warnings = avertirHeures(e, m, t);
  if (bonusTotal.gt(0))
    warnings.push(`Primes saisies comprises : ${Money.of(bonusTotal).round().toFixed().replace(".", ",")} € brut.`);
  if (mealTotal.gt(0))
    warnings.push(
      `Repas validés (avantage en nature, ${Money.of(mealTotal).round().toFixed().replace(".", ",")} €) : seules les cotisations patronales sur l'avantage sont comptées${mealCharges.gt(0) ? ` (${Money.of(mealCharges).round().toFixed().replace(".", ",")} €)` : ""}, la nourriture étant déjà dans le coût des marchandises.`,
    );
  if (note?.unvaluedMeals)
    warnings.push(
      `${pluriel(note.unvaluedMeals, "repas validé non valorisé", "repas validés non valorisés")} : renseignez la valeur du repas dans les paramètres de masse salariale.`,
    );
  if (hasGross && leave.gt(0))
    warnings.push(
      `Provision de congés payés comprise : ${Money.of(leave).round().toFixed().replace(".", ",")} € brut (${pctLabel(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT)} de la rémunération, règle du dixième).`,
    );
  if (shown?.employerChargePct && hasGross)
    coefWarnings.unshift(
      `Coefficient de charges patronales : ${pctLabel(shown.employerChargePct)} (à valider par l'expert-comptable${shown.sourceNote ? ` — ${shown.sourceNote}` : ""}).`,
    );
  warnings.push(PAYROLL_NOT_INCLUDED);
  return warnings;
}

/** Masse salariale brute et chargée. */
export function montants(
  c: Contexte,
  e: Etablissement,
  { p }: Mesures,
  t: Etat,
  q: Coefficient,
  warnings: readonly string[],
) {
  const { base } = c;
  const { replaced, counted } = e;
  const { gross, loaded } = p;
  const { hasGross, loadedOk, grossRel, loadedRel } = t;
  const { coefWarnings, coefficient } = q;
  const grossHt: Figure = {
    ...base,
    key: "payroll_gross",
    label: "Masse salariale brute estimée",
    value: hasGross ? Money.of(gross).round().toFixed() : null,
    unit: "EUR",
    status: hasGross ? "estimated" : "missing",
    reliability: grossRel,
    formula:
      "(Σ heures retenues × taux horaire brut du contrat en vigueur le jour travaillé + majorations des heures supplémentaires et complémentaires + primes saisies) × (1 + provision de congés payés, 10 % par défaut), arrondi au centime sur le total",
    sources: PAYROLL_SOURCES,
    evidence: [],
    warnings: hasGross
      ? [...warnings, PAYROLL_ESTIMATE_DISCLAIMER]
      : replaced.size && !counted.length
        ? [
            "Masse salariale estimée entièrement remplacée par des charges « salaires et cotisations » saisies sur la période.",
          ]
        : [
            "Aucune heure de travail avec un salaire horaire sur la période.",
            ...warnings.filter((w) => w !== PAYROLL_NOT_INCLUDED),
          ],
  };
  const loadedHt: Figure = {
    ...base,
    key: "payroll_loaded",
    label: "Masse salariale chargée estimée",
    value: loadedOk ? Money.of(loaded).round().toFixed() : null,
    unit: "EUR",
    status: loadedOk ? "estimated" : "missing",
    reliability: loadedRel,
    formula:
      "Masse salariale brute estimée × (1 + coefficient de charges patronales ÷ 100), coefficient en vigueur le jour travaillé, + cotisations patronales sur les repas validés (à valider par l'expert-comptable)",
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
    evidence: [],
    warnings: !hasGross
      ? grossHt.warnings
      : loadedOk
        ? [...coefficient.warnings, ...warnings, PAYROLL_ESTIMATE_DISCLAIMER]
        : coefWarnings,
  };
  return { grossHt, loadedHt };
}

export type Montants = ReturnType<typeof montants>;

/** Charges à ajouter au résultat ; vrai si une partie de la masse salariale y entre. */
export function injecter(c: Contexte, e: Etablissement, { h }: Mesures, t: Etat, { grossHt, loadedHt }: Montants) {
  const { window, expenses } = c;
  const { est, replaced } = e;
  const { loadedByDay } = h;
  const { loadedOk } = t;
  // Charges synthétiques : une par suite de jours non remplacés (jours entiers dans la fenêtre : prorata 1, FIN-ALLOC-001).
  let injected = false;
  if (loadedOk) {
    let run: string[] = [];
    const flush = () => {
      const worked = run.filter((d) => loadedByDay.has(d));
      if (worked.length) {
        const amount = worked.reduce((t, d) => t.plus(loadedByDay.get(d)!), new D(0));
        const from = worked[0]!,
          to = worked.at(-1)!;
        expenses.push({
          id: `masse:${est}:${from}:${to}`,
          source: "payroll_estimate",
          establishmentId: est,
          category: "payroll",
          periodStart: from,
          periodEnd: to,
          amountHt: amount.toFixed(),
          status: "estimated",
        });
        injected = true;
      }
      run = [];
    };
    for (const d of window) {
      if (replaced.has(d)) flush();
      else run.push(d);
    }
    flush();
    if (injected) {
      loadedHt.evidence = expenses
        .filter((e) => e.establishmentId === est)
        .map((e) => `masse-salariale:${e.id.slice("masse:".length)}`);
      grossHt.evidence = loadedHt.evidence;
    }
  }
  return injected;
}

/** Masque les montants qui révéleraient un salaire individuel ; vrai s'ils sont masqués. */
export function masquer(
  c: Contexte,
  { h, p }: Mesures,
  t: Etat,
  q: Coefficient,
  { grossHt, loadedHt }: Montants,
  warnings: string[],
) {
  const { input } = c;
  const { noCoefMinutes, perEmployee } = h;
  const { rewarded } = p;
  const { hasGross } = t;
  const { coefWarnings, coefficient } = q;
  // K-109 : sans « team.view », un seul salarié valorisé → montants et heures masqués (les charges synthétiques restent).
  const valuedEmployees = [...perEmployee.values()].filter((pe) => pe.minutes > pe.missing).length;
  const confidential = !!input.confidential && (valuedEmployees || rewarded.size) === 1;
  if (confidential) {
    const masked = [
      PAYROLL_NOT_DISCLOSED,
      ...(hasGross && noCoefMinutes > 0 ? [COEFFICIENT_MISSING] : []),
      PAYROLL_NOT_INCLUDED,
    ];
    grossHt.value = null;
    grossHt.warnings = masked;
    loadedHt.value = null;
    loadedHt.warnings = masked;
    grossHt.evidence = [];
    loadedHt.evidence = [];
    warnings.splice(0, warnings.length, ...masked);
    coefWarnings.splice(0, coefWarnings.length);
    // Le nombre d'heures travaillées avant toute version du coefficient serait aussi une donnée individuelle.
    coefficient.warnings = coefficient.warnings.map((w) =>
      w.includes("travaillées avant toute version") ? COEFFICIENT_MISSING : w,
    );
  }
  return confidential;
}

/** Détail par salarié, seulement si l'appelant le permet. */
export function detailler(c: Contexte, e: Etablissement, { h }: Mesures) {
  const { detail, input } = c;
  const { est } = e;
  const { perEmployee } = h;
  if (input.withDetail) {
    for (const [employeeId, pe] of perEmployee) {
      detail.push({
        establishmentId: est,
        employeeId,
        name: input.employeeNames?.[employeeId] ?? null,
        minutes: pe.minutes,
        missingMinutes: pe.missing,
        grossHt: pe.minutes > pe.missing ? Money.of(pe.gross).round().toFixed() : null,
        rateMethod: pe.method,
      });
    }
  }
}
