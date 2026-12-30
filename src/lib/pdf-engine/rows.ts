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

/** Date entière, avec ou sans année : « 01/03 », « 01.03.26 ». */
export const dated = (s: string) => /^\d{1,2}([./-])\d{1,2}(?:\1\d{2}(?:\d{2})?)?$/.test(s) && !/^\d\.\d/.test(s);
/** Blanc, en part de la hauteur, qui sépare deux cases. */
const APART = 0.7;

/**
 * Colonne serrée contre la précédente (« ENTREPRISES 01/03 », « 12 pièce ») : une date, ou un mot après un nombre, commence
 * une case quand d'autres, écrits au même endroit, sont bien détachés. Une date citée dans un libellé n'a pas cette place.
 */
function tightColumn(lines: PlacedWord[][]): (w: PlacedWord, before: string) => boolean {
  const seen = new Map<number, { all: number; apart: number; tight: number; titled: boolean }>();
  const starts = (w: PlacedWord, before: string) => dated(w.text) || (numeric(before) && /^\p{L}/u.test(w.text));
  const loose = (line: PlacedWord[], i: number) => line[i]!.x0 - line[i - 1]!.x1 > 1.5 * APART * height(line[i]!);
  for (const line of lines) {
    // Titres de colonnes : sans chiffre, trois au moins, détachés. Ils disent où commence chaque colonne.
    const titles = !line.some((w) => /\d/.test(w.text)) && line.filter((_, i) => i && loose(line, i)).length > 1;
    line.forEach((w, i) => {
      if (!i) return;
      const apart = loose(line, i);
      for (const d of [-1, 0, 1]) {
        const at = Math.round(w.x0) + d;
        const n = seen.get(at) ?? { all: 0, apart: 0, tight: 0, titled: false };
        n.all++;
        if (apart) n.apart++;
        else if (starts(w, line[i - 1]!.text)) n.tight++;
        n.titled ||= apart && titles;
        seen.set(at, n);
      }
    });
  }
  return (w, before) => {
    if (!starts(w, before)) return false;
    const n = seen.get(Math.round(w.x0));
    return !!n && n.all >= 3 && (dated(w.text) || n.tight >= 3) && (n.titled || n.apart >= 0.2 * n.all);
  };
}

/** Largeur d'un signe d'un mot. */
const pitchOf = (w: PlacedWord) => (w.x1 - w.x0) / w.text.length;
const close = (a: number, b: number, part: number) => Math.abs(a - b) <= part * b;

/**
 * Police à chasse fixe (Courier) : chaque signe y a la même largeur, espace comprise, et une simple espace y est plus large
 * que dans les autres polices. Rend, pour chaque hauteur de texte, la largeur d'un signe.
 */
function fixedPitches(words: PlacedWord[]): { tall: number; pitch: number }[] {
  const groups = new Map<number, PlacedWord[]>();
  for (const w of words) {
    if (w.text.length < 3 || !/\p{L}{2}/u.test(w.text)) continue;
    const key = Math.round(height(w) * 10);
    const g = groups.get(key);
    if (!g) groups.set(key, [w]);
    else if (g.length < 400) g.push(w);
  }
  return [...groups.values()].flatMap((g) => {
    if (g.length < 3) return [];
    const pitch = pitchOf(g[g.length >> 1]!);
    const same = g.filter((w) => close(pitchOf(w), pitch, 0.01)).length;
    return same >= 3 && same >= 0.9 * g.length ? [{ tall: height(g[0]!), pitch }] : [];
  });
}

/** « 1 » puis « 234,56 » : l'écriture d'un seul montant. */
const thousands = (a: string, b: string) => /^[-−]?\d{1,3}$/.test(a) && /^\d{3}(?:[.,]\d{1,2})?$/.test(b);

/**
 * Mots séparés par une seule espace d'une police à chasse fixe. « 1 » et « 234,56 » n'y sont un seul montant que si aucune
 * autre ligne n'a de nombre seul fini au même endroit : ce serait une colonne de quantités.
 */
function fixedSpaces(words: PlacedWord[], lines: PlacedWord[][]): (a: PlacedWord, b: PlacedWord) => boolean {
  // Une page réelle n'a que quelques tailles de texte ; chaque mot leur est comparé.
  const fixed = fixedPitches(words).slice(0, 40);
  if (!fixed.length) return () => false;
  const pitch = (w: PlacedWord) =>
    fixed.find((f) => close(height(w), f.tall, 0.12) && close(pitchOf(w), f.pitch, 0.015))?.pitch;
  const follows = (a: PlacedWord, b: PlacedWord | undefined) => {
    const p = b && pitch(b);
    return !!p && !!pitch(a) && close(b.x0 - a.x1, p, 0.1);
  };
  const alone = new Set<number>();
  for (const line of lines)
    line.forEach((a, i) => {
      const b = line[i + 1];
      if (/^[-−]?\d{1,3}$/.test(a.text) && !(b && thousands(a.text, b.text) && follows(a, b)))
        for (const d of [-1, 0, 1]) alone.add(Math.round(a.x1) + d);
    });
  // Deux chiffres face à face (« 29-Apr-2016 10:02 ») : sans autre indice, deux colonnes.
  return (a, b) =>
    follows(a, b) &&
    (!/\d$/.test(a.text) ||
      !/^[\d.,:/-]+$/.test(b.text) ||
      (thousands(a.text, b.text) && !alone.has(Math.round(a.x1))));
}

/** « RetenueTaux », « patr.Part » : deux titres qui se touchent, lus comme un seul mot. Leur place vient du nombre de signes. */
export function unglued(w: PlacedWord): PlacedWord[] {
  if (w.text.length > 60) return [w];
  const parts = w.text.replace(/(\p{Ll}\.?)(\p{Lu})(?=\p{Ll})/gu, "$1\n$2").split("\n");
  const pitch = (w.x1 - w.x0) / w.text.length;
  let x = w.x0;
  return parts.map((text) => ({ ...w, text, x0: x, x1: (x += pitch * text.length) }));
}

/** Suite de `under`, à une espace de son dernier mot, alors que `over` est écrit au même endroit. */
function follows(w: PlacedWord, under: Cell, over: Cell): boolean {
  const before = under.words.at(-1)!;
  const gap = w.x0 - before.x1;
  return over.x1 > w.x0 && gap > 0 && gap < APART * height(w);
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
  for (const line of lines) line.sort((a, b) => a.x0 - b.x0);
  const spaced = fixedSpaces(words, lines);
  const opens = tightColumn(lines);
  return lines.map((line) => {
    const cells: Cell[] = [];
    let last = "";
    let ink = 0;
    let over = false;
    for (const w of line) {
      const cell = cells.at(-1);
      const under = cells.at(-2);
      // Fin d'un libellé qui passe sous la date écrite par-dessus lui : elle reste au libellé.
      if (over && cell && under && follows(w, under, cell)) {
        under.text += ` ${w.text}`;
        under.words.push(w);
        continue;
      }
      // Deux nombres voisins (« 3 » et « 150,00 ») ne se rejoignent que s'ils se touchent presque : jamais « 3 150,00 »
      // fabriqué à partir de deux colonnes.
      const max = height(w) * (numeric(last) && numeric(w.text) ? 0.4 : APART);
      const led = cell && numeric(w.text) && LEADERS.test(cell.text.slice(-12));
      if (led) cell.x1 = Math.max(cell.x0, ink);
      if (cell && !w.opens && !led && !opens(w, last) && (w.x0 - cell.x1 < max || spaced(cell.words.at(-1)!, w))) {
        cell.text += ` ${w.text}`;
        cell.x1 = Math.max(cell.x1, w.x1);
        cell.words.push(w);
      } else {
        // Une colonne écrite par-dessus la fin d'un libellé trop long : le libellé s'arrête où elle commence.
        over = !!cell && opens(w, last);
        if (cell && over && cell.x1 > w.x0) cell.x1 = Math.max(cell.x0, w.x0 - 0.1 * height(w));
        cells.push({ x0: w.x0, x1: w.x1, text: w.text, words: [w] });
      }
      ink = Math.max(ink, inkEnd(w));
      last = w.text;
    }
    return { y0: Math.min(...line.map((w) => w.y0)), y1: Math.max(...line.map((w) => w.y1)), cells };
  });
}
