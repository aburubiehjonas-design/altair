/**
 * Durées maximales et repos vérifiés sur les heures FAITES (validées ou pointées), et plus seulement sur le planning
 * (audit 360°, C02-210) : une semaine prévue à 45 h et faite à 52 h ne donnait aucune alerte. Mêmes limites que
 * `checkEmployeeWeek`. Simple contrôle à la fin de mois : aucune heure n'est changée ni bloquée.
 * Fonctions pures : aucune lecture en base, aucun montant.
 */
import { buildSessions, type ClockKind } from "./clock";
import { startsNextDay, type DayClockEvent, type DayHours, type DayShift } from "./day-hours";
import {
  HCR_12_WEEKS_AVG_MIN,
  HCR_NIGHT_12_WEEKS_AVG_MIN,
  MINOR_PAUSE_AFTER_MIN,
  MINOR_PAUSE_MIN,
  PAUSE_AFTER_MIN,
  PAUSE_MIN,
  addDays,
  ageOn,
  backToBack,
  dayAmplitudeMax,
  fmtHours,
  legalLimits,
  minorRules,
  minorWeekRest,
  mondayOf,
  shiftInstants,
  weekDates,
} from "./planning";
import { mixedWeekMinutes } from "./hour-bank-absences";
import { isActiveOn } from "./hr";
import { LEGAL_WEEK_MIN } from "./payroll";

export interface DoneDay {
  date: string;
  minutes: number;
  /** Première arrivée et dernier départ réels ; null quand l'un des deux n'est pas connu. */
  bounds: { start: Date; end: Date } | null;
  /** Statut ce jour-là : un dirigeant n'est pas salarié, un forfait en jours n'a que les repos (L3121-62). */
  regime: WorkRegime;
  /** Minutes comptées dans deux services à la fois. */
  doubled?: number;
  /** Minutes faites entre 22 h et 7 h : deux jours à 3 h ou plus font un travailleur de nuit (HCR art. 12). */
  nightMin?: number;
}
export type WorkRegime = "heures" | "jours" | "dirigeant" | "stage";
/**
 * Durées maximales comptées en heures : le salarié aux heures et le stagiaire. Le stagiaire a les mêmes limites, sans heures
 * supplémentaires ni complémentaires : il n'a pas de contrat de travail (DREETS, durée du travail des stagiaires, lu le
 * 27/12/2026 ; C02-258). Ce qui majore des heures garde donc `workRegime(c) === "heures"`.
 */
export const hasHourLimits = (r: WorkRegime | undefined): boolean => r === "heures" || r === "stage";

/** Régime de durée du travail d'un contrat (null : aucun contrat, règles générales). */
export const workRegime = (c: { kind: string; timeMeasure?: string | null } | null | undefined): WorkRegime =>
  c?.kind === "dirigeant" || c?.kind === "stage" ? c.kind : c?.timeMeasure === "jours" ? "jours" : "heures";

/**
 * Durée du contrat à respecter une semaine donnée, du lundi au dimanche (`byDay`), pour les règles du temps partiel : même réponse
 * au planning, dans la proposition, pour un remplaçant et à la paie (C02-268).
 * - extra, stage, dirigeant et forfait en jours ne sont pas des temps partiels ;
 * - durée changée en milieu de semaine : la moyenne des sept jours, et non celle du lundi ;
 * - `contractMinutes` : durée qui borne les heures en plus ; null quand le contrat n'en fixe pas.
 */
export function weekContract(
  byDay: readonly ({ kind: string; timeMeasure?: string | null; weeklyHours: string | null } | null | undefined)[],
): { partTime: boolean; contractMinutes: number | null } {
  const last = byDay.findLast(Boolean);
  const regime = workRegime(last);
  if (!last || last.kind === "extra" || !hasHourLimits(regime)) return { partTime: false, contractMinutes: null };
  const minutes = (c: (typeof byDay)[number]) =>
    c && c.kind !== "extra" && c.weeklyHours ? Math.round(Number(c.weeklyHours) * 60) : null;
  const contractMinutes = mixedWeekMinutes(byDay.map(minutes)) ?? minutes(last);
  return {
    partTime: regime === "heures" && contractMinutes !== null && contractMinutes < LEGAL_WEEK_MIN,
    contractMinutes,
  };
}

/**
 * Services sans la pause légale (C02-221) : 20 min dès 6 h de travail (L3121-16), 30 min au-delà de 4 h 30 avant 18 ans
 * (L3162-3). Deux services qui se suivent sans arrêt n'en font qu'un. Un départ non pointé ne dit rien. La pause a pu être prise sans être notée : c'est à vérifier, pas une faute.
 */
export function shiftsWithoutBreak(
  birthDate: string | null,
  day: string,
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  method: DayHours["method"],
): number {
  const minor = birthDate !== null && ageOn(birthDate, day) < 18;
  const short = (span: number, pause: number) =>
    minor ? span > MINOR_PAUSE_AFTER_MIN && pause < MINOR_PAUSE_MIN : span >= PAUSE_AFTER_MIN && pause < PAUSE_MIN;
  if (method === "validated")
    return backToBack(
      shifts
        .filter((s) => !s.noShow)
        .map((s) => {
          const { start, end } = shiftInstants(
            startsNextDay(s) ? addDays(day, 1) : day,
            s.actualStart ?? s.startTime,
            s.actualEnd ?? s.endTime,
          );
          return {
            start: start.getTime() / 60_000,
            end: end.getTime() / 60_000,
            pause: s.actualBreakMinutes ?? s.breakMinutes,
          };
        }),
    ).filter((x) => short(x.end - x.start, x.pause)).length;
  if (method !== "clock") return 0;
  const { sessions } = buildSessions(
    events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
  );
  return backToBack(
    sessions.flatMap((x) =>
      x.end ? [{ start: x.start.getTime() / 60_000, end: x.end.getTime() / 60_000, pause: x.breakMinutes }] : [],
    ),
  ).filter((x) => short(x.end - x.start, x.pause)).length;
}

export interface LegalOver {
  /** `partiel` : temps partiel trop dépassé ; `partiel_habituel` : dépassé 12 semaines (`limit` : durée du contrat) ; `repos_hebdo` : repos d'affilée de la semaine ; `moyenne` : sur 12 semaines ; `amplitude` : de la première arrivée au dernier départ ; `nuit_mineur` : minutes de nuit avant 18 ans (`limit` : début de la nuit) ; `repos_mineur` : jours travaillés d'une semaine sans deux jours de repos de suite. */
  kind:
    | "jour"
    | "amplitude"
    | "semaine"
    | "repos"
    | "partiel"
    | "repos_hebdo"
    | "moyenne"
    | "partiel_habituel"
    | "stage"
    | "nuit_mineur"
    | "repos_mineur";
  /** Jour concerné ; lundi pour une semaine et pour la dernière d'une moyenne ; jour de la reprise pour un repos. */
  date: string;
  minutes: number;
  limit: number;
}

/** Services faits d'une journée, avec la même source que ses heures. */
export function doneRanges(
  day: string,
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  method: DayHours["method"],
): { start: Date; end: Date | null }[] {
  if (method === "validated")
    return shifts
      .filter((s) => !s.noShow)
      .map((s) =>
        shiftInstants(startsNextDay(s) ? addDays(day, 1) : day, s.actualStart ?? s.startTime, s.actualEnd ?? s.endTime),
      );
  if (method === "clock")
    return buildSessions(events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at })))
      .sessions;
  return [];
}

/** Minutes comptées plus d'une fois : deux services faits qui se chevauchent, dans un ou plusieurs restaurants (C02-299). */
export function doubledMinutes(ranges: readonly { start: Date; end: Date | null }[]): number {
  let until = -Infinity,
    twice = 0;
  for (const r of [...ranges].sort((a, b) => +a.start - +b.start)) {
    if (!r.end) continue;
    twice += Math.max(0, Math.min(until, +r.end) - +r.start);
    until = Math.max(until, +r.end);
  }
  return Math.floor(twice / 60_000);
}

/** Bornes de plusieurs services (ou de plusieurs restaurants) d'une même journée ; une fin inconnue rend le tout inconnu. */
export function mergeBounds(ranges: readonly { start: Date; end: Date | null }[]): DoneDay["bounds"] {
  let start = Infinity,
    end = -Infinity;
  for (const r of ranges) {
    if (!r.end) return null;
    start = Math.min(start, r.start.getTime());
    end = Math.max(end, r.end.getTime());
  }
  return ranges.length ? { start: new Date(start), end: new Date(end) } : null;
}

/** Repos hebdomadaire d'affilée : 24 h et les 11 h du repos quotidien (L3132-2). */
const WEEKLY_REST_MIN = 35 * 60;

/**
 * Plus long repos d'affilée d'une semaine faite (C02-218) ; null quand il ne peut pas être affirmé. Le repos qui précède une
 * semaine commencée le lundi appartient à la semaine d'avant ; un dimanche libre sans reprise connue suffit.
 */
function weeklyRest(monday: string, days: readonly DoneDay[], before: DoneDay | null, after: DoneDay | null) {
  const list = [
    ...(days[0]!.date > monday ? [before] : []),
    ...days,
    ...(days.at(-1)!.date < addDays(monday, 6) ? [after] : []),
  ];
  let longest = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]?.bounds,
      b = list[i]?.bounds;
    if (!a || !b) return null;
    longest = Math.max(longest, Math.floor((b.start.getTime() - a.end.getTime()) / 60_000));
  }
  return longest;
}

/**
 * Moyenne de 12 semaines qui finit à chacune des semaines faites (C02-219) : 46 h au plus, 44 h pour un travailleur de nuit
 * (avenant 19 art. 4, HCR art. 12). `past` : minutes faites par semaine (lundi) avant la période.
 */
export function averageOvers(
  birthDate: string | null,
  days: readonly DoneDay[],
  past: ReadonlyMap<string, number>,
): LegalOver[] {
  const weeks = new Map(past);
  const nights = new Map<string, number>();
  const mine = days.filter((d) => hasHourLimits(d.regime) && d.minutes > 0);
  for (const d of mine) {
    const monday = mondayOf(d.date);
    weeks.set(monday, (weeks.get(monday) ?? 0) + d.minutes);
    if ((d.nightMin ?? 0) >= 180) nights.set(monday, (nights.get(monday) ?? 0) + 1);
  }
  return [...new Set(mine.map((d) => mondayOf(d.date)))].sort().flatMap((monday) => {
    if (birthDate && ageOn(birthDate, monday) < 18) return [];
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += weeks.get(addDays(monday, -7 * i)) ?? 0;
    const limit = (nights.get(monday) ?? 0) >= 2 ? HCR_NIGHT_12_WEEKS_AVG_MIN : HCR_12_WEEKS_AVG_MIN;
    return sum > limit * 12 ? [{ kind: "moyenne" as const, date: monday, minutes: Math.ceil(sum / 12), limit }] : [];
  });
}

const HABIT_WEEKS = 12;
/** Semaines d'avant la dernière à relire : 12 semaines sur une période de 15. */
export const PART_TIME_WINDOW_WEEKS = 15;

/**
 * Temps partiel dépassé d'au moins 2 h par semaine en moyenne, pendant 12 semaines de suite ou 12 semaines sur 15 (L3123-13,
 * C02-233) : le contrat doit passer à la moyenne faite, avec 7 jours de préavis, sauf opposition du salarié. La durée du contrat
 * doit être la même sur les semaines retenues et encore aujourd'hui. Une semaine de congé compte ses seules heures faites.
 */
export function partTimeHabit(
  contracts: readonly {
    kind: string;
    timeMeasure?: string | null;
    weeklyHours: string | null;
    startDate: string;
    endDate: string | null;
  }[],
  weeks: ReadonlyMap<string, number>,
  mondays: readonly string[],
): LegalOver | null {
  const contractOf = (monday: string) => {
    const on = (day: string) => contracts.filter((c) => isActiveOn(c, day)).at(-1);
    const [a, b] = [on(monday), on(addDays(monday, 6))];
    if (!a?.weeklyHours || !b || a.weeklyHours !== b.weeklyHours) return null;
    if ([a, b].some((c) => c.kind === "extra" || workRegime(c) !== "heures")) return null;
    const minutes = Math.round(Number(a.weeklyHours) * 60);
    return minutes < LEGAL_WEEK_MIN ? minutes : null;
  };
  const worked = [...mondays].sort().reverse();
  const contract = worked.length ? contractOf(worked[0]!) : null;
  if (contract === null) return null;
  for (const last of worked) {
    const kept = Array.from({ length: PART_TIME_WINDOW_WEEKS }, (_, i) => addDays(last, -7 * i))
      .filter((m) => contractOf(m) === contract)
      .map((m) => weeks.get(m) ?? 0)
      .sort((a, b) => b - a)
      .slice(0, HABIT_WEEKS);
    const sum = kept.reduce((n, m) => n + m, 0);
    if (kept.length === HABIT_WEEKS && sum >= (contract + 120) * HABIT_WEEKS)
      return { kind: "partiel_habituel", date: last, minutes: Math.floor(sum / HABIT_WEEKS), limit: contract };
  }
  return null;
}

/** Une limite dépassée, en mots courts. */
export function overText(o: LegalOver): string {
  const day = `${o.date.slice(8, 10)}/${o.date.slice(5, 7)}`,
    done = fmtHours(o.minutes),
    max = fmtHours(o.limit);
  switch (o.kind) {
    case "jour":
      return `${done} le ${day} (${max} au plus)`;
    case "semaine":
      return `${done} la semaine du ${day} (${max} au plus)`;
    case "partiel":
      return o.limit >= LEGAL_WEEK_MIN
        ? `${done} la semaine du ${day} (un temps partiel reste sous ${max})`
        : `${done} la semaine du ${day} (${max} au plus pour ce temps partiel)`;
    case "stage":
      return `${done} la semaine du ${day} (${max} au plus pour ce stage, sans heures supplémentaires)`;
    case "repos":
      return `${done} de repos avant le ${day} (${max} au moins)`;
    case "repos_hebdo":
      return `plus long repos de ${done} la semaine du ${day} (${max} d'affilée au moins)`;
    case "amplitude":
      return `${done} du début à la fin de la journée du ${day} (${max} au plus)`;
    case "nuit_mineur":
      return `${done} de travail entre ${max} et 6h le ${day} (${o.limit < 22 * 60 ? "interdit avant 16 ans" : "mineur : seulement sur dérogation, et jusqu'à 23h30"})`;
    case "repos_mineur":
      return `${o.minutes} jours travaillés sans 2 jours de repos de suite la semaine du ${day} (mineur)`;
    case "partiel_habituel":
      return `${done} par semaine en moyenne pour ${max} au contrat`;
    case "moyenne":
      return `${done} en moyenne sur 12 semaines jusqu'à celle du ${day} (${max} au plus)`;
  }
}

/** Minutes d'une journée faite qui tombent dans la nuit interdite aux moins de 18 ans (L3163-1, L3163-2), le matin compris. */
function minorNight(d: DoneDay, from: number): number {
  if (!d.bounds) return 0;
  const { start, end } = d.bounds;
  return [addDays(d.date, -1), d.date].reduce((n, eve) => {
    const night = shiftInstants(eve, `${from / 60}:00`, "06:00");
    const ms = Math.min(+end, +night.end) - Math.max(+start, +night.start);
    return n + Math.max(0, Math.floor(ms / 60_000));
  }, 0);
}

/**
 * Journées, semaines et repos hors limites. Une semaine en partie faite compte ses seules heures faites. `eve` : la veille du
 * premier jour, déjà comptée le mois d'avant ; elle sert seulement au repos avant la première reprise (C02-216).
 * `partTime` : durée du contrat des semaines à temps partiel, par lundi ; les heures faites en plus y restent sous le tiers
 * du contrat et sous 35 h (L3123-28, L3123-9 ; C02-217).
 * Avant 18 ans, la nuit et les deux jours de repos de suite (L3164-2) se vérifient aussi : une fin prévue à 21 h 30 et faite à
 * 23 h 15 ne se voyait nulle part (C02-266).
 */
export function legalOvers(
  team: string,
  birthDate: string | null,
  days: readonly DoneDay[],
  eve: DoneDay | null = null,
  partTime: ReadonlyMap<string, number> = new Map(),
): LegalOver[] {
  const done = days
    .filter((d) => d.minutes > 0 && d.regime !== "dirigeant")
    .sort((a, b) => a.date.localeCompare(b.date));
  const out: LegalOver[] = [];
  const weeks = new Map<string, number>();
  const interns = new Set<string>();
  for (const [i, d] of done.entries()) {
    const limits = legalLimits(team, birthDate, d.date);
    if (hasHourLimits(d.regime)) {
      if (d.minutes > limits.day) out.push({ kind: "jour", date: d.date, minutes: d.minutes, limit: limits.day });
      const monday = mondayOf(d.date);
      weeks.set(monday, (weeks.get(monday) ?? 0) + d.minutes);
      if (d.regime === "stage") interns.add(monday);
    }
    // Une coupure trop longue tient sous la durée du jour, mais ne laisse plus le repos quotidien (C02-267).
    const amplitude = d.bounds ? Math.floor((+d.bounds.end - +d.bounds.start) / 60_000) : 0;
    const widest = dayAmplitudeMax(limits.rest);
    if (amplitude > widest) out.push({ kind: "amplitude", date: d.date, minutes: amplitude, limit: widest });
    const young = minorRules(birthDate, d.date);
    const night = young ? minorNight(d, young.nightStart) : 0;
    if (young && night > 0) out.push({ kind: "nuit_mineur", date: d.date, minutes: night, limit: young.nightStart });
    const before = done[i - 1] ?? (eve && eve.minutes > 0 ? eve : null);
    if (!before?.bounds || !d.bounds) continue;
    const rest = Math.floor((d.bounds.start.getTime() - before.bounds.end.getTime()) / 60_000);
    if (rest >= 0 && rest < limits.rest) out.push({ kind: "repos", date: d.date, minutes: rest, limit: limits.rest });
  }
  for (const [monday, minutes] of weeks) {
    const limit = legalLimits(team, birthDate, monday).week;
    if (minutes > limit) out.push({ kind: "semaine", date: monday, minutes, limit });
    const contract = partTime.get(monday);
    // Stage : la durée de la convention, 35 h au plus (C02-258).
    if (interns.has(monday)) {
      const most = Math.min(contract ?? LEGAL_WEEK_MIN, LEGAL_WEEK_MIN);
      if (minutes > most && minutes <= limit) out.push({ kind: "stage", date: monday, minutes, limit: most });
      continue;
    }
    if (minutes > limit || contract === undefined) continue;
    if (minutes >= LEGAL_WEEK_MIN) out.push({ kind: "partiel", date: monday, minutes, limit: LEGAL_WEEK_MIN });
    else if ((minutes - contract) * 3 > contract)
      out.push({ kind: "partiel", date: monday, minutes, limit: Math.floor((contract * 4) / 3) });
  }
  for (const monday of new Set(done.map((d) => mondayOf(d.date)))) {
    const first = done.findIndex((d) => mondayOf(d.date) === monday);
    const week = done.filter((d) => mondayOf(d.date) === monday);
    const off = weekDates(monday).map((day) => !week.some((d) => d.date === day));
    // Repos du dimanche et du lundi : le planning le signale déjà, ce n'est pas un manque (CA02-95).
    if (minorRules(birthDate, monday) && minorWeekRest(off) === "manque")
      out.push({ kind: "repos_mineur", date: monday, minutes: week.length, limit: 5 });
    const before = done[first - 1] ?? (eve && eve.minutes > 0 ? eve : null);
    const rest = weeklyRest(monday, week, before, done[first + week.length] ?? null);
    if (rest !== null && rest < WEEKLY_REST_MIN)
      out.push({ kind: "repos_hebdo", date: monday, minutes: rest, limit: WEEKLY_REST_MIN });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}
