/**
 * Unités de comptage (v0.417) : bouteille, fût, carton… se comptent à la pièce. Corriger l'une en une autre (« bouteille » au lieu
 * de « fût ») ne change aucune quantité ni aucun prix : c'est seulement le nom. Kg, L, heure ou forfait restent figés une fois utilisés.
 */
export const COUNT_UNITS = ["pièce", "bouteille", "fût", "carton", "colis", "lot", "botte"] as const;
export const isCountUnit = (u: string) => (COUNT_UNITS as readonly string[]).includes(u);
export const canRelabelUnit = (from: string, to: string) => isCountUnit(from) && isCountUnit(to);
