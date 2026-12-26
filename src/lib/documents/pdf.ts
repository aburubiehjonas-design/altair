/**
 * Mise en page PDF minimale (pdf-lib, polices standard) : titres, paragraphes justifiés à gauche,
 * listes, tableaux, blocs de signature, sauts de page automatiques et pied de page « page x / y ».
 * Aucun fichier de police embarqué pour un texte en alphabet latin ; les autres écritures passent par `pdfPen` (C06-156).
 */
import "@/lib/documents/pdf-rapide";
import { souffleur } from "@/lib/web/souffleur";
import { pdfPen } from "@/lib/documents/pdf-scripts";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { embedPngSafe } from "@/lib/images/safe-image";
import { logged } from "@/lib/fallback";

export type Block =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  /** `keep` : hauteur (en points) à garder sur la même page que le titre. */
  | { kind: "heading"; text: string; keep?: number }
  | { kind: "para"; text: string; bold?: boolean; align?: "left" | "right" | "center"; size?: number }
  | { kind: "list"; items: string[] }
  | { kind: "space"; size?: number }
  /** Image PNG facultative sous chaque colonne (signature tracée à l'écran, v0.101). */
  | {
      kind: "signatures";
      left: string[];
      right: string[];
      leftImage?: Uint8Array | null;
      rightImage?: Uint8Array | null;
      /** v0.272 : date et heure sous la signature apposée. */ leftCaption?: string;
      rightCaption?: string;
      /** v0.286 : tampon de la société à côté de la signature de l'employeur, et décalages choisis à l'écran (points). */
      leftStamp?: { bytes: Uint8Array; mime: string } | null;
      rightStamp?: { bytes: Uint8Array; mime: string } | null;
      leftOffset?: Offset;
      rightOffset?: Offset;
      leftStampOffset?: Offset;
      rightStampOffset?: Offset;
    }
  /** QR code PNG centré, à scanner sur une table. */
  | { kind: "qr"; png: Uint8Array; side: number }
  /** Photos JPEG, deux par ligne, jamais coupées entre deux pages. */
  | { kind: "photos"; jpegs: Uint8Array[] }
  /** Cachet de vérification (v0.172) : QR code PNG à gauche, lignes de texte à droite, dans un cadre. */
  | { kind: "seal"; qr: Uint8Array; lines: string[] }
  /** Tableau : largeurs relatives, cellules sur plusieurs lignes, en-tête répété après un saut de page. */
  | {
      kind: "table";
      columns: { label: string; width: number; align?: "left" | "right" }[];
      rows: string[][];
      size?: number;
    };

export type Offset = { dx: number; dy: number };
export interface PdfMeta {
  title: string;
  author: string;
  subject?: string;
  footer?: string;
  /** v0.286 : paraphes en bas à droite de chaque page (contrats et avenants), ex. « J.D. · L.M. ». */
  initials?: string;
}

const A4 = { w: 595.28, h: 841.89 };
const clampOff = (v: number | undefined, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(-max, Math.min(max, Math.round(v))) : 0;
const M = { top: 64, bottom: 64, left: 64, right: 64 };

export async function renderPdf(blocks: Block[], meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(meta.title);
  doc.setAuthor(meta.author);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  if (meta.subject) doc.setSubject(meta.subject);
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(reg.getCharacterSet());
  const pen = await pdfPen(doc, [blocks, meta], reg, bold);
  const clean = (t: string) =>
    [
      ...pdfCompose(t)
        .replace(/[   ]/g, " ")
        .replace(/[‘’]/g, "'")
        .replace(/−/g, "-")
        // « ≤ −18 °C » s'imprimait « <= -18 °C » : la police du PDF n'a pas ce signe, une limite se lit en mots (C01-191).
        .replace(/≤ ?(?=[-+\d])/g, "max. ")
        .replace(/≥ ?(?=[-+\d])/g, "min. ")
        .replace(/≤/g, "<=")
        .replace(/≥/g, ">=")
        .replace(/→/g, "->"),
    ]
      .map((c) => (charset.has(c.codePointAt(0)!) || c === "\n" || pen.knows(c) ? c : pdfFallback(c, charset)))
      .join("");
  const width = A4.w - M.left - M.right;
  let page: PDFPage = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M.top;
  // Appli HACCP, tour 31 : un dossier d'un an (plus de 1 000 pages) figeait le serveur 10 s pour tous les restaurants.
  // La fabrication rend la main toutes les 10 ms : les autres pages répondent pendant ce temps.
  const souffler = souffleur();
  const ensure = (h: number) => {
    if (y - h < M.bottom) {
      page = doc.addPage([A4.w, A4.h]);
      y = A4.h - M.top;
    }
  };
  // Appli HACCP, tour 31 : un mot plus large que sa colonne débordait sur les colonnes voisines, illisibles sur le PDF scellé.
  const cut = (word: string, font: PDFFont, size: number, w: number) => {
    const parts: string[] = [];
    let part = "";
    for (const c of word) {
      if (part && pen.width(part + c, font, size) > w) {
        // De préférence après un tiret, un point, un « @ »… tant que la ligne reste à moitié remplie.
        const at = Math.max(...["-", "_", "/", ".", "@", ","].map((x) => part.lastIndexOf(x))) + 1;
        const end = at > part.length / 2 ? at : part.length;
        parts.push(part.slice(0, end));
        part = part.slice(end);
      }
      part += c;
    }
    return { parts, rest: part };
  };
  // Registres : les mêmes cellules reviennent des milliers de fois (équipement, plage, auteur), leur découpe est gardée.
  const dejaCoupes = new Map<string, string[]>();
  const wrap = (text: string, font: PDFFont, size: number, w = width) => {
    const cle = `${font === bold ? "b" : "r"}|${size}|${w}|${text}`;
    let lines = dejaCoupes.get(cle);
    if (!lines) {
      lines = decoupe(text, font, size, w);
      if (dejaCoupes.size < 5000) dejaCoupes.set(cle, lines);
    }
    return lines;
  };
  const decoupe = (text: string, font: PDFFont, size: number, w: number) => {
    const lines: string[] = [];
    for (const raw of clean(text).split("\n")) {
      let line = "";
      for (const word of raw.split(/ +/)) {
        const tryLine = line ? `${line} ${word}` : word;
        if (pen.width(tryLine, font, size) <= w) {
          line = tryLine;
          continue;
        }
        if (line) lines.push(line);
        if (pen.width(word, font, size) <= w) line = word;
        else {
          const { parts, rest } = cut(word, font, size, w);
          lines.push(...parts);
          line = rest;
        }
      }
      lines.push(line);
    }
    return lines;
  };
  const draw = (text: string, font: PDFFont, size: number, align: "left" | "right" | "center" = "left", indent = 0) => {
    const lh = size * 1.4;
    for (const l of wrap(text, font, size, width - indent)) {
      ensure(lh);
      const tw = pen.width(l, font, size);
      const x =
        align === "center" ? M.left + (width - tw) / 2 : align === "right" ? M.left + width - tw : M.left + indent;
      pen.draw(page, l, { x, y: y - size, size, font, color: rgb(0.08, 0.08, 0.1) });
      y -= lh;
    }
  };
  for (const [i, b] of blocks.entries()) {
    await souffler();
    switch (b.kind) {
      case "title":
        y -= 6;
        draw(b.text.toUpperCase(), bold, 15, "center");
        y -= 6;
        break;
      case "subtitle":
        draw(b.text, reg, 10, "center");
        y -= 8;
        break;
      case "heading":
        // Un titre suivi d'un tableau emporte l'en-tête et le début de la première ligne (C06-120).
        ensure(Math.max(blocks[i + 1]?.kind === "table" ? 110 : 40, Math.min(b.keep ?? 0, A4.h - M.top - M.bottom)));
        y -= 8;
        draw(b.text, bold, 11);
        y -= 2;
        break;
      case "para":
        draw(b.text, b.bold ? bold : reg, b.size ?? 10, b.align);
        y -= 5;
        break;
      case "list":
        for (const it of b.items) {
          ensure(14);
          pen.draw(page, "-", { x: M.left + 6, y: y - 10, size: 10, font: reg });
          draw(it, reg, 10, "left", 16);
        }
        y -= 4;
        break;
      case "space":
        y -= b.size ?? 12;
        break;
      case "table": {
        const size = b.size ?? 7.5,
          lh = size * 1.3,
          pad = 3;
        const total = b.columns.reduce((a, c) => a + c.width, 0);
        const xs: number[] = [];
        let acc = M.left;
        const ws = b.columns.map((c) => {
          xs.push(acc);
          const w = (c.width / total) * width;
          acc += w;
          return w;
        });
        const row = (cells: string[], font: PDFFont, shade: boolean) => {
          const wrapped = b.columns.map((_, i) => wrap(cells[i] ?? "", font, size, ws[i]! - pad * 2));
          const h = Math.max(1, ...wrapped.map((l) => l.length)) * lh + pad * 2;
          return { wrapped, h, font, shade };
        };
        const paint = (r: ReturnType<typeof row>) => {
          if (r.shade) page.drawRectangle({ x: M.left, y: y - r.h, width, height: r.h, color: rgb(0.93, 0.93, 0.95) });
          r.wrapped.forEach((lines, i) =>
            lines.forEach((l, k) => {
              const x =
                b.columns[i]!.align === "right" ? xs[i]! + ws[i]! - pad - pen.width(l, r.font, size) : xs[i]! + pad;
              pen.draw(page, l, { x, y: y - pad - size - k * lh + 1, size, font: r.font, color: rgb(0.08, 0.08, 0.1) });
            }),
          );
          y -= r.h;
          page.drawLine({
            start: { x: M.left, y },
            end: { x: M.left + width, y },
            thickness: 0.4,
            color: rgb(0.8, 0.8, 0.84),
          });
        };
        const head = row(
          b.columns.map((c) => c.label),
          bold,
          true,
        );
        // L'en-tête ne reste jamais seul en bas de page : la première ligne le suit, entière ou coupée (C06-120).
        const first = b.rows[0] ? row(b.rows[0], reg, false).h : 0;
        ensure(head.h + Math.min(Math.max(first, lh * 2), lh * 5 + pad * 2));
        paint(head);
        for (const [n, cells] of b.rows.entries()) {
          await souffler();
          const r = row(cells, reg, false);
          const nextPage = () => {
            page = doc.addPage([A4.w, A4.h]);
            y = A4.h - M.top;
            paint(head);
          };
          const tall = r.h > A4.h - M.top - M.bottom - head.h;
          if (!tall && (n > 0 || y - r.h >= M.bottom)) {
            if (y - r.h < M.bottom) nextPage();
            paint(r);
            continue;
          }
          // Ligne plus haute qu'une page (80 extincteurs notés un par ligne) : elle continue page suivante. Avant, la fin
          // était tracée sous le bas du papier et manquait au registre, sans un mot (C06-119).
          const count = Math.max(...r.wrapped.map((l) => l.length));
          for (let from = 0; from < count;) {
            let fits = Math.floor((y - M.bottom - pad * 2) / lh);
            if (fits < Math.min(5, count - from)) {
              nextPage();
              fits = Math.floor((y - M.bottom - pad * 2) / lh);
            }
            const part = Math.min(fits, count - from);
            paint({ ...r, wrapped: r.wrapped.map((l) => l.slice(from, from + part)), h: part * lh + pad * 2 });
            from += part;
          }
        }
        y -= 8;
        break;
      }
      case "qr": {
        ensure(b.side + 12);
        const qr = await doc.embedPng(b.png);
        page.drawImage(qr, { x: M.left + (width - b.side) / 2, y: y - b.side, width: b.side, height: b.side });
        y -= b.side + 12;
        break;
      }
      case "photos": {
        const gap = 12,
          boxW = (width - gap) / 2,
          boxH = 200;
        const images = (
          await Promise.all(b.jpegs.map((j) => doc.embedJpg(j).catch(logged("photo absente du PDF", null))))
        ).filter((x) => x !== null);
        for (let k = 0; k < images.length; k += 2) {
          const pair = images.slice(k, k + 2).map((img) => {
            const f = Math.min(boxW / img.width, boxH / img.height, 1);
            return { img, w: img.width * f, h: img.height * f };
          });
          const h = Math.max(...pair.map((p) => p.h));
          ensure(h + gap);
          pair.forEach((p, n) =>
            page.drawImage(p.img, { x: M.left + n * (boxW + gap), y: y - p.h, width: p.w, height: p.h }),
          );
          y -= h + gap;
        }
        break;
      }
      case "seal": {
        const side = 78,
          pad = 8,
          textX = M.left + side + pad * 2,
          textW = width - side - pad * 3;
        const lines = b.lines.flatMap((t, i) =>
          wrap(t, i === 0 ? bold : reg, 8.5, textW).map((l) => ({ l, f: i === 0 ? bold : reg })),
        );
        const h = Math.max(side, lines.length * 12) + pad * 2;
        ensure(h + 6);
        page.drawRectangle({
          x: M.left,
          y: y - h,
          width,
          height: h,
          borderColor: rgb(0.6, 0.62, 0.68),
          borderWidth: 0.8,
        });
        const img = await doc.embedPng(b.qr);
        page.drawImage(img, { x: M.left + pad, y: y - pad - side, width: side, height: side });
        lines.forEach(({ l, f }, i) =>
          pen.draw(page, l, { x: textX, y: y - pad - 9 - i * 12, size: 8.5, font: f, color: rgb(0.08, 0.08, 0.1) }),
        );
        y -= h + 8;
        break;
      }
      case "signatures": {
        ensure(b.leftImage || b.rightImage ? 150 : 110);
        y -= 16;
        const colW = width / 2 - 10,
          top = y;
        const column = (items: string[], x: number) => {
          let cy = top - 10;
          items.forEach((t, i) => {
            for (const l of wrap(t, i === 0 ? bold : reg, 10, colW)) {
              pen.draw(page, l, { x, y: cy, size: 10, font: i === 0 ? bold : reg });
              cy -= 14;
            }
          });
          return cy;
        };
        const lb = column(b.left, M.left),
          rb = column(b.right, M.left + width / 2 + 10);
        const off = (o?: Offset) => ({ dx: clampOff(o?.dx, 120), dy: clampOff(o?.dy, 40) });
        const stamp = async (
          png: Uint8Array | null | undefined,
          x: number,
          bottom: number,
          caption?: string,
          o?: Offset,
        ) => {
          if (!png) return;
          const img = await embedPngSafe(doc, png).catch(logged("signature absente du PDF", null));
          if (!img) return;
          const scale = Math.min(150 / img.width, 50 / img.height, 1);
          const { dx, dy } = off(o);
          page.drawImage(img, {
            x: x + dx,
            y: bottom - 52 + (50 - img.height * scale) / 2 + dy,
            width: img.width * scale,
            height: img.height * scale,
          });
          if (caption)
            pen.draw(page, clean(caption), { x, y: bottom - 62, size: 8, font: reg, color: rgb(0.35, 0.35, 0.4) });
        };
        // Tampon de la société : à droite de la signature par défaut, déplaçable.
        const seal = async (
          s: { bytes: Uint8Array; mime: string } | null | undefined,
          x: number,
          bottom: number,
          o?: Offset,
        ) => {
          if (!s) return;
          const img = await (s.mime === "image/jpeg" ? doc.embedJpg(s.bytes) : embedPngSafe(doc, s.bytes)).catch(
            logged("tampon absent du PDF", null),
          );
          if (!img) return;
          const scale = Math.min(110 / img.width, 60 / img.height, 1);
          const { dx, dy } = off(o);
          page.drawImage(img, {
            x: x + 120 + dx,
            y: bottom - 62 + dy,
            width: img.width * scale,
            height: img.height * scale,
            opacity: 0.9,
          });
        };
        await stamp(b.leftImage, M.left, lb + 6, b.leftCaption, b.leftOffset);
        await stamp(b.rightImage, M.left + width / 2 + 10, rb + 6, b.rightCaption, b.rightOffset);
        await seal(b.leftStamp, M.left, lb + 6, b.leftStampOffset);
        await seal(b.rightStamp, M.left + width / 2 + 10 - 120 + (colW - 110), rb + 6, b.rightStampOffset);
        y =
          Math.min(lb, rb) -
          ((b.leftImage && b.leftCaption) || (b.rightImage && b.rightCaption) || b.leftStamp || b.rightStamp ? 72 : 60);
        break;
      }
    }
  }
  const pages = doc.getPages();
  for (const [i, p] of pages.entries()) {
    await souffler();
    const t = clean(`${meta.footer ? `${meta.footer} · ` : ""}Page ${i + 1} / ${pages.length}`).replaceAll("\n", " ");
    pen.draw(p, t, { x: M.left, y: 32, size: 8, font: reg, color: rgb(0.45, 0.45, 0.5) });
    if (meta.initials) {
      const ini = clean(`Paraphes : ${meta.initials}`).replaceAll("\n", " ");
      pen.draw(p, ini, {
        x: A4.w - M.right - pen.width(ini, bold, 8),
        y: 20,
        size: 8,
        font: bold,
        color: rgb(0.08, 0.08, 0.1),
      });
    }
  }
  return doc.save({ objectsPerTick: 20 });
}
