/**
 * Page rendue en image par Poppler sans passer par son PNG : il est compressé au maximum, 16 s pour une page scannée contre
 * 0,2 s pour le rendu lui-même. Serveur seulement.
 */
import { paperLevel } from "./ocr-variants";
import type { Canvas, Image } from "@napi-rs/canvas";
import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, deflate } from "node:zlib";
import { PDFRawStream, type PDFDocument, type PDFRef } from "pdf-lib";
import { compteur, parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { runEngine } from "./exec";

const pack = promisify(deflate);

export interface Raster {
  width: number;
  height: number;
  /** Octets par point : 1 en gris, 3 en couleurs. */
  per: 1 | 3;
  data: Uint8Array;
}
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Image PGM ou PPM (8 bits) écrite par Poppler ; null si ce n'en est pas une entière. Règle pure. */
export function readPnm(b: Uint8Array): Raster | null {
  const head = /^P([56])\s+(\d+)\s+(\d+)\s+255\s/.exec(Buffer.from(b.subarray(0, 64)).toString("latin1"));
  if (!head) return null;
  const [width, height] = [Number(head[2]), Number(head[3])];
  const per = head[1] === "5" ? 1 : 3;
  const start = head[0].length;
  const size = width * height * per;
  return size && b.length >= start + size ? { width, height, per, data: b.subarray(start, start + size) } : null;
}

/** Points d'une image, en RVBA opaque pour un canevas. Règle pure. */
export function rasterRgba({ width, height, per, data }: Raster): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, o = 0; o < rgba.length; i += per, o += 4) {
    rgba[o] = data[i]!;
    rgba[o + 1] = data[per === 1 ? i : i + 1]!;
    rgba[o + 2] = data[per === 1 ? i : i + 2]!;
    rgba[o + 3] = 255;
  }
  return rgba;
}

/** Points rendus en une fois : un fichier de 1 Ko peut annoncer vingt pages de cinq mètres, 5 Go à rendre puis à lire (C13-118). */
export const RASTER_MAX_BYTES = 450 * 1024 * 1024;

/**
 * Les pages de `runs` dont l'image tient dans `room`, par suites. Une page de trop est laissée de côté : l'appelant la voit
 * manquer, comme une page que Poppler n'a pas su rendre.
 */
export async function fittingRuns(
  dir: string,
  pdf: string,
  runs: readonly [number, number][],
  dpi: number,
  per: 1 | 3,
  box: "MediaBox" | "CropBox" = "MediaBox",
  room = RASTER_MAX_BYTES,
): Promise<[number, number][]> {
  const out: [number, number][] = [];
  let left = room;
  for (const [from, to] of runs) {
    const args = ["-box", "-f", String(from), "-l", String(to), pdf];
    const r = await runEngine("pdfinfo", args, { cwd: dir });
    const weight = new Map<number, number>();
    for (const line of r.stdout.toString("utf8").split("\n")) {
      const [word, n, name, ...sides] = line.trim().split(/\s+/);
      if (word !== "Page" || name !== `${box}:`) continue;
      const [x0, y0, x1, y1] = sides.map(Number) as [number, number, number, number];
      weight.set(Number(n), Math.abs((x1 - x0) * (y1 - y0)) * (dpi / 72) ** 2 * per);
    }
    let last: [number, number] | null = null;
    for (let n = from; n <= to; n++) {
      const bytes = weight.get(n) ?? 0;
      if (!(bytes <= left)) {
        last = null;
        continue;
      }
      left -= bytes;
      if (last) last[1] = n;
      else out.push((last = [n, n]));
    }
  }
  return out;
}

/** Image écrite par Poppler, lue puis effacée ; null au-delà de `room` octets. */
export async function takePnm(path: string, room = RASTER_MAX_BYTES): Promise<Uint8Array | null> {
  const size = await stat(path).then(
    (s) => s.size,
    () => Infinity,
  );
  const bytes = size <= room + 64 ? await readFile(path) : null;
  await rm(path, { force: true });
  return bytes;
}

/** Page `page` d'un PDF rendue à `dpi` points par pouce ; null si elle n'a pas pu l'être. */
export async function renderPage(
  dir: string,
  pdf: string,
  page: number,
  dpi: number,
  gray: boolean,
): Promise<Raster | null> {
  const prefix = join(dir, `page-${randomBytes(6).toString("hex")}`);
  if (!(await fittingRuns(dir, pdf, [[page, page]], dpi, gray ? 1 : 3)).length) return null;
  const n = String(page);
  const args = ["-q", "-r", String(dpi), ...(gray ? ["-gray"] : []), "-f", n, "-l", n, "-singlefile", pdf, prefix];
  const file = `${prefix}.${gray ? "pgm" : "ppm"}`;
  const r = await runEngine("pdftoppm", args, { cwd: dir });
  const bytes = await takePnm(file);
  return r.code === 0 && bytes ? readPnm(bytes) : null;
}

/** Plusieurs pages d'un coup, par suites (`runs`) : un seul lancement de Poppler pour chacune. Une page trop grande manque. */
export async function renderPages(
  dir: string,
  pdf: string,
  runs: [number, number][],
  dpi: number,
  gray = false,
  extra: string[] = [],
): Promise<Map<number, Raster>> {
  const found = new Map<number, Raster>();
  let room = RASTER_MAX_BYTES;
  for (const [from, to] of await fittingRuns(dir, pdf, runs, dpi, gray ? 1 : 3)) {
    const name = `suite-${randomBytes(6).toString("hex")}`;
    const args = ["-q", "-r", String(dpi), ...(gray ? ["-gray"] : []), ...extra, "-f", String(from), "-l", String(to)];
    await runEngine("pdftoppm", [...args, pdf, join(dir, name)], { cwd: dir });
    for (const f of await readdir(dir)) {
      const n = f.startsWith(`${name}-`) ? Number(/-(\d+)\.p[gp]m$/.exec(f)?.[1]) : 0;
      if (!n) continue;
      const bytes = await takePnm(join(dir, f), room);
      const image = bytes && readPnm(bytes);
      if (!image) continue;
      room -= bytes.length;
      found.set(n, image);
    }
  }
  return found;
}

/** Poussières admises sur une page blanche rendue à 72 points par pouce : bien moins que le plus petit mot. */
const SPECKS = 8;

/** Résolution de deux pages comparées : une coche de quelques points y garde assez de points pour se voir. */
export const COMPARE_DPI = 72;
/** Pour deux scans, sans texte à comparer : un seul chiffre changé, même écrit en 6 points, y laisse des points nets. */
export const SCAN_COMPARE_DPI = 200;
/** Pour une image sous un vrai texte : assez fin pour un chiffre, et un texte posé un demi-point plus loin n'y change rien. */
export const PICTURE_COMPARE_DPI = 144;
/** Écart d'un point qui se remarque à l'œil, et celui d'un fond à peine teinté. */
const [PLAIN, PALE] = [70, 20];
/** Points nets à partir desquels une page a changé ; part de la page pour un changement pâle. */
const [FEW, WASHED] = [3, 0.005];

/** Changement d'aspect entre deux pages : `where` le situe, vide s'il occupe une grande partie de la page. */
export interface PageChange {
  changed: boolean;
  where: string;
}

/**
 * Deux pages se voient-elles différentes ? Un point compte s'il s'écarte aussi de tous ses voisins dans l'autre image : le
 * même texte posé un demi-point plus loin ne change rien, une petite coche ajoutée se voit. null si une page manque.
 */
export const pageChange = (a: Raster | undefined, b: Raster | undefined) => parMorceaux(pageChanged(a, b));

function* pageChanged(a: Raster | undefined, b: Raster | undefined): Morceaux<PageChange | null> {
  if (!a || !b) return null;
  if (a.width !== b.width || a.height !== b.height || a.per !== b.per) return { changed: true, where: "" };
  const { width: w, height: h, per } = a;
  const tired = compteur();
  let [plain, pale] = [0, 0];
  const box = { x0: w, y0: h, x1: 0, y1: 0 };
  /** Écart de `v` avec les neuf points de `q` autour de lui, 0 s'il se trouve entre eux. */
  const apart = (v: number, q: Raster, x: number, y: number, c: number) => {
    let [low, high] = [255, 0];
    for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++)
      for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
        const z = q.data[(ny * w + nx) * per + c]!;
        if (z < low) low = z;
        if (z > high) high = z;
      }
    return Math.max(low - v, v - high);
  };
  for (let y = 0, i = 0; y < h; y++) {
    if (tired(w * per)) yield;
    for (let x = 0; x < w; x++, i += per) {
      let most = 0;
      for (let c = 0; c < per; c++) {
        const [p, q] = [a.data[i + c]!, b.data[i + c]!];
        if (Math.abs(p - q) > PALE) most = Math.max(most, apart(p, b, x, y, c), apart(q, a, x, y, c));
      }
      if (most > PALE) pale++;
      if (most <= PLAIN) continue;
      plain++;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
  }
  if (plain < FEW) return { changed: pale > WASHED * w * h, where: "" };
  if (box.x1 - box.x0 > w / 2 || box.y1 - box.y0 > h / 2) return { changed: true, where: "" };
  const third = (from: number, to: number, size: number) => Math.min(2, Math.floor(((from + to) * 1.5) / size));
  const row = ["en haut", "au milieu", "en bas"][third(box.y0, box.y1, h)]!;
  const side = ["à gauche", "", "à droite"][third(box.x0, box.x1, w)]!;
  return { changed: true, where: [row, side].filter(Boolean).join(" ") };
}

/** Fond moyen d'une zone (en points du PDF, depuis le haut) d'une page rendue en gris : 0 noir, 255 blanc ou hors de la page. */
export function shadeOf(page: Raster, scale: number, b: { x0: number; y0: number; x1: number; y1: number }): number {
  let [sum, count] = [0, 0];
  for (let y = Math.max(0, Math.floor(b.y0 * scale)); y < Math.min(page.height, Math.ceil(b.y1 * scale)); y++)
    for (let x = Math.max(0, Math.floor(b.x0 * scale)); x < Math.min(page.width, Math.ceil(b.x1 * scale)); x++) {
      sum += page.data[(y * page.width + x) * page.per]!;
      count++;
    }
  return count ? sum / count : 255;
}

/** Quelque chose est-il déjà dessiné dans cette zone (en points du PDF, depuis le haut) ? Un fond uni ne compte pas. */
export function hasInk(page: Raster, scale: number, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  let [low, high] = [255, 0];
  for (let y = Math.max(0, Math.floor(b.y0 * scale)); y < Math.min(page.height, Math.ceil(b.y1 * scale)); y++)
    for (let x = Math.max(0, Math.floor(b.x0 * scale)); x < Math.min(page.width, Math.ceil(b.x1 * scale)); x++) {
      const v = page.data[(y * page.width + x) * page.per]!;
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
  return high - low > 60;
}

/** Points d'une même tache du bord, au moins : un mot écrit dans la marge en compte bien davantage qu'un grain. */
const MARGIN_INK = 12;

/**
 * Quelque chose est-il écrit dans la marge, hors du cadre `[side, edge]` ? Une tache qui touche le bord de la page vient du
 * scanner, une tache ronde et pleine est un trou de classeur, une longue ligne est le bord de la feuille : aucune ne compte.
 */
function writtenMargin({ width, height, per, data }: Raster, side: number, edge: number, ink: number): boolean {
  const seen = new Uint8Array(width * height);
  const level = (i: number) =>
    per === 3 ? Math.min(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!) : data[i * per]!;
  const within = (x: number, y: number) => x >= side && x < width - side && y >= edge && y < height - edge;
  const stack: number[] = [];
  let written = 0;
  const reach = (x: number, y: number) => {
    const i = y * width + x;
    if (seen[i] || level(i) >= ink) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (within(x, y)) {
        x = width - side - 1;
        continue;
      }
      reach(x, y);
      if (!stack.length) continue;
      let [x0, x1, y0, y1, n] = [x, x, y, y, 0];
      while (stack.length) {
        const i = stack.pop()!;
        const [px, py] = [i % width, Math.floor(i / width)];
        n++;
        [x0, x1, y0, y1] = [Math.min(x0, px), Math.max(x1, px), Math.min(y0, py), Math.max(y1, py)];
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++)
            if (px + dx >= 0 && px + dx < width && py + dy >= 0 && py + dy < height) reach(px + dx, py + dy);
      }
      const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
      const scanner = !x0 || !y0 || x1 === width - 1 || y1 === height - 1;
      const hole = Math.min(w, h) > 8 && Math.max(w, h) < 1.4 * Math.min(w, h) && n > 0.6 * w * h;
      if (n < 3 || scanner || hole || Math.max(w, h) > 0.15 * height) continue;
      written += n;
      if (written >= MARGIN_INK) return true;
    }
  return false;
}

/**
 * Page scannée sans rien d'écrit ? Le bord noir du scanner et les trous de classeur sont hors du cadre regardé, et reconnus dans
 * la marge ; le verso qui transparaît reste trop pâle pour compter. Au moindre doute, la page est dite écrite. Règle pure.
 */
export function isBlankScan(page: Raster): boolean {
  const { width, height, per, data } = page;
  const [side, edge] = [Math.ceil(width * 0.06), Math.ceil(height * 0.025)];
  const [w, h] = [width - 2 * side, height - 2 * edge];
  if (w < 1 || h < 1) return false;
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = ((y + edge) * width + x + side) * per;
      inside[y * w + x] = per === 3 ? Math.min(data[at]!, data[at + 1]!, data[at + 2]!) : data[at]!;
    }
  const { paper, ink } = paperLevel(inside, w);
  let dark = 0;
  for (const v of inside) if (v < ink) dark++;
  return paper > 150 && dark <= SPECKS && !writtenMargin(page, side, edge, ink);
}

/** Points d'une image décodée (quatre octets chacun). */
export async function pixelsOf(img: Image | Canvas): Promise<Uint8ClampedArray> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const g = createCanvas(img.width, img.height).getContext("2d");
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, img.width, img.height).data;
}

/** Transparence d'une image, un octet par point ; null si tout est opaque. Règle pure. */
export function alphaOf(rgba: Uint8ClampedArray): Uint8Array | null {
  let seen = false;
  const alpha = new Uint8Array(rgba.length / 4);
  for (let i = 3, o = 0; i < rgba.length; i += 4, o++) {
    alpha[o] = rgba[i]!;
    seen ||= rgba[i] !== 255;
  }
  return seen ? alpha : null;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** Image de travail en PNG, à peine compressée : elle ne sort pas du serveur. La résolution compte pour la lecture OCR. */
export async function writeWorkPng(path: string, { width, height, per, data }: Raster, dpi: number): Promise<void> {
  const row = width * per;
  const lines = Buffer.alloc((row + 1) * height); // premier octet de chaque ligne à 0 : aucun filtre
  for (let y = 0; y < height; y++) lines.set(data.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, per === 1 ? 0 : 2], 8);
  const body = await pack(lines, { level: 1 });
  const png = Buffer.concat([PNG_HEAD, chunk("IHDR", head), chunk("IDAT", body), chunk("IEND", new Uint8Array())]);
  await writeFile(path, withDpi(png, dpi));
}

/** Résolution inscrite dans un PNG (celui du canevas n'en porte pas), pour qu'il s'imprime à sa taille. Règle pure. */
export function withDpi(png: Uint8Array, dpi: number): Buffer {
  const perMeter = Math.round(dpi / 0.0254);
  const size = Buffer.alloc(9);
  size.writeUInt32BE(perMeter, 0);
  size.writeUInt32BE(perMeter, 4);
  size[8] = 1;
  const afterHead = PNG_HEAD.length + 25;
  return Buffer.concat([png.subarray(0, afterHead), chunk("pHYs", size), png.subarray(afterHead)]);
}

/** Pixels opaques → trois octets par point, ou un seul si l'image est en noir et gris (fichier plus léger). Règle pure. */
export function packPixels(rgba: Uint8ClampedArray): { gray: boolean; data: Uint8Array } {
  let gray = true;
  for (let i = 0; gray && i < rgba.length; i += 4) gray = rgba[i] === rgba[i + 1] && rgba[i] === rgba[i + 2];
  const per = gray ? 1 : 3;
  const data = new Uint8Array((rgba.length / 4) * per);
  for (let i = 0, o = 0; i < rgba.length; i += 4, o += per) {
    data[o] = rgba[i]!;
    if (gray) continue;
    data[o + 1] = rgba[i + 1]!;
    data[o + 2] = rgba[i + 2]!;
  }
  return { gray, data };
}

/** Range l'image dans le document, sans perte, avec sa transparence (`SMask`) si elle en a une. */
export async function embedPixels(
  doc: PDFDocument,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<PDFRef> {
  const { gray, data } = packPixels(rgba);
  const store = async (bytes: Uint8Array, space: string, more = {}) => {
    const dict = doc.context.obj({
      Type: "XObject",
      Subtype: "Image",
      Width: width,
      Height: height,
      BitsPerComponent: 8,
      ColorSpace: space,
      Filter: "FlateDecode",
      ...more,
    });
    return doc.context.register(PDFRawStream.of(dict, await pack(bytes)));
  };
  const alpha = alphaOf(rgba);
  const mask = alpha ? { SMask: await store(alpha, "DeviceGray") } : {};
  return store(data, gray ? "DeviceGray" : "DeviceRGB", mask);
}
