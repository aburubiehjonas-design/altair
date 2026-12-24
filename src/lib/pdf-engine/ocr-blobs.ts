/**
 * AltairPDF : ce qui est écrit de travers sur une page (tampon, mention à la main), trouvé tache par tache. Tesseract ne lit
 * un mot isolé qu'à quelques degrés près : essayer quatre inclinaisons de la page laissait passer presque toutes les autres.
 * Ici, l'inclinaison de chaque tache d'encre est mesurée, puis la tache est redressée avant lecture. Règles pures.
 */
export interface Mask {
  w: number;
  h: number;
  /** 1 : encre. */
  ink: Uint8Array;
}
/** Points d'encre d'une tache : x et y en alternance. */
export type Blob = Int32Array;

/** Encre étalée de `r` points dans les deux sens, pour réunir les lettres d'un mot. */
function spread({ w, h, ink }: Mask, r: number): Uint8Array {
  const pass = (src: Uint8Array, n: number, lines: number, step: number, next: number) => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < lines; l++) {
      let until = -1;
      for (let i = 0; i < n + r; i++) {
        if (i < n && src[l * next + i * step]) until = i + r;
        if (i >= r && i - r < n && until >= i - r) out[l * next + (i - r) * step] = 1;
      }
    }
    return out;
  };
  return pass(pass(ink, w, h, 1, w), h, w, w, 1);
}

/** Taches d'encre séparées de plus de `r` points, de la plus chargée à la plus légère, poussières exclues. */
export function findBlobs(mask: Mask, r: number, minSide: number): Blob[] {
  const { w, h, ink } = mask;
  const wide = spread(mask, r);
  const queue = new Int32Array(w * h);
  const blobs: Blob[] = [];
  for (let from = 0; from < wide.length; from++) {
    if (!wide[from]) continue;
    let [head, tail] = [0, 0];
    queue[tail++] = from;
    wide[from] = 0;
    const points: number[] = [];
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    while (head < tail) {
      const at = queue[head++]!;
      const x = at % w;
      const y = (at - x) / w;
      if (ink[at]) {
        points.push(x, y);
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      for (const near of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w])
        if (near >= 0 && near < wide.length && wide[near]) {
          wide[near] = 0;
          queue[tail++] = near;
        }
    }
    if (Math.max(x1 - x0, y1 - y0) >= minSide) blobs.push(Int32Array.from(points));
  }
  return blobs.sort((a, b) => b.length - a.length);
}

/** Étendue d'une tache le long d'une écriture penchée de `deg` (sens horaire) et en travers. */
export function extent(blob: Blob, deg: number): { cx: number; cy: number; w: number; h: number } {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < blob.length; i += 2) {
    const u = blob[i]! * c + blob[i + 1]! * s;
    const v = blob[i + 1]! * c - blob[i]! * s;
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return { cx: u * c - v * s, cy: u * s + v * c, w: u1 - u0 + 1, h: v1 - v0 + 1 };
}

const SAMPLE = 4000;

/**
 * Inclinaisons probables de l'écriture d'une tache, en degrés de -90 à 90 : celles où l'encre se range le mieux en lignes.
 * Une seconde est rendue quand elle est presque aussi bonne (tampon encadré ou rond).
 */
export function tiltsOf(blob: Blob): number[] {
  const step = Math.max(1, Math.ceil(blob.length / 2 / SAMPLE)) * 2;
  const rows = new Map<number, number>();
  const score = (deg: number) => {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    rows.clear();
    for (let i = 0; i < blob.length; i += step) {
      const v = Math.round(blob[i + 1]! * c - blob[i]! * s);
      rows.set(v, (rows.get(v) ?? 0) + 1);
    }
    let sum = 0;
    for (const n of rows.values()) sum += n * n;
    return sum;
  };
  const all = Array.from({ length: 60 }, (_, i) => ({ deg: i * 3 - 87, score: score(i * 3 - 87) }));
  all.sort((a, b) => b.score - a.score);
  const best = all[0]!;
  const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 180 - Math.abs(a - b));
  const second = all.find((x) => apart(x.deg, best.deg) >= 25 && x.score >= 0.8 * best.score);
  return [best, ...(second ? [second] : [])].map(({ deg }) => {
    const fine = [-2, -1, 0, 1, 2].map((d) => ({ deg: deg + d, score: score(deg + d) }));
    return fine.reduce((a, b) => (b.score > a.score ? b : a)).deg;
  });
}
