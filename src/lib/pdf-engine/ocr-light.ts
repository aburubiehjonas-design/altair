/**
 * AltairPDF : photo d'un document prise avec une ombre (chantier 20, tour 25). L'OCR choisit un seul seuil pour toute la
 * page : la zone sombre devient un aplat noir et son texte disparaît. Chaque endroit est ramené au blanc de son papier.
 * Serveur seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { loadImageSafe } from "@/lib/images/safe-image";
import { withDpi } from "./page-raster";

/** Côté des carreaux où se mesure le papier : plus grand que l'épaisseur d'une lettre. */
const CELL = 16;
/** Papier de la zone la plus sombre, rapporté à la plus claire, en dessous duquel la page est dite mal éclairée. */
const UNEVEN = 0.8;
/** Gris d'un papier sombre (carte noire, ardoise, rouge foncé). */
const DARK = 110;
/** Éclaircissement le plus fort : au-delà, un bandeau noir à lettres blanches deviendrait tout blanc. */
const MOST = 4;

/** Chaque carreau devient le plus clair (`max`) ou la moyenne de ses voisins jusqu'à `r` carreaux. */
function spread(v: Float32Array, w: number, h: number, r: number, max: boolean): Float32Array {
  const pass = (from: Float32Array, step: number, size: number, other: number, jump: number) => {
    const out = new Float32Array(from.length);
    for (let j = 0; j < other; j++)
      for (let i = 0; i < size; i++) {
        let [sum, n, top] = [0, 0, 0];
        for (let k = Math.max(0, i - r); k <= Math.min(size - 1, i + r); k++) {
          const x = from[j * jump + k * step]!;
          sum += x;
          n++;
          if (x > top) top = x;
        }
        out[j * jump + i * step] = max ? top : sum / n;
      }
    return out;
  };
  return pass(pass(v, 1, w, h, w), w, h, w, 1);
}

/**
 * Clarté du papier par carreau, ou null si la page est éclairée également. `gray` : gris des points, ligne par ligne.
 * Règle pure.
 */
export function paperMap(gray: Uint8Array, width: number, height: number) {
  const [w, h] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
  const sum = new Float32Array(w * h);
  const count = new Float32Array(w * h);
  for (let y = 0, k = 0; y < height; y++)
    for (let x = 0; x < width; x++, k++) {
      const c = Math.floor(y / CELL) * w + Math.floor(x / CELL);
      sum[c]! += gray[k]!;
      count[c]!++;
    }
  const cells = sum.map((s, i) => s / count[i]!);
  const rank = (v: Float32Array) => {
    const sorted = [...v].sort((a, b) => a - b);
    return (share: number) => sorted[Math.floor(share * (sorted.length - 1))]!;
  };
  // Carte à fond noir : ce sont ses lettres claires qui changent, pas la lumière.
  const plain = rank(cells);
  if (plain(0.5) < DARK && plain(0.1) > UNEVEN * plain(0.4)) return null;
  const map = spread(spread(cells, w, h, 2, true), w, h, 3, false);
  const at = rank(map);
  return at(0.1) < UNEVEN * at(0.9) ? { map, w, h } : null;
}

/** Définition écrite dans un PNG de travail, 0 si elle manque : sans elle, l'OCR lit moins bien. */
function dpiOf(png: Buffer): number {
  const at = png.subarray(0, 4096).indexOf("pHYs");
  return at < 0 ? 0 : Math.round(png.readUInt32BE(at + 4) * 0.0254);
}

/** Même image, de même taille, à l'éclairage aplani ; null si elle n'en a pas besoin. */
export async function evenLight(path: string): Promise<string | null> {
  const file = await readFile(path);
  const img = await loadImageSafe(file).catch(() => null);
  if (!img) return null;
  const { createCanvas } = await import("@napi-rs/canvas");
  const { width, height } = img;
  const c = createCanvas(width, height);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let k = 0, i = 0; k < gray.length; k++, i += 4)
    gray[k] = (px.data[i]! * 3 + px.data[i + 1]! * 6 + px.data[i + 2]!) / 10;
  const paper = paperMap(gray, width, height);
  if (!paper) return null;
  const { map, w, h } = paper;
  for (let y = 0, k = 0; y < height; y++) {
    const v = Math.min(h - 1, Math.max(0, y / CELL - 0.5));
    const [r, dy] = [Math.floor(v), v % 1];
    const below = Math.min(h - 1, r + 1);
    for (let x = 0; x < width; x++, k++) {
      const u = Math.min(w - 1, Math.max(0, x / CELL - 0.5));
      const [l, dx] = [Math.floor(u), u % 1];
      const right = Math.min(w - 1, l + 1);
      const top = map[r * w + l]! * (1 - dx) + map[r * w + right]! * dx;
      const low = map[below * w + l]! * (1 - dx) + map[below * w + right]! * dx;
      const light = Math.max(1, top * (1 - dy) + low * dy);
      px.data.fill(Math.min(255, gray[k]! * Math.min(MOST, 255 / light)), k * 4, k * 4 + 3);
    }
  }
  g.putImageData(px, 0, 0);
  const png = await c.encode("png");
  const dpi = dpiOf(file);
  const out = path.replace(/\.[a-z]+$/i, "-clair.png");
  await writeFile(out, dpi ? withDpi(png, dpi) : png);
  return out;
}
