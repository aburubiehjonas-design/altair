/** Saisie coupée par la fin de la session, gardée dans l'onglet en attendant le retour de la même personne. */
export const CLE_SAISIE = "altair:saisie-gardee";
/** Une saisie retrouvée dit à `<OpenedSince />` de quand elle date. */
export const OUVERTE_LE = "altair:ouverte-le";

export function oublierSaisie(): void {
  try {
    sessionStorage.removeItem(CLE_SAISIE);
  } catch {
    // stockage refusé par le navigateur
  }
}

/** Publications Xiaohongshu commencées, gardées dans l'onglet (`xiaohongshu/brouillon.ts`). */
export const PREFIXE_BROUILLON_XHS = "altair:xhs:";

/** Compte quitté exprès : rien de commencé dans cet onglet n'attend la personne suivante (C13-142). */
export function oublierOnglet(): void {
  oublierSaisie();
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIXE_BROUILLON_XHS)) sessionStorage.removeItem(k);
  } catch {
    // stockage refusé par le navigateur
  }
}
