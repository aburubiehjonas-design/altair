/**
 * PDF d'une affiche (serveur) : même mise en page que l'aperçu (`layoutPoster`), polices standard du PDF ou polices
 * gratuites intégrées (v0.275, sous-ensemble des caractères utilisés ; crénage et ligatures coupés pour garder les chasses
 * de l'aperçu).
 *
 * - « Imprimeur » : zone finie + fond perdu (0, 3 ou 5 mm) + traits de coupe facultatifs ; TrimBox et BleedBox
 *   renseignées, comme l'attendent les imprimeurs en ligne. Couleurs en RVB (les imprimeurs convertissent).
 * - « Planche » : petit format posé plusieurs fois sur une feuille A4 pour l'imprimante du bureau, avec repères de coupe.
 */
import {
  PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
  type PDFFont, type PDFImage, type PDFPage,
} from "pdf-lib";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {
  MARK_LENGTH, MARK_OFFSET, SLUG, fontFile, layoutPoster, sheetLayout, trimSize,
  type Bleed, type CustomSize, type FontFace, type Orientation, type PosterFields, type PosterFormat, type PosterStyle,
} from "./rules";

const PT = 72 / 25.4;
const color = (hex: string) => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

export interface PosterPdfOptions {
  format: PosterFormat;
  orientation: Orientation;
  /** Taille libre (format « libre »). */
  custom?: CustomSize | null;
  bleed: Bleed;
  marks: boolean;
  /** Fond d'affiche de la bibliothèque ALTAIR (v0.270). */
  background?: PdfPhoto;
  /** Logo du restaurant (v0.378), si l'affiche le montre. */
  logo?: PdfPhoto;
  /** Planche A4 à découper (petits formats) au lieu du PDF imprimeur. */
  sheet?: boolean;
  title: string;
}

/** Photo prête pour le PDF (JPEG ou PNG). Les autres formats (WebP…) sont convertis en JPEG par l'appelant. */
export type PdfPhoto = { bytes: Uint8Array; kind: "jpg" | "png" } | null;

export async function posterPdf(fields: PosterFields, style: PosterStyle, photo: PdfPhoto, o: PosterPdfOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(o.title);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const fonts = new Map<string, PDFFont>();
  doc.registerFontkit(fontkit);
  const fontFor = async (f: FontFace) => {
    const file = fontFile(f);
    if (file) {
      let pf = fonts.get(file);
      if (!pf) {
        const bytes = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "public", file));
        pf = await doc.embedFont(bytes, { subset: true, features: { kern: false, liga: false } });
        fonts.set(file, pf);
      }
      return pf;
    }
    const name = f.family === "classique" ? (f.bold ? StandardFonts.TimesRomanBold : StandardFonts.TimesRoman) : (f.bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
    let pf = fonts.get(name);
    if (!pf) { pf = await doc.embedFont(name); fonts.set(name, pf); }
    return pf;
  };
  const embed = (x: PdfPhoto) => (x ? (x.kind === "png" ? doc.embedPng(x.bytes) : doc.embedJpg(x.bytes)) : null);
  const image = await embed(photo);
  const bg = await embed(o.background ?? null);
  const logo = await embed(o.logo ?? null);
  const trim = trimSize(o.format, o.orientation, o.custom);
  const sheet = o.sheet ? sheetLayout(o.format, o.orientation, o.custom) : null;

  if (sheet) {
    const page = doc.addPage([sheet.sheet.w * PT, sheet.sheet.h * PT]);
    const ox = (sheet.sheet.w - sheet.cols * trim.w) / 2, oy = (sheet.sheet.h - sheet.rows * trim.h) / 2;
    const ops = layoutPoster(fields, style, trim, { bleed: 0, hasPhoto: !!image, hasBackground: !!bg, hasLogo: !!logo });
    for (let r = 0; r < sheet.rows; r++) for (let c = 0; c < sheet.cols; c++) await draw(page, sheet.sheet.h, ops, { x: ox + c * trim.w, y: oy + r * trim.h }, fontFor, image, bg, logo);
    // Repères de coupe sur chaque ligne de découpe (pointillés gris fins sur les bords de la feuille).
    const guide = { thickness: 0.3, color: rgb(0.55, 0.55, 0.55), dashArray: [3, 3] };
    for (let c = 0; c <= sheet.cols; c++) { const x = (ox + c * trim.w) * PT; page.drawLine({ start: { x, y: 0 }, end: { x, y: sheet.sheet.h * PT }, ...guide }); }
    for (let r = 0; r <= sheet.rows; r++) { const y = (sheet.sheet.h - oy - r * trim.h) * PT; page.drawLine({ start: { x: 0, y }, end: { x: sheet.sheet.w * PT, y }, ...guide }); }
    return doc.save();
  }

  const slug = o.marks ? SLUG : 0;
  const pw = trim.w + 2 * (o.bleed + slug), ph = trim.h + 2 * (o.bleed + slug);
  const page = doc.addPage([pw * PT, ph * PT]);
  const origin = { x: o.bleed + slug, y: o.bleed + slug };
  await draw(page, ph, layoutPoster(fields, style, trim, { bleed: o.bleed, hasPhoto: !!image, hasBackground: !!bg, hasLogo: !!logo }), origin, fontFor, image, bg, logo);
  page.setBleedBox(slug * PT, slug * PT, (trim.w + 2 * o.bleed) * PT, (trim.h + 2 * o.bleed) * PT);
  page.setTrimBox(origin.x * PT, origin.y * PT, trim.w * PT, trim.h * PT);
  if (o.marks) cropMarks(page, ph, origin, trim, o.bleed);
  return doc.save();
}

/** Traits de coupe aux quatre coins, à l'extérieur du fond perdu (noir de repérage fin). */
function cropMarks(page: PDFPage, ph: number, o: { x: number; y: number }, t: { w: number; h: number }, bleed: number) {
  const line = (x1: number, y1: number, x2: number, y2: number) => page.drawLine({ start: { x: x1 * PT, y: (ph - y1) * PT }, end: { x: x2 * PT, y: (ph - y2) * PT }, thickness: 0.25, color: rgb(0, 0, 0) });
  const d0 = bleed + MARK_OFFSET, d1 = d0 + MARK_LENGTH;
  for (const x of [o.x, o.x + t.w]) for (const y of [o.y, o.y + t.h]) {
    const sx = x === o.x ? -1 : 1, sy = y === o.y ? -1 : 1;
    line(x + sx * d0, y, x + sx * d1, y);
    line(x, y + sy * d0, x, y + sy * d1);
  }
}

async function draw(page: PDFPage, ph: number, ops: ReturnType<typeof layoutPoster>, o: { x: number; y: number }, fontFor: (f: FontFace) => Promise<PDFFont>, photoImage: PDFImage | null, bg: PDFImage | null = null, logo: PDFImage | null = null) {
  const X = (x: number) => (o.x + x) * PT;
  const Y = (y: number) => (ph - o.y - y) * PT;
  for (const op of ops) {
    switch (op.k) {
      case "rect": {
        if (op.r) {
          const w = op.w * PT, h = op.h * PT, r = Math.min(op.r * PT, w / 2, h / 2);
          const path = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
          page.drawSvgPath(path, { x: X(op.x), y: Y(op.y), color: color(op.fill), ...(op.opacity !== undefined ? { opacity: op.opacity } : {}) });
        } else {
          page.drawRectangle({ x: X(op.x), y: Y(op.y + op.h), width: op.w * PT, height: op.h * PT, color: color(op.fill), ...(op.opacity !== undefined ? { opacity: op.opacity } : {}) });
        }
        break;
      }
      case "background":
      case "photo": {
        const image = op.k === "background" ? bg : photoImage;
        if (!image) break;
        const bw = op.w * PT, bh = op.h * PT;
        const k = Math.max(bw / image.width, bh / image.height);
        const iw = image.width * k, ih = image.height * k;
        page.pushOperators(pushGraphicsState(), rectangle(X(op.x), Y(op.y + op.h), bw, bh), clip(), endPath());
        page.drawImage(image, { x: X(op.x) - (iw - bw) / 2, y: Y(op.y + op.h) - (ih - bh) / 2, width: iw, height: ih });
        page.pushOperators(popGraphicsState());
        break;
      }
      case "qr":
        // drawSvgPath : (x, y) = origine du chemin (haut gauche), l'axe y du chemin descend.
        page.drawSvgPath(op.d, { x: X(op.x), y: Y(op.y), scale: (op.size / op.n) * PT, color: color(op.color) });
        break;
      case "logo": {
        if (!logo) break;
        const k = Math.min(op.w / logo.width, op.h / logo.height);
        const w = logo.width * k, h = logo.height * k;
        page.drawImage(logo, { x: X(op.x), y: Y(op.y + (op.h + h) / 2), width: w * PT, height: h * PT });
        break;
      }
      case "line":
        page.drawLine({ start: { x: X(op.x1), y: Y(op.y1) }, end: { x: X(op.x2), y: Y(op.y2) }, thickness: op.width * PT, color: color(op.color), ...(op.dash ? { dashArray: [op.width * PT * 1.5, op.width * PT * 2.5] } : {}) });
        break;
      case "text": {
        if (!op.text) break;
        const font = await fontFor(op.face);
        const size = op.size * PT;
        const w = font.widthOfTextAtSize(op.text, size);
        const x = op.align === "center" ? X(op.x) - w / 2 : op.align === "right" ? X(op.x) - w : X(op.x);
        page.drawText(op.text, { x, y: Y(op.y), size, font, color: color(op.color) });
        break;
      }
    }
  }
}
