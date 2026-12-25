/** Délais légaux des accidents du travail (audit 360°, chantier 06, tour 48) : règles pures, sans base de données. */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { parisTime } from "@/lib/ops/rules";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

/** Texte laissé à la place d'un accident effacé : son numéro et sa date restent, plus rien sur la personne ni sa santé. */
export const ACCIDENT_ERASED = "Effacé après 5 ans";

/**
 * Premier jour qui se garde encore : chaque année du registre se garde cinq ans à compter de sa fin (article D441-3 du code de
 * la sécurité sociale, rappelé par l'INRS, relu le 25/12/2026). En 2028, l'année 2022 s'efface ; 2023 reste.
 */
export const accidentsKeptFrom = (today: string) => `${Number(today.slice(0, 4)) - 5}-01-01`;

/** Une date et une heure de Paris, comparables entre elles comme du texte. */
export interface ParisMoment {
  date: string;
  time: string;
}
export const parisMoment = (d: Date): ParisMoment => ({ date: todayParis(d), time: parisTime(d) });
export const isPast = (by: ParisMoment, now: Date) => {
  const n = parisMoment(now);
  return `${n.date} ${n.time}` > `${by.date} ${by.time}`;
};

/**
 * Fin des 48 heures pour déclarer un accident, dimanches et jours fériés non comptés (entreprendre.service-public.gouv.fr,
 * F39640, relu le 25/12/2026). Connu un jour qui ne compte pas, le délai part le lendemain à minuit : deux jours pleins.
 */
export function declareBy(known: Date, department: string | null): ParisMoment {
  const off = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0 || !!publicHolidayOn(d, department);
  const next = (d: string) => {
    let n = addDays(d, 1);
    while (off(n)) n = addDays(n, 1);
    return n;
  };
  const { date, time } = parisMoment(known);
  return { date: next(next(date)), time: off(date) ? "23:59" : time };
}
