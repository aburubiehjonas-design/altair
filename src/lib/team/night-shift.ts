import { addDays } from "./planning";

type Shift = { date: string; startTime: string; endTime: string };

/**
 * Service commencé hier soir et pas encore fini (18:30 – 02:00, vu à 00:45). Après minuit, le planning du salarié passe au
 * jour suivant, et à la semaine suivante dans la nuit de dimanche à lundi : son service en cours n'y était plus.
 */
export function runningNightShift<T extends Shift>(shifts: T[], today: string, hhmm: string): T | null {
  const yesterday = addDays(today, -1);
  // Fin à 00:00 : le service est terminé dès minuit, la comparaison l'écarte d'elle-même.
  return shifts.find((s) => s.date === yesterday && s.endTime <= s.startTime && hhmm < s.endTime) ?? null;
}
