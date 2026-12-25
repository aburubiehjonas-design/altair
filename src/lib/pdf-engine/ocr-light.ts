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
/** Éclaircissement ordinaire : au-delà, un bandeau noir à lettres blanches deviendrait tout blanc. */
const MOST = 4;
/** Éclaircissement d'une ombre presque noire, dans une image à part. */
const DEEP = 12;

type Rule = "max" | "min" | "mean";

/** Chaque carreau devient le plus clair, le plus sombre ou la moyenne de ses voisins jusqu'à `r` carreaux. */
function spread(v: Float32Array, w: number, h: number, r: number, rule: Rule): Float32Array {
  const pass = (from: Float32Array, step: number, size: number, other: number, jump: number) => {
    const out = new Float32Array(from.length);
    for (let j = 0; j < other; j++)
      for (let i = 0; i < size; i++) {
        let [sum, n, top, low] = [0, 0, 0, Infinity];
        for (let k = Math.max(0, i - r); k <= Math.min(size - 1, i + r); k++) {
          const x = from[j * jump + k * step]!;
          sum += x;
          n++;
          if (x > top) top = x;
          if (x < low) low = x;
        }
        out[j * jump + i * step] = rule === "max" ? top : rule === "min" ? low : sum / n;
      }
    return out;
  };
  return pass(pass(v, 1, w, h, w), w, h, w, 1);
}

/** Dans les carreaux sombres, les lettres sont-elles surtout plus foncées que leur fond ? Le grain ne compte pas. */
function darkLetters(cells: Float32Array, top: Uint8Array, low: Uint8Array): boolean {
  let [dark, light] = [0, 0];
  for (const [i, v] of cells.entries()) {
    if (v >= DARK) continue;
    const [up, down] = [top[i]! - v, v - low[i]!];
    if (down > 0.5 * v && down > 1.3 * up) dark++;
    if (up > 0.5 * v && up > 1.3 * down) light++;
  }
  return dark > light;
}

/**
 * Clarté du papier par carreau, ou null si la page est éclairée également. `gray` : gris des points, ligne par ligne.
 * Règle pure.
 */
export function paperMap(gray: Uint8Array, width: number, height: number) {
  const [w, h] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
  const sum = new Float32Array(w * h);
  const count = new Float32Array(w * h);
  const top = new Uint8Array(w * h);
  const low = new Uint8Array(w * h).fill(255);
  for (let y = 0, k = 0; y < height; y++)
    for (let x = 0; x < width; x++, k++) {
      const c = Math.floor(y / CELL) * w + Math.floor(x / CELL);
      sum[c]! += gray[k]!;
      count[c]!++;
      if (gray[k]! > top[c]!) top[c] = gray[k]!;
      if (gray[k]! < low[c]!) low[c] = gray[k]!;
    }
  const cells = sum.map((s, i) => s / count[i]!);
  const rank = (v: Float32Array) => {
    const sorted = [...v].sort((a, b) => a - b);
    return (share: number) => sorted[Math.floor(share * (sorted.length - 1))]!;
  };
  // Carte à fond noir : ce sont ses lettres claires qui changent, pas la lumière. Une page surtout dans l'ombre garde,
  // elle, des lettres plus foncées que son papier.
  const plain = rank(cells);
  if (plain(0.5) < DARK && plain(0.1) > UNEVEN * plain(0.4) && !darkLetters(cells, top, low)) return null;
  // Le plus clair des voisins efface les lettres ; le plus sombre rend ensuite sa place au bord d'une ombre franche.
  const map = spread(spread(spread(cells, w, h, 3, "max"), w, h, 3, "min"), w, h, 1, "mean");
  const at = rank(map);
  if (at(0.1) >= UNEVEN * at(0.9)) return null;
  // Bandeau foncé à lettres claires : mis en page ainsi, ce n'est pas une ombre à éclaircir davantage.
  let [dark, bright] = [0, 0];
  for (const [i, v] of cells.entries()) {
    if (v < 60) dark++;
    if (v < 130 && top[i]! > 2.5 * v + 40) bright++;
  }
  return { map, w, h, band: bright > 0.01 * dark };
}

/**
 * Part du blanc à partir de laquelle un point est du papier : éclairci de `gain` fois, le grain de la photo l'est aussi, et
 * l'OCR y cherchait des lettres pendant des minutes. Règle pure.
 */
export const whiteFrom = (gain: number) => Math.max(0.7, Math.min(1, 1 - 0.1 * (gain - 2)));

/** Définition écrite dans un PNG de travail, 0 si elle manque : sans elle, l'OCR lit moins bien. */
export function dpiOf(png: Buffer): number {
  const at = png.subarray(0, 4096).indexOf("pHYs");
  return at < 0 ? 0 : Math.round(png.readUInt32BE(at + 4) * 0.0254);
}

/** Image de travail en gris, et de quoi en écrire une variante de même taille et de même définition. */
async function grayPage(path: string) {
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
  const dpi = dpiOf(file);
  const save = async (name: string, shade: (k: number) => number) => {
    for (let k = 0; k < gray.length; k++) px.data.fill(Math.min(255, shade(k)), k * 4, k * 4 + 3);
    g.putImageData(px, 0, 0);
    const png = await c.encode("png");
    const out = path.replace(/\.[a-z]+$/i, `-${name}.png`);
    await writeFile(out, dpi ? withDpi(png, dpi) : png);
    return out;
  };
  return { width, height, gray, dpi, save };
}

/**
 * Part d'encre (0 à 1) de chaque point : plus foncé que le papier des deux côtés, à `reach` points, dans une direction au
 * moins. Le bord d'une ombre, clair d'un seul côté, ne compte pas : un mot qu'il traverse ressort en entier. Règle pure.
 */
export function strokeInk(gray: Uint8Array, width: number, height: number, reach: number): Float32Array {
  const ink = new Float32Array(gray.length);
  for (const [dx, dy] of [
    [reach, 0],
    [0, reach],
    [reach, reach],
    [reach, -reach],
  ] as const)
    for (let y = Math.abs(dy); y < height - Math.abs(dy); y++)
      for (let x = dx; x < width - dx; x++) {
        const k = y * width + x;
        const jump = dy * width + dx;
        const paper = Math.min(gray[k - jump]!, gray[k + jump]!);
        const part = paper > gray[k]! ? 1 - gray[k]! / paper : 0;
        if (part > ink[k]!) ink[k] = part;
      }
  return ink;
}

/** Même image, traits seuls sur fond blanc : pour les mots traversés par le bord d'une ombre. */
export async function strokesOnly(path: string): Promise<string | null> {
  const page = await grayPage(path);
  if (!page) return null;
  // Un trait gras de titre fait un millimètre au plus.
  const ink = strokeInk(page.gray, page.width, page.height, Math.max(4, Math.round((page.dpi || 300) / 25)));
  return page.save("traits", (k) => 255 * (1 - Math.min(1, Math.max(0, 2 * ink[k]! - 0.4))));
}

/**
 * Même image, de même taille, à l'éclairage aplani ; une seconde, plus éclaircie, si une ombre est presque noire. Aucune
 * si la page est bien éclairée.
 */
export async function evenLight(path: string): Promise<string[]> {
  const page = await grayPage(path);
  if (!page) return [];
  const { width, height, gray } = page;
  const paper = paperMap(gray, width, height);
  if (!paper) return [];
  const { map, w, h, band } = paper;
  const lights = new Float32Array(width * height);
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
      lights[k] = Math.max(1, top * (1 - dy) + low * dy);
    }
  }
  const write = (name: string, most: number) =>
    page.save(name, (k) => {
      const gain = Math.min(most, 255 / lights[k]!);
      return (gray[k]! * gain) / whiteFrom(gain);
    });
  const clear = await write("clair", MOST);
  const deep = map.reduce((n, v) => n + (v * MOST < 240 ? 1 : 0), 0);
  return !band && deep > 0.005 * map.length ? [clear, await write("tresclair", DEEP)] : [clear];
}
