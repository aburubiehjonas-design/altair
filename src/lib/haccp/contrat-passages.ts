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

/** Profondeur du registre affiché : un passage plus ancien serait enregistré sans jamais apparaître. */
export const REGISTRE_LABO_JOURS = 1095;
export const REGISTRE_NUISIBLES_JOURS = 730;

/** Au-delà, un résultat d'analyse encore attendu est à réclamer (accueil « À faire » et visite à blanc). */
export const RESULTAT_LABO_JOURS = 15;

/** Refus d'une date hors du registre, presque toujours une faute de frappe sur l'année (tour 48). `null` si la date va. */
export function passageTropAncien(visitOn: string, debutRegistre: string): string | null {
  if (visitOn >= debutRegistre) return null;
  return `Le registre commence le ${debutRegistre.split("-").reverse().join("/")} : vérifiez l'année du passage. Pour un historique plus ancien, utilisez « Importer l'historique ».`;
}
