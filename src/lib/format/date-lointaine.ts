/**
 * Année mal choisie dans le calendrier du téléphone (2036 pour 2026) : la publication restait « prévue » sans jamais partir, et
 * la réservation n'apparaissait dans aucune liste (tour 157).
 */
const JOUR_MS = 86_400_000;

/** Plus d'un an après `now` : une publication. */
export const publicationTropLoin = (at: Date, now: Date) => at.getTime() > now.getTime() + 366 * JOUR_MS;
export const PUBLICATION_TROP_LOIN = "Cette date est dans plus d'un an : vérifiez l'année.";

/** Plus de deux ans après `now` : une réservation ou une fermeture (`day` = « 2026-12-31 »). */
export const jourTropLoin = (day: string, now: Date) =>
  Date.parse(`${day}T12:00:00Z`) > now.getTime() + 2 * 366 * JOUR_MS;
export const JOUR_TROP_LOIN = "Cette date est dans plus de deux ans : vérifiez l'année.";

/** Attestation, contrat ou rappel : 1950 ou 2062 tapé pour l'année. Le rappel ou l'échéance ne tombait alors jamais (C01-523). */
export function anneeDouteuse(day: string, today: string): string | null {
  const ans = (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / JOUR_MS / 365.25;
  if (ans > 10.01) return "Date à plus de 10 ans d'aujourd'hui : vérifiez l'année.";
  return ans < -50 ? "Date de plus de 50 ans : vérifiez l'année." : null;
}
