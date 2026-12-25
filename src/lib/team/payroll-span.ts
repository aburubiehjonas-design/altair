import { mondaysOfMonth } from "./payroll";
import { addDays } from "./planning";

/** Semaines entières rattachées au mois : du premier lundi du mois au dimanche qui suit le dernier. */
export function payrollSpan(month: string): { from: string; to: string } {
  const mondays = mondaysOfMonth(month);
  return { from: mondays[0]!, to: addDays(mondays[mondays.length - 1]!, 6) };
}
