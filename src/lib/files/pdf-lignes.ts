/**
 * Lignes d'une page de PDF telles qu'on les voit : les morceaux de même hauteur réunis de gauche à droite. L'ordre d'écriture
 * d'un logiciel n'est pas celui de la page, et une valeur écrite avant son libellé prenait le nom du suivant (C06-472, C06-475).
 */
export type PlacedText = { str: string; x: number; y: number };
export type Cell = { x: number; s: string };

export function visualRows(items: readonly PlacedText[]): Cell[][] {
  const rows: { y: number; cells: Cell[] }[] = [];
  for (const it of items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1);
    const cell = { x: it.x, s: it.str.trim() };
    if (row && row.y - it.y <= 3) row.cells.push(cell);
    else rows.push({ y: it.y, cells: [cell] });
  }
  return rows.map((r) => r.cells.sort((a, b) => a.x - b.x));
}

/** Texte des pages, une ligne par ligne vue. */
export const visualText = (pages: readonly (readonly PlacedText[])[]): string =>
  pages
    .map((p) =>
      visualRows(p)
        .map((cells) => cells.map((c) => c.s).join(" "))
        .join("\n"),
    )
    .join("\n\n");
