/**
 * ALTAÏR PDF : miniatures des pages pour l'ordre par glisser-déposer (v0.664). Serveur seulement.
 * Rendu réel par Poppler (JPEG, 140 px de haut), 300 pages au plus ; rien n'est gardé sur le serveur.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PDFDocument, PDFPage } from "pdf-lib";
import { PdfEngineError, oneJobAtATime, runEngine, withWorkDir } from "./exec";
import { decodeImage, photoPages } from "./helpers";
import { RENDER_MAX_PAGES } from "./limits";
import { openPdf } from "./open-pdf";
import { logged } from "@/lib/fallback";
import { listFields, type PageField } from "./form-fields";
import { listImages, namedWords, type PageImage } from "./page-objects";
import { preparePdf, type InputFile, type PreparedPdf } from "./prepare";
import { sniffFormat } from "./sniff";
import { drawnNotes, withoutNotes } from "./text-blocks";
import { readTextLines, type TextLine } from "./text-edit";

export interface PagePreview {
  pages: number;
  thumbs: string[];
  textPages: number[];
  passwordKind: string;
}

export async function previewPages(f: InputFile): Promise<PagePreview> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const p = await preparePdf(dir, 0, f);
        if (p.info.pages > RENDER_MAX_PAGES)
          throw new PdfEngineError(
            `${p.info.pages} pages : miniatures affichées jusqu'à ${RENDER_MAX_PAGES} pages ; indiquez l'ordre à la main.`,
          );
        const r = await runEngine(
          "pdftoppm",
          ["-q", "-scale-to", "140", "-jpeg", "-jpegopt", "quality=70", p.viewPath, join(dir, "m")],
          { cwd: dir },
        );
        if (r.code !== 0) throw new PdfEngineError("Les miniatures n'ont pas pu être affichées.");
        const width = String(p.info.pages).length;
        const thumbs: string[] = [];
        for (let i = 1; i <= p.info.pages; i++) {
          const name = join(dir, `m-${String(i).padStart(width, "0")}.jpg`);
          try {
            thumbs.push(`data:image/jpeg;base64,${(await readFile(name)).toString("base64")}`);
          } catch {
            thumbs.push("");
          }
        }
        return { pages: p.info.pages, thumbs, textPages: p.info.textPages, passwordKind: p.info.passwordKind };
      }),
    "court",
  );
}

export interface PageRender {
  page: number;
  pages: number;
  /** Image JPEG de la page affichée (rotation comprise), 100 ppp. */
  image: string;
  /** Taille affichée en points (1 point = 1/72 de pouce). */
  widthPt: number;
  heightPt: number;
  /** Lignes de texte déjà écrites (« Modifier le texte »), lues par Poppler. */
  lines: TextLine[];
  /** Du texte existe, mais aucune ligne droite : il est affiché couché et ne se corrige pas ainsi. */
  sideways?: boolean;
  /** Des tampons ou des notes sont dessinés sur la page : leur texte ne se corrige pas ici. */
  noted?: boolean;
  /** Images et champs de formulaire de la page (vides si la structure du PDF ne se laisse pas lire). */
  images: PageImage[];
  fields: PageField[];
}

/**
 * Une page en grand pour l'outil « Modifier » (v0.683) : rendu Poppler à 100 ppp, rien n'est gardé.
 * `reading` (outil « Lire ») : image plus fine, sans chercher ce qui se modifie.
 */
export async function renderPage(f: InputFile, page: number, reading = false): Promise<PageRender> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const p = await preparePdf(dir, 0, f);
        const n = Math.min(Math.max(1, Math.floor(page) || 1), p.info.pages);
        const dpi = reading ? 150 : 100;
        const r = await runEngine(
          "pdftoppm",
          [
            "-q",
            "-f",
            String(n),
            "-l",
            String(n),
            "-r",
            String(dpi),
            "-singlefile",
            "-jpeg",
            "-jpegopt",
            "quality=80",
            p.viewPath,
            join(dir, "page"),
          ],
          { cwd: dir },
        );
        if (r.code !== 0) throw new PdfEngineError("Cette page n'a pas pu être affichée.");
        const data = await readFile(join(dir, "page.jpg"));
        const { width, height } = jpegSize(data);
        const shown = {
          page: n,
          pages: p.info.pages,
          image: `data:image/jpeg;base64,${data.toString("base64")}`,
          widthPt: (width * 72) / dpi,
          heightPt: (height * 72) / dpi,
        };
        if (reading) return { ...shown, lines: [], images: [], fields: [] };
        // Page recadrée : un texte rogné reste dans le fichier mais n'est pas à l'écran, il ne se propose donc pas.
        const { page: one, ...objects } = await readObjects(dir, p, n);
        // Le texte d'un tampon, d'une note ou d'un champ se dessine au-dessus de la page : il ne se corrige pas avec elle.
        const drawn = one ? drawnNotes(one) : { notes: false, any: false };
        const read = await withoutNotes(dir, p.viewPath, drawn.any ? [n] : []);
        const lines = (await readTextLines(dir, read, n, one ? namedWords(one) : undefined)).filter(
          (l) => l.x + l.w > 0 && l.y + l.h > 0 && l.x < 1 && l.y < 1,
        );
        const sideways = !lines.length && (await hasText(dir, read, n));
        return {
          ...shown,
          lines,
          ...(sideways ? { sideways } : {}),
          ...(drawn.notes ? { noted: true } : {}),
          ...objects,
        };
      }),
    "court",
  );
}

/** Du texte existe-t-il sur cette page ? Sans aucune ligne droite, il est affiché couché. */
async function hasText(dir: string, path: string, n: number): Promise<boolean> {
  const r = await runEngine("pdftotext", ["-q", "-f", String(n), "-l", String(n), path, "-"], { cwd: dir });
  return r.code === 0 && /[\p{L}\d]{2}/u.test(r.stdout.toString("utf8"));
}

/** Images et champs d'une page, et la page elle-même, lus sur un extrait d'une page (rapide même sur un gros document). */
async function readObjects(
  dir: string,
  p: PreparedPdf,
  n: number,
): Promise<Pick<PageRender, "images" | "fields"> & { page: PDFPage | null }> {
  const none = { images: [], fields: [], page: null };
  const one = join(dir, "objets.pdf");
  const r = await runEngine("qpdf", [p.path, "--pages", ".", String(n), "--", one], { cwd: dir });
  if (r.code !== 0 && r.code !== 3) return none;
  try {
    const bytes = await readFile(one);
    const doc = await openPdf(bytes, { updateMetadata: false });
    const page = doc.getPage(0);
    return { images: listImages(page), fields: fieldsOf(doc, page), page };
  } catch {
    return none;
  }
}

/** Un formulaire mal construit n'empêche pas de modifier le reste de la page. */
function fieldsOf(doc: PDFDocument, page: PDFPage): PageField[] {
  try {
    return listFields(doc, page);
  } catch (e) {
    return logged<PageField[]>("altair-pdf.champs", [])(e);
  }
}

/** Largeur et hauteur d'un JPEG (en-tête SOF). Règle pure. */
export function jpegSize(b: Uint8Array): { width: number; height: number } {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1]!;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    i += 2 + len;
  }
  throw new PdfEngineError("Cette page n'a pas pu être affichée.");
}

export interface PhotoPreview {
  /** Image JPEG, 1 600 px de côté au plus. */
  image: string;
  /** Taille de la vraie photo, à l'endroit. */
  w: number;
  h: number;
}

/** Photo que le navigateur ne sait pas afficher (HEIC d'un iPhone, TIFF), montrée avant d'être posée sur une page. */
export async function previewPhoto(f: InputFile): Promise<PhotoPreview> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const [photo] = await photoPages(dir, 0, f);
        const format = sniffFormat(photo!.bytes.subarray(0, 2048));
        const img = await decodeImage(photo!.bytes, f.name, format);
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const { createCanvas } = await import("@napi-rs/canvas");
        const canvas = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
        const g = canvas.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        const jpeg = await canvas.encode("jpeg", 85);
        return { image: `data:image/jpeg;base64,${jpeg.toString("base64")}`, w: img.width, h: img.height };
      }),
    "court",
  );
}
