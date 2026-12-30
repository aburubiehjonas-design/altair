import { absenceLabel, fmtHours, shortDate, span } from "@/lib/team/planning";
import { clockChangeNote, workedMinutes } from "@/lib/team/heures-murales";

/** Au-delà, une faute de frappe (18:00 à 10:00) est plus probable qu'un vrai service. Rien n'est bloqué. */
export const SERVICE_LONG_MIN = 12 * 60;

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const h = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;

export type ShiftVoisin = { id: string; employeeId: string; date: string; startTime: string; endTime: string };
export type AbsenceVoisine = { employeeId: string; date: string; kind: string; part: string };

/**
 * Ce que disent les horaires en cours de saisie (tour 234) : la durée, la fin le lendemain, un autre shift qui se chevauche, une
 * absence ce jour-là. Avant, tout s'enregistrait et l'alerte attendait en bas de la page, hors de l'écran d'un téléphone.
 */
export function controleSaisie(
  v: { id?: string; employeeId: string | null; date: string; startTime: string; endTime: string; pause: string },
  semaine: {
    shifts: readonly ShiftVoisin[];
    absences: readonly AbsenceVoisine[];
    /** Jours de la semaine sans contrat en cours, par salarié. */
    sansContrat?: Readonly<Record<string, readonly string[]>>;
  } = { shifts: [], absences: [] },
): { duree: string | null; points: string[] } {
  const points: string[] = [];
  if (v.employeeId)
    for (const a of semaine.absences)
      if (a.employeeId === v.employeeId && a.date === v.date)
        points.push(
          `${absenceLabel(a.kind)} posé le ${shortDate(a.date)}${a.part === "matin" ? " (matin)" : a.part === "apres_midi" ? " (après-midi)" : ""}.`,
        );
  if (v.employeeId && semaine.sansContrat?.[v.employeeId]?.includes(v.date))
    points.push(`Aucun contrat en cours le ${shortDate(v.date)}.`);
  if (!HEURE.test(v.startTime) || !HEURE.test(v.endTime) || v.startTime === v.endTime) return { duree: null, points };
  const { start, end } = span(v);
  const pause = /^\d+$/.test(v.pause) ? Number(v.pause) : 0;
  // La nuit du changement d'heure, 22:00 à 06:00 fait 7 h en mars et 9 h en octobre, comme sur la grille (tour 235).
  const net = end - start - pause > 0 ? workedMinutes({ ...v, breakMinutes: pause }) : 0;
  const change = /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? clockChangeNote(v.date, v.startTime, v.endTime) : null;
  const nuit = end > 24 * 60;
  const duree = net > 0 ? `Durée : ${fmtHours(net)}${nuit ? `, fin le lendemain à ${h(v.endTime)}` : ""}` : null;
  if (end - start > SERVICE_LONG_MIN) points.push(`${fmtHours(end - start)} d'affilée : vérifiez le début et la fin.`);
  if (v.employeeId) {
    // Minutes depuis le lundi : un service de nuit chevauche celui du lendemain matin.
    const jour = (d: string) => Date.parse(`${d}T00:00:00Z`) / 60_000;
    const de = jour(v.date) + start,
      a = jour(v.date) + end;
    for (const s of semaine.shifts) {
      if (s.id === v.id || s.employeeId !== v.employeeId) continue;
      const x = span(s);
      if (jour(s.date) + x.start < a && jour(s.date) + x.end > de)
        points.push(
          `Chevauche son shift${s.date === v.date ? "" : ` du ${shortDate(s.date)}`} de ${h(s.startTime)} à ${h(s.endTime)}.`,
        );
    }
  }
  return { duree: duree && change ? `${duree}. ${change}.` : duree, points };
}
