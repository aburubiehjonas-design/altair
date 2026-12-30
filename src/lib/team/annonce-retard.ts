/** Retard annoncé par le salarié (tour 219) : quand le proposer, et quelles heures d'arrivée. Règles pures. */
import { parisHHMM } from "@/lib/team/heure-paris";
import { shiftInstants } from "@/lib/team/planning";

const MIN = 60_000;
/** Deux heures avant le service, on sait déjà qu'un train est supprimé. */
const FROM_MS = 120 * MIN;
/** Une arrivée jusqu'à une heure et demie avant l'heure prévue est celle de ce service. */
export const EARLY_IN_MS = 90 * MIN;
const STEPS = [10, 20, 30, 45, 60];

type Dated = { date: string; startTime: string; endTime: string };

/** Le service peut-il encore être annoncé en retard ? Jusqu'à dix minutes avant sa fin. */
export function canTellLate(s: Dated, now: Date): boolean {
  const { start, end } = shiftInstants(s.date, s.startTime, s.endTime);
  return now.getTime() >= start.getTime() - FROM_MS && lateOptions(s, now).length > 0 && now < end;
}

/** Heures d'arrivée proposées, toutes les cinq minutes rondes : après le début prévu, ou après maintenant s'il est passé. */
export function lateOptions(s: Dated, now: Date): { at: Date; time: string }[] {
  const { start, end } = shiftInstants(s.date, s.startTime, s.endTime);
  const from = Math.ceil(Math.max(start.getTime(), now.getTime()) / (5 * MIN)) * 5 * MIN;
  return STEPS.map((m) => new Date(from + m * MIN))
    .filter((at) => at < end)
    .map((at) => ({ at, time: parisHHMM(at) }));
}
