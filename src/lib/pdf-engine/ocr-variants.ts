/**
 * AltairPDF : une image relue autrement, pour les mots qu'une seule lecture OCR manque (second contre-audit du
 * chantier 20) : écriture pâle, tampon penché, image couchée sur une page droite. Serveur seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { loadImageSafe } from "@/lib/images/safe-image";
import { PdfEngineError } from "./exec";

type Box = { x0: number; y0: number; x1: number; y1: number };
interface Size {
  w: number;
  h: number;
}

/** Côté le plus long d'une image relue : assez pour un texte de 8 points sur une page A4, deux fois plus rapide. */
const MAX_SIDE = 2400;
/** Écart avec le papier à partir duquel un point est de l'encre : une écriture pâle ressort. */
const PALE = 30;
/** Un papier granuleux demande un écart plus grand, sinon chaque grain passe pour de l'encre et la lecture n'en finit pas. */
const GRAIN = 5;
/** Écart habituel entre deux points voisins à partir duquel le papier est dit granuleux (0 ou 1 sur un scan net). */
const GRAINY = 3;
/** Inclinaisons essayées, en degrés ; Tesseract accepte de lui-même une dizaine de degrés autour de chacune. */
export const TILTS = [90, 270, 20, -20] as const;

/** Taille d'une image tournée de `deg` degrés, sans rien couper. Règle pure. */
export function turnedSize({ w, h }: Size, deg: number): Size {
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  return { w: Math.ceil(w * c + h * s), h: Math.ceil(w * s + h * c) };
}

/** Cadre lu (en pixels) dans l'image tournée de `deg` degrés → cadre droit, en fractions de l'image. Règle pure. */
export function untilt(b: Box, size: Size, deg: number): Box {
  const t = turnedSize(size, deg);
  const a = (-deg * Math.PI) / 180;
  const at = (x: number, y: number) => {
    const [dx, dy] = [x - t.w / 2, y - t.h / 2];
    return {
      x: (dx * Math.cos(a) - dy * Math.sin(a) + size.w / 2) / size.w,
      y: (dx * Math.sin(a) + dy * Math.cos(a) + size.h / 2) / size.h,
    };
  };
  const corners = [at(b.x0, b.y0), at(b.x1, b.y0), at(b.x0, b.y1), at(b.x1, b.y1)];
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x0: clamp(Math.min(...corners.map((c) => c.x))),
    y0: clamp(Math.min(...corners.map((c) => c.y))),
    x1: clamp(Math.max(...corners.map((c) => c.x))),
    y1: clamp(Math.max(...corners.map((c) => c.y))),
  };
}

/**
 * Gris du papier (dépassé par un point sur dix), et gris sous lequel un point est de l'encre. `grainy` : papier assez
 * granuleux pour gêner la lecture. `levels` : gris des points, ligne par ligne, `width` par ligne. Règle pure.
 */
export function paperLevel(levels: Uint8Array, width: number): { paper: number; ink: number; grainy: boolean } {
  const gray = new Uint32Array(256);
  const steps = new Uint32Array(256);
  for (let i = 0; i < levels.length; i++) {
    gray[levels[i]!]!++;
    if (i % width >= 4) steps[Math.abs(levels[i]! - levels[i - 4]!)]!++;
  }
  const rank = (h: Uint32Array, share: number) => {
    let left = h.reduce((a, b) => a + b, 0) * share;
    return Math.max(
      0,
      h.findIndex((n) => (left -= n) <= 0),
    );
  };
  const paper = rank(gray, 0.9);
  const step = rank(steps, 0.5);
  return { paper, ink: paper - Math.max(PALE, GRAIN * step), grainy: step >= GRAINY };
}

export interface Variant {
  path: string;
  /** Cadre lu dans la variante (pixels) → fractions de l'image de départ. */
  back: (b: Box) => Box;
}

/** Part de pixels foncés en dessous de laquelle il ne reste rien à lire (poussière d'un scan). */
const NOTHING_LEFT = 0.0002;

/**
 * Variantes d'une image, écrites une à une au fil de la lecture : telle quelle, contraste renforcé, puis inclinaisons.
 * `known` : mots déjà lus avec certitude (en fractions de l'image), effacés pour ne chercher que dans ce qui reste ; rien à lire, aucune variante.
 */
export async function* variants(path: string, known: Box[]): AsyncGenerator<Variant> {
  const img = await loadImageSafe(await readFile(path)).catch(() => {
    throw new PdfEngineError("Une image est trop grande pour être lue.");
  });
  const { createCanvas } = await import("@napi-rs/canvas");
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const size = { w: Math.round(img.width * k), h: Math.round(img.height * k) };
  const left = createCanvas(size.w, size.h);
  const l = left.getContext("2d");
  l.fillStyle = "#fff";
  l.fillRect(0, 0, size.w, size.h);
  l.drawImage(img, 0, 0, size.w, size.h);
  const base = path.replace(/\.[a-z]+$/i, "");
  const level = ({ data }: { data: Uint8ClampedArray }) => {
    const v = new Uint8Array(size.w * size.h);
    for (let i = 0; i < v.length; i++) v[i] = Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    return v;
  };
  const { paper, ink, grainy } = paperLevel(level(l.getImageData(0, 0, size.w, size.h)), size.w);
  l.fillStyle = `rgb(${paper},${paper},${paper})`;
  for (const b of known)
    l.fillRect(b.x0 * size.w - 1, b.y0 * size.h - 1, (b.x1 - b.x0) * size.w + 2, (b.y1 - b.y0) * size.h + 2);
  const strong = l.getImageData(0, 0, size.w, size.h);
  const clean = l.getImageData(0, 0, size.w, size.h);
  let dark = 0;
  for (const [i, v] of level(strong).entries()) {
    const at = i * 4;
    strong.data.fill(v < ink ? 0 : 255, at, at + 3);
    if (v < ink) dark++;
    else clean.data.fill(255, at, at + 3);
  }
  if (grainy) l.putImageData(clean, 0, 0);
  if (dark < NOTHING_LEFT * size.w * size.h) return;
  const write = async (name: string, c: typeof left, deg: number): Promise<Variant> => {
    const out = `${base}-${name}.png`;
    await writeFile(out, await c.encode("png"));
    return { path: out, back: (b) => untilt(b, size, deg) };
  };
  yield await write("reste", left, 0);
  const pale = createCanvas(size.w, size.h);
  pale.getContext("2d").putImageData(strong, 0, 0);
  yield await write("contraste", pale, 0);
  for (const deg of TILTS) {
    const t = turnedSize(size, deg);
    const c = createCanvas(t.w, t.h);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, t.w, t.h);
    g.translate(t.w / 2, t.h / 2);
    g.rotate((deg * Math.PI) / 180);
    g.drawImage(left, -size.w / 2, -size.h / 2);
    yield await write(`incline${deg}`, c, deg);
  }
}
