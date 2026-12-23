/**
 * Jours fériés compris dans un congé payé et décomptés comme un congé (v0.889, étendu au planning en v0.898). Un férié
 * chômé n'est pas un jour de congé ; un férié travaillé par le restaurant en est un : seul le responsable le sait.
 * Fichier sans calcul décimal, lisible aussi par les formulaires du navigateur.
 */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { addDays } from "./planning";

export interface LeaveHoliday {
  date: string;
  label: string;
}

export function holidaysInLeave(
  r: { kind: string; part: string; startDate: string; endDate: string },
  unit: "ouvrables" | "ouvres",
  department: string | null,
): LeaveHoliday[] {
  if (r.kind !== "conge_paye" || r.part !== "journee") return [];
  const out: LeaveHoliday[] = [];
  // 62 jours au plus, comme une absence posée au planning ; une demande plus longue est lue jusqu'à un an.
  for (let d = r.startDate, n = 0; d <= r.endDate && n < 366; d = addDays(d, 1), n++) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    // Jamais décomptés : le dimanche, et le samedi en jours ouvrés.
    if (day === 0 || (unit === "ouvres" && day === 6)) continue;
    const label = publicHolidayOn(d, department);
    if (label) out.push({ date: d, label });
  }
  return out;
}

/** « vendredi 25 décembre (Noël) est compté comme un congé… », vide sans jour férié. */
export function leaveHolidayWarning(days: readonly LeaveHoliday[]): string {
  if (!days.length) return "";
  const names = days.map(
    (h) =>
      `${new Date(`${h.date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(/ 1 /, " 1er ")} (${h.label})`,
  );
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : names[0]!;
  return days.length > 1
    ? `${list} sont comptés comme des congés. Si le restaurant est fermé ces jours-là, posez-y plutôt « Jour férié chômé ».`
    : `${list} est compté comme un congé. Si le restaurant est fermé ce jour-là, posez plutôt « Jour férié chômé ».`;
}

/**
 * Jours décomptés pour un congé posé d'un bloc, en demi-journées entières (2 = un jour), pour l'écran du salarié. Même
 * règle que `cpDaysBetween` (vérifié par un test) : le dimanche ne compte pas, ni le samedi en jours ouvrés.
 */
export function leaveHalfDays(
  r: { part: string; startDate: string; endDate: string },
  unit: "ouvrables" | "ouvres",
): number {
  const each = r.part === "journee" ? 2 : 1;
  let total = 0;
  for (let d = r.startDate, n = 0; d <= r.endDate && n < 366; d = addDays(d, 1), n++) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (day !== 0 && !(unit === "ouvres" && day === 6)) total += each;
  }
  return total;
}

/** « 6 jours de congés », « 0,5 jour de congés ». */
export const leaveDaysText = (half: number): string =>
  `${Math.floor(half / 2)}${half % 2 ? ",5" : ""} jour${half >= 4 ? "s" : ""} de congés`;
