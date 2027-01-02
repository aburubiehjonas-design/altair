/** Paie du mois : la ligne d'un salarié (journées, majorations de la semaine, absences). Aucune lecture en base. */
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { isActiveOn } from "@/lib/team/hr";
import { doneDay, type LegalPerson } from "@/lib/services/team/payroll-legal";
import { type DoneDay, doneRanges, doubledMinutes, shiftsWithoutBreak, workRegime } from "@/lib/team/heures-legales";
import { addDays, weekDates } from "@/lib/team/planning";
import {
  absentButClocked,
  clockUnfinished,
  chooseDayMinutes,
  dayMeals,
  dayMinutesAfterMidnight,
  dayNightMinutes,
} from "@/lib/team/day-hours";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import {
  EMPTY_SPLIT,
  LEGAL_WEEK_MIN,
  addSplits,
  paidLeaveThresholdMinutes,
  contractualWeekSplit,
  splitWeek,
  splitBeyondContract,
  splitWeekAcross,
  splitWithRest,
  subSplits,
} from "@/lib/team/payroll";
import type { PayrollRow } from "@/lib/services/team/payroll";
import { dayHalves, onDayRate } from "@/lib/team/day-rate";
import type { LecturesPaie } from "@/lib/services/team/payroll-lectures";

export type MoisDePaie = LecturesPaie & {
  establishmentId: string;
  month: string;
  monthLast: string;
  mondays: string[];
  today: string;
  department: ReturnType<typeof departmentOf>;
};
type Personne = LecturesPaie["people"][number];
type Contrat = LecturesPaie["contracts"][number];
type Part = { date: string; establishmentId: string; minutes: number };

const totalSplit = (s: typeof EMPTY_SPLIT) => s.complementary + s.ot10 + s.ot20 + s.ot50;

type DayMinutes = ReturnType<typeof chooseDayMinutes>;

/** Journée rangée selon ce qui la prouve : validée, pointée, ou seulement prévue. */
function countDay(
  row: PayrollRow,
  method: DayMinutes["method"],
  worked: number,
  day: string,
  today: string,
  halfAbsent: () => boolean,
) {
  if (worked <= 0) return;
  if (method === "validated") row.days.validated++;
  else if (method === "clock") row.days.clock++;
  else if (method === "planning") {
    row.days.planned++;
    if (halfAbsent()) row.halfAbsentDays.push(day);
    if (day < today) {
      row.days.plannedPast++;
      if (!row.days.firstPlannedPast || day < row.days.firstPlannedPast) row.days.firstPlannedPast = day;
    } else row.upcomingMin += worked;
  }
}

/** Heures de nuit et jours fériés, un service qui finit après minuit la veille d'un férié compris. */
function nightAndHolidays(
  row: PayrollRow,
  mine: Parameters<typeof dayNightMinutes>[0],
  ev: Parameters<typeof dayNightMinutes>[1],
  h: DayMinutes,
  day: string,
  department: MoisDePaie["department"],
) {
  const worked = h.minutes;
  row.nightMin += dayNightMinutes(mine, ev, h);
  const holiday = publicHolidayOn(day, department);
  const late = dayMinutesAfterMidnight(day, mine, ev, h);
  if (holiday)
    row.holidays.push({
      date: day,
      label: holiday,
      minutes: worked,
      ...(late > 0 ? { afterMidnight: late } : {}),
    });
  const next = addDays(day, 1);
  const nextHoliday = late > 0 ? publicHolidayOn(next, department) : null;
  if (nextHoliday) row.holidays.push({ date: next, label: nextHoliday, minutes: late, eve: day });
}

/** Heures des autres restaurants de la société ce jour-là ; `pending` : les heures seulement prévues d'un jour déjà passé. */
function hoursElsewhere(m: MoisDePaie, p: Personne, day: string, row: PayrollRow, parts: Part[], pending: Part[]) {
  const { siblings, servicesDe, pointagesDe } = m;
  // Heures des autres établissements : validées ou pointées seulement (un planning non validé ailleurs, par exemple un
  // shift resté après une mutation, ne déplace pas le seuil des heures supplémentaires ; il est signalé).
  for (const est of siblings) {
    const o = chooseDayMinutes(servicesDe(est, p.id, day), pointagesDe(est, p.id, day), { plannedFallback: "any" });
    if (o.minutes <= 0) continue;
    if (o.method === "validated" || o.method === "clock") {
      parts.push({ date: day, establishmentId: est, minutes: o.minutes });
      row.elsewhereMin += o.minutes;
    } else {
      row.elsewherePendingMin += o.minutes;
      if (day < m.today) pending.push({ date: day, establishmentId: est, minutes: o.minutes });
    }
  }
}

/** Une journée : complète la ligne, les heures par restaurant et les journées faites ; rend les minutes comptées ici. */
function compterJournee(
  m: MoisDePaie,
  p: Personne,
  own: Contrat[],
  day: string,
  row: PayrollRow,
  parts: Part[],
  pending: Part[],
  done: DoneDay[],
): number {
  const { establishmentId, today, department, legalSites, halfAbsentShifts, servicesDe, pointagesDe } = m;
  const mine = servicesDe(establishmentId, p.id, day);
  const missed = mine.filter((s) => s.validatedAt && s.noShow).length;
  row.noShows += missed;
  if (missed && (!row.firstNoShow || day < row.firstNoShow)) row.firstNoShow = day;
  const ev = pointagesDe(establishmentId, p.id, day);
  // Même choix que la masse salariale estimée (FIN-PAYROLL-001), planning pris même non publié ici (préparation, signalé).
  const h = chooseDayMinutes(mine, ev, { plannedFallback: "any" });
  row.plannedMin += h.plannedMin;
  row.meals += dayMeals(mine, ev, h);
  row.pendingClock += h.pendingClock;
  if (h.pendingClock && (!row.firstPending || day < row.firstPending)) row.firstPending = day;
  const worked = h.minutes;
  if (absentButClocked(mine, ev)) row.absentClocked.push(day);
  // RH-16 : arrivée ou départ qui manque sur une journée non validée.
  // Toutes les semaines de ce mois de paie : un oubli du 2 janvier, payé avec décembre, n'était signalé dans aucun mois (tour 174).
  if (h.method !== "validated" && day < today && clockUnfinished(ev)) row.incompleteDays.push(day);
  countDay(row, h.method, worked, day, today, () => mine.some((s) => halfAbsentShifts.has(s.id)));
  if (
    worked > 0 &&
    workRegime(own.filter((x) => isActiveOn(x, day)).at(-1)) !== "dirigeant" &&
    shiftsWithoutBreak(p.birthDate, day, mine, ev, h.method) > 0
  )
    row.withoutBreak.push(day);
  if (worked > 0 && onDayRate(own, day)) {
    const n = dayHalves(m.halfDays.has(`${p.id}|${day}`));
    row.dayRate ??= { halves: 0, upcoming: 0 };
    row.dayRate.halves += n;
    if (h.method === "planning" && day >= today) row.dayRate.upcoming += n;
  }
  if (worked > 0) nightAndHolidays(row, mine, ev, h, day, department);
  if (worked > 0) parts.push({ date: day, establishmentId, minutes: worked });
  hoursElsewhere(m, p, day, row, parts, pending);
  const d = doneDay(
    day,
    own,
    legalSites.map((est) => ({
      shifts: servicesDe(est, p.id, day),
      events: pointagesDe(est, p.id, day),
    })),
  );
  if (d) {
    done.push(d);
    if (d.doubled) {
      // L'autre service peut être dans un autre restaurant : l'émargement d'ici n'en montre alors qu'un (C02-301).
      const across = d.doubled > doubledMinutes(doneRanges(day, mine, ev, h.method));
      row.doubledDays.push({ date: day, minutes: d.doubled, ...(across && { across }) });
    }
    const here = h.method === "validated" || h.method === "clock" ? worked : 0;
    if (d.minutes > here) row.legalAcross = true;
  }
  return worked;
}

/** Une semaine finie : heures supplémentaires et complémentaires, repos, part déjà payée par le contrat. */
function majorerSemaine(
  m: MoisDePaie,
  p: Personne,
  row: PayrollRow,
  s0: {
    monday: string;
    sunday: string;
    wc: Contrat | null;
    contractMin: number | null;
    daily: (number | null)[];
    parts: Part[];
    pending: Part[];
    week: number;
  },
) {
  const { monday, sunday, wc, contractMin, daily, parts, pending, week } = s0;
  const { establishmentId, monthLast, bankOn, overtimeAsRest, staff, weekLeave } = m;
  // Bande d'heures (v0.241) : payé sur la base du contrat ; seules les heures sup « structurelles » du contrat (39 h → 36e à
  // 39e heure) restent majorées, l'écart de la semaine va au compteur de la bande d'heures.
  if (workRegime(wc) !== "heures") {
    // Forfait en jours, stage (C02-258) ou dirigeant : ni heures supplémentaires ni complémentaires (L3121-62). L'export en donnait à payer
    // au cadre passé au forfait, dont la durée hebdomadaire d'origine reste enregistrée (C02-213).
  } else if (bankOn(monday) && wc && wc.kind !== "extra" && contractMin !== null) {
    // Audit ChatGPT PEO-21 (v0.565) : les heures structurelles d'une semaine ne vont que dans UN export, celui de
    // l'établissement où le salarié a le plus travaillé cette semaine (à égalité : son établissement en fin de mois).
    const elsewhere = parts.filter((x) => x.establishmentId !== establishmentId).reduce((t, x) => t + x.minutes, 0);
    const here = week > elsewhere || (week === elsewhere && staff.homeAt(p, monthLast) === establishmentId);
    if (here) {
      const s = contractualWeekSplit(daily);
      row.split = addSplits(row.split, s);
      row.contractOt = addSplits(row.contractOt, { ...s, complementary: 0, comp10: 0, comp25: 0 });
    }
  } else {
    const cm = wc?.kind === "extra" ? null : contractMin;
    const leave = weekLeave.filter((a) => a.employeeId === p.id && a.date >= monday && a.date <= sunday);
    const leaveOf = (l: Part[]) =>
      l.length
        ? paidLeaveThresholdMinutes(
            cm,
            leave,
            l.map((x) => x.date),
          )
        : 0;
    const leaveMin = leaveOf(parts);
    row.leaveThresholdMin += leaveMin;
    const ws = splitWeekAcross(parts, cm, splitWeek, leaveMin).get(establishmentId) ?? EMPTY_SPLIT;
    // RHP-01 : part prévue au contrat = tout − ce qui dépasse la durée du contrat.
    const beyond = splitWeekAcross(parts, cm, splitBeyondContract, leaveMin).get(establishmentId) ?? EMPTY_SPLIT;
    row.contractOt = addSplits(row.contractOt, subSplits(ws, beyond));
    if (pending.length) {
      const all = [...parts, ...pending];
      const confirmed = splitWeekAcross(all, cm, splitBeyondContract, leaveOf(all)).get(establishmentId);
      if (confirmed && totalSplit(confirmed) !== totalSplit(beyond)) row.pendingAcrossWeeks.push(monday);
    }
    // RH-02 : heures sup converties en repos → jamais aussi dans les colonnes payées (pas de double compensation).
    if (overtimeAsRest && wc && wc.kind !== "extra") {
      const r = splitWithRest(ws, contractMin);
      row.split = addSplits(row.split, r.paid);
      row.restMin += r.restMin;
      row.restCreditMin += r.restCreditMin;
    } else row.split = addSplits(row.split, ws);
  }
}

/** Semaine finie, sous contrat au moins cinq jours, sans une heure nulle part. La bande d'heures admet des semaines à zéro. */
function semaineVide(s: {
  m: MoisDePaie;
  monday: string;
  sunday: string;
  wc: Contrat | null;
  daily: (number | null)[];
  parts: Part[];
  pending: Part[];
}) {
  return (
    s.sunday < s.m.today &&
    !s.parts.length &&
    !s.pending.length &&
    workRegime(s.wc) === "heures" &&
    !s.m.bankOn(s.monday) &&
    s.daily.filter((x) => x !== null).length >= 5
  );
}

export function ligneDePaie(
  p: Personne,
  m: MoisDePaie,
  name: string,
  ailleursCache: boolean,
): { row: PayrollRow; legal: LegalPerson } {
  const { from, contracts, absences, mondays } = m;
  const own = contracts.filter((x) => x.employeeId === p.id);
  // Contrat affiché : le dernier en cours sur la période. Le seuil des heures complémentaires est, lui, pris semaine par semaine (avenant en cours de mois).
  const c = own.filter((x) => !x.endDate || x.endDate >= from).at(-1) ?? null;
  const row: PayrollRow = {
    employee: { id: p.id, name: name, team: p.team },
    contract: c ? { kind: c.kind, weeklyHours: c.weeklyHours, inDays: workRegime(c) === "jours" } : null,
    workedMin: 0,
    plannedMin: 0,
    days: { validated: 0, clock: 0, planned: 0, plannedPast: 0 },
    upcomingMin: 0,
    nightMin: 0,
    holidays: [],
    split: EMPTY_SPLIT,
    contractOt: EMPTY_SPLIT,
    leaveThresholdMin: 0,
    restMin: 0,
    restCreditMin: 0,
    elsewhereMin: 0,
    elsewherePendingMin: 0,
    elsewhereHidden: false,
    meals: 0,
    noShows: 0,
    absences: {},
    absenceDates: {},
    pendingClock: 0,
    incompleteDays: [],
    absentClocked: [],
    halfAbsentDays: [],
    mixedWeeks: [],
    emptyWeeks: [],
    pendingAcrossWeeks: [],
    legalOvers: [],
    legalAcross: false,
    doubledDays: [],
    withoutBreak: [],
  };
  const done: DoneDay[] = [];
  const partTime = new Map<string, number>();
  for (const monday of mondays) {
    const sunday = addDays(monday, 6);
    const wc = own.filter((x) => x.startDate <= sunday && (!x.endDate || x.endDate >= monday)).at(-1) ?? null;
    const lastMin = wc?.weeklyHours ? Math.round(Number(wc.weeklyHours) * 60) : null;
    const daily = weekDates(monday).map((d) => {
      const k = own.filter((x) => isActiveOn(x, d)).at(-1);
      return k && k.kind !== "extra" && k.weeklyHours ? Math.round(Number(k.weeklyHours) * 60) : null;
    });
    const mixed = mixedWeekMinutes(daily);
    const contractMin = mixed ?? lastMin;
    const comp = row.split.complementary;
    if (wc && wc.kind !== "extra" && contractMin && contractMin < LEGAL_WEEK_MIN) partTime.set(monday, contractMin);
    let week = 0;
    const parts: Part[] = [],
      pending: Part[] = [];
    for (let i = 0; i < 7; i++) week += compterJournee(m, p, own, addDays(monday, i), row, parts, pending, done);
    row.workedMin += week;
    majorerSemaine(m, p, row, { monday, sunday, wc, contractMin, daily, parts, pending, week });
    if (semaineVide({ m, monday, sunday, wc, daily, parts, pending })) row.emptyWeeks.push(monday);
    if (mixed !== null && row.split.complementary > comp) row.mixedWeeks.push(monday);
  }
  if (ailleursCache && (row.elsewhereMin > 0 || row.elsewherePendingMin > 0)) {
    row.elsewhereMin = 0;
    row.elsewherePendingMin = 0;
    row.elsewhereHidden = true;
    row.pendingAcrossWeeks = [];
  }
  for (const a of absences.filter((x) => x.employeeId === p.id)) {
    row.absences[a.kind] = (row.absences[a.kind] ?? 0) + (a.part === "journee" ? 1 : 0.5);
    (row.absenceDates[a.kind] ??= []).push({ date: a.date, part: a.part });
  }
  return { row, legal: { id: p.id, team: p.team, birthDate: p.birthDate, contracts: own, done, partTime } };
}
