/** Vrai quand la page, lue à `lu`, est trop ancienne à `maintenant`. */
export const retourTardif = (lu: number, maintenant: number, delai: number): boolean => maintenant - lu >= delai;
