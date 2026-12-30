/**
 * AltairPDF, « PDF en Excel » : retrouver lignes et colonnes à partir de la position des mots (chantier 20). Règles pures.
 *
 * Un PDF ne contient pas de tableau, seulement des mots posés sur la page. On regroupe les mots en lignes, les mots
 * proches d'une ligne en cases, puis les cases en colonnes grâce aux couloirs vides qui traversent le tableau. Rien
 * n'est deviné : un mot n'est jamais perdu, et un nombre n'est écrit comme nombre que si son écriture est sans ambiguïté.
 */
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { height, numeric, toRows, unglued, type Cell, type PlacedWord, type Row } from "./rows";
import { gridText, ruledTables, type Rules } from "./ruled";

export type { PlacedWord };

/**
 * Bornes de temps et de place (C13-183). Une page fabriquée compte des dizaines de milliers de lignes ou de colonnes : elle
 * bloquait le serveur. Les plus grandes pages réelles (affiche, relevé dense) restent loin en dessous.
 */
const MOST_TRIES = 2_000_000;
const MOST_AIRY_ROWS = 120;
const MOST_CELLS = 400_000;
/** Excel n'a pas davantage de colonnes. */
const MOST_COLUMNS = 16_384;

type Edge = [x: number, step: number];
/** Bords gauches (+1) et droits (-1) des cases, de gauche à droite. */
const edges = (rows: Row[]): Edge[] =>
  rows
    .flatMap((r) =>
      r.cells.flatMap((c): Edge[] => [
        [c.x0, 1],
        [c.x1, -1],
      ]),
    )
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);

/** Colonnes d'un groupe de lignes : zones séparées par un couloir que `crossing` lignes au plus traversent. */
function bands(events: Edge[], crossing: number): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let from = 0;
  for (const [x, d] of events) {
    const before = depth;
    depth += d;
    if (before <= crossing && depth > crossing) from = x;
    if (before > crossing && depth <= crossing) out.push([from, x]);
  }
  return out;
}

/** Première colonne (rangées de gauche à droite) dont `edge` dépasse `x`, cherchée par moitiés. */
function firstPast(cols: [number, number][], x: number, edge: (col: [number, number]) => number): number {
  let [low, high] = [0, cols.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (edge(cols[mid]!) > x) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Colonne d'une case : la première qu'elle recouvre, sinon la plus proche. `cols` vient de `columnsOf`, donc rangées. */
export const columnOf = (c: Pick<Cell, "x0" | "x1">, cols: [number, number][]) => {
  for (let i = firstPast(cols, c.x0, ([, b]) => b); i < cols.length && cols[i]![0] < c.x1; i++) {
    const [a, b] = cols[i]!;
    if (Math.min(b, c.x1) - Math.max(a, c.x0) > 0) return i;
  }
  if (cols.length < 2) return 0;
  const mid = (c.x0 + c.x1) / 2;
  const center = ([a, b]: [number, number]) => (a + b) / 2;
  const next = Math.min(cols.length - 1, firstPast(cols, mid, center));
  const before = Math.max(0, next - 1);
  return Math.abs(center(cols[next]!) - mid) < Math.abs(center(cols[before]!) - mid) ? next : before;
};

/** Cases d'une même ligne qui tomberaient dans la même colonne : à éviter, l'utilisateur devrait les séparer. */
export const clashes = (rows: Row[], cols: [number, number][]) =>
  rows.reduce((n, r) => n + r.cells.length - new Set(r.cells.map((c) => columnOf(c, cols))).size, 0);

/** Colonnes d'un groupe de lignes, et le nombre de cases qui y tomberaient à deux au même endroit. */
export function columnsOf(g: Row[]): { cols: [number, number][]; clash: number } {
  const multi = g.filter((r) => r.cells.length > 1);
  let cols: [number, number][] = [[-Infinity, Infinity]];
  if (!multi.length) return { cols, clash: 0 };
  // Une ligne d'en-tête ou de total peut enjamber un couloir : on tolère quelques traversées si cela sépare mieux.
  let clash = Infinity;
  const events = edges(multi);
  const tries = Math.min(Math.floor(multi.length * 0.2), Math.floor(MOST_TRIES / events.length));
  for (let k = 0; k <= tries && clash > 0; k++) {
    const b = bands(events, k);
    const n = b.length ? clashes(multi, b) : Infinity;
    if (n < clash) [clash, cols] = [n, b];
  }
  return { cols: joinHeads(multi, cols), clash };
}

/**
 * Titre de colonne écrit à gauche au-dessus de montants alignés à droite : ils ne se chevauchent pas, et formaient deux
 * colonnes. Un titre seul dans la sienne, sans titre au-dessus de la suivante, est celui de la suivante.
 */
export function joinHeads(rows: Row[], cols: [number, number][]): [number, number][] {
  const [head, ...rest] = rows;
  if (!head || rest.length < 2) return cols;
  const titled = new Set(head.cells.map((c) => columnOf(c, cols)));
  const filled = new Set(rest.flatMap((r) => r.cells.map((c) => columnOf(c, cols))));
  const out: [number, number][] = [];
  for (let i = 0; i < cols.length; i++) {
    const next = cols[i + 1];
    if (next && titled.has(i) && !filled.has(i) && !titled.has(i + 1)) {
      out.push([cols[i]![0], next[1]]);
      i++;
    } else out.push(cols[i]!);
  }
  return out;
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
    if (
      prev &&
      last &&
      alone &&
      prev.length < MOST_AIRY_ROWS &&
      prev.some((r) => r.cells.length > 1) &&
      (pitch || prev.length <= 2)
    ) {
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

/** Ligne de titres : trois cases ou plus, toutes de texte. */
const isTitle = (r: Row) => r.cells.length > 2 && r.cells.every((c) => /\p{L}/u.test(c.text) && !/\d/.test(c.text));

const covered = (c: { x0: number; x1: number }, [a, b]: [number, number]) => Math.min(b, c.x1) - Math.max(a, c.x0);

/**
 * Titres d'une ligne, chacun commencé par une majuscule ou après un grand blanc. Seule une case qui touche plusieurs colonnes,
 * ou des titres collés, est ainsi coupée ; null si rien n'est à couper et qu'aucun titre n'en recouvre un autre.
 */
function capitals(row: Row, cols: [number, number][]): Cell[] | null {
  const out: Cell[] = [];
  let cuts = 0;
  for (const c of row.cells) {
    const parts = c.words.flatMap((w) => unglued(w).map((part, i) => ({ part, glued: i > 0 })));
    const wide = parts.some((p) => p.glued) || cols.filter((col) => covered(c, col) > 0).length > 1;
    parts.forEach(({ part, glued }, i) => {
      const last = out.at(-1);
      const far = !last || part.x0 - last.x1 > 1.2 * height(part);
      const starts = i ? wide && /^\p{Lu}/u.test(part.text) : far || /^\p{Lu}/u.test(part.text);
      if (last && !starts && !(i && far && wide)) {
        last.text += glued ? part.text : ` ${part.text}`;
        last.x1 = Math.max(last.x1, part.x1);
        last.words.push(part);
      } else {
        if (i) cuts++;
        out.push({ x0: part.x0, x1: part.x1, text: part.text, words: [part] });
      }
    });
  }
  return cuts || out.some((c, i) => i && c.x0 < out[i - 1]!.x1) ? out : null;
}

/**
 * Titres qui se touchent ou se recouvrent (« RetenueTaux patr.Part patronale »), rangés dans l'ordre des colonnes : un par
 * colonne s'il y en a autant, sinon chacun dans celle qu'il recouvre le plus, et à sa place s'il n'en recouvre aucune (colonne
 * vide). null au moindre doute.
 */
function titlesInOrder(row: Row, cols: [number, number][]): Row | null {
  const titles = capitals(row, cols);
  if (!titles) return null;
  const center = (at: number) => (cols[at] ? (cols[at][0] + cols[at][1]) / 2 : at < 0 ? -Infinity : Infinity);
  const ranked = titles.length === cols.length && titles.every((c, i) => c.x1 > center(i - 1) && c.x0 < center(i + 1));
  const most = (c: Cell) =>
    cols.reduce((best, col, k) => (covered(c, col) > (best < 0 ? 0 : covered(c, cols[best]!)) ? k : best), -1);
  const at = titles.map((c, i) => (ranked ? i : most(c)));
  const placed = at.filter((k) => k >= 0);
  if (placed.length < 2 || placed.some((k, i) => i && k <= placed[i - 1]!)) return null;
  const cells = titles.map((c, i) => (at[i]! < 0 ? { ...c } : { ...c, x0: cols[at[i]!]![0], x1: cols[at[i]!]![1] }));
  // Un titre sans colonne ne déborde pas sur celles de ses voisins.
  cells.forEach((c, i) => {
    if (at[i]! >= 0) return;
    const [before, after] = [cells[i - 1], cells[i + 1]];
    if (before) c.x0 = Math.max(c.x0, before.x1 + 0.3);
    if (after) c.x1 = Math.min(c.x1, after.x0 - 0.3);
  });
  return cells.every((c) => c.x1 > c.x0) ? { ...row, cells } : null;
}

/**
 * Titres voisins trop serrés (« Retenue Taux patr. ») : coupés entre deux mots, là où passent deux colonnes du tableau, si
 * leur blanc est plus large que les espaces de ces titres, ou si chaque colonne reçoit ainsi son titre. Un titre qui mord à
 * peine sur la colonne d'avant est ramené dans la sienne.
 */
function splitTitle(row: Row, cols: [number, number][]): Row {
  if (!isTitle(row) || cols.length > 200) return row;
  const inOrder = titlesInOrder(row, cols);
  if (inOrder) return inOrder;
  const own = (c: Cell): Cell => {
    const at = columnOf(c, cols);
    const [here, next] = [cols[at]!, cols[at + 1]];
    const wide = c.x1 - c.x0;
    if (!next || here[1] - c.x0 > 0.15 * wide || Math.min(next[1], c.x1) - next[0] < 0.6 * wide) return c;
    return { ...c, x0: Math.max(c.x0, here[1]) };
  };
  if (row.cells.length >= cols.length) return { ...row, cells: row.cells.map(own) };
  const gaps = row.cells.flatMap((c) => c.words.slice(1).map((w, i) => w.x0 - c.words[i]!.x1));
  const space = Math.min(...gaps.filter((g) => g > 0).slice(0, 500));
  const cut = (least: number) =>
    row.cells.flatMap((c) => {
      const out: Cell[] = [];
      let of = -1;
      for (const w of c.words) {
        const last = out.at(-1);
        const at = columnOf(own({ ...w, words: [w] }), cols);
        if (last && (at === of || w.x0 - last.x1 < least)) {
          last.text += ` ${w.text}`;
          last.x1 = Math.max(last.x1, w.x1);
          last.words.push(w);
        } else out.push({ x0: w.x0, x1: w.x1, text: w.text, words: [w] });
        of = at;
      }
      return out;
    });
  const tight = cut(0);
  const cells = tight.length === cols.length ? tight : cut(1.4 * space);
  return { ...row, cells: (cells.length > row.cells.length ? cells : row.cells).map(own) };
}

/**
 * Titres de colonnes un peu au-dessus de leur tableau : rangés avec lui, sinon une colonne sans aucun montant perdait sa place
 * et le solde se lisait sous « Crédit ».
 */
function joinTitles(groups: Row[][]): Row[][] {
  const out: Row[][] = [];
  for (const g of groups) {
    const title = out.at(-1);
    const above = title?.length === 1 && isTitle(title[0]!) ? title[0]! : null;
    if (
      above &&
      g.filter((r) => r.cells.length > 1).length > 1 &&
      g[0]!.y0 - above.y1 < 5 * height(above) &&
      !isTitle(g[0]!)
    ) {
      const own = columnsOf(g);
      const row = splitTitle(above, own.cols);
      const all = columnsOf([row, ...g]);
      if (all.clash <= own.clash && all.cols.length >= Math.max(own.cols.length, row.cells.length)) {
        out[out.length - 1] = [row, ...g];
        continue;
      }
    }
    const [first, ...rest] = g;
    out.push(rest.length > 1 && isTitle(first!) ? [splitTitle(first!, columnsOf(rest).cols), ...rest] : g);
  }
  return out;
}

/**
 * Ligne d'un paragraphe justifié : ses espaces, toutes égales, sont si larges que chaque mot formait une case. Une ligne de
 * tableau a des blancs inégaux, ou des nombres. Règle pure.
 */
function unspread(r: Row): Row {
  const [first, ...rest] = r.cells;
  if (rest.length < 5 || !first) return r;
  const gaps = rest.map((c, i) => c.x0 - r.cells[i]!.x1);
  const [least, most] = [Math.min(...gaps.slice(0, 500)), Math.max(...gaps.slice(0, 500))];
  const words = r.cells.filter((c) => c.words.length === 1 && /\p{L}{2}/u.test(c.text)).length;
  if (gaps.length > 500 || most > 1.5 * height(r) || most - least > 0.2 * height(r) || words < 0.7 * r.cells.length)
    return r;
  if (r.cells.some((c) => c.words.some((w) => w.opens))) return r;
  const cell = {
    x0: first.x0,
    x1: rest.at(-1)!.x1,
    text: r.cells.map((c) => c.text).join(" "),
    words: r.cells.flatMap((c) => c.words),
  };
  return { ...r, cells: [cell] };
}

/** Lignes regroupées : un grand blanc sépare deux groupes, sauf dans un relevé aux lignes espacées. */
export function rowGroups(words: PlacedWord[]): Row[][] {
  const groups: Row[][] = [];
  for (const r of toRows(words).map(unspread)) {
    const g = groups.at(-1);
    const prev = g?.at(-1);
    if (g && prev && r.y0 - prev.y1 < 1.6 * height(prev)) g.push(r);
    else groups.push([r]);
  }
  return joinTitles(joinAiry(groups));
}

/** Deux cases rangées dans la même colonne : « 98 » et « 300 » ne doivent jamais se lire comme 98 300. */
const sideBySide = (a: string, b: string) => (readAmount(`${a} ${b}`) ? `${a} · ${b}` : `${a} ${b}`);

/** Lignes rangées dans des colonnes données. */
export const inColumns = (g: Row[], cols: [number, number][]): string[][] =>
  g.map((r) => {
    const line: string[] = [];
    for (const c of r.cells) {
      let i = columnOf(c, cols);
      // Deux nombres au même endroit, le second débordant sur une colonne encore libre : c'est la sienne.
      const next = cols[i + 1];
      if (line[i] && next && next[0] < c.x1 && numeric(line[i]!) && numeric(c.text)) i++;
      while (line.length <= i) line.push("");
      line[i] = line[i] ? sideBySide(line[i]!, c.text) : c.text;
    }
    return line;
  });

/** Partie d'une page. `free` : lignes et colonnes d'un tableau sans traits, que `alignPages` accorde avec les autres pages. */
export interface Block {
  grid: string[][];
  table: boolean;
  free?: { rows: Row[]; cols: [number, number][] };
}

/** Lignes et colonnes de mots sans trait : chaque groupe avec ses colonnes. */
function freeGrids(words: PlacedWord[]): Block[] {
  return rowGroups(words).map((g) => {
    const { cols } = columnsOf(g);
    // Trop de colonnes pour une feuille : chaque ligne garde ses mots, les uns après les autres.
    if (cols.length > MOST_COLUMNS || cols.length * g.length > MOST_CELLS)
      return { grid: g.map((r) => [r.cells.map((c) => c.text).join(" ")]), table: false };
    return {
      grid: inColumns(g, cols),
      table: cols.length > 1 && g.filter((r) => r.cells.length > 1).length > 1,
      ...(cols.length > 1 ? { free: { rows: g, cols } } : {}),
    };
  });
}

/**
 * Parties d'une page, de haut en bas. Les tableaux dont les traits sont dessinés suivent ces traits ; le reste (en-tête,
 * lignes, totaux) est rangé par groupes séparés par un grand blanc.
 */
export function pageBlocks(words: PlacedWord[], rules?: Rules): Block[] {
  const ruled = rules ? ruledTables(words, rules) : [];
  const taken = new Set(ruled.flatMap((t) => [...t.words]));
  let free = words.filter((w) => !taken.has(w));
  const blocks: Block[] = [];
  for (const t of ruled) {
    const above = free.filter((w) => (w.y0 + w.y1) / 2 < t.y0);
    free = free.filter((w) => !above.includes(w));
    blocks.push(...freeGrids(above), { grid: gridText(t), table: true });
  }
  blocks.push(...freeGrids(free));
  return blocks;
}

/** Feuille d'une page : une ligne vide sépare ses parties. */
export const blocksGrid = (blocks: Block[]): { grid: string[][]; tables: number } => ({
  grid: blocks.flatMap((b, i) => (i ? [[], ...b.grid] : b.grid)),
  tables: blocks.filter((b) => b.table).length,
});

/** Grille d'une page seule. */
export const pageGrid = (words: PlacedWord[], rules?: Rules) => blocksGrid(pageBlocks(words, rules));

/** Ce que vaut la virgule d'un document : décimales à la française, milliers à l'anglaise, ou rien qui le dise. */
export type NumberStyle = "virgule" | "point" | "inconnu";

/** « 09.03 » : jour et mois sans année. */
export const SHORT_DATE = /^(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])$/;

/** « 8.202 » dans un document qui écrit « 16.862,77 » et jamais « 8.2 » : huit mille deux cent deux. Règle pure. */
export const bareThousands = (text: string): string =>
  /^[-−]?[1-9]\d{0,2}\.\d{3}(?:\s?(?:€|EUR))?$/.test(text) ? text.replace(/\./g, "") : text;

/** Case entière à la française : « 12,50 », « 0,250 », « 1 234,56 € ». */
const FRENCH =
  /^[-−(]?\s?(?:\d{1,3}(?:[ .\u00a0\u202f]\d{3})+,\d+|\d+,(?:\d{1,2}|\d{4,})|0,\d+)\s?(?:€|EUR|%|kg|g|L|cl)?\)?$/i;
/** Case entière à l'anglaise, sans équivoque : « 1,234.56 », « 12,345,678 », « $12.50 ». Jamais « 1.2 » ni « 5.5 % ». */
const ENGLISH =
  /^[-−(]?\s?(?:[$£]\s?\d[\d,]*\.\d{2}|[$£]?\s?\d{1,3}(?:,\d{3})+\.\d+|[$£]?\s?\d{1,3}(?:,\d{3}){2,})\)?$/;
/** Mots courants des langues qui écrivent leurs décimales avec une virgule, puis de l'anglais. */
const COMMA_WORDS = new Set(
  "le la les des du une et pour avec sur dans est aux tva ht ttc produit produits prix quantité qté poids montant article articles désignation référence facture unité unitaire stock livraison commande der das und für mit il di della el los".split(
    " ",
  ),
);
const POINT_WORDS = new Set("the of and for with to from by your this are not all".split(" "));

/**
 * « 4,500 » vaut quatre mille cinq cents dans un document anglais, quatre et demi en français. Seules des cases entières et
 * sans équivoque comptent, puis la langue du texte : un titre « 1.2 Poissons » ou une TVA « 5.5 % » ne prouvent rien. Au
 * moindre désaccord, `inconnu`. `unsure` : le document contient un nombre à trancher. Règle pure.
 */
export function* numberStyle(
  texts: Iterable<string>,
): Morceaux<{ style: NumberStyle; unsure: boolean; dots: boolean }> {
  const tired = compteur();
  let [grouped, decimal] = [false, false];
  let [french, english, comma, point, unsure] = [0, 0, 0, 0, false];
  for (const text of texts) {
    if (tired(40 + 4 * text.length)) yield;
    grouped ||= /^\D{0,4}[1-9]\d{0,2}(?:\.\d{3}){1,3},\d{1,2}(?!\d)/.test(text);
    // « 09.03 » est aussi bien le 9 mars : il ne dit rien des nombres.
    decimal ||= !SHORT_DATE.test(text) && /^\D{0,4}\d+\.(?:\d{1,2}|\d{4,6})(?:\s?\D{0,5})?$/.test(text);
    unsure ||= /^\D{0,4}[1-9]\d{0,2},\d{3}\D{0,8}$/.test(text);
    if (text.length < 40 && FRENCH.test(text)) french++;
    else if (text.length < 40 && ENGLISH.test(text)) english++;
    if (/\d,\d{3}\s?kg\b/.test(text)) comma++;
    for (const [word] of text.matchAll(/[\p{L}€]+/gu)) {
      const w = word.toLowerCase();
      if (COMMA_WORDS.has(w) || /[€éèêàçùœ]/.test(w)) comma++;
      else if (POINT_WORDS.has(w)) point++;
    }
  }
  const language = point >= 3 && point >= 3 * comma ? "point" : comma ? "virgule" : "inconnu";
  const numbers = french && english ? null : french ? "virgule" : english ? "point" : language;
  const agreed = numbers && (language === "inconnu" || language === numbers);
  return { style: agreed ? numbers : "inconnu", unsure, dots: grouped && !decimal };
}
const EITHER = /^[-−]?\s?[1-9]\d{0,2},\d{3}(?=$|\s?(?:€|EUR)$)/;

/** « 1,234.56 » ou « 12,345,678 » : à l'anglaise, sans équivoque. « 1,234 », lui, dépend du document. */
function englishAmount(text: string): { value: string; euros: boolean } | null {
  const m = /^(-?)\s?(\d{1,3}(?:,\d{3})+\.\d{1,2}|\d{1,3}(?:,\d{3}){2,3})$/.exec(text);
  const value = m && m[2]!.replaceAll(",", "");
  return value && !/^0\d/.test(value) ? { value: `${m[1]}${value}`, euros: false } : null;
}

/**
 * Nombre écrit à la française (« 1 234,56 € », « 12,5 », « 3 ») en écriture décimale (« 1234.56 »), sans passer par un
 * nombre JavaScript. null si l'écriture est ambiguë ou si c'est un code (téléphone, SIRET, « 12.345 »).
 */
export function readAmount(text: string, style: NumberStyle = "virgule"): { value: string; euros: boolean } | null {
  const s = text
    .replace(/[\u00a0\u202f\u2009]/g, " ")
    .replace(/−/g, "-")
    .trim();
  if (style !== "virgule" && EITHER.test(s)) return style === "point" ? readAmount(s.replace(",", "")) : null;
  const m =
    /^(-?|\+(?=[\d ]+[.,€]))\s?(\d+|\d{1,3}(?:([ .])\d{3})(?:\3\d{3})*)(?:([.,])(\d{1,6}))?(\s?(?:€|EUR))?$/.exec(s);
  if (!m) return englishAmount(s);
  const [, sign, int, group, mark, dec, unit] = m;
  const digits = int!.replace(/[ .]/g, "");
  if (/^0\d/.test(digits) || digits.length > 11) return null;
  // « 12.345 » : douze mille ou douze virgule trois ? Et « 980 376 040 » est un SIREN : laissés en texte.
  if (group && mark === group) return null;
  if (group && !mark && !unit && (group === "." || digits.length >= 9)) return null;
  if (!group && mark === "." && dec!.length === 3 && !unit) return null;
  return { value: `${sign === "-" ? "-" : ""}${digits}${dec ? `.${dec}` : ""}`, euros: !!unit };
}

/** Pourcentage (« 5,5 % », « -10% ») en fraction, calculée sur l'écriture : « 0.055 ». null si ce n'en est pas un. Règle pure. */
export function readPercent(text: string): { number: string; percent: number } | null {
  const m = /^([-−+]?)\s?(\d{1,4})(?:[.,](\d{1,6}))?[\s\u00a0\u202f]?%$/.exec(text.trim());
  if (!m) return null;
  const [, sign, int, dec = ""] = m;
  const digits = int!.padStart(3, "0");
  const whole = digits.slice(0, -2).replace(/^0+(?=\d)/, "");
  return { number: `${sign && sign !== "+" ? "-" : ""}${whole}.${digits.slice(-2)}${dec}`, percent: dec.length };
}

export type DateOrder = "jour" | "mois" | "inconnu";
const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
/** Part des dates sûres sous laquelle l'autre écriture est une faute de frappe, non un usage. */
const STRAY = 0.05;

/**
 * Ordre des dates d'un document : « 06/22/2015 » ne peut être que le 22 juin, à l'américaine, et « 07/01/2015 » y est alors le
 * 1er juillet. `inconnu` : les deux écritures se côtoient, une date sans jour au-delà de 12 y reste ambiguë. Règle pure.
 */
export function* dateOrder(texts: Iterable<string>): Morceaux<DateOrder> {
  const tired = compteur();
  let [day, month] = [0, 0];
  for (const t of texts) {
    if (tired(40 + t.length)) yield;
    const m = DATE.exec(t);
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 && b <= 12) day++;
    else if (b > 12 && a <= 12) month++;
  }
  const least = STRAY * (day + month);
  if (month <= least) return "jour";
  return day <= least ? "mois" : "inconnu";
}

/** Date d'une case remise à l'ordre français (« 07/01/2015 » écrit à l'américaine : « 01/07/2015 ») ; null si elle est ambiguë. */
export function frenchDate(text: string, order: DateOrder): string | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const [, a, b, year] = m;
  const swapped = `${b}/${a}/${year}`;
  if (Number(b) > 12) return order === "jour" ? null : swapped;
  if (order === "mois") return Number(a) > 12 ? null : swapped;
  return order === "inconnu" && Number(a) <= 12 && a !== b ? null : text;
}

/** Unités reconnues, dans l'écriture gardée à l'écran. Une liste fermée : « 12 A » ou « 3 bis » ne sont pas des mesures. */
const UNITS =
  /^(.*\d)\s?(°C|°F|kg|mg|g|L|l|cL|cl|mL|ml|hL|hl|km|cm|mm|m|m²|m2|m³|m3|kWh|min|pers\.?|pcs|pces?|u|(?:€|EUR)\/(?:kg|g|L|l|h|pièce|unité|pers\.?))$/;

/** Mesure (« 1,4 °C », « 0,250 kg », « 12,50 €/kg ») : un nombre, son unité affichée. null si ce n'en est pas une. Règle pure. */
export function readMeasure(text: string, style?: NumberStyle): { number: string; unit: string } | null {
  const m = UNITS.exec(text.replace(/[\u00a0\u202f\u2009]/g, " ").trim());
  // « 0,250 kg » : trois décimales sont ici sans équivoque ; « 1.250 kg » reste du texte.
  const n = m && readAmount(m[1]!, style);
  return n && !n.euros ? { number: n.value, unit: m[2]! } : null;
}

const CURRENCY = "€|EUR|(?:US|CA)?\\$|USD|£|GBP|¥|CHF";
const BEFORE = new RegExp(`^([-−]?)\\s?(${CURRENCY})\\s?([-−]?)\\s?(\\d.*)$`);
const AFTER = new RegExp(`^([-−]?)\\s?(\\d.*?)\\s?(${CURRENCY})$`);

/**
 * Montant dont la monnaie est écrite devant (« € 12,50 », « $1,234.56 »), ou autre que l'euro (« 12.50 £ ») : un nombre et sa
 * monnaie. null s'il n'y en a pas, ou si l'écriture est ambiguë (« €1,234 »). Règle pure.
 */
export function readMoney(
  text: string,
  style?: NumberStyle,
): { number: string; unit?: string; euros?: boolean } | null {
  const s = text.replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  const [before, after] = [BEFORE.exec(s), AFTER.exec(s)];
  const [sign, unit, digits] = before
    ? [before[1] || before[3], before[2]!, before[4]!]
    : [after?.[1], after?.[3] ?? "", after?.[2] ?? ""];
  if (!unit) return null;
  const euros = unit === "€" || unit === "EUR";
  // À l'anglaise : la virgule sépare les milliers.
  const english = /^\d{1,3}(?:,\d{3})+(\.\d{1,2})?$/.exec(digits);
  const value = english
    ? euros && !english[1] && style !== "point"
      ? null
      : digits.replaceAll(",", "")
    : readAmount(digits, style)?.value;
  if (!value) return null;
  const number = `${sign ? "-" : ""}${value}`;
  return euros ? { number, euros } : { number, unit };
}
