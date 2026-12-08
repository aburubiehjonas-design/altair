/**
 * Ma carte (v0.271) : export PDF d'une version de la carte. On repart du PDF d'origine (vectoriel, polices et images
 * intactes, qualité d'impression) et on réécrit par-dessus uniquement les textes modifiés : pastille de la couleur du
 * fond lue sous le texte, puis le nouveau texte avec la police standard la plus proche, même taille (réduite s'il est
 * plus long) et même couleur. Rien n'est envoyé : le fichier est téléchargé.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { printable } from "@/lib/affichage/rules";
import { fittedSize, itemText, isEdited, placement, type CardEdits, type CardFont, type CardItem } from "./rules";

export type ExportPage = { n: number; ox: number; top: number; rotate: number };

const rgbOf = (hex: string) => {
  const v = /^#([0-9a-f]{6})$/i.exec(hex)?.[1] ?? "000000";
  return rgb(parseInt(v.slice(0, 2), 16) / 255, parseInt(v.slice(2, 4), 16) / 255, parseInt(v.slice(4, 6), 16) / 255);
};

function fontName(f: CardFont): StandardFonts {
  if (f.serif) return f.bold ? (f.italic ? StandardFonts.TimesRomanBoldItalic : StandardFonts.TimesRomanBold) : (f.italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman);
  return f.bold ? (f.italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold) : (f.italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica);
}

export async function cardPdf(original: Uint8Array, pages: ExportPage[], items: CardItem[], edits: CardEdits, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const fonts = new Map<string, PDFFont>();
  const font = async (f: CardFont) => {
    const n = fontName(f);
    let pf = fonts.get(n);
    if (!pf) { pf = await doc.embedFont(n); fonts.set(n, pf); }
    return pf;
  };
  const pdfPages = doc.getPages();
  for (const it of items) {
    if (!isEdited(it, edits)) continue;
    const meta = pages.find((p) => p.n === it.page);
    const page = pdfPages[it.page - 1];
    if (!meta || !page || meta.rotate % 360 !== 0) continue;
    const text = printable(itemText(it, edits)).replace(/\n/g, " ");
    const pf = await font(it.font);
    const size = fittedSize(it, text);
    const width = text ? pf.widthOfTextAtSize(text, size) : 0;
    const { drawX, box } = placement(it, width);
    // Coordonnées : `y` part du haut de la page ; le PDF part du bas (origine de la MediaBox : ox, top).
    page.drawRectangle({ x: meta.ox + box.x, y: meta.top - (box.y + box.h), width: box.w, height: box.h, color: rgbOf(it.bg) });
    if (text) page.drawText(text, { x: meta.ox + drawX, y: meta.top - it.y, size, font: pf, color: rgbOf(it.color) });
  }
  doc.setTitle(title);
  doc.setProducer("ALTAIR");
  return doc.save();
}
