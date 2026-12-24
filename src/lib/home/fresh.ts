/** Au-delà, l'accueil relit ses données quand on y revient. */
export const FRESH_MS = 10 * 60_000;

/** Vrai quand la page, lue à `lu`, est trop ancienne à `maintenant`. */
export const retourTardif = (lu: number, maintenant: number, delai = FRESH_MS): boolean => maintenant - lu >= delai;
