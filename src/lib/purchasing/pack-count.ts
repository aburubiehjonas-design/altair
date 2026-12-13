/**
 * Nombre d'unités par colis lu dans un nom de produit ou un libellé fournisseur (v0.417) : « Eau gazeuse 50clx20 » → 20,
 * « Coca 6x33cl » → 6, « Œufs x 30 » → 30. Seulement une suggestion affichée sur la fiche produit : jamais appliquée sans saisie.
 */
export function packCountFromName(...names: (string | null | undefined)[]): number | null {
  for (const raw of names) {
    if (!raw) continue;
    const s = raw.toLowerCase().replace(/,/g, ".");
    // « 6x33cl », « 12 x 1 l » : le nombre AVANT le x, suivi d'une contenance.
    const before = s.match(/(?:^|[^\d.])(\d{1,3})\s?[x×*]\s?\d+(?:\.\d+)?\s?(?:cl|ml|l|g|kg)\b/);
    if (before) { const n = Number(before[1]); if (n > 1) return n; }
    // « 50clx20 », « x 30 », « colis x24 » : le nombre APRÈS le x.
    const after = s.match(/(?:^|[\s\d)a-z])[x×]\s?(\d{1,3})(?![\d.]|\s?(?:cl|ml|l|g|kg)\b)/);
    if (after) { const n = Number(after[1]); if (n > 1) return n; }
    // « Caisse de 20 », « carton par 12 » (sans contenance derrière).
    const de = s.match(/(?:^|\s)(?:de|par)\s+(\d{1,3})(?![\d.]|\s?(?:cl|ml|l|g|kg)\b)/);
    if (de) { const n = Number(de[1]); if (n > 1) return n; }
  }
  return null;
}
