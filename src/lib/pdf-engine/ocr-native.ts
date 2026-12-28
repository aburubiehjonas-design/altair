/**
 * AltairPDF, « Caviarder » : une page écrite à l'ordinateur et ornée d'un logo est lue par OCR aussi. Ce que la machine y lit
 * mal n'est pas illisible pour autant : c'est du vrai texte, déjà cherché tel quel dans le fichier. Le signaler comme
 * « écriture non lue » envoyait relire à l'œil une facture parfaitement nette (chantier 20, tour 77). Serveur seulement.
 */
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { logged } from "@/lib/fallback";
import { renderPage, type Raster } from "./page-raster";
import { normalizedWords } from "./parse";
import type { Box } from "./ocr-unread";
import { textFreeCopy } from "./text-edit";

/** Part des mots du fichier retrouvés à l'œil par l'OCR à partir de laquelle le texte du fichier dit bien ce qui s'affiche. */
const HONEST = 0.8;
/** Trop peu de mots pour en juger. */
const ENOUGH = 8;
/** Écart de gris en dessous duquel un endroit est vide. */
const EMPTY = 12;
/** Trait d'un bord à l'autre du cadre : un filet, pas une lettre. */
const RULE = 0.9;
/** Part de points isolés (coin d'un filet, bord lissé) qui ne font pas une écriture. */
const DUST = 0.01;
/** Au-delà, la copie sans texte du document coûterait plus qu'elle ne rapporte. */
const MOST_PAGES = 60;
const DPI = 100;

/** Le texte rangé dans le fichier est celui que l'OCR voit sur la page (ni police trompeuse, ni texte d'une autre page). Règle pure. */
export function honestText(text: string, seen: ReadonlySet<string>): boolean {
  const words = normalizedWords(text).filter((w) => w.length > 2);
  return words.length >= ENOUGH && words.filter((w) => seen.has(w)).length >= HONEST * words.length;
}

/**
 * Rien n'est dessiné dans ce cadre, filets de tableau et changements de fond mis à part : ni image, ni écriture tracée.
 * Règle pure.
 */
export function emptyAt({ width, height, data }: Pick<Raster, "width" | "height" | "data">, b: Box): boolean {
  const [x0, x1] = [Math.max(0, Math.floor(b.x0 * width)), Math.min(width, Math.ceil(b.x1 * width))];
  const [y0, y1] = [Math.max(0, Math.floor(b.y0 * height)), Math.min(height, Math.ceil(b.y1 * height))];
  const [w, h] = [x1 - x0, y1 - y0];
  if (w < 1 || h < 1) return true;
  const levels = new Uint32Array(256);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) levels[data[y * width + x]!]!++;
  const ground = levels.indexOf(Math.max(...levels));
  const drawn = (x: number, y: number) => Math.abs(data[(y0 + y) * width + x0 + x]! - ground) >= EMPTY;
  const [rows, cols] = [new Uint32Array(h), new Uint32Array(w)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (drawn(x, y)) {
        rows[y]!++;
        cols[x]!++;
      }
  let left = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (drawn(x, y) && rows[y]! < RULE * w && cols[x]! < RULE * h) left++;
  return left <= DUST * w * h;
}

/**
 * Endroits non lus où il n'y a pas que du vrai texte : ceux-là seuls sont à regarder. `texts` : texte du fichier, page par
 * page ; `seen` : mots lus par l'OCR. Dans le doute, l'endroit reste signalé.
 */
export async function withoutNative(
  dir: string,
  path: string,
  dim: Map<number, Box[]>,
  texts: string[],
  seen: Map<number, Set<string>>,
): Promise<Map<number, Box[]>> {
  const out = new Map(dim);
  const pages = [...dim].filter(([n, l]) => l.length && honestText(texts[n - 1] ?? "", seen.get(n) ?? new Set()));
  if (!pages.length || texts.length > MOST_PAGES) return out;
  const copy = await textFreeCopy(dir, path).catch(logged("altair-pdf.non-lu-sans-texte", null));
  if (!copy) return out;
  const bare = join(dir, "non-lu-sans-texte.pdf");
  await writeFile(bare, copy);
  for (const [n, list] of pages) {
    const image = await renderPage(dir, bare, n, DPI, true);
    if (image)
      out.set(
        n,
        list.filter((b) => !emptyAt(image, b)),
      );
  }
  return out;
}
