/** Saisie coupée par la fin de la session, gardée dans l'onglet en attendant le retour de la même personne. */
export const CLE_SAISIE = "altair:saisie-gardee";

export function oublierSaisie(): void {
  try {
    sessionStorage.removeItem(CLE_SAISIE);
  } catch {
    // stockage refusé par le navigateur
  }
}
