/**
 * PDF de la carte d'avis (v0.292) : même mise en page que l'aperçu (`layoutCard`).
 *
 * - « Imprimeur » : une page par face (recto, puis verso s'il y en a un), zone finie + fond perdu (0, 3 ou 5 mm) +
 *   traits de coupe facultatifs ; TrimBox et BleedBox renseignées.
 * - « Planche » : la carte posée plusieurs fois sur une feuille A4 (recto en page 1, verso en page 2, placé en miroir
 *   pour l'impression recto verso bord long), avec repères de coupe.
 */
import "@/lib/documents/pdf-rapide";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pdfText } from "@/lib/documents/pdf-text";
import fontkit from "@pdf-lib/fontkit";
import { MARK_LENGTH, MARK_OFFSET, SLUG, fontFile, type FontFace } from "@/lib/typo/rules";
import { cardSheet, cardSize, hasVerso, layoutCard, type CardOp, type CardSide, type ReviewCard } from "./review-card";
import { embedPngSafe } from "@/lib/images/safe-image";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const PT = 72 / 25.4;
const color = (hex: string) =>
  rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

export type CardLogo = { bytes: Uint8Array; kind: "jpg" | "png" } | null;
export interface CardPdfOptions {
  bleed: number;
  marks: boolean;
  sheet: boolean;
  qrUrl: string | null;
  title: string;
}

export async function reviewCardPdf(card: ReviewCard, logo: CardLogo, o: CardPdfOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(o.title);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  doc.registerFontkit(fontkit);
  const fonts = new Map<string, PDFFont>();
  const fontFor = async (f: FontFace) => {
    const file = fontFile(f);
    const key = file ?? `${f.family}-${f.bold}`;
    let pf = fonts.get(key);
    if (!pf) {
      pf = file
        ? await doc.embedFont(await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "public", file)), {
            subset: true,
            features: { kern: false, liga: false },
          })
        : await doc.embedFont(
            f.family === "classique"
              ? f.bold
                ? StandardFonts.TimesRomanBold
                : StandardFonts.TimesRoman
              : f.bold
                ? StandardFonts.HelveticaBold
                : StandardFonts.Helvetica,
          );
      fonts.set(key, pf);
    }
    return pf;
  };
  const image = logo
    ? await (logo.kind === "png" ? embedPngSafe(doc, logo.bytes) : doc.embedJpg(logo.bytes)).catch(() => null)
    : null;
  const trim = cardSize(card);
  const sides: CardSide[] = hasVerso(card) ? ["recto", "verso"] : ["recto"];
  const sheet = o.sheet ? cardSheet(trim) : null;

  if (sheet) {
    const SW = 210,
      SH = 297;
    const cw = trim.w,
      ch = trim.h;
    const ox = (SW - sheet.cols * cw) / 2,
      oy = (SH - sheet.rows * ch) / 2;
    for (const side of sides) {
      const page = doc.addPage([SW * PT, SH * PT]);
      const ops = layoutCard(card, side, { bleed: 0, qrUrl: o.qrUrl, hasLogo: !!image });
      for (let r = 0; r < sheet.rows; r++)
        for (let c = 0; c < sheet.cols; c++) {
          // Verso en miroir horizontal : une fois la feuille retournée (bord long), chaque verso tombe derrière son recto.
          const col = side === "verso" ? sheet.cols - 1 - c : c;
          await draw(page, SH, ops, { x: ox + col * cw, y: oy + r * ch }, fontFor, image);
        }
      const guide = { thickness: 0.3, color: rgb(0.55, 0.55, 0.55), dashArray: [3, 3] };
      for (let c = 0; c <= sheet.cols; c++) {
        const x = (ox + c * cw) * PT;
        page.drawLine({ start: { x, y: 0 }, end: { x, y: SH * PT }, ...guide });
      }
      for (let r = 0; r <= sheet.rows; r++) {
        const y = (SH - oy - r * ch) * PT;
        page.drawLine({ start: { x: 0, y }, end: { x: SW * PT, y }, ...guide });
      }
    }
    return enregistrerPdf(doc);
  }

  const slug = o.marks ? SLUG : 0;
  const pw = trim.w + 2 * (o.bleed + slug),
    ph = trim.h + 2 * (o.bleed + slug);
  for (const side of sides) {
    const page = doc.addPage([pw * PT, ph * PT]);
    const origin = { x: o.bleed + slug, y: o.bleed + slug };
    await draw(
      page,
      ph,
      layoutCard(card, side, { bleed: o.bleed, qrUrl: o.qrUrl, hasLogo: !!image }),
      origin,
      fontFor,
      image,
    );
    page.setBleedBox(slug * PT, slug * PT, (trim.w + 2 * o.bleed) * PT, (trim.h + 2 * o.bleed) * PT);
    page.setTrimBox(origin.x * PT, origin.y * PT, trim.w * PT, trim.h * PT);
    if (o.marks) cropMarks(page, ph, origin, trim, o.bleed);
  }
  return enregistrerPdf(doc);
}

function cropMarks(page: PDFPage, ph: number, o: { x: number; y: number }, t: { w: number; h: number }, bleed: number) {
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    page.drawLine({
      start: { x: x1 * PT, y: (ph - y1) * PT },
      end: { x: x2 * PT, y: (ph - y2) * PT },
      thickness: 0.25,
      color: rgb(0, 0, 0),
    });
  const d0 = bleed + MARK_OFFSET,
    d1 = d0 + MARK_LENGTH;
  for (const x of [o.x, o.x + t.w])
    for (const y of [o.y, o.y + t.h]) {
      const sx = x === o.x ? -1 : 1,
        sy = y === o.y ? -1 : 1;
      line(x + sx * d0, y, x + sx * d1, y);
      line(x, y + sy * d0, x, y + sy * d1);
    }
}

/** Dessine les opérations d'une face, la carte posée en `o` (mm, depuis le haut gauche de la page). */
async function draw(
  page: PDFPage,
  ph: number,
  ops: CardOp[],
  o: { x: number; y: number },
  fontFor: (f: FontFace) => Promise<PDFFont>,
  logo: PDFImage | null,
) {
  const X = (x: number) => (o.x + x) * PT;
  const Y = (y: number) => (ph - o.y - y) * PT;
  for (const op of ops) {
    switch (op.k) {
      case "rect": {
        const w = op.w * PT,
          h = op.h * PT;
        if (op.r) {
          const r = Math.min(op.r * PT, w / 2, h / 2);
          const d = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
          page.drawSvgPath(d, { x: X(op.x), y: Y(op.y), color: color(op.fill) });
        } else {
          page.drawRectangle({ x: X(op.x), y: Y(op.y + op.h), width: w, height: h, color: color(op.fill) });
        }
        break;
      }
      case "line":
        page.drawLine({
          start: { x: X(op.x1), y: Y(op.y1) },
          end: { x: X(op.x2), y: Y(op.y2) },
          thickness: op.width * PT,
          color: color(op.color),
        });
        break;
      case "path":
        // drawSvgPath : (x, y) = origine du chemin (haut gauche), l'axe y du chemin descend.
        page.drawSvgPath(op.d, { x: X(op.x), y: Y(op.y), scale: op.scale * PT, color: color(op.fill) });
        break;
      case "logo": {
        if (!logo) break;
        const k = Math.min(op.w / logo.width, op.h / logo.height);
        const w = logo.width * k,
          h = logo.height * k;
        page.drawImage(logo, {
          x: X(op.x + (op.w - w) / 2),
          y: Y(op.y + (op.h + h) / 2),
          width: w * PT,
          height: h * PT,
        });
        break;
      }
      case "text": {
        if (!op.text) break;
        const font = await fontFor(op.face);
        const size = op.size * PT;
        // Émoji ou lettre que la police n'a pas (« Łódź 🍕 ») : sans ce filtre, le téléchargement de la carte échouait.
        const line = pdfText(op.text, new Set(font.getCharacterSet()));
        const w = font.widthOfTextAtSize(line, size);
        const x = op.align === "center" ? X(op.x) - w / 2 : op.align === "right" ? X(op.x) - w : X(op.x);
        page.drawText(line, { x, y: Y(op.y), size, font, color: color(op.color) });
        break;
      }
    }
  }
}
