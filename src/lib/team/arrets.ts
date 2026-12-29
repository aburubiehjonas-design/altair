import { addDays, maxAbsenceDays } from "@/lib/team/planning";
import { isCalendarDay } from "@/lib/format/date-heure";

/** Premier et dernier jour d'un arrêt de travail, écrits par le salarié qui l'envoie. */
export type SickDates = { from: string; to: string };

/** Types d'arrêt qu'un responsable peut poser depuis le papier reçu. */
export const SICK_NOTE_KINDS = ["maladie", "accident_travail", "accident_trajet", "maladie_pro"] as const;

/** Dates facultatives : `null` quand rien n'est écrit, un texte quand elles ne tiennent pas debout. */
export function readSickDates(from: string, to: string, today: string): SickDates | null | string {
  const a = from.trim(),
    b = to.trim() || a;
  if (!a && !b) return null;
  if (!a) return "Indiquez aussi le premier jour de l'arrêt.";
  if (!isCalendarDay(a) || !isCalendarDay(b)) return "Dates de l'arrêt invalides.";
  if (b < a) return "Le dernier jour de l'arrêt précède le premier.";
  if (a < addDays(today, -90) || a > addDays(today, 90)) return "Vérifiez les dates de l'arrêt, l'année par exemple.";
  if (b >= addDays(a, maxAbsenceDays("maladie"))) return "Un arrêt dure un an au plus : vérifiez le dernier jour.";
  return { from: a, to: b };
}

const day = (iso: string) => iso.split("-").reverse().join("/");
/** « Du 08/01/2027 au 12/01/2027 » */
export const sickDatesText = (d: SickDates) =>
  d.from === d.to ? `Le ${day(d.from)}` : `Du ${day(d.from)} au ${day(d.to)}`;

/** Tous les jours de l'arrêt sont-ils posés ? */
export function coveredBy(d: SickDates, days: ReadonlySet<string>): boolean {
  for (let x = d.from; x <= d.to; x = addDays(x, 1)) if (!days.has(x)) return false;
  return true;
}

/** Arrêt posé en partie : du premier au dernier jour qui manque ; null si aucun jour n'est posé, ou s'ils le sont tous. */
export function leftToPost(d: SickDates, days: ReadonlySet<string>): SickDates | null {
  const missing: string[] = [];
  let some = false;
  for (let x = d.from; x <= d.to; x = addDays(x, 1))
    if (days.has(x)) some = true;
    else missing.push(x);
  return some && missing.length ? { from: missing[0]!, to: missing.at(-1)! } : null;
}
