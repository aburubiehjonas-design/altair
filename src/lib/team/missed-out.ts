/** Départ oublié (tour 105) : quel service attend encore son départ, et quand le dire au salarié. */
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
