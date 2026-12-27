import { D, toDecimal } from "@/lib/finance/decimal";
import { mondayOf, workedMinutes, type PlannedShift } from "./planning";
import type { AutoPlanningInput, AutoPlanningResult, HistoryShift } from "./auto-planning";

/** Ce que l'historique apprend au planning proposé : productivité, formes habituelles, nombre de shifts d'un jour. */

export type Pattern = { team: string; startTime: string; endTime: string; breakMinutes: number; tag: string | null };
export const pKey = (p: Pattern) => `${p.team}|${p.startTime}|${p.endTime}|${p.breakMinutes}`;
export const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = lundi
/**
 * Ventes et heures planifiées des mêmes semaines, pour la productivité habituelle (C12-203) : une semaine sans planning, ou
 * dont les ventes ne sont pas reçues, reste dehors. Null sous `minWeeks` semaines connues des deux côtés.
 */
export function revenueBasis(
  history: readonly Pick<HistoryShift, "date" | "startTime" | "endTime" | "breakMinutes">[],
  salesByDay: ReadonlyMap<string, string>,
  minWeeks: number,
): { revenueHt: string; minutes: number } | null {
  const lastSale = [...salesByDay.keys()].sort().at(-1);
  if (!lastSale) return null;
  const sold = new Set([...salesByDay.keys()].map(mondayOf));
  // Les heures posées après la dernière vente reçue n'ont pas encore leurs ventes en face.
  const known = history.filter((s) => sold.has(mondayOf(s.date)) && s.date <= lastSale);
  const weeks = new Set(known.map((s) => mondayOf(s.date)));
  if (weeks.size < minWeeks) return null;
  const revenue = [...salesByDay].filter(([d]) => weeks.has(mondayOf(d))).reduce((t, [, ht]) => t.plus(ht), new D(0));
  return { revenueHt: revenue.toFixed(2), minutes: known.reduce((n, s) => n + workedMinutes(s), 0) };
}

/** CA HT par heure planifiée : le paramètre de l'établissement, sinon les dernières semaines, sinon inconnu. */
export function productivityOf(input: AutoPlanningInput): AutoPlanningResult["productivity"] {
  const histMinutes = input.historyRevenueMinutes ?? input.history.reduce((n, s) => n + workedMinutes(s), 0);
  let productivity: AutoPlanningResult["productivity"] = { value: null, source: "inconnue" };
  if (input.targetProductivityHt !== null && toDecimal(input.targetProductivityHt, "Productivité").gt(0))
    productivity = { value: new D(input.targetProductivityHt).toFixed(2), source: "parametre" };
  else if (input.historyRevenueHt !== null && histMinutes > 0 && new D(input.historyRevenueHt).gt(0)) {
    productivity = {
      value: new D(input.historyRevenueHt).div(histMinutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
      source: "habituelle",
    };
  }
  return productivity;
}

export type UsualShift = { p: Pattern; count: number; employees: Map<string, number> };

/** Shifts habituels par jour de semaine, minutes habituelles, et habitudes de chaque personne. */
export function habitsOf(input: AutoPlanningInput) {
  const patternsByWeekday = new Map<number, Map<string, UsualShift>>();
  const usualByWeekday = new Map<number, number>();
  for (const s of input.history) {
    const w = weekdayOf(s.date);
    const m = patternsByWeekday.get(w) ?? new Map();
    const k = pKey(s);
    const cur = m.get(k) ?? {
      p: { team: s.team, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes, tag: s.tag },
      count: 0,
      employees: new Map<string, number>(),
    };
    cur.count++;
    if (s.employeeId) cur.employees.set(s.employeeId, (cur.employees.get(s.employeeId) ?? 0) + 1);
    m.set(k, cur);
    patternsByWeekday.set(w, m);
    usualByWeekday.set(w, (usualByWeekday.get(w) ?? 0) + workedMinutes(s));
  }
  // Habitudes d'un salarié, tous jours confondus (pour départager).
  const habit = new Map<string, number>();
  for (const s of input.history)
    if (s.employeeId) habit.set(`${s.employeeId}|${pKey(s)}`, (habit.get(`${s.employeeId}|${pKey(s)}`) ?? 0) + 1);
  return { patternsByWeekday, usualByWeekday, habit };
}

/** Nombre de shifts à proposer pour chaque forme habituelle du jour. */
export function shiftCounts(
  patterns: UsualShift[],
  existing: PlannedShift[],
  { needed, usual, toAdd, weeks }: { needed: number; usual: number; toAdd: number; weeks: number },
): Map<string, number> {
  // Nombre de shifts par forme : moyenne hebdomadaire × (heures à ajouter ÷ heures habituelles).
  const scale = usual > 0 ? new D(needed).div(usual) : new D(1);
  const counts = new Map<string, number>();
  const teamsUsual = new Set(patterns.map((x) => x.p.team));
  for (const x of patterns) {
    const avg = new D(x.count).div(weeks);
    const already = existing.filter((s) => pKey({ ...s, tag: null }) === pKey(x.p)).length;
    const n = Math.max(0, Number(avg.times(scale).toDecimalPlaces(0, D.ROUND_HALF_UP).toFixed(0)) - already);
    counts.set(pKey(x.p), n);
  }
  // Au moins un shift par équipe habituelle de ce jour.
  for (const team of teamsUsual) {
    const hasTeam =
      existing.some((s) => s.team === team) ||
      patterns.some((x) => x.p.team === team && (counts.get(pKey(x.p)) ?? 0) > 0);
    if (!hasTeam) {
      const best = patterns.filter((x) => x.p.team === team).sort((a, b) => b.count - a.count)[0]!;
      counts.set(pKey(best.p), 1);
    }
  }
  // Ajustement fin : ajouter ou retirer la forme la plus fréquente tant que l'écart dépasse un demi-shift.
  const total = () => patterns.reduce((n, x) => n + (counts.get(pKey(x.p)) ?? 0) * workedMinutes(x.p), 0);
  const byFreq = [...patterns].sort((a, b) => b.count - a.count);
  for (let guard = 0; guard < 40; guard++) {
    const gap = toAdd - total();
    const mostCommon = byFreq[0]!;
    if (gap > workedMinutes(mostCommon.p) / 2) {
      counts.set(pKey(mostCommon.p), (counts.get(pKey(mostCommon.p)) ?? 0) + 1);
      continue;
    }
    const removable = byFreq
      .slice()
      .reverse()
      .find((x) => {
        const n = counts.get(pKey(x.p)) ?? 0;
        if (n === 0) return false;
        const teamCount =
          patterns.filter((y) => y.p.team === x.p.team).reduce((m, y) => m + (counts.get(pKey(y.p)) ?? 0), 0) +
          existing.filter((s) => s.team === x.p.team).length;
        return teamCount > 1 && -gap > workedMinutes(x.p) / 2;
      });
    if (removable) {
      counts.set(pKey(removable.p), (counts.get(pKey(removable.p)) ?? 0) - 1);
      continue;
    }
    break;
  }
  return counts;
}
