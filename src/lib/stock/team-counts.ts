import { D } from "@/lib/finance/decimal";
import { normNum, packTotal, splitPacks } from "@/lib/ui/quantity-input";
import type { CountEntries } from "@/lib/stock/count-draft";

type Row = { itemId: string; packSize: string | null };

/**
 * Quantités enregistrées par les collègues, posées sur l'écran de comptage ouvert (tour 100). Ce qui a été touché ici et
 * n'est pas encore enregistré ne bouge pas ; une quantité égale garde sa forme (« 2 colis » ne devient pas « 24 »).
 * Rend le même objet si rien ne change : l'écran ne se redessine pas toutes les 20 secondes.
 */
export function teamEntries(
  rows: readonly Row[],
  entries: CountEntries,
  saved: readonly { itemId: string; quantity: string }[],
  touched: ReadonlySet<string>,
): CountEntries {
  const there = new Map(saved.map((l) => [l.itemId, l.quantity]));
  const changed: CountEntries = {};
  for (const r of rows) {
    if (touched.has(r.itemId)) continue;
    const q = there.get(r.itemId);
    const e = entries[r.itemId];
    const shown = e ? packTotal(e.packs, e.units, r.packSize) : null;
    if (q === undefined ? shown === null : shown !== null && shown.eq(new D(q))) continue;
    changed[r.itemId] = q === undefined ? { packs: "", units: "" } : splitPacks(normNum(q), r.packSize);
  }
  return Object.keys(changed).length ? { ...entries, ...changed } : entries;
}
