/**
 * Heure de service (audit 360° HACCP, C01-001) : la journée HACCP va de 4 h à 4 h le lendemain (Jonas, 23/12/2026 : des
 * restaurants ferment à 1 h, d'autres à 3 h). À 0 h 30, l'équipe qui ferme est encore dans le service de la veille :
 * l'heure se lit « 24:30 » pour rester après 23:30. La pointeuse garde sa propre limite (5 h, src/lib/team/clock.ts).
 * Sert à comparer avec les heures limites ; l'heure enregistrée et affichée reste l'heure réelle.
 */
import { parisHHMM, serviceDay as clockServiceDay } from "@/lib/team/heure-paris";

/** Heure (Paris) avant laquelle un enregistrement HACCP compte pour la journée de la veille. */
export const HACCP_DAY_CUTOFF_HOUR = 4;

/** Journée HACCP d'un instant (avant 4 h : la veille). */
export const serviceDay = (at: Date): string => clockServiceDay(at, HACCP_DAY_CUTOFF_HOUR);

export function serviceHHMM(at: Date): string {
  const t = parisHHMM(at);
  const h = Number(t.slice(0, 2));
  return h < HACCP_DAY_CUTOFF_HOUR ? `${h + 24}${t.slice(2)}` : t;
}

/**
 * Repas du personnel proposé à l'ouverture de la page (C01-207) : à 0 h 30, l'équipe qui ferme note le repas du soir, pas
 * celui du lendemain midi.
 */
export const repasDuMoment = (at: Date): { day: string; service: "midi" | "soir" } => ({
  day: serviceDay(at),
  service: serviceHHMM(at) < "16:00" ? "midi" : "soir",
});

/** Durée lisible : « 45 min », « 18 h 27 », « 38 jours » à partir de deux jours. */
export const dureeMinutes = (m: number): string =>
  m >= 2 * 1440
    ? `${Math.floor(m / 1440)} jours`
    : m >= 60
      ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`
      : `${m} min`;

/** « 45 min écoulées », « 38 jours écoulés ». */
export const dureeEcoulee = (m: number): string => `${dureeMinutes(m)} ${m >= 2 * 1440 ? "écoulés" : "écoulées"}`;

/**
 * Durée d'une remise en température, minutes entamées comptées : 60 min 20 s dépasse une heure. C'est la durée jugée, donc
 * celle affichée partout (C01-367) : le registre écrivait « 60 min » à côté de « plus d'1 h ».
 */
export const minutesEntamees = (from: Date | string, to: Date | string): number =>
  Math.ceil((new Date(to).getTime() - new Date(from).getTime()) / 60_000);
