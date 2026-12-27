/** AltairPDF, « PDF en Excel » : mots posés sur une page, regroupés en lignes puis en cases (chantier 20). Règles pures. */
export type PlacedWord = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  text: string;
  /** Exposant ou indice (« m² ») : le mot qu'il suit, dont il prend la hauteur pour rester sur sa ligne. */
  sign?: { lift: "up" | "down"; base: PlacedWord };
  /** Début d'une case de tableur, même tout près du mot d'avant (`cell-marks.ts`). */
  opens?: true;
};
export type Cell = { x0: number; x1: number; text: string; words: PlacedWord[] };
export type Row = { y0: number; y1: number; cells: Cell[] };

export const height = (w: { y0: number; y1: number }) => Math.max(0.1, w.y1 - w.y0);
export const numeric = (s: string) => /^[-−]?[\d.,\s]+$/.test(s) && /\d/.test(s);

/** Case d'une grille : `start` est faux pour la suite d'une case fusionnée vers le bas. */
export type GridCell = { col: number; span: number; start: boolean; words: PlacedWord[] };
export type GridRow = { y0: number; y1: number; cells: GridCell[] };
/** Tableau d'une page : bords des colonnes, lignes, et les mots qu'il contient. */
export type Grid = { xs: number[]; y0: number; y1: number; rows: GridRow[]; words: Set<PlacedWord> };

/** Deux nombres qui se touchent restent séparés, sauf s'ils se recouvrent : jamais un montant fabriqué avec deux colonnes. */
function touches(a: PlacedWord, b: PlacedWord): boolean {
  const [tall, gap] = [Math.min(height(a), height(b)), b.x0 - a.x1];
  if (gap > 0.05 * tall || gap < -0.8 * tall || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 0.3 * tall) return false;
  return !(/\d$/.test(a.text) && /^\d/.test(b.text)) || (gap < -0.1 * tall && height(a) < 1.1 * height(b));
}

/**
 * Morceaux d'un même mot recollés : « 12,9 » posé chiffre par chiffre, « m² », une initiale dans une autre police. Poppler
 * donne leur place séparément, mais les écrit d'un seul tenant dans `text`, le texte de la page : c'est lui qui décide.
 */
export function wholeWords(words: PlacedWord[], text: string): PlacedWord[] {
  const known = new Set(text.split(/\s+/));
  const out: PlacedWord[] = [];
  for (let i = 0; i < words.length;) {
    let joined = words[i]!.text;
    let end = i;
    for (let j = i + 1; j < words.length && j < i + 40 && touches(words[j - 1]!, words[j]!); j++) {
      joined += words[j]!.text;
      if (known.has(joined)) end = j;
    }
    const run = words.slice(i, end + 1);
    const box = { x0: run[0]!.x0, x1: Math.max(...run.map((w) => w.x1)) };
    const tall = run.reduce((a, b) => (height(b) > height(a) ? b : a));
    out.push(run.length > 1 ? { ...tall, ...box, text: run.map((w) => w.text).join("") } : words[i]!);
    i = end + 1;
  }
  return out;
}

/** Points de conduite entre un libellé et son nombre (« Loyer . . . . 1 200 »). */
const LEADERS = /(?:[.…]\s{0,3}){3,}$/;

/**
 * Bord droit d'un mot sans ses points de conduite espacés (« Loyer. . . . . ») : ils touchent la colonne des nombres, et le
 * libellé se retrouvait dans la même case que le premier montant.
 */
function inkEnd(w: PlacedWord): number {
  let ink = w.text.length;
  while (ink && /[\s.…]/.test(w.text[ink - 1]!)) ink--;
  const tail = w.text.slice(ink);
  if (!/[.…]\s/.test(tail) && !/^\s*[.…]\s*$/.test(w.text)) return w.x1;
  return w.x0 + ((w.x1 - w.x0) * ink) / w.text.length;
}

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
    let ink = 0;
    for (const w of line.sort((a, b) => a.x0 - b.x0)) {
      const cell = cells.at(-1);
      // Deux nombres voisins (« 3 » et « 150,00 ») ne se rejoignent que s'ils se touchent presque : jamais « 3 150,00 »
      // fabriqué à partir de deux colonnes.
      const max = height(w) * (numeric(last) && numeric(w.text) ? 0.4 : 0.7);
      const led = cell && numeric(w.text) && LEADERS.test(cell.text.slice(-12));
      if (led) cell.x1 = Math.max(cell.x0, ink);
      if (cell && !w.opens && !led && w.x0 - cell.x1 < max) {
        cell.text += ` ${w.text}`;
        cell.x1 = Math.max(cell.x1, w.x1);
        cell.words.push(w);
      } else cells.push({ x0: w.x0, x1: w.x1, text: w.text, words: [w] });
      ink = Math.max(ink, inkEnd(w));
      last = w.text;
    }
    return { y0: Math.min(...line.map((w) => w.y0)), y1: Math.max(...line.map((w) => w.y1)), cells };
  });
}
