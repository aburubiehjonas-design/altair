/** Au-delà, l'accueil relit ses données quand on y revient. */
export const FRESH_MS = 10 * 60_000;

/** Vrai quand la page, lue à `lu`, est trop ancienne à `maintenant`. */
export const retourTardif = (lu: number, maintenant: number): boolean => maintenant - lu >= FRESH_MS;
