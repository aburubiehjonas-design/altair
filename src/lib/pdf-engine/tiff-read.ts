/**
 * Lecture directe des TIFF que le lecteur de Tesseract refuse ou rend noirs : fond transparent, 16 bits, image rangée en
 * carreaux ou couleur par couleur, noir et blanc inversés. Compressions sans perte seulement (aucune, LZW, Deflate,
 * PackBits) : une télécopie ou un JPEG rangé dans un TIFF reste à Tesseract. Règles pures, travail par morceaux.
 */
import { promisify } from "node:util";
import { inflate } from "node:zlib";
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { tiffDirs } from "./tiff-header";

const unzip = promisify(inflate);

const TAG = {
  subfile: 254,
  width: 256,
  height: 257,
  bits: 258,
  compression: 259,
  photometric: 262,
  fillOrder: 266,
  stripOffsets: 273,
  orientation: 274,
  samples: 277,
  rows: 278,
  stripBytes: 279,
  planar: 284,
  predictor: 317,
  palette: 320,
  tileWidth: 322,
  tileHeight: 323,
  tileOffsets: 324,
  tileBytes: 325,
  extra: 338,
  format: 339,
} as const;
/** Façons d'écrire les couleurs lues ici : 0 blanc à zéro, 1 noir à zéro, 2 RVB, 3 palette, 5 CMJN. Valeur : nombre de couches. */
const LAYERS: Record<number, number> = { 0: 1, 1: 1, 2: 3, 3: 1, 5: 4 };
const DEFLATE = [8, 32946];
/**
 * Poids d'un morceau décompressé, toutes couches comprises, au plus : il est tenu en mémoire dans ALTAIR. Au-delà, le fichier
 * va au lecteur de Tesseract, dans son programme limité.
 */
const CHUNK_MAX_BYTES = 100 * 1024 * 1024;
/** Points d'une page lue ici, au plus : une feuille A4 à 600 points par pouce en compte 35 millions. */
const PAGE_MAX_PIXELS = 40_000_000;

export interface TiffPage {
  width: number;
  height: number;
  orientation: number;
  bits: number;
  samples: number;
  compression: number;
  photometric: number;
  /** 0 aucune, 1 déjà multipliée, 2 à part. */
  alpha: number;
  predictor: boolean;
  /** Bits de chaque octet rangés à l'envers. */
  mirrored: boolean;
  /** Une couche après l'autre au lieu de points entiers. */
  planar: boolean;
  palette: number[] | null;
  chunk: { w: number; h: number };
  offsets: number[];
  sizes: number[];
  little: boolean;
}

type Tags = ReturnType<typeof tiffDirs>[number]["tags"];

/** Réglages que ce lecteur connaît ? Moins d'un octet par couche : seulement une couche par point, sans transparence. */
function knownCoding(tags: Tags, bits: number, samples: number, compression: number, predictor: number): boolean {
  if ((tags.get(TAG.bits) ?? [1]).some((x) => x !== bits) || ![1, 2, 4, 8, 16].includes(bits)) return false;
  if (bits < 8 && (samples > 1 || predictor === 2)) return false;
  if (![1, 5, 32773, ...DEFLATE].includes(compression) || ![1, 2].includes(predictor)) return false;
  return !(tags.get(TAG.format) ?? [1]).some((x) => x !== 1 && x !== 4);
}

/** Une page, ou `null` si elle sort de ce que ce lecteur connaît. */
function tiffPage(tags: Tags, b: Uint8Array): TiffPage | null {
  const one = (tag: number, or: number) => tags.get(tag)?.[0] ?? or;
  const [width, height] = [one(TAG.width, 0), one(TAG.height, 0)];
  const samples = one(TAG.samples, 1);
  const bits = (tags.get(TAG.bits) ?? [1])[0]!;
  const photometric = one(TAG.photometric, -1);
  const compression = one(TAG.compression, 1);
  const predictor = one(TAG.predictor, 1);
  const layers = LAYERS[photometric];
  const tiled = tags.has(TAG.tileOffsets);
  const offsets = tags.get(tiled ? TAG.tileOffsets : TAG.stripOffsets);
  const sizes = tags.get(tiled ? TAG.tileBytes : TAG.stripBytes);
  const palette = photometric === 3 ? tags.get(TAG.palette) : null;
  if (!width || !height || !offsets || !sizes || !layers || samples < layers || samples > 8) return null;
  if (!knownCoding(tags, bits, samples, compression, predictor)) return null;
  if (palette === undefined || (palette && (bits > 8 || palette.length < 3 << bits))) return null;
  const planar = one(TAG.planar, 1) === 2 && samples > 1;
  const chunk = tiled
    ? { w: one(TAG.tileWidth, 0), h: one(TAG.tileHeight, 0) }
    : { w: width, h: Math.min(height, one(TAG.rows, height) || height) };
  if (!chunk.w || !chunk.h || chunk.w > width + 4096 || chunk.h > height + 4096) return null;
  if (width * height > PAGE_MAX_PIXELS) return null;
  if (Math.ceil((chunk.w * samples * bits) / 8) * chunk.h > CHUNK_MAX_BYTES) return null;
  const wanted = Math.ceil(width / chunk.w) * Math.ceil(height / chunk.h) * (planar ? samples : 1);
  if (offsets.length < wanted || sizes.length < wanted) return null;
  // Des morceaux qui se recouvrent feraient relire le même fichier sans fin.
  if (sizes.slice(0, wanted).reduce((a, x) => a + x, 0) > b.length) return null;
  return {
    width,
    height,
    orientation: one(TAG.orientation, 1),
    bits,
    samples,
    compression,
    photometric,
    // Quatrième couche sans explication, dans une image en couleurs : la transparence, comme la lisent les autres logiciels.
    alpha: samples > layers ? one(TAG.extra, photometric === 2 ? 2 : 0) : 0,
    predictor: predictor === 2,
    mirrored: one(TAG.fillOrder, 1) === 2,
    planar,
    palette,
    chunk,
    offsets,
    sizes,
    little: b[0] === 0x49,
  };
}

/** Pages à lire, ou `null` si l'une d'elles sort de ce que ce lecteur connaît. Les vignettes sont laissées de côté. */
export function tiffPlan(b: Uint8Array): TiffPage[] | null {
  const pages: TiffPage[] = [];
  const dirs = tiffDirs(b);
  const full = dirs.filter((d) => !((d.tags.get(TAG.subfile)?.[0] ?? 0) & 1));
  for (const { tags } of full.length ? full : dirs) {
    const page = tiffPage(tags, b);
    if (!page) return null;
    pages.push(page);
  }
  return pages.length ? pages : null;
}

const MIRROR = Uint8Array.from({ length: 256 }, (_, x) => {
  let r = 0;
  for (let k = 0; k < 8; k++) if (x & (1 << k)) r |= 128 >> k;
  return r;
});

/** LZW tel que l'écrit TIFF : codes de 9 à 12 bits, poids fort en premier. */
function* lzw(src: Uint8Array, size: number, tired: (n: number) => boolean): Morceaux<Uint8Array> {
  const out = new Uint8Array(size);
  /** Chaque code reprend un bout déjà écrit : où il commence et sa longueur. */
  const from = new Uint32Array(4096);
  const long = new Uint32Array(4096);
  let [at, next, width, held, bits, last] = [0, 258, 9, 0, 0, -1];
  for (let i = 0; i < src.length && at < size;) {
    while (bits < width && i < src.length) {
      held = ((held << 8) | src[i++]!) & 0xffffff;
      bits += 8;
    }
    if (bits < width) break;
    const code = (held >> (bits - width)) & ((1 << width) - 1);
    bits -= width;
    if (code === 257) break;
    if (code === 256) {
      [next, width, last] = [258, 9, -1];
      continue;
    }
    const start = at;
    if (code < 256) out[at++] = code;
    else {
      if (last < 0 || code > next || code >= 4096) throw new Error("LZW");
      // Code tout juste créé : le bout précédent suivi de sa première lettre, déjà en place à la suite.
      const [f, n] = code === next ? [last, start - last + 1] : [from[code]!, long[code]!];
      for (let k = 0; k < n && at < size; k++) out[at++] = out[f + k]!;
    }
    if (last >= 0 && next < 4096) {
      from[next] = last;
      long[next] = start - last + 1;
      next++;
    }
    last = start;
    width = next >= 2047 ? 12 : next >= 1023 ? 11 : next >= 511 ? 10 : 9;
    if (tired(at - start)) yield;
  }
  return out;
}

function packbits(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0, at = 0; i < src.length && at < size;) {
    const n = (src[i++]! << 24) >> 24;
    if (n >= 0) {
      out.set(src.subarray(i, Math.min(i + n + 1, i + size - at)), at);
      i += n + 1;
      at += n + 1;
    } else if (n !== -128) {
      out.fill(src[i++] ?? 0, at, Math.min(size, at + 1 - n));
      at += 1 - n;
    }
  }
  return out;
}

/** Un morceau d'image, décompressé et ramené à un octet par couche (la valeur brute sous 8 bits). */
function* samplesOf(
  b: Uint8Array,
  p: TiffPage,
  k: number,
  h: number,
  tired: (n: number) => boolean,
): Morceaux<Uint8Array> {
  const each = p.planar ? 1 : p.samples;
  const line = Math.ceil((p.chunk.w * each * p.bits) / 8);
  const size = line * h;
  let raw = b.subarray(p.offsets[k]!, p.offsets[k]! + p.sizes[k]!);
  if (p.mirrored) raw = raw.map((x) => MIRROR[x]!);
  let data = raw;
  if (p.compression === 5) {
    // Ancien LZW, rangé à l'envers : laissé à l'autre lecteur.
    if (raw[0] === 0 && raw[1]! & 1) throw new Error("LZW ancien");
    data = yield* lzw(raw, size, tired);
  } else if (p.compression === 32773) data = packbits(raw, size);
  else if (DEFLATE.includes(p.compression)) {
    let ready: Uint8Array = raw;
    yield unzip(raw, { maxOutputLength: Math.max(64, p.chunk.h * line) }).then((x) => void (ready = x));
    data = ready;
  }
  if (data.length < size) throw new Error("morceau coupé");
  const out = new Uint8Array(p.chunk.w * each * h);
  if (p.bits === 8) out.set(data.subarray(0, size));
  else if (p.bits === 16) {
    const [hi, lo] = p.little ? [1, 0] : [0, 1];
    for (let y = 0; y < h; y++) {
      const row = y * p.chunk.w * each;
      const before = new Uint16Array(each);
      for (let x = 0; x < p.chunk.w * each; x++) {
        let v = (data[(row + x) * 2 + hi]! << 8) | data[(row + x) * 2 + lo]!;
        if (p.predictor) v = before[x % each] = v + before[x % each]!;
        out[row + x] = (v & 0xffff) >> 8;
      }
      if (tired(p.chunk.w * each)) yield;
    }
    return out;
  } else {
    const mask = (1 << p.bits) - 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < p.chunk.w; x++) {
        const bit = x * p.bits;
        out[y * p.chunk.w + x] = (data[y * line + (bit >> 3)]! >> (8 - p.bits - (bit & 7))) & mask;
      }
      if (tired(p.chunk.w)) yield;
    }
    return out;
  }
  if (p.predictor)
    for (let y = 0; y < h; y++) {
      for (let x = each; x < line; x++) out[y * line + x] = out[y * line + x]! + out[y * line + x - each]!;
      if (tired(line)) yield;
    }
  return out;
}

/** Points d'une page, en rouge, vert, bleu et opacité. */
export function* tiffPixels(b: Uint8Array, p: TiffPage): Morceaux<Uint8ClampedArray<ArrayBuffer>> {
  const tired = compteur();
  const px = new Uint8ClampedArray(p.width * p.height * 4);
  const across = Math.ceil(p.width / p.chunk.w);
  const down = Math.ceil(p.height / p.chunk.h);
  const layers = LAYERS[p.photometric]!;
  const top = p.bits >= 8 ? 255 : (1 << p.bits) - 1;
  const used = layers + (p.alpha === 1 || p.alpha === 2 ? 1 : 0);
  const strips = p.offsets.length && p.chunk.w === p.width;
  for (let cy = 0; cy < down; cy++)
    for (let cx = 0; cx < across; cx++) {
      const h = strips ? Math.min(p.chunk.h, p.height - cy * p.chunk.h) : p.chunk.h;
      const parts: Uint8Array[] = [];
      for (let s = 0; s < (p.planar ? used : 1); s++)
        parts.push(yield* samplesOf(b, p, cy * across + cx + s * across * down, h, tired));
      const wide = Math.min(p.chunk.w, p.width - cx * p.chunk.w);
      const high = Math.min(h, p.height - cy * p.chunk.h);
      const v = (s: number, i: number) => (p.planar ? parts[s]![i]! : parts[0]![i * p.samples + s]!);
      for (let y = 0; y < high; y++) {
        for (let x = 0; x < wide; x++) {
          const i = y * p.chunk.w + x;
          const o = ((cy * p.chunk.h + y) * p.width + cx * p.chunk.w + x) * 4;
          let [r, g, bl] = [0, 0, 0];
          if (p.palette) {
            const c = v(0, i);
            const n = 1 << p.bits;
            [r, g, bl] = [p.palette[c]! >> 8, p.palette[n + c]! >> 8, p.palette[2 * n + c]! >> 8];
          } else if (layers === 1) {
            const grey = (v(0, i) * 255) / top;
            r = g = bl = p.photometric === 0 ? 255 - grey : grey;
          } else if (layers === 3) [r, g, bl] = [v(0, i), v(1, i), v(2, i)];
          else {
            const ink = 255 - v(3, i);
            r = ((255 - v(0, i)) * ink) / 255;
            g = ((255 - v(1, i)) * ink) / 255;
            bl = ((255 - v(2, i)) * ink) / 255;
          }
          const a = used > layers ? v(layers, i) : 255;
          const k = p.alpha === 1 && a ? 255 / a : 1;
          px[o] = r * k;
          px[o + 1] = g * k;
          px[o + 2] = bl * k;
          px[o + 3] = a;
        }
        if (tired(wide * 4)) yield;
      }
    }
  return px;
}
