/**
 * AltairPDF, « PDF en Excel » : retrouver lignes et colonnes à partir de la position des mots (chantier 20). Règles pures.
 *
 * Un PDF ne contient pas de tableau, seulement des mots posés sur la page. On regroupe les mots en lignes, les mots
 * proches d'une ligne en cases, puis les cases en colonnes grâce aux couloirs vides qui traversent le tableau. Rien
 * n'est deviné : un mot n'est jamais perdu, et un nombre n'est écrit comme nombre que si son écriture est sans ambiguïté.
 */
import { ruledTables, type Rules } from "./ruled";

export type PlacedWord = { x0: number; y0: number; x1: number; y1: number; text: string };
type Cell = { x0: number; x1: number; text: string };
type Row = { y0: number; y1: number; cells: Cell[] };

const height = (w: { y0: number; y1: number }) => Math.max(0.1, w.y1 - w.y0);
export const numeric = (s: string) => /^[-−]?[\d.,\s]+$/.test(s) && /\d/.test(s);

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

/** Colonnes d'un groupe de lignes, et le nombre de cases qui y tomberaient à deux au même endroit. */
function columnsOf(g: Row[]): { cols: [number, number][]; clash: number } {
  const multi = g.filter((r) => r.cells.length > 1);
  let cols: [number, number][] = [[-Infinity, Infinity]];
  if (!multi.length) return { cols, clash: 0 };
  // Une ligne d'en-tête ou de total peut enjamber un couloir : on tolère quelques traversées si cela sépare mieux.
  let clash = Infinity;
  for (let k = 0; k <= Math.floor(multi.length * 0.2); k++) {
    const b = bands(multi, k);
    const n = b.length ? clashes(multi, b) : Infinity;
    if (n < clash) [clash, cols] = [n, b];
  }
  return { cols, clash };
}

/**
 * Relevé aux lignes espacées : chaque ligne formait son propre groupe, avec ses propres colonnes, et un crédit se rangeait
 * sous « Débit ». Des lignes seules, à intervalle régulier et dont les colonnes s'accordent sont un seul tableau.
 */
function joinAiry(groups: Row[][]): Row[][] {
  const out: Row[][] = [];
  let pitch = 0;
  for (const g of groups) {
    const prev = out.at(-1);
    const last = prev?.at(-1);
    const alone = g.length <= 2 && g[0]!.cells.length > 1;
    if (prev && last && alone && prev.some((r) => r.cells.length > 1) && (pitch || prev.length <= 2)) {
      const gap = g[0]!.y0 - last.y1;
      const merged = [...prev, ...g];
      const [a, b, m] = [prev, g, merged].map(columnsOf);
      const regular = pitch ? Math.abs(gap - pitch) <= 0.4 * pitch : gap < 5 * height(last);
      if (regular && m!.clash === 0 && m!.cols.length >= Math.max(a!.cols.length, b!.cols.length)) {
        pitch ||= gap;
        out[out.length - 1] = merged;
        continue;
      }
    }
    pitch = 0;
    out.push(g);
  }
  return out;
}

/** Lignes et colonnes de mots sans trait : groupes séparés par un grand blanc, chacun avec ses colonnes. */
function freeGrids(words: PlacedWord[]): { grid: string[][]; table: boolean }[] {
  const groups: Row[][] = [];
  for (const r of toRows(words)) {
    const g = groups.at(-1);
    const prev = g?.at(-1);
    if (g && prev && r.y0 - prev.y1 < 1.6 * height(prev)) g.push(r);
    else groups.push([r]);
  }
  return joinAiry(groups).map((g) => {
    const { cols } = columnsOf(g);
    const grid = g.map((r) => {
      const line: string[] = [];
      for (const c of r.cells) {
        const i = columnOf(c, cols);
        while (line.length <= i) line.push("");
        line[i] = line[i] ? `${line[i]} ${c.text}` : c.text;
      }
      return line;
    });
    return { grid, table: cols.length > 1 && g.filter((r) => r.cells.length > 1).length > 1 };
  });
}

/**
 * Grille d'une page. Les tableaux dont les traits sont dessinés suivent ces traits ; le reste (en-tête, lignes, totaux) est
 * rangé par groupes séparés par un grand blanc. Une ligne vide les sépare dans la feuille.
 */
export function pageGrid(words: PlacedWord[], rules?: Rules): { grid: string[][]; tables: number } {
  const ruled = rules ? ruledTables(words, rules) : [];
  const taken = new Set(ruled.flatMap((t) => [...t.words]));
  let free = words.filter((w) => !taken.has(w));
  const blocks: { grid: string[][]; table: boolean }[] = [];
  for (const t of ruled) {
    const above = free.filter((w) => (w.y0 + w.y1) / 2 < t.y0);
    free = free.filter((w) => !above.includes(w));
    blocks.push(...freeGrids(above), { grid: t.rows, table: true });
  }
  blocks.push(...freeGrids(free));
  return {
    grid: blocks.flatMap((b, i) => (i ? [[], ...b.grid] : b.grid)),
    tables: blocks.filter((b) => b.table).length,
  };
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
