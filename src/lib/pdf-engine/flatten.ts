/**
 * AltairPDF : page photographiée de côté, ou gondolée près de la reliure (chantier 20, tour 37). Les lignes de texte montent
 * et descendent d'un bord à l'autre : la page est découpée en bandes verticales, et chaque bande est recalée sur sa voisine
 * d'après ses lignes. Tout est règle pure, sauf `flattenFile`.
 */
import { readFile, writeFile } from "node:fs/promises";
import { loadImageSafe } from "@/lib/images/safe-image";
import { dpiOf } from "./ocr-light";
import { withDpi } from "./page-raster";

/** Hauteur lue dans la bande `i` pour la hauteur `y` de la page à plat : `a[i] + b[i] * y`. */
export interface Bend {
  /** Taille de l'image étudiée. */
  w: number;
  h: number;
  a: number[];
  b: number[];
}

const STRIPS = 24;
/** Décalage étudié entre deux bandes voisines, en points de l'image réduite. */
const REACH = 9;
/** Largeur où la page est étudiée. */
const STUDY_WIDTH = 900;

/**
 * Décalages concordants à réunir pour croire à une page déformée. Une facture très abîmée en donne 36 ; un mot et un logo
 * sur une feuille plate, 25 : ils la faisaient passer pour courbe, et lire deux fois pour rien.
 */
const ENOUGH = 30;

/** Un trait d'écriture est plus fin que cela, en points de l'image réduite ; une ombre ou le bord de la feuille, non. */
const STROKE = 7;

/** Encre d'une image en gris : points nettement plus foncés que ce qui les entoure des deux côtés. */
function inkOf(gray: Uint8Array, w: number, h: number): Float32Array {
  const ink = new Float32Array(w * h);
  const drop = (v: number, a: number, b: number) => {
    const d = Math.min(a, b) - v;
    return d > 0.15 * Math.min(a, b) ? Math.min(d, 60) : 0;
  };
  for (let y = STROKE; y < h - STROKE; y++)
    for (let x = STROKE; x < w - STROKE; x++) {
      const k = y * w + x;
      const v = gray[k]!;
      ink[k] = Math.max(
        drop(v, gray[k - STROKE]!, gray[k + STROKE]!),
        drop(v, gray[k - STROKE * w]!, gray[k + STROKE * w]!),
      );
    }
  return ink;
}

/** Passage d'une bande à sa voisine : décalage `u + v * y`, et poids des lignes qui le disent. */
interface Link {
  u: number;
  v: number;
  k: number;
}

/**
 * Une feuille se courbe sans à-coup : chaque passage tient compte de ses voisins, et le blanc entre deux colonnes, où rien
 * ne se mesure, prend la pente d'à côté.
 */
function smooth(links: Link[]): Link[] {
  return links.map((_, i) => {
    let [u, v, sum] = [0, 0, 1e-9];
    for (const [j, l] of links.entries()) {
      const w = l.k * Math.exp(-((i - j) ** 2) / 2);
      [u, v, sum] = [u + w * l.u, v + w * l.v, sum + w];
    }
    return { u: u / sum, v: v / sum, k: links[i]!.k };
  });
}

/** Droite `u + v * y` passant au mieux par les décalages mesurés ; ceux qui s'en écartent trop sont écartés. */
function fit(points: { y: number; d: number; k: number }[], h: number): Link {
  let kept = points;
  let line: Link = { u: 0, v: 0, k: 0 };
  for (let turn = 0; turn < 4; turn++) {
    const n = kept.reduce((s, p) => s + p.k, 0);
    if (!kept.length || n <= 0) return line;
    const my = kept.reduce((s, p) => s + p.k * p.y, 0) / n;
    const md = kept.reduce((s, p) => s + p.k * p.d, 0) / n;
    // Un rappel vers une pente nulle : quelques lignes voisines ne suffisent pas à étirer toute la page.
    const syy = kept.reduce((s, p) => s + p.k * (p.y - my) ** 2, 0) + 0.004 * n * h * h;
    const v = kept.reduce((s, p) => s + p.k * (p.y - my) * (p.d - md), 0) / syy;
    line = { u: md - v * my, v, k: n };
    const next = points.filter((p) => Math.abs(p.d - line.u - line.v * p.y) < 1.6);
    if (next.length === kept.length) break;
    kept = next;
  }
  return line;
}

/** Forme de la page d'après ses lignes ; `null` si elle est plate, ou sans assez de texte pour le dire. */
export function bendOf(gray: Uint8Array, w: number, h: number): Bend | null {
  const ink = inkOf(gray, w, h);
  const wide = Math.floor(w / STRIPS);
  const profiles = Array.from({ length: STRIPS }, (_, i) => {
    const p = new Float32Array(h);
    for (let y = 0; y < h; y++) for (let x = i * wide; x < (i + 1) * wide; x++) p[y] = p[y]! + ink[y * w + x]!;
    return p;
  });
  const half = Math.round(w * 0.05);
  const step = Math.round(half * 0.8);
  /** Décalage des lignes entre deux bandes voisines, selon la hauteur. */
  const between = (p: Float32Array, q: Float32Array) => {
    const points: { y: number; d: number; k: number }[] = [];
    for (let y = half + REACH; y < h - half - REACH; y += step) {
      const score = (d: number) => {
        let [sp, sq, pp, qq, pq] = [0, 0, 0, 0, 0];
        for (let j = -half; j <= half; j++) {
          const [s, t] = [p[y + j]!, q[y + j + d]!];
          sp += s;
          sq += t;
          pp += s * s;
          qq += t * t;
          pq += s * t;
        }
        const n = 2 * half + 1;
        const [vp, vq] = [pp - (sp * sp) / n, qq - (sq * sq) / n];
        return vp > 1e4 && vq > 1e4 ? (pq - (sp * sq) / n) / Math.sqrt(vp * vq) : 0;
      };
      let best = 0;
      for (let d = 1; d <= REACH; d++) for (const s of [d, -d]) if (score(s) > score(best) + 0.02) best = s;
      const top = score(best);
      if (top < 0.55 || Math.abs(best) === REACH) continue;
      const [l, r] = [score(best - 1), score(best + 1)];
      const bow = l - 2 * top + r;
      points.push({ y, d: best + (bow < 0 ? (0.5 * (l - r)) / bow : 0), k: top });
    }
    return fit(points, h);
  };
  const mid = STRIPS >> 1;
  const a = new Array<number>(STRIPS).fill(0);
  const b = new Array<number>(STRIPS).fill(1);
  let proof = 0;
  const walk = (from: number, step: 1 | -1) => {
    const links: Link[] = [];
    for (let i = from; i + step >= 0 && i + step < STRIPS; i += step)
      links.push(between(profiles[i]!, profiles[i + step]!));
    proof += links.reduce((s, l) => s + l.k, 0);
    for (const [n, { u, v }] of smooth(links).entries()) {
      const at = from + n * step;
      a[at + step] = a[at]! * (1 + v) + u;
      b[at + step] = b[at]! * (1 + v);
    }
  };
  walk(mid, 1);
  walk(mid, -1);
  if (proof < ENOUGH) return null;
  const most = Math.max(...a.map((s, i) => Math.max(Math.abs(s), Math.abs(s + (b[i]! - 1) * h))));
  const bend = { w, h, a, b };
  return most > 0.01 * h && tidier(ink, bend) ? bend : null;
}

/** Une ligne remise à plat tient en quelques points de haut : la page doit y gagner au moins cela. */
const TIDIER = 1.5;

/**
 * Les lignes sont-elles mieux rangées une fois la page remise à plat ? Des colonnes serrées de chiffres faisaient croire à une
 * feuille courbe : la « mise à plat » d'une page droite décalait ses montants d'une demi-ligne.
 */
function tidier(ink: Float32Array, { w, h, a, b }: Bend): boolean {
  const [asIs, flat] = [new Float64Array(h), new Float64Array(3 * h)];
  for (let x = 0; x < w; x++) {
    const s = stripAt((x + 0.5) / w);
    const [from, per] = [mix(a, s), mix(b, s)];
    for (let y = 0; y < h; y++) {
      const v = ink[y * w + x]!;
      if (!v) continue;
      asIs[y]! += v;
      const to = Math.round((y - from) / per) + h;
      if (to >= 0 && to < flat.length) flat[to]! += v;
    }
  }
  const sharp = (rows: Float64Array) => rows.reduce((n, v, i) => n + (v - (rows[i - 1] ?? 0)) ** 2, 0);
  return sharp(flat) > TIDIER * sharp(asIs);
}

/** Rang de bande, à virgule, d'une abscisse en part de la largeur. */
const stripAt = (x: number) => Math.min(STRIPS - 1, Math.max(0, x * STRIPS - 0.5));
const mix = (v: number[], s: number) => {
  const i = Math.min(STRIPS - 2, Math.floor(s));
  return v[i]! + (v[i + 1]! - v[i]!) * (s - i);
};

/** Hauteur, dans la photo, du point (x, y) de la page à plat ; tout en parts de la page. Règle pure. */
export const bent = (m: Bend, x: number, y: number) => {
  const s = stripAt(x);
  return (mix(m.a, s) + mix(m.b, s) * y * m.h) / m.h;
};

/** Image remise à plat, en gris, de même taille. */
export function flattened(gray: Uint8Array, w: number, h: number, m: Bend): Uint8Array {
  const out = new Uint8Array(w * h).fill(255);
  for (let x = 0; x < w; x++) {
    const s = stripAt((x + 0.5) / w);
    const [a, b] = [(mix(m.a, s) / m.h) * h, mix(m.b, s)];
    for (let y = 0; y < h; y++) {
      const at = a + b * y;
      const i = Math.floor(at);
      if (i < 0 || i + 1 >= h) continue;
      const k = at - i;
      out[y * w + x] = Math.round(gray[i * w + x]! * (1 - k) + gray[(i + 1) * w + x]! * k);
    }
  }
  return out;
}

/** Image de travail remise à plat dans `out` (rien d'écrit sans lui), et la forme trouvée ; `null` si la page est déjà plate. */
export async function flattenFile(path: string, out: string | null): Promise<Bend | null> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const png = await readFile(path);
  const img = await loadImageSafe(png);
  const grayOf = (w: number, h: number) => {
    const g = createCanvas(w, h).getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, w, h);
    const { data } = g.getImageData(0, 0, w, h);
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++)
      gray[i] = (data[i * 4]! * 77 + data[i * 4 + 1]! * 150 + data[i * 4 + 2]! * 29) >> 8;
    return gray;
  };
  const { width, height } = img;
  // Un mot ou un logo isolé ne dit rien de la forme d'une page.
  if (width < 600 || height < 400) return null;
  const small = Math.round((height * STUDY_WIDTH) / width);
  const bend = bendOf(grayOf(STUDY_WIDTH, small), STUDY_WIDTH, small);
  if (!bend || !out) return bend;
  const flat = flattened(grayOf(width, height), width, height, bend);
  const c = createCanvas(width, height);
  const g = c.getContext("2d");
  const px = g.createImageData(width, height);
  for (let i = 0; i < flat.length; i++) {
    px.data[i * 4] = px.data[i * 4 + 1] = px.data[i * 4 + 2] = flat[i]!;
    px.data[i * 4 + 3] = 255;
  }
  g.putImageData(px, 0, 0);
  const dpi = dpiOf(png);
  const done = await c.encode("png");
  await writeFile(out, dpi ? withDpi(done, dpi) : done);
  return bend;
}
