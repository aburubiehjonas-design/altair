/**
 * AltairPDF, « PDF en Excel » : cases voisines qui se touchent. Un tableur écrit chaque case d'un seul geste, à sa place ; le
 * lecteur de texte, lui, colle deux cases trop proches, et 98 suivi de 300 devenait 98300. La coupure est reprise dans le
 * dessin de la page, seulement là où une autre ligne commence ou finit au même endroit. Règles pures.
 */
import type { PDFPage } from "pdf-lib";
import { pageView } from "./geometry";
import { pageContentBytes, pageWidths, scanShows, toShownPoint } from "./page-objects";
import { height, type PlacedWord } from "./rows";

/** Morceau de texte écrit d'un seul geste dans un mot : ses bords, et s'il est le premier ou le dernier de ce geste. */
interface Piece {
  x0: number;
  x1: number;
  /** Ligne de base. */
  y: number;
  text: string;
  /** Nombre de lettres. */
  n: number;
  show: number;
  /** Hauteur du mot. */
  tall: number;
}
interface Letter {
  x0: number;
  x1: number;
  y: number;
  show: number;
}

/** Lettres de la page, à leur place affichée ; vide si la page est tournée ou d'un genre inhabituel. */
export function pageLetters(page: PDFPage): Letter[] {
  const { box, rot, shown } = pageView(page);
  if (rot) return [];
  return scanShows(pageContentBytes(page), pageWidths(page)).flatMap((s, show) =>
    (s.parts ?? []).flatMap((p) => {
      if (!("hex" in p)) return [];
      const [fx, fy] = toShownPoint(p.x, p.y, box, 0);
      const half = Math.abs((p.gap * s.em) / 2000);
      const x = fx * shown.w;
      return [{ x0: x - half, x1: x + half, y: fy * shown.h, show }];
    }),
  );
}

/** Écart, en part de la hauteur, sous lequel un texte est la suite naturelle du précédent. */
const JOINED = 0.02;
/** Écart, en part de la hauteur, qui se voit comme une espace. */
const SPACE = 0.1;
/** Écart, en part de la hauteur, sous lequel deux mots se suivent dans une phrase. */
const WORDS = 0.7;
/** Deux bords au même endroit, en points. */
const SAME = 0.4;

const near = (sorted: number[], x: number) => {
  let [a, b] = [0, sorted.length];
  while (a < b) {
    const m = (a + b) >> 1;
    if (sorted[m]! < x - SAME) a = m + 1;
    else b = m;
  }
  let n = 0;
  for (let i = a; i < sorted.length && sorted[i]! <= x + SAME && n < 3; i++) n++;
  return n;
};

/** Textes qui se touchent sans être la suite l'un de l'autre. */
const apart = (a: Piece, b: Piece) => Math.abs(b.x0 - a.x1) > JOINED * b.tall;
/** Deux nombres écrits chacun d'un geste : jamais un seul montant, même sur une ligne unique. */
const amounts = (a: Piece, b: Piece) => a.n > 3 && b.n > 3 && /\d$/.test(a.text) && /^[-−+(€$£]*\d/.test(b.text);

/** « MARC|O », « M|ENU » : une majuscule seule, serrée contre un mot en majuscules, en est la fin ou le début. */
const loneCapital = (a: Piece, b: Piece) =>
  (a.n === 1) !== (b.n === 1) && b.x0 - a.x1 < 2 * SPACE * b.tall && [a, b].every((p) => /^\p{Lu}+$/u.test(p.text));

/**
 * La suite du même mot, jamais une autre case : une minuscule, une apostrophe ou un point après une lettre (« A|vicenna »,
 * « Verzweifl|ung »), ou le petit « th » d'un « 25th ». La police resserre certaines lettres, le mot n'est pas coupé pour autant.
 */
const goesOn = (a: Piece, b: Piece) =>
  (/\p{L}$/u.test(a.text) && /^[\p{Ll}\p{M}’'.,;:!?)»-]/u.test(b.text)) ||
  (/\d$/.test(a.text) && /^(?:st|nd|rd|th|er|re|e|ème)\b/.test(b.text)) ||
  loneCapital(a, b);

/** Texte de la page où les mots coupés par `cellWords` le sont aussi : le contrôle n'y cherche plus « 98300 ». */
export const cutInText = (text: string, cuts: Map<string, string>) =>
  cuts.size ? text.replace(/\S+/g, (w) => cuts.get(w) ?? w) : text;

/**
 * Mots de la page, coupés entre deux cases ; `opens` marque ceux qui commencent une case. `cuts` reçoit chaque mot coupé et
 * ses morceaux.
 */
export function cellWords(words: PlacedWord[], letters: Letter[], cuts?: Map<string, string>): PlacedWord[] {
  if (!letters.length) return words;
  const byLine = [...letters].sort((a, b) => a.y - b.y);
  const ys = byLine.map((l) => l.y);
  const from = (y: number) => {
    let [a, b] = [0, ys.length];
    while (a < b) {
      const m = (a + b) >> 1;
      if (ys[m]! < y) a = m + 1;
      else b = m;
    }
    return a;
  };
  let budget = 40 * letters.length + 1_000_000;
  const claimed = new Set<Letter>();
  const pieces = words.map((w): Piece[] => {
    const inside: Letter[] = [];
    for (let i = from(w.y0); i < byLine.length && ys[i]! <= w.y1 && budget-- > 0; i++) {
      const l = byLine[i]!;
      const mid = (l.x0 + l.x1) / 2;
      if (mid > w.x0 && mid < w.x1) inside.push(l);
    }
    const out: Piece[] = [];
    for (const l of inside.sort((a, b) => a.x0 - b.x0)) {
      const last = out.at(-1);
      if (last?.show === l.show) {
        last.x1 = l.x1;
        last.n++;
      } else out.push({ ...l, n: 1, tall: height(w), text: "" });
    }
    // Lettres lues autrement qu'écrites (ligatures, accents posés à part) : ce mot n'est pas touché.
    const signs = [...w.text];
    if (inside.length !== signs.length) return [];
    for (const l of inside) claimed.add(l);
    let at = 0;
    for (const p of out) p.text = signs.slice(at, (at += p.n)).join("");
    return out;
  });
  if (budget <= 0) return words;
  // Page écrite lettre par lettre : un geste n'y est pas une case.
  const long = pieces.filter((p) => p.reduce((n, x) => n + x.n, 0) > 2);
  if (long.filter((p) => p.length > 2 && p.every((x) => x.n === 1)).length > long.length * 0.1) return words;

  const first = new Map<number, Piece>();
  const last = new Map<number, Piece>();
  for (const p of pieces.flat()) {
    if (!first.has(p.show) || p.x0 < first.get(p.show)!.x0) first.set(p.show, p);
    if (!last.has(p.show) || p.x1 > last.get(p.show)!.x1) last.set(p.show, p);
  }
  const lefts = [...first.values()].map((p) => p.x0).sort((a, b) => a - b);
  const rights = [...last.values()].map((p) => p.x1).sort((a, b) => a - b);

  // Chaque ligne, avec les espaces écrites entre ses mots (`n` = 0).
  const blanks = letters.filter((l) => !claimed.has(l)).map((l): Piece => ({ ...l, n: 0, tall: 0, text: "" }));
  const lines: Piece[][] = [];
  for (const p of [...pieces.flat(), ...blanks].sort((a, b) => a.y - b.y)) {
    const line = lines.at(-1);
    if (line && p.y - line[0]!.y < 0.1 * (p.tall || line[0]!.tall)) line.push(p);
    else lines.push([p]);
  }
  const pairs = lines.flatMap((line) => {
    line.sort((a, b) => a.x0 - b.x0);
    return line.slice(1).map((b, i) => [line[i]!, b] as const);
  });
  // Page qui écrit ses espaces : un blanc sans espace entre deux textes complets y sépare deux cases.
  const wide = (a: Piece, b: Piece) => b.x0 - a.x1 > SPACE * b.tall;
  const inner = pairs.filter(([a, b]) => a.show === b.show);
  const written = inner.filter(([a, b]) => a.n && !b.n).length;
  const bare = inner.filter(([a, b]) => a.n && b.n && wide(a, b)).length;
  const spaced = written > 2 && bare < 0.02 * written;
  // Page faite de mots seuls : un tableau si la plupart de ses blancs sont larges, sinon un texte posé mot par mot.
  const texts = pairs.filter(([a, b]) => a.n && b.n && a.show !== b.show && wide(a, b));
  const airy = !bare && texts.filter(([a, b]) => b.x0 - a.x1 < WORDS * b.tall).length <= 0.6 * texts.length;
  const aligned = (a: Piece, b: Piece) => near(lefts, b.x0) > 1 || near(rights, a.x1) > 1;
  const opening = new Set<Piece>();
  for (const [a, b] of pairs) {
    if (!a.n || !b.n || first.get(b.show) !== b || last.get(a.show) !== a || goesOn(a, b)) continue;
    if (wide(a, b) ? spaced || (airy && aligned(a, b)) : apart(a, b) && (aligned(a, b) || amounts(a, b)))
      opening.add(b);
  }

  return words.flatMap((w, i) => {
    const parts = pieces[i]!;
    if (!parts.some((p) => opening.has(p))) return [w];
    const out: PlacedWord[] = [];
    for (const p of parts) {
      const last = out.at(-1);
      if (last && !opening.has(p)) Object.assign(last, { text: last.text + p.text, x1: p.x1 });
      else out.push({ ...w, text: p.text, x0: p.x0, x1: p.x1, ...(opening.has(p) ? { opens: true as const } : {}) });
    }
    if (out.length > 1) cuts?.set(w.text, out.map((x) => x.text).join(" "));
    return out;
  });
}
