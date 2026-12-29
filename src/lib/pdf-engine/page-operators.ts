/**
 * AltairPDF : contenu d'une page de PDF lu instruction par instruction, et repères où elle se dessine. Règles pures.
 */
/** Repère PDF [a b c d e f] : un point (x, y) devient (ax + cy + e, bx + dy + f). */
export type Matrix = [number, number, number, number, number, number];
export const ID: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` appliqué d'abord, puis `n`. Règle pure. */
export const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** Repère inverse ; null si le repère est écrasé (image de surface nulle). Règle pure. */
export function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(m[4] * a + m[5] * c), -(m[4] * b + m[5] * d)];
}

export type Rect = { x: number; y: number; w: number; h: number };
/** Cadre qui contient ces points. Règle pure. */
export const bounds = (pts: [number, number][]) => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Cadre d'un rectangle une fois passé dans un repère. */
export const framed = (m: Matrix, x0 = 0, y0 = 0, x1 = 1, y1 = 1): Rect => {
  const at = (x: number, y: number) => mul([1, 0, 0, 1, x, y], m).slice(4) as [number, number];
  return bounds([at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1)]);
};
export const overlap = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};

export const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));

/** Valeurs écrites en toutes lettres : des opérandes, pas des instructions. */
const WORDS = new Set(["true", "false", "null"]);

export interface Operator {
  name: string;
  args: { s: string; at: number }[];
  /** Du premier opérande (compris) à la fin de l'instruction. */
  start: number;
  end: number;
}

/**
 * Instructions d'un contenu de page, une à une ; textes, commentaires et octets des images écrites sur place sont sautés. Une telle
 * image donne « BI », « ID » (avec ses réglages pour opérandes), puis « EI » si elle se termine bien.
 */
export function* operators(b: Uint8Array): Generator<Operator> {
  let args: { s: string; at: number }[] = [];
  let start = -1;
  let i = 0;
  const n = b.length;
  while (i < n) {
    const c = b[i]!;
    if (WS.has(c)) {
      i++;
      continue;
    }
    if (c === 0x25) {
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
      continue;
    }
    if (start < 0) start = i;
    if (c === 0x28) {
      const at = i;
      let level = 0;
      for (; i < n; i++) {
        if (b[i] === 0x5c) i++;
        else if (b[i] === 0x28) level++;
        else if (b[i] === 0x29 && --level === 0) break;
      }
      i++;
      args.push({ s: "()", at });
      continue;
    }
    if (c === 0x3c && b[i + 1] !== 0x3c) {
      const at = i;
      while (i < n && b[i] !== 0x3e) i++;
      i++;
      args.push({ s: "<>", at });
      continue;
    }
    if (DELIM.has(c) && c !== 0x2f) {
      i++;
      continue;
    }
    const at = i;
    i++;
    while (i < n && !WS.has(b[i]!) && !DELIM.has(b[i]!)) i++;
    const s = String.fromCharCode(...b.subarray(at, Math.min(i, at + 256)));
    if (c === 0x2f || /^[+-]?[\d.]/.test(s) || WORDS.has(s)) {
      args.push({ s, at });
      continue;
    }
    yield { name: s, args, start, end: i };
    if (s === "ID") {
      // Image écrite dans le contenu même : ses octets ne sont pas des instructions, on saute jusqu'à « EI ».
      i++;
      while (i < n && !(WS.has(b[i - 1]!) && b[i] === 0x45 && b[i + 1] === 0x49 && (i + 2 >= n || WS.has(b[i + 2]!))))
        i++;
      i += 2;
      if (i <= n) yield { name: "EI", args: [], start: i - 2, end: i };
    }
    args = [];
    start = -1;
  }
}

/** Les `count` derniers opérandes en nombres, ou null. */
export function numbers(o: Operator, count: number): number[] | null {
  const v = o.args.slice(-count).map((a) => Number(a.s));
  return v.length === count && v.every(Number.isFinite) ? v : null;
}
