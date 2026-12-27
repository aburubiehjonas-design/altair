/** Jours ouvrables : tous les jours sauf le dimanche et les jours fériés. Module pur. */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { addDays } from "@/lib/team/planning";

export const isWorkingDay = (iso: string, department?: string | null) =>
  new Date(`${iso}T12:00:00Z`).getUTCDay() !== 0 && !publicHolidayOn(iso, department);

/** Jour situé `n` jours ouvrables après `iso` (avant si `n` est négatif), sans compter `iso`. */
export function addWorkingDays(iso: string, n: number, department?: string | null): string {
  const step = n < 0 ? -1 : 1;
  let day = iso;
  for (let left = Math.abs(n); left > 0;) {
    day = addDays(day, step);
    if (isWorkingDay(day, department)) left--;
  }
  return day;
}
