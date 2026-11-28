/**
 * Mise en page PDF minimale (pdf-lib, polices standard) : titres, paragraphes justifiés à gauche,
 * listes, blocs de signature, sauts de page automatiques et pied de page « page x / y ».
 * Aucun fichier de police embarqué : les caractères hors WinAnsi sont remplacés.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type Block =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string; bold?: boolean; align?: "left" | "right" | "center"; size?: number }
  | { kind: "list"; items: string[] }
  | { kind: "space"; size?: number }
  | { kind: "signatures"; left: string[]; right: string[] };

export interface PdfMeta { title: string; author: string; subject?: string; footer?: string }

const A4 = { w: 595.28, h: 841.89 };
const M = { top: 64, bottom: 64, left: 64, right: 64 };

export async function renderPdf(blocks: Block[], meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(meta.title); doc.setAuthor(meta.author); doc.setCreator("ALTAIR"); doc.setProducer("ALTAIR");
  if (meta.subject) doc.setSubject(meta.subject);
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(reg.getCharacterSet());
  const clean = (t: string) => [...t.replace(/[   ]/g, " ").replace(/[‘’]/g, "'")].map((c) => (charset.has(c.codePointAt(0)!) || c === "\n" ? c : "?")).join("");
  const width = A4.w - M.left - M.right;
  let page: PDFPage = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M.top;
  const ensure = (h: number) => { if (y - h < M.bottom) { page = doc.addPage([A4.w, A4.h]); y = A4.h - M.top; } };
  const wrap = (text: string, font: PDFFont, size: number, w = width) => {
    const lines: string[] = [];
    for (const raw of clean(text).split("\n")) {
      let line = "";
      for (const word of raw.split(/ +/)) {
        const tryLine = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(tryLine, size) <= w || !line) line = tryLine;
        else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    return lines;
  };
  const draw = (text: string, font: PDFFont, size: number, align: "left" | "right" | "center" = "left", indent = 0) => {
    const lh = size * 1.4;
    for (const l of wrap(text, font, size)) {
      ensure(lh);
      const tw = font.widthOfTextAtSize(l, size);
      const x = align === "center" ? M.left + (width - tw) / 2 : align === "right" ? M.left + width - tw : M.left + indent;
      page.drawText(l, { x, y: y - size, size, font, color: rgb(0.08, 0.08, 0.1) });
      y -= lh;
    }
  };
  for (const b of blocks) {
    switch (b.kind) {
      case "title": y -= 6; draw(b.text.toUpperCase(), bold, 15, "center"); y -= 6; break;
      case "subtitle": draw(b.text, reg, 10, "center"); y -= 8; break;
      case "heading": ensure(40); y -= 8; draw(b.text, bold, 11); y -= 2; break;
      case "para": draw(b.text, b.bold ? bold : reg, b.size ?? 10, b.align); y -= 5; break;
      case "list": for (const it of b.items) { ensure(14); page.drawText("-", { x: M.left + 6, y: y - 10, size: 10, font: reg }); draw(it, reg, 10, "left", 16); } y -= 4; break;
      case "space": y -= b.size ?? 12; break;
      case "signatures": {
        ensure(110); y -= 16;
        const colW = width / 2 - 10, top = y;
        const column = (items: string[], x: number) => {
          let cy = top - 10;
          items.forEach((t, i) => { for (const l of wrap(t, i === 0 ? bold : reg, 10, colW)) { page.drawText(l, { x, y: cy, size: 10, font: i === 0 ? bold : reg }); cy -= 14; } });
          return cy;
        };
        y = Math.min(column(b.left, M.left), column(b.right, M.left + width / 2 + 10)) - 60;
        break;
      }
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const t = clean(`${meta.footer ? `${meta.footer} · ` : ""}Page ${i + 1} / ${pages.length}`);
    p.drawText(t, { x: M.left, y: 32, size: 8, font: reg, color: rgb(0.45, 0.45, 0.5) });
  });
  return doc.save();
}
