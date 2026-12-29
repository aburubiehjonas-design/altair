/** Départ oublié (tour 105) : quel service attend encore son départ, et quand le dire au salarié. */
import { phoneNext, type ClockEventLite, type ClockKind } from "@/lib/team/clock";
import { shiftInstants } from "@/lib/team/planning";

const HOUR = 3_600_000;
/** Un service déborde souvent : le rappel attend une heure après la fin prévue. */
export const MISSED_OUT_AFTER_MS = HOUR;
/** Au-delà, le salarié n'est plus sur place : pointer donnerait une fausse heure. */
export const MISSED_OUT_EVENING_MS = 3 * HOUR;
/** Plus tard, la correction est l'affaire de la fin de mois. */
export const MISSED_OUT_WINDOW_MS = 16 * HOUR;

/**
 * Parmi les shifts d'une journée, celui auquel appartient le dernier pointage (le premier qui finit après lui), s'il est fini
 * depuis une heure et qu'aucun autre n'a commencé entre-temps.
 */
export function missedOutShift<T extends { date: string; startTime: string; endTime: string }>(
  shifts: readonly T[],
  lastAt: Date,
  now: Date,
): { shift: T; sameEvening: boolean } | null {
  const list = shifts
    .map((shift) => ({ shift, ...shiftInstants(shift.date, shift.startTime, shift.endTime) }))
    .sort((a, b) => a.end.getTime() - b.end.getTime());
  const mine = list.find((x) => x.end > lastAt);
  if (!mine) return null;
  const late = now.getTime() - mine.end.getTime();
  if (late < MISSED_OUT_AFTER_MS || late > MISSED_OUT_WINDOW_MS) return null;
  // Resté pour le service suivant sans repointer : il est encore au travail.
  if (list.some((x) => x !== mine && x.start <= now && now.getTime() - x.end.getTime() < MISSED_OUT_AFTER_MS))
    return null;
  return { shift: mine.shift, sameEvening: late <= MISSED_OUT_EVENING_MS };
}

type DatedShift = { date: string; startTime: string; endTime: string };
/** L'arrivée du service suivant est proposée d'une heure avant son début à deux heures après. */
const RESTART_BEFORE_MS = HOUR,
  RESTART_AFTER_MS = 2 * HOUR;

/**
 * Période encore ouverte alors que son service est fini (tour 177). `restart` : début du service suivant d'une coupure, quand
 * c'est son heure. Avant, qui oubliait son départ de 15 h ne trouvait à 18 h 30 que « Départ » : touché, il ajoutait trois
 * heures et demie au service du midi.
 */
export function openAfterEnd(
  shifts: readonly DatedShift[],
  lastAt: Date,
  now: Date,
): { end: string; restart: string | null } | null {
  const list = shifts
    .map((s) => ({ s, ...shiftInstants(s.date, s.startTime, s.endTime) }))
    .sort((a, b) => a.end.getTime() - b.end.getTime());
  const mine = list.find((x) => x.end > lastAt);
  if (!mine) return null;
  const t = now.getTime();
  const next = list.find(
    (x) =>
      x.start.getTime() - mine.end.getTime() >= HOUR &&
      t >= x.start.getTime() - RESTART_BEFORE_MS &&
      t <= Math.min(x.end.getTime(), x.start.getTime() + RESTART_AFTER_MS),
  );
  const end = mine.s.endTime.slice(0, 5);
  if (next) return { end, restart: next.s.startTime.slice(0, 5) };
  return missedOutShift(shifts, lastAt, now) ? { end, restart: null } : null;
}

/** Ce que proposent la borne, le téléphone et le QR code, et le départ qui semble oublié. */
export function punchChoices(
  last: ClockEventLite | null,
  day: string,
  now: Date,
  shifts: readonly DatedShift[],
  opener = false,
): { next: ClockKind[]; eve: boolean; overdue: { end: string; restart: string | null } | null } {
  const { next, eve } = phoneNext(last?.kind ?? null, day, now, opener);
  const overdue = last && last.kind !== "out" && !eve ? openAfterEnd(shifts, last.at, now) : null;
  return { next: overdue?.restart ? [...next, "in"] : next, eve, overdue };
}
