/**
 * Ma carte (v0.274) : export PDF d'une version de la carte. On repart du PDF d'origine (vectoriel, polices et images
 * intactes, qualité d'impression) et on réécrit par-dessus uniquement les textes modifiés : pastille de la couleur du
 * fond lue sous le texte, puis le nouveau texte dans sa police d'origine extraite du PDF (v0.312, `fonts.ts`), sinon la
 * police standard la plus proche, même taille (réduite s'il est plus long) et même couleur. Rien n'est envoyé : le
 * fichier est téléchargé.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { extractPdfFonts, pickFont, type PdfFont } from "./fonts";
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
  doc.registerFontkit(fontkit);
  const fonts = new Map<string, PDFFont>();
  // Polices d'origine (v0.312) : intégrées une fois chacune, seulement si un texte réécrit les utilise.
  const pdfFonts = await extractPdfFonts(doc).catch(() => new Map<string, PdfFont>());
  const own = new Map<string, PDFFont>();
  const ownFont = async (f: CardFont, text: string) => {
    const pf = pickFont(pdfFonts, f.ref, text);
    if (!pf) return null;
    let e = own.get(pf.ref);
    if (!e) { try { e = await doc.embedFont(pf.bytes, { subset: true }); own.set(pf.ref, e); } catch { return null; } }
    return e;
  };
  // Largeur d'un texte avec sa police : mots mesurés un par un, espaces au quart de la taille (souvent absents des
  // polices réduites du PDF).
  const spaceW = (size: number) => size * 0.25;
  const wordsWidth = (pf: PDFFont, t: string, size: number) => {
    const words = t.split(/\s+/).filter(Boolean);
    return words.reduce((s, w) => s + pf.widthOfTextAtSize(w, size), 0) + Math.max(0, words.length - 1) * spaceW(size);
  };
  const font = async (f: CardFont) => {
    const n = fontName(f);
    let pf = fonts.get(n);
    if (!pf) { pf = await doc.embedFont(n); fonts.set(n, pf); }
    return pf;
  };
  for (const f of [...items, ...layout.added].map((i) => i.font)) await font(f);
  // Polices d'origine préparées avant la mise en page (la mesure est synchrone).
  const chosen = new Map<string, PDFFont | null>();
  const key = (f: CardFont, t: string) => `${f.ref ?? ""}\u0000${t}`;
  const prep = drawOps(items, edits, layout);
  for (const x of prep.texts) { await font(x.font); chosen.set(key(x.font, x.text), await ownFont(x.font, x.text)); }
  const measure = (t: string, size: number, f: CardFont) => {
    const pf = chosen.get(key(f, t));
    return pf ? wordsWidth(pf, t, size) : fonts.get(fontName(f))!.widthOfTextAtSize(t, size);
  };
  // v0.294 : pastilles d'abord (textes modifiés, effacés ou déplacés), textes ensuite (modifiés, déplacés, ajoutés).
  const { masks, shapes, texts } = drawOps(items, edits, layout, measure);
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
  // v0.335 : traits et rectangles ajoutés, entre les pastilles et les textes.
  for (const sh of shapes) {
    const t = target(sh.page);
    if (t) t.page.drawRectangle({ x: t.meta.ox + sh.x, y: t.meta.top - (sh.y + sh.h), width: sh.w, height: sh.h, color: rgbOf(sh.color) });
  }
  for (const x of texts) {
    const t = target(x.page);
    if (!t) continue;
    const pf = chosen.get(key(x.font, x.text)) ?? (x.font.ref ? await ownFont(x.font, x.text) : null);
    if (!pf) { t.page.drawText(x.text, { x: t.meta.ox + x.x, y: t.meta.top - x.y, size: x.size, font: fonts.get(fontName(x.font))!, color: rgbOf(x.color) }); continue; }
    let cx = t.meta.ox + x.x;
    for (const w of x.text.split(/\s+/).filter(Boolean)) {
      t.page.drawText(w, { x: cx, y: t.meta.top - x.y, size: x.size, font: pf, color: rgbOf(x.color) });
      cx += pf.widthOfTextAtSize(w, x.size) + spaceW(x.size);
    }
  }
  doc.setTitle(title);
  doc.setProducer("ALTAIR");
  return doc.save();
}
