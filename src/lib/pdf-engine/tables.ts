/**
 * AltairPDF, « PDF en Excel » : retrouver lignes et colonnes à partir de la position des mots (chantier 20). Règles pures.
 *
 * Un PDF ne contient pas de tableau, seulement des mots posés sur la page. On regroupe les mots en lignes, les mots
 * proches d'une ligne en cases, puis les cases en colonnes grâce aux couloirs vides qui traversent le tableau. Rien
 * n'est deviné : un mot n'est jamais perdu, et un nombre n'est écrit comme nombre que si son écriture est sans ambiguïté.
 */
import { height, toRows, type Cell, type PlacedWord, type Row } from "./rows";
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
const clashes = (rows: Row[], cols: [number, number][]) =>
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
function joinHeads(rows: Row[], cols: [number, number][]): [number, number][] {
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

/** Lignes regroupées : un grand blanc sépare deux groupes, sauf dans un relevé aux lignes espacées. */
export function rowGroups(words: PlacedWord[]): Row[][] {
  const groups: Row[][] = [];
  for (const r of toRows(words)) {
    const g = groups.at(-1);
    const prev = g?.at(-1);
    if (g && prev && r.y0 - prev.y1 < 1.6 * height(prev)) g.push(r);
    else groups.push([r]);
  }
  return joinAiry(groups);
}

/** Deux cases rangées dans la même colonne : « 98 » et « 300 » ne doivent jamais se lire comme 98 300. */
const sideBySide = (a: string, b: string) => (readAmount(`${a} ${b}`) ? `${a} · ${b}` : `${a} ${b}`);

/** Lignes et colonnes de mots sans trait : chaque groupe avec ses colonnes. */
function freeGrids(words: PlacedWord[]): { grid: string[][]; table: boolean }[] {
  return rowGroups(words).map((g) => {
    const { cols } = columnsOf(g);
    // Trop de colonnes pour une feuille : chaque ligne garde ses mots, les uns après les autres.
    if (cols.length > MOST_COLUMNS || cols.length * g.length > MOST_CELLS)
      return { grid: g.map((r) => [r.cells.map((c) => c.text).join(" ")]), table: false };
    const grid = g.map((r) => {
      const line: string[] = [];
      for (const c of r.cells) {
        const i = columnOf(c, cols);
        while (line.length <= i) line.push("");
        line[i] = line[i] ? sideBySide(line[i]!, c.text) : c.text;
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
    blocks.push(...freeGrids(above), { grid: gridText(t), table: true });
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
  const m =
    /^(-?|\+(?=[\d ]+[.,€]))\s?(\d+|\d{1,3}(?:([ .])\d{3})(?:\3\d{3})*)(?:([.,])(\d{1,6}))?(\s?(?:€|EUR))?$/.exec(s);
  if (!m) return null;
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
  const m = /^([-−+]?)\s?(\d{1,4})(?:[.,](\d{1,4}))?[\s\u00a0\u202f]?%$/.exec(text.trim());
  if (!m) return null;
  const [, sign, int, dec = ""] = m;
  const digits = int!.padStart(3, "0");
  const whole = digits.slice(0, -2).replace(/^0+(?=\d)/, "");
  return { number: `${sign && sign !== "+" ? "-" : ""}${whole}.${digits.slice(-2)}${dec}`, percent: dec.length };
}

/** Unités reconnues, dans l'écriture gardée à l'écran. Une liste fermée : « 12 A » ou « 3 bis » ne sont pas des mesures. */
const UNITS =
  /^(.*\d)\s?(°C|°F|kg|mg|g|L|l|cL|cl|mL|ml|hL|hl|km|cm|mm|m|m²|m2|m³|m3|kWh|min|pers\.?|pcs|(?:€|EUR)\/(?:kg|g|L|l|h|pièce|unité|pers\.?))$/;

/** Mesure (« 1,4 °C », « 0,250 kg », « 12,50 €/kg ») : un nombre, son unité affichée. null si ce n'en est pas une. Règle pure. */
export function readMeasure(text: string): { number: string; unit: string } | null {
  const m = UNITS.exec(text.replace(/[\u00a0\u202f\u2009]/g, " ").trim());
  // « 0,250 kg » : trois décimales sont ici sans équivoque ; « 1.250 kg » reste du texte.
  const n = m && readAmount(m[1]!);
  return n && !n.euros ? { number: n.value, unit: m[2]! } : null;
}

const CURRENCY = "€|EUR|(?:US|CA)?\\$|USD|£|GBP|¥|CHF";
const BEFORE = new RegExp(`^([-−]?)\\s?(${CURRENCY})\\s?([-−]?)\\s?(\\d.*)$`);
const AFTER = new RegExp(`^([-−]?)\\s?(\\d.*?)\\s?(${CURRENCY})$`);

/**
 * Montant dont la monnaie est écrite devant (« € 12,50 », « $1,234.56 »), ou autre que l'euro (« 12.50 £ ») : un nombre et sa
 * monnaie. null s'il n'y en a pas, ou si l'écriture est ambiguë (« €1,234 »). Règle pure.
 */
export function readMoney(text: string): { number: string; unit?: string; euros?: boolean } | null {
  const s = text.replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  const [before, after] = [BEFORE.exec(s), AFTER.exec(s)];
  const [sign, unit, digits] = before
    ? [before[1] || before[3], before[2]!, before[4]!]
    : [after?.[1], after?.[3] ?? "", after?.[2] ?? ""];
  if (!unit) return null;
  const euros = unit === "€" || unit === "EUR";
  // À l'anglaise : la virgule sépare les milliers.
  const english = /^\d{1,3}(?:,\d{3})+(\.\d{1,2})?$/.exec(digits);
  const value = english ? (euros && !english[1] ? null : digits.replaceAll(",", "")) : readAmount(digits)?.value;
  if (!value) return null;
  const number = `${sign ? "-" : ""}${value}`;
  return euros ? { number, euros } : { number, unit };
}
