/** Dessin commun du planning du mois en PDF : page A4 paysage, couleurs, textes nettoyés et ajustés à leur colonne. */
import { canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import type { MonthGridInput } from "./planning-month-grille";

export const hex = (h: string): RGB =>
  rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
export const NAVY = hex("#0C3974"),
  RED = hex("#C42F33"),
  INK = hex("#1C1C21"),
  MUTED = hex("#73737A"),
  BAND = hex("#F4F0E6"),
  WEEKEND = hex("#F7F5F0");
export const GRID = hex("#C9C3B8"),
  WEEK = hex("#8A8478");
export const W = 841.89,
  H = 595.28,
  M = 18;

export function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  return (t: string) =>
    [...pdfCompose(t).replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"').replace(/[–—−]/g, "-")]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(font, c) ? c : pdfFallback(c, charset)))
      .join("");
}
/** Découpe un texte en lignes d'au plus `width` points. */
export function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(font, next, size) > width) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}
export function fit(text: string, font: PDFFont, size: number, width: number) {
  if (textWidth(font, text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && textWidth(font, `${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}
/** Document vide, polices et fonction d'écriture : tout ce dont une page du planning a besoin pour se dessiner. */
export async function preparerDocument(p: MonthGridInput) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Planning ${p.monthLabel} · ${p.establishment}`);
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, p, reg, bold);
  const clean = cleaner(reg);
  const put = (
    pg: PDFPage,
    t: string,
    x: number,
    y: number,
    o: { size?: number; font?: PDFFont; color?: RGB; width?: number; align?: "left" | "center" | "right" } = {},
  ) => {
    const size = o.size ?? 8,
      font = o.font ?? reg;
    let s = clean(t);
    if (o.width) s = fit(s, font, size, o.width);
    const w = textWidth(font, s, size);
    const dx = o.width && o.align === "center" ? (o.width - w) / 2 : o.width && o.align === "right" ? o.width - w : 0;
    drawText(pg, s, { x: x + dx, y, size, font, color: o.color ?? INK });
  };
  return { p, doc, reg, bold, clean, put };
}
export type Plume = Awaited<ReturnType<typeof preparerDocument>>;

/** Haut des pages « Signatures » et « Règles de paie » : filets de couleur, titre, établissement et mois. */
export function enTete({ p, put, bold }: Plume, pg: PDFPage, title: string) {
  pg.drawRectangle({ x: M, y: H - M - 4, width: 22, height: 4, color: NAVY });
  pg.drawRectangle({ x: M + 22, y: H - M - 4, width: 8, height: 4, color: RED });
  put(pg, title, M, H - M - 24, { size: 16, font: bold });
  put(pg, `${p.establishment} · ${p.monthLabel}`, M, H - M - 39, { size: 9, color: MUTED, width: 400 });
}
