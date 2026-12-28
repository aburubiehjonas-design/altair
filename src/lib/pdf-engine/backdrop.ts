/**
 * AltairPDF, « PDF en Word » facile à modifier (chantier 20, tour 90) : l'image qui remplit la page derrière le texte (cadre
 * décoré d'un menu, photo d'une affiche, papier à en-tête). Elle était laissée de côté : le menu perdait son décor, et un texte
 * blanc écrit sur une photo ne se voyait plus. Serveur seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { PDFDocument, PDFObjectCopier } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { openPdf } from "./open-pdf";
import { fullPageImage } from "./page-objects";
import type { Raster } from "./page-raster";
import type { Box } from "./drawings";

/** Pages d'un document dont le fond est repris, au plus : chacun est une image de toute une page. */
const MOST = 60;
/** Écart de couleur en dessous duquel deux points sont le même. */
const SAME = 26;

/**
 * Écrit un PDF de même nombre de pages, qui n'a que l'image de fond de chacune. `wanted` : pages (à partir de 1) à regarder.
 * null si aucune n'en a, ou s'il y en a trop.
 */
export async function backdropsOnly(
  dir: string,
  path: string,
  wanted: ReadonlySet<number>,
): Promise<{ path: string; pages: number[] } | null> {
  const source = await openPdf(await readFile(path), { updateMetadata: false });
  const out = await PDFDocument.create();
  const copier = PDFObjectCopier.for(source.context, out.context);
  const pages: number[] = [];
  for (const [i, page] of source.getPages().entries()) {
    await setImmediate();
    const { x, y, width, height } = page.getCropBox();
    const own = out.addPage([width, height]);
    own.setMediaBox(x, y, width, height);
    own.setRotation(page.getRotation());
    const back = wanted.has(i + 1) ? fullPageImage(page) : null;
    if (!back) continue;
    if (pages.push(i + 1) > MOST) return null;
    const name = own.node.newXObject("Fond", copier.copy(back.image));
    const content = `q ${back.ctm.map((v) => v.toFixed(5)).join(" ")} cm ${name} Do Q`;
    own.node.addContentStream(out.context.register(out.context.stream(content)));
  }
  if (!pages.length) return null;
  const file = join(dir, "fonds.pdf");
  await writeFile(file, await enregistrerPdf(out));
  return { path: file, pages };
}

const differ = (a: Raster, b: Raster, i: number) =>
  Math.abs(a.data[i]! - b.data[i]!) > SAME ||
  Math.abs(a.data[i + 1]! - b.data[i + 1]!) > SAME ||
  Math.abs(a.data[i + 2]! - b.data[i + 2]!) > SAME;
const alike = (a: Raster, b: Raster) => a.per === 3 && b.per === 3 && a.width === b.width && a.height === b.height;

/**
 * L'image seule est bien ce qui se voit derrière le texte : pareille à la page là où rien d'autre n'est posé (ni voile, ni
 * transparence, ni aplat par-dessus), et le texte se voit sur elle. Un texte caché dessous (scan) ne compte pas. `scale` :
 * points de l'image par point du PDF. Règle pure.
 */
export function isBackdrop(page: Raster, back: Raster, scale: number, words: Box[], images: Box[]): boolean {
  if (!alike(page, back) || !words.length) return false;
  const covered = new Uint8Array(page.width * page.height);
  const cover = (b: Box) => {
    const [x0, x1] = [Math.max(0, Math.floor(b.x0 * scale) - 2), Math.min(page.width, Math.ceil(b.x1 * scale) + 2)];
    const [y0, y1] = [Math.max(0, Math.floor(b.y0 * scale) - 2), Math.min(page.height, Math.ceil(b.y1 * scale) + 2)];
    for (let y = y0; y < y1; y++)
      covered.fill(1, y * page.width + x0, Math.max(y * page.width + x0, y * page.width + x1));
  };
  images.forEach(cover);
  let shown = 0;
  for (const w of words) {
    let [n, all] = [0, 0];
    for (let y = Math.max(0, Math.floor(w.y0 * scale)); y < Math.min(page.height, w.y1 * scale); y++)
      for (let x = Math.max(0, Math.floor(w.x0 * scale)); x < Math.min(page.width, w.x1 * scale); x++) {
        all++;
        if (differ(page, back, (y * page.width + x) * 3)) n++;
      }
    if (n > 0.03 * all) shown++;
  }
  if (shown < 0.8 * words.length) return false;
  words.forEach(cover);
  let [free, other, drawn] = [0, 0, 0];
  const paper = back.data[0]! + back.data[1]! + back.data[2]!;
  for (let k = 0; k < covered.length; k++) {
    if (Math.abs(back.data[k * 3]! + back.data[k * 3 + 1]! + back.data[k * 3 + 2]! - paper) > SAME) drawn++;
    if (covered[k]) continue;
    free++;
    if (differ(page, back, k * 3)) other++;
  }
  // Un fond d'une seule couleur est la couleur du papier, déjà reprise.
  return drawn > 0.002 * covered.length && other < 0.12 * free;
}

/** La page sans son fond : ce qui lui est pareil devient blanc. Les dessins, les traits et les aplats s'y cherchent. Règle pure. */
export function withoutBackdrop(page: Raster, back: Raster | undefined): Raster {
  if (!back || !alike(page, back)) return page;
  const data = new Uint8Array(page.data);
  for (let i = 0; i < data.length; i += 3) if (!differ(page, back, i)) data.fill(255, i, i + 3);
  return { ...page, data };
}
