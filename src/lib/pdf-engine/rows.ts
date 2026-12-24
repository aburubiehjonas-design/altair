/** AltairPDF, « PDF en Excel » : mots posés sur une page, regroupés en lignes puis en cases (chantier 20). Règles pures. */
export type PlacedWord = { x0: number; y0: number; x1: number; y1: number; text: string };
export type Cell = { x0: number; x1: number; text: string; words: PlacedWord[] };
export type Row = { y0: number; y1: number; cells: Cell[] };

export const height = (w: { y0: number; y1: number }) => Math.max(0.1, w.y1 - w.y0);
export const numeric = (s: string) => /^[-−]?[\d.,\s]+$/.test(s) && /\d/.test(s);

/** Case d'une grille : `start` est faux pour la suite d'une case fusionnée vers le bas. */
export type GridCell = { col: number; span: number; start: boolean; words: PlacedWord[] };
export type GridRow = { y0: number; y1: number; cells: GridCell[] };
/** Tableau d'une page : bords des colonnes, lignes, et les mots qu'il contient. */
export type Grid = { xs: number[]; y0: number; y1: number; rows: GridRow[]; words: Set<PlacedWord> };

/** Mots regroupés en lignes (même hauteur sur la page), puis en cases (mots séparés par une simple espace). */
export function toRows(words: PlacedWord[]): Row[] {
  const lines: PlacedWord[][] = [];
  for (const w of [...words].sort((a, b) => a.y0 + a.y1 - (b.y0 + b.y1))) {
    const line = lines.at(-1);
    const mid = (w.y0 + w.y1) / 2;
    const ref = line?.[0];
    if (line && ref && Math.abs(mid - (ref.y0 + ref.y1) / 2) < 0.5 * Math.min(height(ref), height(w))) line.push(w);
    else lines.push([w]);
  }
  return lines.map((line) => {
    const cells: Cell[] = [];
    let last = "";
    for (const w of line.sort((a, b) => a.x0 - b.x0)) {
      const cell = cells.at(-1);
      // Deux nombres voisins (« 3 » et « 150,00 ») ne se rejoignent que s'ils se touchent presque : jamais « 3 150,00 »
      // fabriqué à partir de deux colonnes.
      const max = height(w) * (numeric(last) && numeric(w.text) ? 0.4 : 0.7);
      if (cell && w.x0 - cell.x1 < max) {
        cell.text += ` ${w.text}`;
        cell.x1 = Math.max(cell.x1, w.x1);
        cell.words.push(w);
      } else cells.push({ x0: w.x0, x1: w.x1, text: w.text, words: [w] });
      last = w.text;
    }
    return { y0: Math.min(...line.map((w) => w.y0)), y1: Math.max(...line.map((w) => w.y1)), cells };
  });
}
