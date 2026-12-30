/**
 * Heures retenues pour un salarié, un établissement et un jour (règle partagée par la préparation de paie et la
 * masse salariale estimée, FIN-PAYROLL-001) :
 * 1. shifts du jour tous validés : heures réelles saisies (`realWorkedMinutes`) ;
 * 2. sinon pointages « ok » (sessions reconstituées) ; les pointages « à valider » sont ignorés et comptés ;
 * 3. sinon heures planifiées : toujours pour la préparation de paie (`plannedFallback: "any"`), seulement si la semaine
 *    est publiée pour la masse salariale (`"published"`) ; une semaine en brouillon n'est pas comptée (heures signalées).
 * Fonction pure : aucune lecture en base, aucun montant.
 */
import {
  buildSessions,
  NO_ARRIVAL,
  parisDate,
  parisHHMM,
  plannedMinutes,
  workedMinutes,
  type ClockKind,
} from "./clock";
import { isDstWeekendDay, realWorkedMinutes, shiftInstants, shiftMeals } from "./planning";

export type HoursMethod = "validated" | "clock" | "planning";

export interface DayShift {
  /** Jour du service (AAAA-MM-JJ) : sans lui, la nuit du changement d'heure compte ses heures affichées. */
  date?: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  noShow: boolean;
  validatedAt: Date | null;
}
export interface DayClockEvent {
  kind: string;
  at: Date;
  status: string;
}

export interface DayHours {
  /** Minutes retenues (0 si rien). */
  minutes: number;
  /** Méthode retenue ; null si aucune heure. Une journée validée « non venu » donne `validated` et 0 minute. */
  method: HoursMethod | null;
  /** Minutes planifiées du jour (publiées ou non). */
  plannedMin: number;
  /** Pointages « à valider » du jour (ignorés). */
  pendingClock: number;
  /** Minutes planifiées non comptées parce que la semaine n'est pas publiée. */
  draftMinutes: number;
  /**
   * Journée en partie validée (un service validé, l'autre non) : le total n'est pas « rapproché » ; à finir de valider
   * (audit ChatGPT PEO-10, v0.565).
   */
  partial: boolean;
}

export function chooseDayMinutes(
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  opts: { plannedFallback: "any" | "published"; published?: boolean },
): DayHours {
  const planned = shifts.reduce((t, s) => t + plannedMinutes(s), 0);
  const pendingClock = events.filter((e) => e.status === "a_valider").length;
  const validated = shifts.filter((s) => s.validatedAt);
  const partial = validated.length > 0 && validated.length < shifts.length;
  const out: DayHours = { minutes: 0, method: null, plannedMin: planned, pendingClock, draftMinutes: 0, partial };
  if (shifts.length && validated.length === shifts.length) {
    out.minutes = shifts.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
    out.method = "validated";
    return out;
  }
  // Les pointages couvrent toute la journée (tous les services) : ils passent avant un mélange validé + prévu.
  const ok = events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
  const clocked = ok.length ? workedMinutes(buildSessions(ok).sessions) : null;
  if (clocked !== null && clocked > 0) return { ...out, minutes: clocked, method: "clock" };
  if (planned > 0) {
    if (opts.plannedFallback === "any" || opts.published) {
      // Sans pointage : les services déjà validés gardent leurs heures réelles, les autres leurs heures prévues.
      const rest = shifts.filter((s) => !s.validatedAt).reduce((t, s) => t + plannedMinutes(s), 0);
      const real = validated.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
      return { ...out, minutes: real + rest, method: "planning" };
    }
    out.draftMinutes = planned;
  }
  return out;
}

/**
 * Journée pointée dont les heures ne se comptent pas (Pointeuse, tour 33) : une période sans départ, même suivie d'un service
 * complet, ou un départ sans arrivée. Seul le dernier pointage était regardé : le départ du midi oublié, puis un soir pointé en
 * entier, ne comptait aucune heure sans que la paie le dise. L'inverse aussi (tour 34) : l'arrivée du soir manque, le midi compte et
 * le soir disparaît.
 */
export function clockUnfinished(events: readonly DayClockEvent[]): boolean {
  const ok = events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
  if (!ok.length) return false;
  const { sessions, issues } = buildSessions(ok);
  return workedMinutes(sessions) === null || issues.some((i) => i.endsWith(NO_ARRIVAL));
}

/**
 * Journée validée « non venu » alors que le salarié a pointé son arrivée (C02-152) : marqué absent à 10 h 15, arrivé à 10 h 40.
 * La validation passe avant le pointage, donc la paie compte 0 heure : le responsable doit trancher.
 */
export const absentButClocked = (
  shifts: readonly { validatedAt: Date | null; noShow: boolean }[],
  events: readonly { kind: string; status: string }[],
): boolean =>
  shifts.length > 0 &&
  shifts.every((s) => s.validatedAt && s.noShow) &&
  events.some((e) => e.status === "ok" && e.kind === "in");

/**
 * Repas pris sur place retenus pour un jour, avec la même règle que ses heures (C02-151) : journée validée, les repas validés ;
 * sinon, dès que des heures sont retenues, les repas prévus sur les services, et au moins un par départ où le salarié a coché
 * son repas (comme le report des pointages, C02-068). Sans cela, les heures pointées partaient à la paie sans leurs repas.
 */
export function dayMeals(
  shifts: readonly (DayShift & { meals: number })[],
  events: readonly (DayClockEvent & { mealTaken?: boolean | null })[],
  h: DayHours,
): number {
  const known = shiftMeals(shifts.map((s) => ({ meals: s.meals, noShow: !!s.validatedAt && s.noShow })));
  if (h.method === "validated") return known;
  if (h.minutes <= 0) return 0;
  const ticked = events.filter((e) => e.status === "ok" && e.kind === "out" && e.mealTaken === true).length;
  return Math.max(known, ticked);
}

/**
 * Minutes d'une journée, restaurant par restaurant puis additionnées, comme la paie : pour un salarié prêté, un service
 * pointé dans un restaurant n'efface pas celui déjà validé dans l'autre (v0.861).
 */
export function dayMinutesAcross(
  shifts: readonly (DayShift & { establishmentId: string })[],
  events: readonly (DayClockEvent & { establishmentId: string })[],
  opts: { plannedFallback: "any" | "published"; published?: boolean },
): number {
  let total = 0;
  for (const est of new Set([...shifts, ...events].map((x) => x.establishmentId)))
    total += chooseDayMinutes(
      shifts.filter((s) => s.establishmentId === est),
      events.filter((e) => e.establishmentId === est),
      opts,
    ).minutes;
  return total;
}

/**
 * Heures de nuit (audit RH du 21/12, RH-02) : période de nuit de la convention HCR, de 22 h à 7 h. Le fichier de la comptable
 * les donne pour les contreparties du travail de nuit (repos, majoration éventuelle) ; c'est le cabinet qui décide si le
 * salarié est « travailleur de nuit ». La pause pointée est retirée à son heure ; sans pointage, sa place n'est pas
 * connue : les minutes de nuit sont plafonnées aux minutes travaillées du service.
 */
export const NIGHT_FROM = 22 * 60;
export const NIGHT_TO = 7 * 60;
const hm = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
/** Minutes entre 22 h et 7 h d'un service « HH:MM » → « HH:MM » (fin avant le début : le lendemain). */
export function nightMinutesBetween(start: string, end: string): number {
  const s = hm(start);
  let e = hm(end);
  if (e <= s) e += 1440;
  const wins: [number, number][] = [
    [0, NIGHT_TO],
    [NIGHT_FROM, 1440 + NIGHT_TO],
    [1440 + NIGHT_FROM, 2880],
  ];
  return wins.reduce((t, [a, b]) => t + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0);
}

/** Minutes après minuit d'un service « HH:MM » → « HH:MM » : elles tombent le lendemain au calendrier. */
export function minutesAfterMidnight(start: string, end: string): number {
  return hm(end) <= hm(start) ? hm(end) : 0;
}

/**
 * Service validé dont l'arrivée réelle est après minuit (prévu 18:00, arrivé 00:15) : il commence le lendemain. Une arrivée
 * « en avance » de plus de 12 h n'existe pas ; en deçà, c'est bien le même jour (prévu 10:00, arrivé 08:00).
 */
export const startsNextDay = (s: DayShift) => s.actualStart !== null && hm(s.startTime) - hm(s.actualStart) > 720;

/** Minutes d'une journée de service qui tombent dans une plage, selon la méthode retenue par `chooseDayMinutes`. */
function dayMinutesIn(
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  hours: Pick<DayHours, "minutes" | "method">,
  between: (start: string, end: string, from: { nextDay: boolean }) => number,
  /** Même plage pour un instant pointé. */
  inRange: (at: Date) => boolean,
): number {
  if (!hours.method || hours.minutes <= 0) return 0;
  let total = 0;
  // Durée réelle, heure par heure : les nuits de changement d'heure, l'heure affichée saute ou se répète (C02-209). Le décalage
  // de Paris est un nombre entier d'heures : 22 h, minuit et 7 h tombent toujours sur une heure pile (C10-087).
  const span = (start: Date, end: Date) => {
    let t = Math.floor(start.getTime() / 60_000);
    const last = Math.floor(end.getTime() / 60_000);
    let minutes = 0;
    while (t < last) {
      const next = Math.min(last, (Math.floor(t / 60) + 1) * 60);
      if (inRange(new Date(t * 60_000))) minutes += next - t;
      t = next;
    }
    return minutes;
  };
  // Sans pointage aussi, la nuit du changement d'heure dure une heure de moins ou de plus (tour 194).
  const placed = (s: DayShift, start: string, end: string, nextDay: boolean) => {
    if (!s.date || nextDay || !isDstWeekendDay(s.date)) return between(start, end, { nextDay });
    const at = shiftInstants(s.date, start, end);
    return span(at.start, at.end);
  };
  // Plafond par service : la pause d'un service de nuit n'est pas compensée par les heures du midi (C02-205).
  const ofShift = (s: DayShift, real: boolean) =>
    s.noShow
      ? 0
      : Math.min(
          (real ? realWorkedMinutes(s) : plannedMinutes(s)) ?? 0,
          placed(
            s,
            real ? (s.actualStart ?? s.startTime) : s.startTime,
            real ? (s.actualEnd ?? s.endTime) : s.endTime,
            real && startsNextDay(s),
          ),
        );
  if (hours.method === "validated") total = shifts.reduce((t, s) => t + ofShift(s, true), 0);
  else if (hours.method === "clock") {
    const ok = events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
    for (const x of buildSessions(ok).sessions)
      if (x.end) {
        // La pause pointée est à sa vraie heure : retirée seulement de la plage où elle a été prise (C02-205).
        const paused = x.breaks.reduce((t, p) => t + span(p.start, p.end), 0);
        total += Math.min(x.workedMinutes ?? 0, Math.max(0, span(x.start, x.end) - paused));
      }
  } else total = shifts.reduce((t, s) => t + ofShift(s, Boolean(s.validatedAt)), 0);
  return Math.min(total, hours.minutes);
}

/** Minutes de nuit d'une journée (mêmes heures que la paie). */
export const dayNightMinutes = (
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  hours: Pick<DayHours, "minutes" | "method">,
): number =>
  dayMinutesIn(shifts, events, hours, nightMinutesBetween, (at) => {
    const m = hm(parisHHMM(at));
    return m < NIGHT_TO || m >= NIGHT_FROM;
  });

/**
 * Minutes d'une journée de service qui tombent le lendemain au calendrier (service qui passe minuit, veille ou soir d'un jour
 * férié). Sans pointage, la place de la pause n'est pas connue : au plus les heures du service.
 */
export const dayMinutesAfterMidnight = (
  day: string,
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  hours: Pick<DayHours, "minutes" | "method">,
): number =>
  dayMinutesIn(
    shifts,
    events,
    hours,
    // Commencé après minuit, rattaché à la journée de la veille : tout tombe le lendemain.
    (start, end, from) => (from.nextDay ? Math.max(0, hm(end) - hm(start)) : minutesAfterMidnight(start, end)),
    (at) => parisDate(at) > day,
  );
