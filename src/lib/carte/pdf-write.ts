/**
 * Ma carte (v0.274) : export PDF d'une version de la carte. On repart du PDF d'origine (vectoriel, polices et images
 * intactes, qualité d'impression) et on réécrit par-dessus uniquement les textes modifiés : pastille de la couleur du
 * fond lue sous le texte, puis le nouveau texte avec la police standard la plus proche, même taille (réduite s'il est
 * plus long) et même couleur. Rien n'est envoyé : le fichier est téléchargé.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { CardEdits, CardFont, CardItem } from "./rules";
import { drawOps, emptyLayout, type CardLayout } from "./layout";

export type ExportPage = { n: number; ox: number; top: number; rotate: number };

const rgbOf = (hex: string) => {
  const v = /^#([0-9a-f]{6})$/i.exec(hex)?.[1] ?? "000000";
  return rgb(parseInt(v.slice(0, 2), 16) / 255, parseInt(v.slice(2, 4), 16) / 255, parseInt(v.slice(4, 6), 16) / 255);
};

function fontName(f: CardFont): StandardFonts {
  if (f.serif) return f.bold ? (f.italic ? StandardFonts.TimesRomanBoldItalic : StandardFonts.TimesRomanBold) : (f.italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman);
  return f.bold ? (f.italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold) : (f.italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica);
}

export async function cardPdf(original: Uint8Array, pages: ExportPage[], items: CardItem[], edits: CardEdits, title: string, layout: CardLayout = emptyLayout()): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const fonts = new Map<string, PDFFont>();
  const font = async (f: CardFont) => {
    const n = fontName(f);
    let pf = fonts.get(n);
    if (!pf) { pf = await doc.embedFont(n); fonts.set(n, pf); }
    return pf;
  };
  for (const f of [...items, ...layout.added].map((i) => i.font)) await font(f);
  // v0.294 : pastilles d'abord (textes modifiés, effacés ou déplacés), textes ensuite (modifiés, déplacés, ajoutés).
  const { masks, texts } = drawOps(items, edits, layout, (t, size, f) => fonts.get(fontName(f))!.widthOfTextAtSize(t, size));
  const pdfPages = doc.getPages();
  const target = (n: number) => {
    const meta = pages.find((p) => p.n === n);
    const page = pdfPages[n - 1];
    return meta && page && meta.rotate % 360 === 0 ? { meta, page } : null;
  };
  // Coordonnées : `y` part du haut de la page ; le PDF part du bas (origine de la MediaBox : ox, top).
  for (const m of masks) {
    const t = target(m.page);
    if (t) t.page.drawRectangle({ x: t.meta.ox + m.x, y: t.meta.top - (m.y + m.h), width: m.w, height: m.h, color: rgbOf(m.color) });
  }
  for (const x of texts) {
    const t = target(x.page);
    if (t) t.page.drawText(x.text, { x: t.meta.ox + x.x, y: t.meta.top - x.y, size: x.size, font: fonts.get(fontName(x.font))!, color: rgbOf(x.color) });
  }
  doc.setTitle(title);
  doc.setProducer("ALTAIR");
  return doc.save();
}
