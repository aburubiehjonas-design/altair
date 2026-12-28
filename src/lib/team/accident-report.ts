/**
 * Accident du travail ou de trajet à déclarer (C02-271) : 48 heures après l'avoir appris, sans compter le dimanche et les jours
 * fériés ; amende jusqu'à 3 750 € pour une société. Le repère est le premier jour d'arrêt posé au planning : ALTAIR ne connaît ni
 * l'heure de l'accident, ni la déclaration faite ailleurs. Le rappel s'efface donc de lui-même après une semaine.
 * Source : Service-Public F39640, lu le 27/12/2026. Module pur.
 */
import type { LeaveAbsence } from "./leave";
import { addDays } from "./planning";
import { addWorkingDays } from "./working-days";

const ACCIDENTS: ReadonlySet<string> = new Set(["accident_travail", "accident_trajet"]);
const SHOWN_DAYS = 7;

export interface AccidentReport {
  /** Premier jour d'arrêt. */
  from: string;
  /** Les 48 heures sont encore ouvertes, ou à peine finies. */
  urgent: boolean;
}

/** Dernier arrêt pour accident commencé depuis une semaine au plus ; des jours séparés de 3 jours au plus font un seul arrêt. */
export function accidentToReport(absences: readonly LeaveAbsence[], today: string): AccidentReport | null {
  const days = [...new Set(absences.filter((a) => ACCIDENTS.has(a.kind) && a.date <= today).map((a) => a.date))].sort();
  const from = days.findLast((d, i) => i === 0 || addDays(days[i - 1]!, 4) <= d);
  if (!from || addDays(from, SHOWN_DAYS) < today) return null;
  return { from, urgent: today <= addWorkingDays(from, 2) };
}
