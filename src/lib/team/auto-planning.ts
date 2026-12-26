/**
 * Planning proposé automatiquement (cahier des charges §8 et §16 : planning optimisé selon les prévisions), règle TEAM-AUTO-001.
 *
 * 1. Heures nécessaires d'un jour = CA HT prévu (corrigé du calendrier) ÷ productivité visée (CA HT par heure planifiée,
 *    paramètre « productivité minimale » de la masse salariale ; à défaut, productivité habituelle des 8 dernières semaines).
 *    Sans prévision : heures habituelles de ce jour de semaine.
 * 2. Forme de la journée = shifts habituels de ce jour de semaine (équipe, début, fin, pause) sur les 8 dernières semaines,
 *    nombre moyen par semaine, mis à l'échelle des heures nécessaires (au moins un shift par équipe qui travaille ce jour-là).
 *    Les shifts déjà posés dans la semaine comptent et ne sont jamais modifiés.
 * 3. Attribution : salariés de l'équipe sous contrat ce jour-là, sans absence, sans chevauchement, dans les limites HCR
 *    (11 h 30 par jour en salle, 11 h en cuisine, 48 h par semaine, 11 h de repos, 2 jours de repos). Préférence à qui
 *    fait d'habitude ce shift, puis à qui a le plus d'heures de contrat restantes. Sinon « à pourvoir ».
 *    Personne n'est proposé contre une règle qui lui est propre (audit 360°, C02-025) : disponibilités déclarées, moins de
 *    18 ans, temps partiel, titre de travail ; mêmes contrôles que les alertes du planning (`checkEmployeeWeek`).
 *
 * Rien n'est écrit ici : la proposition est relue puis ajoutée en brouillon (jamais publiée sans une personne).
 * Calcul des heures en décimal (aucun flottant sur des montants).
 */
import { groupBy } from "@/lib/cache/memo";
import { souffleur } from "@/lib/web/souffleur";
import { D, toDecimal } from "@/lib/finance/decimal";
import {
  HCR_DAILY_REST_MIN,
  HCR_WEEKLY_MAX_MIN,
  checkEmployeeWeek,
  dailyMaxMinutes,
  fmtHours,
  span,
  weekDates,
  workedMinutes,
  type PlannedAbsence,
  type PlannedShift,
  type WeekCheckOptions,
} from "./planning";

export const AUTO_HISTORY_WEEKS = 8;

export interface HistoryShift {
  employeeId: string | null;
  team: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
}
export interface AutoEmployee {
  id: string;
  name: string;
  team: string;
  /** Minutes hebdomadaires du contrat (null = inconnu). */ contractMinutes: number | null;
  activeDays: string[];
  /** Règles propres à la personne (âge, disponibilités, temps partiel, titre de travail). */
  checks?: WeekCheckOptions;
}
export interface AutoDayInput {
  date: string;
  forecastHt: string | null;
  closed: boolean;
  labels: string[];
}

export interface AutoPlanningInput {
  monday: string;
  days: AutoDayInput[];
  /** Productivité visée (CA HT par heure planifiée), décimal ; null = productivité habituelle. */
  targetProductivityHt: string | null;
  /** CA HT réel des semaines d'historique (pour la productivité habituelle), null si inconnu. */
  historyRevenueHt: string | null;
  history: HistoryShift[];
  /** Nombre de semaines d'historique réellement lues. */
  historyWeeks: number;
  employees: AutoEmployee[];
  existing: PlannedShift[];
  /** Shifts des mêmes salariés dans un autre établissement : pris en compte pour eux, jamais pour couvrir le besoin d'ici. */
  elsewhere?: PlannedShift[];
  /** Shifts de la veille du lundi (repos de 11 h). */
  previousDay: PlannedShift[];
  /** Shifts du lundi suivant (repos de 11 h après le dimanche). */
  nextDay?: PlannedShift[];
  absences: PlannedAbsence[];
}

export interface ProposedShift {
  key: string;
  date: string;
  team: string;
  employeeId: string | null;
  employeeName: string | null;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  reason: string;
}
export interface AutoPlanningDay {
  date: string;
  forecastHt: string | null;
  closed: boolean;
  labels: string[];
  neededMinutes: number | null;
  usualMinutes: number;
  existingMinutes: number;
  proposedMinutes: number;
  note: string | null;
}
export interface AutoPlanningResult {
  productivity: { value: string | null; source: "parametre" | "habituelle" | "inconnue" };
  days: AutoPlanningDay[];
  shifts: ProposedShift[];
  unassigned: number;
  warnings: string[];
}

type Pattern = { team: string; startTime: string; endTime: string; breakMinutes: number; tag: string | null };
const pKey = (p: Pattern) => `${p.team}|${p.startTime}|${p.endTime}|${p.breakMinutes}`;
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = lundi
const dayIndex = (monday: string, date: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000);

/** Arrondi au quart d'heure le plus proche. */
const roundQuarter = (minutes: D) => Number(minutes.div(15).toDecimalPlaces(0, D.ROUND_HALF_UP).times(15).toFixed(0));

export async function proposePlanning(input: AutoPlanningInput): Promise<AutoPlanningResult> {
  const souffler = souffleur();
  const warnings: string[] = [];
  const days = weekDates(input.monday);
  const weeks = Math.max(1, input.historyWeeks);

  // Productivité.
  const histMinutes = input.history.reduce((n, s) => n + workedMinutes(s), 0);
  let productivity: AutoPlanningResult["productivity"] = { value: null, source: "inconnue" };
  if (input.targetProductivityHt !== null && toDecimal(input.targetProductivityHt, "Productivité").gt(0))
    productivity = { value: new D(input.targetProductivityHt).toFixed(2), source: "parametre" };
  else if (input.historyRevenueHt !== null && histMinutes > 0 && new D(input.historyRevenueHt).gt(0)) {
    productivity = {
      value: new D(input.historyRevenueHt).div(histMinutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
      source: "habituelle",
    };
  }
  if (productivity.source === "inconnue")
    warnings.push(
      "Productivité visée inconnue (ni paramètre de masse salariale, ni ventes et planning des 8 dernières semaines) : la proposition reprend les heures habituelles.",
    );
  if (!input.history.length)
    warnings.push(
      "Aucun shift sur les 8 dernières semaines : posez au moins une semaine type pour que la proposition connaisse vos horaires.",
    );

  // Formes habituelles par jour de semaine.
  const patternsByWeekday = new Map<
    number,
    Map<string, { p: Pattern; count: number; employees: Map<string, number> }>
  >();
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

  const plan: PlannedShift[] = [
    ...input.previousDay,
    ...input.existing,
    ...(input.elsewhere ?? []),
    ...(input.nextDay ?? []),
  ];
  // Services rangés par personne : tout relire pour chaque essai arrêtait le site une demi-seconde à 120 salariés (C13-209).
  const byPerson = groupBy(plan, (s) => s.employeeId ?? "");
  const planOf = (empId: string) => byPerson.get(empId) ?? [];
  const addToPlan = (s: PlannedShift) => {
    const own = byPerson.get(s.employeeId ?? "");
    if (own) own.push(s);
    else byPerson.set(s.employeeId ?? "", [s]);
  };
  const proposals: ProposedShift[] = [];
  const outDays: AutoPlanningDay[] = [];
  const employees = input.employees;

  const minutesOf = (empId: string, date?: string) =>
    planOf(empId)
      .filter((s) => days.includes(s.date) && (!date || s.date === date))
      .reduce((n, s) => n + workedMinutes(s), 0);
  const daysWorked = (empId: string) =>
    new Set(
      planOf(empId)
        .filter((s) => days.includes(s.date))
        .map((s) => s.date),
    ).size;
  const absMin = (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${input.monday}T00:00:00Z`)) / 60_000;
  /** Vrai si ce shift ferait naître une alerte propre à la personne, absente chez un adulte à temps plein disponible. */
  const breaksOwnRules = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.checks) return false;
    const before = planOf(e.id);
    const after = [...before, { ...p, id: "essai", employeeId: e.id, date }];
    const check = (shifts: PlannedShift[], opts: WeekCheckOptions) =>
      checkEmployeeWeek(e.id, e.team, input.monday, shifts, [], opts);
    // Repos hebdomadaire de 35 h d'affilée : deux jours de repos séparés, entre une fermeture tardive et une ouverture,
    // ne suffisent pas. Le planning proposé donnait l'alerte aussitôt ajouté (C02-212).
    const rests = (shifts: PlannedShift[]) =>
      check(shifts, e.checks!).filter((a) => a.rule === "repos_hebdo" && a.message.startsWith("Plus long repos"));
    const had = new Set(rests(before).map((a) => a.message));
    if (rests(after).some((a) => !had.has(a.message))) return true;
    // Titre de travail manquant ou expiré : jamais proposé, même si un shift posé à la main porte déjà l'alerte.
    const known = new Set(
      [...check(before, e.checks).filter((a) => a.rule !== "titre_travail"), ...check(after, {})].map((a) => a.message),
    );
    return check(after, e.checks).some(
      (a) => !known.has(a.message) && (a.rule !== "titre_travail" || a.date === null || a.date <= date),
    );
  };
  const canTake = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.activeDays.includes(date)) return false;
    if (input.absences.some((a) => a.employeeId === e.id && a.date === date)) return false;
    const sp = span(p);
    const start = absMin(date) + sp.start,
      end = absMin(date) + sp.end;
    const own = planOf(e.id).map((s) => {
      const x = span(s);
      return { date: s.date, start: absMin(s.date) + x.start, end: absMin(s.date) + x.end };
    });
    if (own.some((o) => start < o.end && o.start < end)) return false;
    // Repos de 11 h entre deux journées différentes.
    if (
      own.some(
        (o) =>
          o.date !== date &&
          ((o.end <= start && start - o.end < HCR_DAILY_REST_MIN) ||
            (end <= o.start && o.start - end < HCR_DAILY_REST_MIN)),
      )
    )
      return false;
    const m = workedMinutes(p);
    if (minutesOf(e.id, date) + m > dailyMaxMinutes(e.team)) return false;
    if (minutesOf(e.id) + m > HCR_WEEKLY_MAX_MIN) return false;
    if (!own.some((o) => o.date === date) && daysWorked(e.id) >= 5) return false;
    return !breaksOwnRules(e, date, p);
  };

  for (const d of input.days) {
    const w = weekdayOf(d.date);
    const usual = Math.round((usualByWeekday.get(w) ?? 0) / weeks);
    const existing = input.existing.filter((s) => s.date === d.date);
    const existingMinutes = existing.reduce((n, s) => n + workedMinutes(s), 0);
    const day: AutoPlanningDay = {
      date: d.date,
      forecastHt: d.forecastHt,
      closed: d.closed,
      labels: d.labels,
      neededMinutes: null,
      usualMinutes: usual,
      existingMinutes,
      proposedMinutes: 0,
      note: null,
    };
    outDays.push(day);
    if (d.closed) {
      day.neededMinutes = 0;
      day.note = "Établissement fermé ce jour-là : aucun shift proposé.";
      continue;
    }
    const patterns = [...(patternsByWeekday.get(w)?.values() ?? [])];
    if (!patterns.length) {
      day.note = "Aucun shift habituel ce jour de semaine : rien n'est proposé.";
      continue;
    }

    let needed: number;
    if (d.forecastHt !== null && productivity.value !== null) {
      needed = roundQuarter(new D(d.forecastHt).div(productivity.value).times(60));
    } else {
      needed = usual;
      day.note =
        d.forecastHt === null
          ? "Pas de prévision de CA : heures habituelles de ce jour."
          : "Productivité inconnue : heures habituelles de ce jour.";
    }
    day.neededMinutes = needed;
    const toAdd = needed - existingMinutes;
    if (toAdd <= 0) {
      day.note ??= "Les shifts déjà posés couvrent le besoin.";
      continue;
    }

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

    // Attribution, dans l'ordre des heures de début.
    const wanted = patterns
      .flatMap((x) => Array.from({ length: counts.get(pKey(x.p)) ?? 0 }, () => x))
      .sort((a, b) => a.p.startTime.localeCompare(b.p.startTime));
    let i = 0;
    for (const x of wanted) {
      await souffler();
      const candidates = employees.filter((e) => e.team === x.p.team && canTake(e, d.date, x.p));
      const score = (e: AutoEmployee) => {
        const same = x.employees.get(e.id) ?? 0;
        const any = habit.get(`${e.id}|${pKey(x.p)}`) ?? 0;
        const remaining = e.contractMinutes === null ? 0 : e.contractMinutes - minutesOf(e.id);
        const fits = e.contractMinutes !== null && remaining >= workedMinutes(x.p) ? 1 : 0;
        const otherServiceToday = planOf(e.id).some((s) => s.date === d.date) ? 1 : 0;
        return [fits, same, any, otherServiceToday, remaining];
      };
      const scores = new Map(candidates.map((e) => [e, score(e)]));
      candidates.sort((a, b) => {
        const sa = scores.get(a)!,
          sb = scores.get(b)!;
        for (let k = 0; k < sa.length; k++) if (sa[k] !== sb[k]) return sb[k]! - sa[k]!;
        return a.name.localeCompare(b.name);
      });
      const chosen = candidates[0] ?? null;
      const key = `${d.date}|${pKey(x.p)}|${i++}`;
      const s: PlannedShift = {
        id: `auto-${key}`,
        employeeId: chosen?.id ?? null,
        team: x.p.team,
        date: d.date,
        startTime: x.p.startTime,
        endTime: x.p.endTime,
        breakMinutes: x.p.breakMinutes,
      };
      addToPlan(s);
      const reason = chosen
        ? x.employees.get(chosen.id)
          ? "fait d'habitude ce shift ce jour-là"
          : chosen.contractMinutes !== null && chosen.contractMinutes - minutesOf(chosen.id) >= 0
            ? "heures de contrat disponibles"
            : "seul disponible (au-delà du contrat)"
        : "personne de l'équipe n'est disponible dans les limites légales";
      proposals.push({
        key,
        date: d.date,
        team: x.p.team,
        employeeId: chosen?.id ?? null,
        employeeName: chosen?.name ?? null,
        startTime: x.p.startTime,
        endTime: x.p.endTime,
        breakMinutes: x.p.breakMinutes,
        tag: x.p.tag,
        reason,
      });
      day.proposedMinutes += workedMinutes(x.p);
    }
  }
  // Ordre d'affichage stable.
  proposals.sort(
    (a, b) =>
      dayIndex(input.monday, a.date) - dayIndex(input.monday, b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.team.localeCompare(b.team),
  );
  const overContract = employees.filter((e) => e.contractMinutes !== null && minutesOf(e.id) > e.contractMinutes);
  for (const e of overContract)
    warnings.push(
      `${e.name} : ${fmtHours(minutesOf(e.id) - e.contractMinutes!)} au-delà du contrat (heures supplémentaires à valider).`,
    );
  return {
    productivity,
    days: outDays,
    shifts: proposals,
    unassigned: proposals.filter((p) => !p.employeeId).length,
    warnings,
  };
}
