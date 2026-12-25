/**
 * AltairPDF : une image relue autrement, pour les mots qu'une seule lecture OCR manque (second contre-audit du
 * chantier 20) : écriture pâle, tampon penché, image couchée sur une page droite. Serveur seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { loadImageSafe } from "@/lib/images/safe-image";
import { PdfEngineError } from "./exec";
import { extent, findBlobs, tiltsOf } from "./ocr-blobs";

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
/** Page couchée : relue en entier dans les deux sens. Les autres inclinaisons sont mesurées tache par tache. */
export const TURNS = [90, 270] as const;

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
  return around(corners);
}

/** Plus petit cadre droit autour de ces points, borné à l'image. */
function around(corners: { x: number; y: number }[]): Box {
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

/** Morceau de page redressé : centre et taille dans l'image, tour appliqué (degrés, sens horaire). */
export interface Cell {
  cx: number;
  cy: number;
  w: number;
  h: number;
  turn: number;
}
type Placed = { cell: Cell; y: number }[];
/** Côté de l'image réduite où les taches sont cherchées. */
const BLOB_SIDE = 800;
const MAX_CELLS = 40;
const CELL_GAP = 40;
const SHEET_HEIGHT = 5000;

/** Taches écrites de travers ou à l'envers, chacune à redresser. Ce qui est droit est déjà lu par les autres variantes. */
function tiltedCells({ data }: { data: Uint8ClampedArray }, size: Size): Cell[] {
  const k = Math.max(1, Math.max(size.w, size.h) / BLOB_SIDE);
  const [w, h] = [Math.ceil(size.w / k), Math.ceil(size.h / k)];
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < size.h; y++)
    for (let x = 0; x < size.w; x++)
      if (!data[(y * size.w + x) * 4]) ink[Math.floor(y / k) * w + Math.floor(x / k)] = 1;
  const cells: Cell[] = [];
  // Deux écarts : les lettres serrées d'une petite écriture, puis celles, espacées, d'un gros tampon.
  for (const gap of [2, 6])
    for (const blob of findBlobs({ w, h, ink }, gap, 14))
      for (const deg of tiltsOf(blob)) {
        const e = extent(blob, deg);
        const cell = { cx: e.cx * k, cy: e.cy * k, w: Math.ceil(e.w * k) + 24, h: Math.ceil(e.h * k) + 24 };
        const known = cells.some(
          (c) =>
            Math.abs(c.cx - cell.cx) < 6 &&
            Math.abs(c.cy - cell.cy) < 6 &&
            Math.abs(c.w - cell.w) < 12 &&
            c.turn === -deg,
        );
        if (known) continue;
        if (Math.abs(deg) >= 3) cells.push({ ...cell, turn: -deg });
        cells.push({ ...cell, turn: 180 - deg });
      }
  return cells.slice(0, MAX_CELLS);
}

/** Morceaux empilés sur une ou plusieurs planches, pour les lire en un seul lancement. Règle pure. */
export function sheetsOf(cells: Cell[]): { width: number; height: number; placed: Placed }[] {
  const sheets: { width: number; height: number; placed: Placed }[] = [];
  for (const cell of cells) {
    let sheet = sheets.at(-1);
    if (!sheet || sheet.height + cell.h > SHEET_HEIGHT)
      sheets.push((sheet = { width: 0, height: CELL_GAP, placed: [] }));
    sheet.placed.push({ cell, y: sheet.height });
    sheet.width = Math.max(sheet.width, cell.w);
    sheet.height += cell.h + CELL_GAP;
  }
  return sheets;
}

/** Cadre lu sur une planche → cadre droit dans l'image de départ, en fractions. Règle pure. */
export function fromSheet(b: Box, placed: Placed, size: Size): Box {
  const middle = (b.y0 + b.y1) / 2;
  const at = placed.findLast((p) => middle >= p.y - CELL_GAP / 2) ?? placed[0]!;
  const { cell } = at;
  const a = (-cell.turn * Math.PI) / 180;
  const corners = [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x0, b.y1],
    [b.x1, b.y1],
  ].map(([x, y]) => {
    const [dx, dy] = [x! - cell.w / 2, y! - at.y - cell.h / 2];
    return {
      x: (dx * Math.cos(a) - dy * Math.sin(a) + cell.cx) / size.w,
      y: (dx * Math.sin(a) + dy * Math.cos(a) + cell.cy) / size.h,
    };
  });
  return around(corners);
}

/** Part de pixels foncés en dessous de laquelle il ne reste rien à lire (poussière d'un scan). */
const NOTHING_LEFT = 0.0002;

/**
 * Variantes d'une image, écrites une à une au fil de la lecture : telle quelle, contraste renforcé, taches écrites de travers redressées, puis page couchée.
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
  const cells = tiltedCells(strong, size);
  for (const [i, sheet] of sheetsOf(cells).entries()) {
    const { width, height } = sheet;
    const c = createCanvas(width, height);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, height);
    for (const { cell, y } of sheet.placed) {
      g.save();
      g.beginPath();
      g.rect(0, y, cell.w, cell.h);
      g.clip();
      g.translate(cell.w / 2, y + cell.h / 2);
      g.rotate((cell.turn * Math.PI) / 180);
      g.drawImage(pale, -cell.cx, -cell.cy);
      g.restore();
    }
    const out = `${base}-taches${i}.png`;
    await writeFile(out, await c.encode("png"));
    yield { path: out, back: (b) => fromSheet(b, sheet.placed, size) };
  }
  for (const deg of TURNS) {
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
