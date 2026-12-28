/**
 * AltairPDF, « PDF en PowerPoint », deuxième essai (tour 46). LibreOffice perd les lettres dessinées (police « Type 3 » : les
 * chiffres d'une page web imprimée depuis Chrome, par exemple) et coupe parfois les mots en morceaux. La page est alors
 * recomposée : son fond sans aucun texte, et chaque ligne que Poppler lit, réécrite à sa place dans une police ordinaire.
 * Serveur seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { reportStep, runEngine } from "./exec";
import { openFile, openPdf } from "./open-pdf";
import { pageByPage } from "./page-by-page";
import { rasterRgba, renderPage, type Raster } from "./page-raster";
import type { Box } from "./drawings";
import { fontOf } from "./font-names";
import { pdfwrite } from "./pdfwrite";
import { canWrite, isJoined, plainFonts, writtenWith } from "./plain-font";
import type { PlacedWord } from "./rows";
import { readTextLines, textFreeCopy, type TextLine } from "./text-edit";
import { lettersDrawn, parseLayout } from "./word-layout";
import { dotted } from "./parse";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

/** Au-delà, la réécriture ligne à ligne prendrait trop longtemps. */
const MOST_PAGES = 60;

/** Police standard la plus proche d'après le nom de celle du PDF. Règle pure. */
export function standardFont(name: string): StandardFonts {
  const plain = name.replace(/^[A-Z]{6}\+/, "");
  const { font, bold, italic } = fontOf(plain);
  const pick = (r: StandardFonts, b: StandardFonts, i: StandardFonts, both: StandardFonts) =>
    bold && italic ? both : bold ? b : italic ? i : r;
  if (font === "Courier New" || /mono|consol/i.test(plain))
    return pick(
      StandardFonts.Courier,
      StandardFonts.CourierBold,
      StandardFonts.CourierOblique,
      StandardFonts.CourierBoldOblique,
    );
  const serif = /^(Times New Roman|Cambria|Palatino Linotype|Century Schoolbook|Bookman Old Style)$/.test(font);
  if (serif || (/serif|roman|garamond|georgia|minion/i.test(plain) && !/sans/i.test(plain)))
    return pick(
      StandardFonts.TimesRoman,
      StandardFonts.TimesRomanBold,
      StandardFonts.TimesRomanItalic,
      StandardFonts.TimesRomanBoldItalic,
    );
  return pick(
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  );
}

export const DRAWN_FILE = "champs-dessines.pdf";
/**
 * Champs remplis, tampons et annotations dessinés dans la page : LibreOffice ne lit que ce que la page dessine elle-même. Rend `path` si qpdf
 * n'y arrive pas ou y perd des mots (réponse dont la police manque au formulaire).
 */
export async function drawnFields(dir: string, path: string): Promise<string> {
  const out = join(dir, DRAWN_FILE);
  const r = await runEngine("qpdf", ["--generate-appearances", "--flatten-annotations=screen", path, out], {
    cwd: dir,
  });
  if (r.code !== 0 && r.code !== 3) return withHeader(dir, path);
  const [before, after] = [await wordCount(dir, path), await wordCount(dir, out)];
  return after >= before ? out : withHeader(dir, path);
}

const wordCount = async (dir: string, path: string) => {
  const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", path, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  let words = 0;
  // Compté sans liste intermédiaire : un document entier passe par ici.
  for (let i = 0, inside = false; i < r.stdout.length; i++) {
    const blank = r.stdout[i]! <= 32;
    if (!blank && !inside) words++;
    inside = !blank;
  }
  return words;
};

/** LibreOffice refuse un PDF dont l'en-tête ne commence pas au premier octet : qpdf le réécrit proprement. */
async function withHeader(dir: string, path: string): Promise<string> {
  if ((await readFile(path)).subarray(0, 5).toString("latin1") === "%PDF-") return path;
  const out = join(dir, "entete.pdf");
  await runEngine("qpdf", [path, out], { cwd: dir });
  return out;
}

type Size = { width: number; height: number };
const SAME_PAGE = 1.5;

/** Format le plus courant d'un document, le premier rencontré à égalité ; null si toutes les pages ont le même. Règle pure. */
export function commonSize(sizes: Size[]): Size | null {
  const seen = new Map<string, { size: Size; n: number }>();
  for (const size of sizes) {
    const key = `${Math.round(size.width / SAME_PAGE)}x${Math.round(size.height / SAME_PAGE)}`;
    const one = seen.get(key) ?? { size, n: 0 };
    one.n++;
    seen.set(key, one);
  }
  return seen.size < 2 ? null : [...seen.values()].reduce((a, b) => (b.n > a.n ? b : a)).size;
}

/**
 * Une présentation n'a qu'un format, pris par LibreOffice à la dernière page : le bas d'une page plus grande sortait de la
 * diapositive. Les pages d'un autre format sont centrées dans le plus courant, réduites si elles y débordent, jamais agrandies.
 */
export async function onePageSize(dir: string, path: string): Promise<{ path: string; changed: number }> {
  const flat = join(dir, "formats-a-plat.pdf");
  const turned = await runEngine("qpdf", ["--flatten-rotation", path, flat], { cwd: dir });
  if (turned.code !== 0 && turned.code !== 3) return { path, changed: 0 };
  const doc = await openFile(dir, flat);
  const pages = doc.getPages();
  const slide = commonSize(pages.map((p) => p.getMediaBox()));
  if (!slide) return { path, changed: 0 };
  let changed = 0;
  for (const page of pages) {
    const box = page.getMediaBox();
    const scale = Math.min(1, slide.width / box.width, slide.height / box.height);
    if (Math.abs(box.width - slide.width) > SAME_PAGE || Math.abs(box.height - slide.height) > SAME_PAGE) changed++;
    page.translateContent(-box.x, -box.y);
    page.scaleContent(scale, scale);
    page.translateContent((slide.width - box.width * scale) / 2, (slide.height - box.height * scale) / 2);
    page.setMediaBox(0, 0, slide.width, slide.height);
    page.setCropBox(0, 0, slide.width, slide.height);
    await setImmediate();
  }
  const out = join(dir, "un-seul-format.pdf");
  await writeFile(out, await enregistrerPdf(doc, { useObjectStreams: true }));
  return { path: out, changed };
}

type Look = Pick<TextLine, "font" | "size" | "color">;
type Piece = { text: string; x0: number; y0: number; x1: number; y1: number; look: Look };

/**
 * Lignes d'une page prêtes à réécrire. Les mots viennent de la lecture la plus complète (celle des lettres dessinées aussi),
 * leur police et leur couleur de la ligne qui les porte ; à défaut, de leur voisin de gauche. Règle pure.
 */
export function lookedLines(page: { w: number; h: number; blocks: PlacedWord[][][] }, lines: TextLine[]): Piece[] {
  const out: Piece[] = [];
  // Lignes rangées par bandes : chaque mot ne regarde que celles de sa hauteur.
  const bands = new Map<number, TextLine[]>();
  for (const l of lines)
    for (let k = Math.floor(l.y * 100); k <= Math.min(100, Math.floor((l.y + l.h) * 100)); k++)
      bands.set(k, [...(bands.get(k) ?? []).slice(-200), l]);
  const lookOf = (w: PlacedWord): Look | null => {
    const [x, y] = [(w.x0 + w.x1) / 2 / page.w, (w.y0 + w.y1) / 2 / page.h];
    return (
      bands
        .get(Math.floor(y * 100))
        ?.find((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h && l.text.includes(w.text)) ?? null
    );
  };
  for (const line of page.blocks.flat()) {
    let last: Piece | null = null;
    for (const w of line) {
      const high = w.y1 - w.y0;
      const seen = lookOf(w);
      const look: Look = seen ?? last?.look ?? { font: "", size: Math.round(high * 8) / 10, color: "#000000" };
      const alike =
        last && last.look.font === look.font && last.look.color === look.color && last.look.size === look.size;
      if (last && alike && w.x0 - last.x1 < 0.6 * high && Math.abs(w.y0 - last.y0) < 0.3 * high) {
        last.text += ` ${w.text}`;
        last.x1 = w.x1;
      } else out.push((last = { text: w.text, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, look }));
    }
  }
  return out;
}

/** Copie du PDF dont chaque ligne de texte est réécrite dans une police ordinaire ; null si le document est trop long. */
export async function rewrittenText(dir: string, path: string, pages: number): Promise<string | null> {
  if (pages > MOST_PAGES) return null;
  const flat = join(dir, "pages-a-plat.pdf");
  const r = await runEngine("qpdf", ["--flatten-rotation", path, flat], { cwd: dir });
  if (r.code !== 0 && r.code !== 3) return null;
  const doc = await openPdf(await textFreeCopy(dir, flat), { updateMetadata: false });
  if (doc.getPageCount() !== pages) return null;
  const texts = await runEngine("pdftotext", ["-q", "-bbox-layout", "-enc", "UTF-8", flat, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const layout = await pageByPage(texts.stdout.toString("utf8"), parseLayout);
  const standard = new Map<string, PDFFont>();
  const other = plainFonts(doc);
  for (const [i, page] of doc.getPages().entries()) {
    const read = layout[i];
    if (!read) continue;
    reportStep(`Texte de la page ${i + 1} réécrit`);
    const box = page.getMediaBox();
    const [sx, sy] = [box.width / read.w, box.height / read.h];
    for (const p of lookedLines(read, await readTextLines(dir, flat, i + 1))) {
      const text = dotted(p.text.normalize("NFC"));
      if (!text.trim()) continue;
      const name = standardFont(p.look.font);
      let font = standard.get(name) ?? null;
      if (!font) standard.set(name, (font = await doc.embedFont(name)));
      const line = canWrite(font, text) ? writtenWith([{ text, font }]) : isJoined(text) ? null : await other(text);
      // Une écriture que le serveur ne sait pas écrire : la page ne peut pas être recomposée sans perte.
      if (!line) return null;
      // Jamais plus large que l'original : deux colonnes voisines se chevaucheraient.
      const size = Math.min(p.look.size, (p.look.size * (p.x1 - p.x0) * sx * 1.03) / line.width(p.look.size));
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(p.look.color.slice(k, k + 2), 16) / 255) as [
        number,
        number,
        number,
      ];
      line.draw(page, {
        x: box.x + p.x0 * sx,
        y: box.y + box.height - (p.y1 - (p.y1 - p.y0) * 0.22) * sy,
        size,
        color: rgb(r, g, b),
      });
    }
    await setImmediate();
  }
  const out = join(dir, "texte-reecrit.pdf");
  await writeFile(out, await enregistrerPdf(doc, { useObjectStreams: true }));
  return out;
}

/** Les mots se voient-ils autant sans leur texte qu'avec ? Leurs lettres sont alors aussi des dessins. Règle pure. */
export function stillWritten(all: Raster, bare: Raster, width: number, words: Box[]): boolean {
  if (!words.length || all.width !== bare.width || all.height !== bare.height || all.per !== bare.per) return false;
  const scale = all.width / width;
  const step = Math.max(1, Math.ceil(words.length / 200));
  let [seen, same] = [0, 0];
  for (let n = 0; n < words.length; n += step) {
    const b = words[n]!;
    let changed = 0;
    for (let y = Math.max(0, Math.ceil(b.y0 * scale)); y < Math.min(all.height, b.y1 * scale); y++)
      for (let x = Math.max(0, Math.ceil(b.x0 * scale)); x < Math.min(all.width, b.x1 * scale); x++) {
        const i = (y * all.width + x) * all.per;
        if (Math.abs(all.data[i]! - bare.data[i]!) > 40) changed++;
      }
    seen++;
    if (changed < 3) same++;
  }
  return same > 0.5 * seen;
}

/** Points par pouce des dessins d'une présentation, repris en image. */
const PICTURE_DPI = 150;

/**
 * Présentation dont tous les dessins de chaque page tiennent en une image, posée derrière ses textes, restés du texte.
 * LibreOffice reprend un graphique trait par trait : des minutes de travail, et des centaines de formes dans Word. null si
 * une page n'a pas pu être rendue ; la conversion ordinaire prend alors le relais.
 */
export async function drawnAsPictures(
  dir: string,
  path: string,
  /** Mots de chaque page. */
  words: PlacedWord[][],
): Promise<string | null> {
  const pages = words.length;
  const flat = join(dir, "diapos-a-plat.pdf");
  const turned = await runEngine("qpdf", ["--flatten-rotation", path, flat], { cwd: dir });
  if (turned.code !== 0 && turned.code !== 3) return null;
  const shapes = join(dir, "diapos-dessins.pdf");
  await writeFile(shapes, await textFreeCopy(dir, flat));
  const texts = join(dir, "diapos-textes.pdf");
  const kept = await pdfwrite(dir, ["-dFILTERVECTOR", "-dFILTERIMAGE"], flat, texts);
  if (kept.code !== 0) return null;
  const written = await openPdf(await readFile(texts), { updateMetadata: false });
  if (written.getPageCount() !== pages) return null;
  const under = await PDFDocument.create();
  for (const [i, page] of written.getPages().entries()) {
    const [media, crop] = [page.getMediaBox(), page.getCropBox()];
    if (media.x || media.y || Math.abs(crop.width - media.width) > 1 || Math.abs(crop.height - media.height) > 1)
      return null;
    reportStep(`Dessins de la page ${i + 1} repris`);
    const seen = await renderPage(dir, shapes, i + 1, PICTURE_DPI, false);
    if (!seen) return null;
    // Lettres restées dans l'image : elles doubleraient le texte modifiable.
    const whole = words[i]!.length ? await renderPage(dir, flat, i + 1, PICTURE_DPI, false) : null;
    if (whole && stillWritten(whole, seen, media.width, words[i]!)) return null;
    // Texte découpé dans une image : Poppler ne le montre qu'une fois le fichier réécrit par Ghostscript.
    if (whole && lettersDrawn(seen, media.width, words[i]!) && !lettersDrawn(whole, media.width, words[i]!))
      return null;
    const behind = under.addPage([media.width, media.height]);
    // Page blanche : rien à mettre derrière ses textes.
    if (seen.data.every((v) => v === 255)) continue;
    const canvas = createCanvas(seen.width, seen.height);
    const pen = canvas.getContext("2d");
    const pixels = pen.createImageData(seen.width, seen.height);
    pixels.data.set(rasterRgba(seen));
    pen.putImageData(pixels, 0, 0);
    const jpeg = await canvas.encode("jpeg", 92);
    canvas.width = canvas.height = 1;
    behind.drawImage(await under.embedJpg(jpeg), { x: 0, y: 0, width: media.width, height: media.height });
  }
  const pictures = join(dir, "diapos-images.pdf");
  await writeFile(pictures, await enregistrerPdf(under));
  const out = join(dir, "diapos.pdf");
  const laid = await runEngine("qpdf", [texts, "--underlay", pictures, "--", out], { cwd: dir });
  return laid.code === 0 || laid.code === 3 ? out : null;
}
