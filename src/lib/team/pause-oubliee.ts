/** Fin de pause oubliée pendant le service (tour 220) : quand le dire au salarié. Règle pure. */
import { UNENDED_BREAK_MINUTES } from "@/lib/team/clock";
import { shiftInstants } from "@/lib/team/planning";

const MIN = 60_000;
/** Une pause prévue de deux heures n'est pas oubliée au bout d'une heure. */
const OVER_PLAN_MINUTES = 30;
/** Dans le dernier quart d'heure, la personne est sans doute partie : c'est le rappel de départ qui compte. */
const BEFORE_END_MS = 15 * MIN;

/**
 * Le service pendant lequel cette pause a commencé, s'il continue et que la pause dépasse une heure (ou la pause prévue et une
 * demi-heure). Pause touchée à la fin du midi pour la coupure : le service du midi est fini, rien n'est dit.
 */
export function longBreakShift<T extends { date: string; startTime: string; endTime: string; breakMinutes: number }>(
  shifts: readonly T[],
  breakAt: Date,
  now: Date,
): T | null {
  const lasted = now.getTime() - breakAt.getTime();
  return (
    shifts.find((s) => {
      const { start, end } = shiftInstants(s.date, s.startTime, s.endTime);
      return (
        breakAt >= start &&
        breakAt < end &&
        now.getTime() <= end.getTime() - BEFORE_END_MS &&
        lasted >= Math.max(UNENDED_BREAK_MINUTES, s.breakMinutes + OVER_PLAN_MINUTES) * MIN
      );
    }) ?? null
  );
}
