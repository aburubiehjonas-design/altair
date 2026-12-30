import { HCR_DAILY_REST_MIN, absenceLabel, fmtHours, shortDate, span } from "@/lib/team/planning";
import { clockChangeNote, workedMinutes } from "@/lib/team/heures-murales";

/** Au-delà, une faute de frappe (18:00 à 10:00) est plus probable qu'un vrai service. Rien n'est bloqué. */
export const SERVICE_LONG_MIN = 12 * 60;
/** Entre deux restaurants, en dessous, le trajet est signalé. Repère d'aide, pas une règle. */
export const TRAJET_MIN = 15;

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const h = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;

export type ShiftVoisin = { id: string; employeeId: string; date: string; startTime: string; endTime: string };
/** Shift hors de la semaine affichée : dans un autre restaurant (`away`), ou la veille et le lendemain. */
export type ShiftAilleurs = Omit<ShiftVoisin, "startTime" | "endTime"> & {
  away?: true;
  /** Absents : restaurant que ce compte ne voit pas. */
  place?: string;
  startTime?: string;
  endTime?: string;
};
export type AbsenceVoisine = { employeeId: string; date: string; kind: string; part: string };

/** Chevauchements, trajet entre deux restaurants, et le plus court repos de moins de 11 h avec la veille ou le lendemain. */
function voisinsGenants(
  v: { id?: string; employeeId: string | null; date: string },
  start: number,
  end: number,
  ailleurs: readonly ShiftAilleurs[],
  semaine: { shifts: readonly ShiftVoisin[]; sansRepos?: readonly string[] },
): string[] {
  const points: string[] = [];
  // Minutes depuis le lundi : un service de nuit chevauche celui du lendemain matin.
  const jour = (d: string) => Date.parse(`${d}T00:00:00Z`) / 60_000;
  const de = jour(v.date) + start,
    a = jour(v.date) + end;
  const connus = ailleurs.flatMap((x) =>
    x.startTime && x.endTime ? [{ ...x, startTime: x.startTime, endTime: x.endTime }] : [],
  );
  let repos: { minutes: number; dit: string } | null = null;
  for (const s of [...semaine.shifts, ...connus]) {
    if (s.id === v.id || s.employeeId !== v.employeeId) continue;
    const x = span(s);
    const debut = jour(s.date) + x.start,
      sortie = jour(s.date) + x.end;
    const lieu = "place" in s && s.place ? ` (${s.place})` : "";
    const horaires = `${h(s.startTime)} à ${h(s.endTime)}${lieu}`;
    if (debut < a && sortie > de)
      points.push(`Chevauche son shift${s.date === v.date ? "" : ` du ${shortDate(s.date)}`} de ${horaires}.`);
    else if (s.date === v.date) {
      // D'un restaurant à l'autre, les deux services ne peuvent pas se toucher : il faut le temps d'y aller.
      const trajet = debut >= a ? debut - a : de - sortie;
      if (lieu && trajet < TRAJET_MIN)
        points.push(`${trajet ? `${trajet} min` : "Aucun temps"} pour rejoindre son shift de ${horaires}.`);
    } else if (!semaine.sansRepos?.includes(s.employeeId)) {
      const minutes = debut >= a ? debut - a : de - sortie;
      if (minutes < HCR_DAILY_REST_MIN && (!repos || minutes < repos.minutes))
        repos = {
          minutes,
          dit: `Repos de ${fmtHours(minutes)} ${debut >= a ? "avant" : "après"} son shift du ${shortDate(s.date)} de ${horaires} : 11 h minimum.`,
        };
    }
  }
  if (repos) points.push(repos.dit);
  return points;
}

/**
 * Ce que disent les horaires en cours de saisie (tour 234) : la durée, la fin le lendemain, un autre shift qui se chevauche, une
 * absence ce jour-là. Avant, tout s'enregistrait et l'alerte attendait en bas de la page, hors de l'écran d'un téléphone.
 */
export function controleSaisie(
  v: { id?: string; employeeId: string | null; date: string; startTime: string; endTime: string; pause: string },
  semaine: {
    shifts: readonly ShiftVoisin[];
    absences: readonly AbsenceVoisine[];
    ailleurs?: readonly ShiftAilleurs[];
    /** Dirigeants : aucun repos imposé entre deux journées (C02-211). */
    sansRepos?: readonly string[];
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
  const ailleurs = (semaine.ailleurs ?? []).filter((x) => x.employeeId === v.employeeId && x.id !== v.id);
  if (ailleurs.some((x) => x.away && !x.startTime && x.date === v.date))
    points.push(`Déjà prévu dans un autre restaurant le ${shortDate(v.date)} : voyez avec son responsable.`);
  if (!HEURE.test(v.startTime) || !HEURE.test(v.endTime) || v.startTime === v.endTime) return { duree: null, points };
  const { start, end } = span(v);
  const pause = /^\d+$/.test(v.pause) ? Number(v.pause) : 0;
  // La nuit du changement d'heure, 22:00 à 06:00 fait 7 h en mars et 9 h en octobre, comme sur la grille (tour 235).
  const net = end - start - pause > 0 ? workedMinutes({ ...v, breakMinutes: pause }) : 0;
  const change = /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? clockChangeNote(v.date, v.startTime, v.endTime) : null;
  const nuit = end > 24 * 60;
  const duree = net > 0 ? `Durée : ${fmtHours(net)}${nuit ? `, fin le lendemain à ${h(v.endTime)}` : ""}` : null;
  if (end - start > SERVICE_LONG_MIN) points.push(`${fmtHours(end - start)} d'affilée : vérifiez le début et la fin.`);
  if (v.employeeId) points.push(...voisinsGenants(v, start, end, ailleurs, semaine));
  return { duree: duree && change ? `${duree}. ${change}.` : duree, points };
}
