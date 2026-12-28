/**
 * Unités de comptage (v0.417) : bouteille, fût, carton… se comptent à la pièce. Corriger l'une en une autre (« bouteille » au lieu
 * de « fût ») ne change aucune quantité ni aucun prix : c'est seulement le nom. Caisse, pack et BIB ajoutés le 14/12/2026 (demande du porteur).
 * Depuis le 14/12/2026 (« ne jamais figer »), toute unité se change, même kg ou L d'un produit déjà utilisé : les nombres enregistrés
 * restent les mêmes (voir `unitChangeWarning`).
 */
export const COUNT_UNITS = [
  "pièce",
  "bouteille",
  "fût",
  "BIB",
  "sachet",
  "carton",
  "caisse",
  "pack",
  "colis",
  "lot",
  "botte",
] as const;
export const isCountUnit = (u: string) => (COUNT_UNITS as readonly string[]).includes(u);
export const canRelabelUnit = (from: string, to: string) => isCountUnit(from) && isCountUnit(to);
/** Avertissement quand l'unité d'un produit déjà utilisé change hors unités de comptage (kg → g, L → bouteille…) ; null sinon. */
export function unitChangeWarning(from: string, to: string): string | null {
  if (from === to || canRelabelUnit(from, to)) return null;
  return `Les quantités et prix déjà enregistrés gardent leur nombre : 2 ${from} deviennent 2 ${to}. Vérifiez le stock et le prix après le changement.`;
}

/**
 * Nom du colis sans son nombre : « Pack de 6 » (choix du catalogue, ou saisi sur la fiche) suivi du contenu s'écrivait
 * « Pack de 6 de 6 bouteilles », jusque sur le bon envoyé au fournisseur (C03-372). Le contenu vient toujours de la taille.
 */
export const packName = (label: string | null | undefined): string | null =>
  label?.replace(/\s+(?:de|x|×)\s*\d+$/i, "").trim() || null;
