/** Noms gardés en clair ; au-delà, un grand groupe remplissait l'en-tête d'une fiche et chaque ligne de la liste. */
const NOMS_MONTRES = 3;

/** « Café, Brasserie, Bistrot et 12 autres » : les premiers établissements d'une personne, puis le reste en nombre. */
export function lieux(noms: readonly string[]): string {
  // Un seul de trop : son nom prend moins de place à lire que « et 1 autre ».
  if (noms.length <= NOMS_MONTRES + 1) return noms.join(", ");
  return `${noms.slice(0, NOMS_MONTRES).join(", ")} et ${noms.length - NOMS_MONTRES} autres`;
}
