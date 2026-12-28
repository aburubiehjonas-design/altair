/**
 * AltairPDF, « Modifier » : taille et lignes du texte d'un champ (tour 71). Règles pures.
 *
 * Les lignes sont coupées ici, en une seule lecture, puis données telles quelles à pdf-lib pour le dessin.
 */
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";

export interface Room {
  width: number;
  height: number;
}
/** Mesures de la police à la taille 1. */
export interface Pen {
  widthOf: (text: string) => number;
  /** Hauteur d'une ligne, interligne compris. */
  line: number;
}

/** Chaque mot n'est mesuré qu'une fois. */
export function memoPen(widthOf: (text: string) => number, line: number): Pen {
  const seen = new Map<string, number>();
  return {
    line,
    widthOf: (text) => {
      let w = seen.get(text);
      if (w === undefined) seen.set(text, (w = widthOf(text)));
      return w;
    },
  };
}

/** Mot plus large que le cadre, coupé entre deux lettres comme le font les lecteurs de PDF. */
function* cutWord(word: string, max: number, pen: Pen): Generator<string> {
  let from = 0;
  let width = 0;
  let at = 0;
  for (const c of word) {
    const w = pen.widthOf(c);
    if (at > from && width + w > max) {
      yield word.slice(from, at);
      from = at;
      width = 0;
    }
    width += w;
    at += c.length;
  }
  yield word.slice(from);
}

/** Lignes d'un texte dans un cadre large de `max` (à la taille 1) ; les retours à la ligne du texte sont gardés. */
export function wrapText(text: string, max: number, pen: Pen): string[] {
  const out: string[] = [];
  const space = pen.widthOf(" ");
  for (const row of text.split("\n")) {
    let line: string[] = [];
    let width = 0;
    const end = () => {
      out.push(line.join(" "));
      line = [];
      width = 0;
    };
    for (const word of row.split(" ")) {
      const w = pen.widthOf(word);
      if (line.length && width + space + w > max) end();
      if (w > max && word.length > 1) {
        const parts = [...cutWord(word, max, pen)];
        for (const part of parts.slice(0, -1)) {
          line = [part];
          end();
        }
        line = [parts.at(-1)!];
        width = pen.widthOf(parts.at(-1)!);
      } else {
        width += (line.length ? space : 0) + w;
        line.push(word);
      }
    }
    end();
  }
  return out;
}

export interface Fit {
  size: number;
  /** Texte à dessiner, lignes déjà coupées. */
  text: string;
  fits: boolean;
}

const SMALLEST = 4;
/** Place gardée à droite : pdf-lib, qui remesure la ligne entière, ne la recoupe pas. */
const SPARE = 0.5;
/** Hauteur d'une majuscule et de ce qui descend sous la ligne, pour une police de taille 1. */
const INK = 0.93;

/** Taille voulue, baissée quand le cadre est si bas que les lettres y seraient tranchées ; le bord mord sinon à peine. */
const lowered = (set: number, height: number) => (set * INK > height + 2 ? (height + 1) / INK : set);

/**
 * Taille et lignes d'un texte qui doit tenir dans tous les cadres du champ : la taille voulue par le formulaire (`set`, 0 =
 * automatique), sinon la plus grande qui convient, 12 points au plus sur plusieurs lignes.
 */
export function* fitText(text: string, multiline: boolean, rooms: Room[], set: number, pen: Pen): Morceaux<Fit> {
  const least = (key: keyof Room) => rooms.reduce((n, r) => Math.min(n, r[key]), Infinity);
  const room = { width: Math.max(1, least("width") - SPARE), height: Math.max(1, least("height")) };
  // Un formulaire écrit plus petit encore : sa taille n'est jamais augmentée.
  const smallest = Math.min(SMALLEST, set || SMALLEST);
  if (!multiline) {
    const wide = pen.widthOf(text);
    const asked = set && lowered(set, room.height);
    if (set && asked === set && wide * set <= room.width + 2 * SPARE) return { size: set, text, fits: true };
    const free = Math.min((room.width + SPARE) / Math.max(wide, 1e-6), asked || room.height / pen.line);
    const size = Math.min(500, Math.max(smallest, Math.floor(free * 2) / 2));
    return { size, text, fits: wide * size <= room.width + 2 * SPARE };
  }
  const tired = compteur();
  const laid = function* (size: number): Morceaux<Fit> {
    if (tired(text.length)) yield;
    const lines = wrapText(text, room.width / size, pen);
    return { size, text: lines.join("\n"), fits: lines.length * pen.line * size <= room.height + SPARE };
  };
  const first = yield* laid(set || 12);
  if (first.fits) return first;
  // Moitié par moitié, par demi-points, entre la plus petite taille et 12.
  let [low, high] = [0, Math.max(0, Math.floor((Math.min(set || 12, 12) - smallest) * 2))];
  let best = yield* laid(smallest);
  while (best.fits && low < high) {
    const mid = Math.ceil((low + high) / 2);
    const tried = yield* laid(smallest + mid / 2);
    if (tried.fits) [low, best] = [mid, tried];
    else high = mid - 1;
  }
  return best;
}
