/**
 * Page rendue en image par Poppler sans passer par son PNG : il est compressé au maximum, 16 s pour une page scannée contre
 * 0,2 s pour le rendu lui-même. Serveur seulement.
 */
import { paperLevel } from "./ocr-variants";
import type { Image } from "@napi-rs/canvas";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, deflate } from "node:zlib";
import { PDFRawStream, type PDFDocument, type PDFRef } from "pdf-lib";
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

/** Page `page` d'un PDF rendue à `dpi` points par pouce ; null si elle n'a pas pu l'être. */
export async function renderPage(
  dir: string,
  pdf: string,
  page: number,
  dpi: number,
  gray: boolean,
): Promise<Raster | null> {
  const prefix = join(dir, `page-${randomBytes(6).toString("hex")}`);
  const n = String(page);
  const args = ["-q", "-r", String(dpi), ...(gray ? ["-gray"] : []), "-f", n, "-l", n, "-singlefile", pdf, prefix];
  const file = `${prefix}.${gray ? "pgm" : "ppm"}`;
  const r = await runEngine("pdftoppm", args, { cwd: dir });
  const image = r.code === 0 ? readPnm(await readFile(file).catch(() => new Uint8Array())) : null;
  await rm(file, { force: true });
  return image;
}

/** Plusieurs pages d'un coup, par suites (`runs`) : un seul lancement de Poppler pour chacune. */
export async function renderPages(
  dir: string,
  pdf: string,
  runs: [number, number][],
  dpi: number,
  gray = false,
  extra: string[] = [],
): Promise<Map<number, Raster>> {
  const found = new Map<number, Raster>();
  for (const [from, to] of runs) {
    const name = `suite-${randomBytes(6).toString("hex")}`;
    const args = ["-q", "-r", String(dpi), ...(gray ? ["-gray"] : []), ...extra, "-f", String(from), "-l", String(to)];
    await runEngine("pdftoppm", [...args, pdf, join(dir, name)], { cwd: dir });
    for (const f of await readdir(dir)) {
      const n = f.startsWith(`${name}-`) ? Number(/-(\d+)\.p[gp]m$/.exec(f)?.[1]) : 0;
      if (!n) continue;
      const image = readPnm(await readFile(join(dir, f)));
      if (image) found.set(n, image);
      await rm(join(dir, f), { force: true });
    }
  }
  return found;
}

/** Poussières admises sur une page blanche rendue à 72 points par pouce : bien moins que le plus petit mot. */
const SPECKS = 8;

/** Part des points qui changent nettement entre deux images ; 1 si leur taille diffère, null si l'une manque. Règle pure. */
export function changedShare(a: Raster | undefined, b: Raster | undefined): number | null {
  if (!a || !b) return null;
  if (a.width !== b.width || a.height !== b.height || a.per !== b.per) return 1;
  let changed = 0;
  for (let i = 0; i < a.data.length; i += a.per) {
    let gap = 0;
    for (let c = 0; c < a.per; c++) gap += Math.abs(a.data[i + c]! - b.data[i + c]!);
    if (gap > 20 * a.per) changed++;
  }
  return changed / (a.data.length / a.per);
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

/**
 * Page scannée sans rien d'écrit ? Le bord noir du scanner et les trous de classeur sont hors du cadre regardé ; le verso
 * qui transparaît reste trop pâle pour compter. Au moindre doute, la page est dite écrite. Règle pure.
 */
export function isBlankScan({ width, height, per, data }: Raster): boolean {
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
  return paper > 150 && dark <= SPECKS;
}

/** Points d'une image décodée (quatre octets chacun). */
export async function pixelsOf(img: Image): Promise<Uint8ClampedArray> {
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
