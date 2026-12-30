/** Masse salariale estimée : heures, majorations, primes et congés payés d'un établissement. */
import { pushTo } from "@/lib/cache/memo";
import { D, toDecimal } from "./decimal";
import { eachDay } from "./period";
import { addDays } from "./recurrence";
import type { ExpenseInput } from "./operating-result";
import { detectPayrollOverlap } from "./double-count";
import { EMPTY_SPLIT, addSplits, paidLeaveThresholdMinutes, splitWeek, subSplits } from "@/lib/team/payroll";
import type { HoursMethod } from "@/lib/team/day-hours";
import type { RateMethod } from "@/lib/team/planning";
import {
  type PayrollDayInput,
  type ChargeRateVersion,
  type PayrollDetailRow,
  PAID_LEAVE_PROVISION_PCT,
  type PayrollEstimateInput,
  splitPremiumPct,
  shareOfSplit,
  mondayKey,
  chargeRateAt,
  payrollInjectable,
  chargeFactor,
  internLoaded,
  dayGross,
  dayLoaded,
} from "./payroll-cost-commun";

/** Données de la période, prêtes à être lues établissement par établissement. */
export function preparer(input: PayrollEstimateInput) {
  const { period } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const base = { period, lastSyncAt: null, computedAt, isDemo: input.isDemo, validation: "not_validated" as const };
  const inWindow = (d: string) => d >= period.from && d <= period.to;
  // PERF (audit performance 19/12/2026, lot 1) : seuls les jours à 6 jours ou moins de la période peuvent appartenir à
  // une semaine dont le dernier jour travaillé tombe dans la période ; les autres semaines sont écartées plus bas de toute
  // façon. Même résultat, sans recalculer toute l'année pour chacun des 12 mois du Bénéfice et du Pré-bilan.
  const poolFrom = addDays(period.from, -6),
    poolTo = addDays(period.to, 6);
  const near = (d: PayrollDayInput) => d.minutes > 0 && d.date >= poolFrom && d.date <= poolTo;
  // C10-129 : les journées (30 000 par an pour six restaurants) sont lues une fois et rangées par établissement, au lieu
  // d'être relues en entier pour chacun d'eux.
  const pool = input.days.filter(near);
  const days = pool.filter((d) => inWindow(d.date));
  const daysOf = new Map<string, PayrollDayInput[]>();
  for (const d of days) pushTo(daysOf, d.establishmentId, d);
  for (const d of input.contextDays ?? []) if (near(d)) pool.push(d);
  const poolOf = new Map<string, PayrollDayInput[]>();
  for (const d of pool) pushTo(poolOf, d.establishmentId, d);
  const overlap = detectPayrollOverlap(input.payrollCharges, days, period, payrollInjectable(days, input.versions));
  const ests = [...new Set([...input.establishmentIds, ...days.map((d) => d.establishmentId)])];
  const window = eachDay(period);
  const expenses: ExpenseInput[] = [];
  const detail: PayrollDetailRow[] = [];

  const leaveByWeek = new Map<string, { date: string; part: string }[]>();
  for (const a of input.leaveDays ?? []) {
    const k = `${a.employeeId}|${mondayKey(a.date)}`;
    pushTo(leaveByWeek, k, a);
  }

  // Heures faites ailleurs, par salarié et par semaine. Un planning non pointé dans un autre établissement ne déplace pas le
  // seuil (même règle que la feuille de paie) : la somme des établissements reste égale au groupe.
  // Seuls les salariés vus dans plusieurs établissements ont des heures « ailleurs ».
  const realByWeek = new Map<string, Map<string, PayrollDayInput>>();
  if (input.companyOf) {
    const real = [...pool, ...(input.siblingDays ?? []).filter(near)].filter((d) => d.method !== "planning");
    const placeOf = new Map<string, string>();
    const mobile = new Set<string>();
    for (const d of real) {
      const place = placeOf.get(d.employeeId);
      if (place === undefined) placeOf.set(d.employeeId, d.establishmentId);
      else if (place !== d.establishmentId) mobile.add(d.employeeId);
    }
    // Un salarié vu ici au seul planning et pointé ailleurs a aussi des heures « ailleurs ».
    for (const d of pool) if (d.method === "planning" && placeOf.has(d.employeeId)) mobile.add(d.employeeId);
    for (const d of real) {
      if (!mobile.has(d.employeeId)) continue;
      const k = `${d.employeeId}|${mondayKey(d.date)}`;
      const g = realByWeek.get(k) ?? new Map<string, PayrollDayInput>();
      g.set(`${d.establishmentId}|${d.date}`, d);
      realByWeek.set(k, g);
    }
  }
  return {
    input,
    period,
    computedAt,
    base,
    inWindow,
    days,
    daysOf,
    poolOf,
    overlap,
    ests,
    window,
    expenses,
    detail,
    leaveByWeek,
    realByWeek,
  };
}
export type Contexte = ReturnType<typeof preparer>;

/** Jours comptés d'un établissement, hors jours remplacés par une charge saisie. */
export function etablissement(c: Contexte, est: string) {
  const { daysOf, overlap, input } = c;
  const replaced = overlap.replacedDays.get(est) ?? new Set<string>();
  const counted = (daysOf.get(est) ?? []).filter((d) => !replaced.has(d.date));
  const note = input.notes.find((n) => n.establishmentId === est);
  return { est, replaced, counted, note };
}

export type Etablissement = ReturnType<typeof etablissement>;

/** Heures retenues × taux horaire du contrat, coefficient en vigueur le jour travaillé. */
export function chiffrerHeures(c: Contexte, e: Etablissement) {
  const { input } = c;
  const { est, counted } = e;
  const hours: Record<HoursMethod, number> = { validated: 0, clock: 0, planning: 0 };
  const missing = new Map<string, number>();
  const loadedByDay = new Map<string, D>();
  const usedVersions = new Map<string, ChargeRateVersion>();
  let gross = new D(0),
    loaded = new D(0),
    valued = 0,
    monthlyConverted = 0,
    noCoefMinutes = 0;
  // Stagiaires et dirigeants non salariés : dans les totaux, mais hors de la provision de congés payés (C02-311).
  const sansConges = { gross: new D(0), loadedByDay: new Map<string, D>() };
  const perEmployee = new Map<string, { minutes: number; missing: number; gross: D; method: RateMethod | null }>();
  for (const d of counted) {
    hours[d.method] += d.minutes;
    const pe = perEmployee.get(d.employeeId) ?? { minutes: 0, missing: 0, gross: new D(0), method: null };
    pe.minutes += d.minutes;
    perEmployee.set(d.employeeId, pe);
    if (d.rate === null) {
      missing.set(d.employeeId, (missing.get(d.employeeId) ?? 0) + d.minutes);
      pe.missing += d.minutes;
      continue;
    }
    // Taux × minutes ÷ 60 à pleine précision (FINANCIAL_RULES §2) : pas de `grossCost`, qui arrondit à chaque appel.
    const g = dayGross(d.rate, d.minutes);
    gross = gross.plus(g);
    if (d.noLeave) sansConges.gross = sansConges.gross.plus(g);
    valued += d.minutes;
    pe.gross = pe.gross.plus(g);
    pe.method = d.rateMethod;
    if (d.rateMethod === "monthly_converted") monthlyConverted += d.minutes;
    const v = chargeRateAt(input.versions, est, d.date);
    if (!v || v.employerChargePct === null) {
      noCoefMinutes += d.minutes;
      continue;
    }
    usedVersions.set(v.effectiveFrom, v);
    const l =
      d.internCharged === undefined
        ? dayLoaded(d.rate, d.minutes, v.employerChargePct)
        : internLoaded(d.rate, d.internCharged, d.minutes, v.employerChargePct);
    if (d.noLeave) sansConges.loadedByDay.set(d.date, (sansConges.loadedByDay.get(d.date) ?? new D(0)).plus(l));
    loaded = loaded.plus(l);
    loadedByDay.set(d.date, (loadedByDay.get(d.date) ?? new D(0)).plus(l));
  }
  return {
    hours,
    missing,
    loadedByDay,
    usedVersions,
    gross,
    loaded,
    valued,
    monthlyConverted,
    noCoefMinutes,
    perEmployee,
    sansConges,
  };
}

export type Heures = ReturnType<typeof chiffrerHeures>;

/** Journées de chaque salarié par semaine entière, pour situer les heures supplémentaires. */
function parSemaine(c: Contexte, e: Etablissement) {
  /** Journées de chaque salarié dans cet établissement, par semaine (lundi → dimanche), jours hors période compris. */
  const weeks = new Map<string, PayrollDayInput[]>();
  for (const d of c.poolOf.get(e.est) ?? []) {
    const wk = `${d.employeeId}|${mondayKey(d.date)}`;
    const w = weeks.get(wk);
    if (w) {
      // La même journée peut être à la fois dans la période et dans son contexte : comptée une fois.
      if (!w.some((x) => x.date === d.date && x.method === d.method && x.minutes === d.minutes)) w.push(d);
    } else weeks.set(wk, [d]);
  }
  return weeks;
}

/** Ajoute les majorations au brut et au chargé. */
export function ajouterMajorations(c: Contexte, e: Etablissement, h: Heures) {
  const { inWindow, leaveByWeek, realByWeek, input } = c;
  const { est, replaced } = e;
  const { loadedByDay } = h;
  let { gross, loaded } = h;
  // FIN-011 : majorations des heures supplémentaires et complémentaires, le jour où elles sont faites (C19-246). La semaine
  // est lue en entier pour situer chaque heure, jours hors période compris : une semaine coupée par la fin du mois est
  // partagée entre les deux mois, sans rien compter deux fois. Même règle que le suivi prévu / réel (FIN-PAYROLL-013).
  // Avant, toute la majoration allait au dernier jour travaillé : Masse salariale et Mon argent différaient pour un même mois.
  const company = input.companyOf?.[est];
  let overtime = EMPTY_SPLIT,
    premium = new D(0);
  for (const [key, own] of parSemaine(c, e)) {
    if (!own.some((d) => inWindow(d.date) && !replaced.has(d.date))) continue;
    own.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Heures de la même société faites ailleurs, jour par jour : elles avancent le seuil sans être chiffrées ici (C19-021).
    const total = new Map<string, number>();
    for (const d of own) total.set(d.date, (total.get(d.date) ?? 0) + d.minutes);
    if (company)
      for (const d of realByWeek.get(key)?.values() ?? [])
        if (d.establishmentId !== est && input.companyOf?.[d.establishmentId] === company)
          total.set(d.date, (total.get(d.date) ?? 0) + d.minutes);
    const dates = [...total.keys()].sort();
    let before = paidLeaveThresholdMinutes(own.at(-1)!.contractWeeklyMinutes, leaveByWeek.get(key) ?? [], dates);
    const start = new Map<string, number>();
    for (const date of dates) {
      start.set(date, before);
      before += total.get(date)!;
    }
    for (const d of own) {
      if (d.flatRate || !inWindow(d.date) || replaced.has(d.date)) continue;
      const from = start.get(d.date)!,
        all = total.get(d.date)!;
      const split = subSplits(splitWeek(from + all, d.contractWeeklyMinutes), splitWeek(from, d.contractWeeklyMinutes));
      if (!split.comp10 && !split.comp25 && !split.ot10 && !split.ot20 && !split.ot50) continue;
      const pct = splitPremiumPct(split);
      // Même jour dans deux établissements : la majoration du jour est partagée au prorata des minutes.
      overtime = addSplits(overtime, shareOfSplit(split, d.minutes, all));
      if (d.rate === null) continue;
      const amount = toDecimal(d.rate, "taux horaire").times(pct).times(d.minutes).div(all).div(6000);
      premium = premium.plus(amount);
      gross = gross.plus(amount);
      const v = chargeRateAt(input.versions, est, d.date);
      if (v && v.employerChargePct !== null) {
        const l = amount.times(chargeFactor(v.employerChargePct));
        loaded = loaded.plus(l);
        loadedByDay.set(d.date, (loadedByDay.get(d.date) ?? new D(0)).plus(l));
      }
    }
  }
  return { gross, loaded, overtime, premium };
}

export type Majorations = ReturnType<typeof ajouterMajorations>;

/** Ajoute les primes saisies, les repas validés et la provision de congés payés. */
export function ajouterPrimesEtConges(c: Contexte, e: Etablissement, h: Heures, maj: Majorations) {
  const { inWindow, input } = c;
  const { est, replaced } = e;
  const { loadedByDay, usedVersions, sansConges } = h;
  let { gross, loaded } = maj;
  // Les mêmes, heures puis primes : comptés, sans congés payés.
  let withoutLeave = sansConges.gross;
  const withoutLeaveByDay = new Map(sansConges.loadedByDay);
  // Primes saisies (hors jours remplacés par une charge « salaires » saisie).
  let bonusTotal = new D(0),
    mealTotal = new D(0),
    mealCharges = new D(0);
  const mealChargesByDay = new Map<string, D>();
  const rewarded = new Set<string>();
  let bonusWithoutCoef = false;
  for (const b of (input.bonuses ?? []).filter(
    (x) => x.establishmentId === est && inWindow(x.date) && !replaced.has(x.date),
  )) {
    const amount = toDecimal(b.amountGross, "prime");
    if (b.kind === "repas") {
      // Repas en nature : la nourriture est déjà dans le coût des marchandises et l'avantage est repris sur le net du
      // salarié ; seul coût en plus pour l'employeur, les cotisations patronales sur l'avantage (jamais deux fois le repas).
      mealTotal = mealTotal.plus(amount);
      const v = chargeRateAt(input.versions, est, b.date);
      if (!v || v.employerChargePct === null) continue;
      const l = amount.times(toDecimal(v.employerChargePct, "coefficient de charges patronales").div(100));
      mealCharges = mealCharges.plus(l);
      mealChargesByDay.set(b.date, (mealChargesByDay.get(b.date) ?? new D(0)).plus(l));
      continue;
    }
    bonusTotal = bonusTotal.plus(amount);
    gross = gross.plus(amount);
    if (b.noLeave) withoutLeave = withoutLeave.plus(amount);
    rewarded.add(b.employeeId);
    const v = chargeRateAt(input.versions, est, b.date);
    if (!v || v.employerChargePct === null) {
      bonusWithoutCoef = true;
      continue;
    }
    usedVersions.set(v.effectiveFrom, v);
    const l = amount.times(chargeFactor(v.employerChargePct));
    loaded = loaded.plus(l);
    loadedByDay.set(b.date, (loadedByDay.get(b.date) ?? new D(0)).plus(l));
    if (b.noLeave) withoutLeaveByDay.set(b.date, (withoutLeaveByDay.get(b.date) ?? new D(0)).plus(l));
  }
  // Congés payés : provision du dixième sur toute la rémunération (heures, majorations, primes), jour par jour.
  const cp = toDecimal(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT, "provision de congés payés").div(100);
  const leave = gross.minus(withoutLeave).times(cp);
  gross = gross.plus(leave);
  loaded = loaded.times(new D(1).plus(cp));
  for (const [d, v] of loadedByDay) loadedByDay.set(d, v.times(new D(1).plus(cp)));
  for (const [d, v] of withoutLeaveByDay) {
    loaded = loaded.minus(v.times(cp));
    loadedByDay.set(d, loadedByDay.get(d)!.minus(v.times(cp)));
  }
  loaded = loaded.plus(mealCharges);
  for (const [d, v] of mealChargesByDay) loadedByDay.set(d, (loadedByDay.get(d) ?? new D(0)).plus(v));
  return { gross, loaded, leave, bonusTotal, mealTotal, mealCharges, rewarded, bonusWithoutCoef };
}

export type Primes = ReturnType<typeof ajouterPrimesEtConges>;
