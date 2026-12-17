/**
 * Alerte « mon planning a changé » (v0.395) : lignes d'une semaine pour UN salarié (jour : horaires ou absence), et jours
 * qui diffèrent entre deux versions. Fonctions pures, partagées par l'envoi (publication, planificateur) et l'appli salarié.
 */
import { absenceLabel, weekDates } from "./planning";

export interface NoticeLine {
  date: string;
  text: string;
}

const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)" };
const hhmm = (t: string) => t.slice(0, 5);

/** Lignes de la semaine, un jour par ligne (jours sans rien omis), dans l'ordre des horaires. */
export function weekLines(
  monday: string,
  shifts: { date: string; startTime: string; endTime: string; breakMinutes: number }[],
  absences: { date: string; kind: string; part: string }[],
): NoticeLine[] {
  return weekDates(monday).flatMap((d) => {
    const parts = [
      ...shifts
        .filter((x) => x.date === d)
        .sort((a, b) => (a.startTime < b.startTime ? -1 : 1))
        .map(
          (x) => `${hhmm(x.startTime)} – ${hhmm(x.endTime)}${x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""}`,
        ),
      ...absences
        .filter((a) => a.date === d)
        .map((a) => `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`)
        .sort(),
    ];
    return parts.length ? [{ date: d, text: parts.join(", ") }] : [];
  });
}

/** Jours dont le contenu diffère entre l'ancienne et la nouvelle version (ajouté, retiré ou modifié), triés. */
export function changedDays(before: readonly NoticeLine[], after: readonly NoticeLine[]): string[] {
  const a = new Map(before.map((l) => [l.date, l.text])),
    b = new Map(after.map((l) => [l.date, l.text]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((d) => a.get(d) !== b.get(d)).sort();
}

const DAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
/** « mar. 15/12, jeu. 17/12 » pour le texte de l'alerte. */
export function daysLabel(days: readonly string[]) {
  return days
    .map((d) => `${DAYS[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]} ${d.slice(8, 10)}/${d.slice(5, 7)}`)
    .join(", ");
}

/** Délai sans nouvelle modification avant d'alerter : une série de changements = une seule alerte. */
export const NOTICE_QUIET_MINUTES = 10;
