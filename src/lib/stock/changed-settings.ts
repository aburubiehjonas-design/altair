/** Ligne du tableau des seuils telle qu'envoyée. */
interface Sent {
  itemId: string;
  minStock: string;
  targetStock: string;
  overstockDays?: string;
}

/**
 * Seuls les seuils changés par la personne (appli Commande, tour 62). Le tableau renvoyait tous les produits : deux personnes
 * sur des produits différents s'effaçaient l'une l'autre. `was` : unité, minimum, cible et surstock affichés, en JSON ; absent
 * ou illisible (ancienne page), la ligne est gardée.
 */
export function changedSettings<R extends Sent>(
  rows: readonly R[],
  was: (itemId: string) => string,
): (R & { unit?: string })[] {
  return rows.flatMap((r) => {
    let seen: unknown = null;
    try {
      seen = JSON.parse(was(r.itemId));
    } catch {
      /* page d'avant cette version */
    }
    if (!Array.isArray(seen) || seen.length !== 4 || seen.some((x) => typeof x !== "string")) return [r];
    const [unit, min, target, over] = seen as [string, string, string, string];
    const same =
      r.minStock === min && r.targetStock === target && (r.overstockDays === undefined || r.overstockDays === over);
    return same ? [] : [{ ...r, unit }];
  });
}
