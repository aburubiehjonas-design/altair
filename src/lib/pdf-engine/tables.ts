/**
 * AltairPDF, « PDF en Excel » : retrouver lignes et colonnes à partir de la position des mots (chantier 20). Règles pures.
 *
 * Un PDF ne contient pas de tableau, seulement des mots posés sur la page. On regroupe les mots en lignes, les mots
 * proches d'une ligne en cases, puis les cases en colonnes grâce aux couloirs vides qui traversent le tableau. Rien
 * n'est deviné : un mot n'est jamais perdu, et un nombre n'est écrit comme nombre que si son écriture est sans ambiguïté.
 */
export type PlacedWord = { x0: number; y0: number; x1: number; y1: number; text: string };
type Cell = { x0: number; x1: number; text: string };
type Row = { y0: number; y1: number; cells: Cell[] };

const height = (w: { y0: number; y1: number }) => Math.max(0.1, w.y1 - w.y0);
const numeric = (s: string) => /^[-−]?[\d.,\s]+$/.test(s) && /\d/.test(s);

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
      } else cells.push({ x0: w.x0, x1: w.x1, text: w.text });
      last = w.text;
    }
    return { y0: Math.min(...line.map((w) => w.y0)), y1: Math.max(...line.map((w) => w.y1)), cells };
  });
}

/** Colonnes d'un groupe de lignes : zones séparées par un couloir que `crossing` lignes au plus traversent. */
function bands(rows: Row[], crossing: number): [number, number][] {
  const events = rows
    .flatMap((r) =>
      r.cells.flatMap((c) => [
        [c.x0, 1],
        [c.x1, -1],
      ]),
    )
    .sort((a, b) => a[0]! - b[0]! || b[1]! - a[1]!);
  const out: [number, number][] = [];
  let depth = 0;
  let from = 0;
  for (const [x, d] of events as [number, number][]) {
    const before = depth;
    depth += d;
    if (before <= crossing && depth > crossing) from = x;
    if (before > crossing && depth <= crossing) out.push([from, x]);
  }
  return out;
}

const columnOf = (c: Cell, cols: [number, number][]) => {
  const first = cols.findIndex(([a, b]) => Math.min(b, c.x1) - Math.max(a, c.x0) > 0);
  if (first >= 0) return first;
  const mid = (c.x0 + c.x1) / 2;
  let best = 0;
  cols.forEach(([a, b], i) => {
    const [ba, bb] = cols[best]!;
    if (Math.abs((a + b) / 2 - mid) < Math.abs((ba + bb) / 2 - mid)) best = i;
  });
  return best;
};

/** Cases d'une même ligne qui tomberaient dans la même colonne : à éviter, l'utilisateur devrait les séparer. */
const clashes = (rows: Row[], cols: [number, number][]) =>
  rows.reduce((n, r) => n + r.cells.length - new Set(r.cells.map((c) => columnOf(c, cols))).size, 0);

/**
 * Grille d'une page. Les tableaux d'une page (en-tête, lignes, totaux) sont traités par groupes séparés par un grand
 * blanc, chacun avec ses colonnes ; une ligne vide les sépare dans la feuille.
 */
export function pageGrid(words: PlacedWord[]): { grid: string[][]; tables: number } {
  const rows = toRows(words);
  const groups: Row[][] = [];
  for (const r of rows) {
    const g = groups.at(-1);
    const prev = g?.at(-1);
    if (g && prev && r.y0 - prev.y1 < 1.6 * height(prev)) g.push(r);
    else groups.push([r]);
  }
  const grid: string[][] = [];
  let tables = 0;
  for (const g of groups) {
    const multi = g.filter((r) => r.cells.length > 1);
    let cols: [number, number][] = [[-Infinity, Infinity]];
    if (multi.length) {
      // Une ligne d'en-tête ou de total peut enjamber un couloir : on tolère quelques traversées si cela sépare mieux.
      let best = Infinity;
      for (let k = 0; k <= Math.floor(multi.length * 0.2); k++) {
        const b = bands(multi, k);
        const n = b.length ? clashes(multi, b) : Infinity;
        if (n < best) [best, cols] = [n, b];
      }
      if (cols.length > 1 && multi.length > 1) tables++;
    }
    if (grid.length) grid.push([]);
    for (const r of g) {
      const line: string[] = [];
      for (const c of r.cells) {
        const i = columnOf(c, cols);
        while (line.length <= i) line.push("");
        line[i] = line[i] ? `${line[i]} ${c.text}` : c.text;
      }
      grid.push(line);
    }
  }
  return { grid, tables };
}

/**
 * Nombre écrit à la française (« 1 234,56 € », « 12,5 », « 3 ») en écriture décimale (« 1234.56 »), sans passer par un
 * nombre JavaScript. null si l'écriture est ambiguë ou si c'est un code (téléphone, SIRET, « 12.345 »).
 */
export function readAmount(text: string): { value: string; euros: boolean } | null {
  const s = text
    .replace(/[\u00a0\u202f\u2009]/g, " ")
    .replace(/−/g, "-")
    .trim();
  const m = /^(-?)\s?(\d+|\d{1,3}(?:([ .])\d{3})(?:\3\d{3})*)(?:([.,])(\d{1,6}))?(\s?(?:€|EUR))?$/.exec(s);
  if (!m) return null;
  const [, sign, int, group, mark, dec, unit] = m;
  const digits = int!.replace(/[ .]/g, "");
  if (/^0\d/.test(digits) || digits.length > 11) return null;
  // « 12.345 » : douze mille ou douze virgule trois ? Et « 980 376 040 » est un SIREN : laissés en texte.
  if (group && mark === group) return null;
  if (group && !mark && !unit && (group === "." || digits.length >= 9)) return null;
  if (!group && mark === "." && dec!.length === 3 && !unit) return null;
  return { value: `${sign}${digits}${dec ? `.${dec}` : ""}`, euros: !!unit };
}
