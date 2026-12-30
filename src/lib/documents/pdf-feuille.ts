/** La feuille en cours d'écriture : page, hauteur, polices, découpe et tracé du texte (voir `pdf.ts`). */
import "@/lib/documents/pdf-rapide";
import { souffleur } from "@/lib/web/souffleur";
import { pdfPen } from "@/lib/documents/pdf-scripts";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Block, PdfMeta } from "@/lib/documents/pdf-blocs";

/**
 * Où une ligne peut se couper : jamais après « ni avant », ni avant deux-points, %, € ou °C, ni dans « 6 997 ». Le dossier
 * HACCP finissait des lignes par « liste « » seul (C01-601).
 */
const COUPURE = /(?<![«›]) +(?![»:;!?%€°]|(?<=\d )\d{3}(?!\d))/;

export const A4 = { w: 595.28, h: 841.89 };
export const M = { top: 64, bottom: 64, left: 64, right: 64 };

export async function nouvelleFeuille(doc: PDFDocument, blocks: Block[], meta: PdfMeta) {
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
  /** `y` : hauteur du prochain tracé, à partir du bas de la page. */
  const feuille: { page: PDFPage; y: number } = { page: doc.addPage([A4.w, A4.h]), y: A4.h - M.top };
  // Appli HACCP, tour 31 : un dossier d'un an (plus de 1 000 pages) figeait le serveur 10 s pour tous les restaurants.
  // La fabrication rend la main toutes les 3 ms (10 avant) : une page des autres fait des dizaines d'allers-retours avec la
  // base, et chacun attend la pause suivante (C10-171).
  const souffler = souffleur();
  const nouvellePage = () => {
    feuille.page = doc.addPage([A4.w, A4.h]);
    feuille.y = A4.h - M.top;
  };
  const ensure = (h: number) => {
    if (feuille.y - h < M.bottom) nouvellePage();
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
      // Un ensemble plus large que la colonne se coupe quand même à ses espaces.
      const mots = raw.split(COUPURE).flatMap((m) => (pen.width(m, font, size) <= w ? [m] : m.split(/ +/)));
      for (const word of mots) {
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
      pen.draw(feuille.page, l, { x, y: feuille.y - size, size, font, color: rgb(0.08, 0.08, 0.1) });
      feuille.y -= lh;
    }
  };
  return Object.assign(feuille, { doc, pen, reg, bold, clean, width, souffler, nouvellePage, ensure, wrap, draw });
}
export type Feuille = Awaited<ReturnType<typeof nouvelleFeuille>>;
