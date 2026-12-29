/** Avant 18 ans (tours 210 et 211) : heure limite du soir et règles dites au salarié. Mêmes chiffres que les alertes du planning. Module pur. */
import { fmtHours, minorRules, MINOR_PAUSE_AFTER_MIN, MINOR_PAUSE_MIN } from "./planning";

/** Fin possible en hôtellerie-restauration pour les 16-17 ans, sur dérogation de l'inspection du travail (R3163-2). */
export const DEROGATION_END = "23:30";
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Heure (« 22:00 ») après laquelle il ne doit plus être pointé ce soir-là ; null pour un majeur. */
export function lateLimit(
  birthDate: string | null,
  day: string,
  planned: readonly { startTime: string; endTime: string }[],
): string | null {
  const young = minorRules(birthDate, day);
  if (!young) return null;
  const start = clock(young.nightStart);
  // Avant 16 ans, pas de dérogation jusqu'à 23 h 30.
  const beyond = planned.some((s) => s.endTime.slice(0, 5) > start || s.endTime < s.startTime);
  return start === "22:00" && beyond ? DEROGATION_END : start;
}

/** Ses règles, en clair, à la date du jour ; vide pour un majeur ou sans date de naissance. */
export function youngRules(birthDate: string | null, day: string): string[] {
  const young = minorRules(birthDate, day);
  if (!young) return [];
  const night = young.nightStart / 60;
  return [
    `${fmtHours(young.dailyMax)} de travail par jour au plus, et ${fmtHours(young.weeklyMax)} par semaine.`,
    `Pas de travail entre ${night} h et 6 h.${night === 22 ? " Jusqu'à 23 h 30 seulement si l'inspection du travail l'a permis à votre employeur." : ""}`,
    `Une pause de ${MINOR_PAUSE_MIN} minutes dès ${fmtHours(MINOR_PAUSE_AFTER_MIN)} de travail d'affilée.`,
    `${fmtHours(young.dailyRest)} de repos entre deux journées, et 2 jours de repos qui se suivent chaque semaine.`,
  ];
}
