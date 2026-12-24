/**
 * Prochain passage attendu d'un prestataire (nuisibles, laboratoire) d'après la fréquence du contrat : un intervalle après
 * le dernier passage, ou après le début du contrat s'il n'y en a pas encore. Le dernier passage compte même s'il date du
 * contrat précédent (C01-025), sauf si l'échéance tombe avant le début du contrat en cours : un prestataire qui n'avait pas
 * commencé n'est pas en retard (C01-162). null sans fréquence, ou sans date de départ.
 */
export function nextContractVisit(
  lastVisitOn: string | null,
  startsOn: string | null,
  visitsPerYear: number | null,
): string | null {
  if (!visitsPerYear) return null;
  const after = (day: string) =>
    new Date(Date.parse(`${day}T12:00:00Z`) + Math.round(365 / visitsPerYear) * 86_400_000).toISOString().slice(0, 10);
  const due = lastVisitOn ? after(lastVisitOn) : null;
  if (startsOn && (!due || due < startsOn)) return after(startsOn);
  return due;
}
