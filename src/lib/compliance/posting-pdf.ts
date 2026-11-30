/**
 * Affiche imprimable (A4 ou A3, portrait) avec pdf-lib et les polices standard : titre en grand, corps, établissement,
 * pied de page « modèle à valider » et date de mise à jour. Les caractères hors WinAnsi sont remplacés.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { PAPER, POSTING_DISCLAIMER, type Paper } from "./postings";

export interface PosterInput { title: string; lines: string[]; establishment: string; updatedOn: string; officialNote?: string | null }

function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  // Les retours à la ligne des champs longs sont gardés (découpés ensuite par wrap) : ils ne font pas partie du jeu de la police.
  return (t: string) => [...t.replace(/\r\n?/g, "\n").replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"')].map((c) => (c === "\n" || charset.has(c.codePointAt(0)!) ? c : "?")).join("");
}

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    for (const word of raw.split(/ +/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= width || !line) line = t;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

function drawPoster(page: PDFPage, p: PosterInput, reg: PDFFont, bold: PDFFont, scale: number) {
  const { width: W, height: H } = page.getSize();
  const m = 48 * scale, w = W - 2 * m;
  const clean = cleaner(reg);
  const color = rgb(0.08, 0.08, 0.1);
  page.drawRectangle({ x: m / 2, y: m / 2, width: W - m, height: H - m, borderColor: color, borderWidth: 2 * scale });
  let y = H - m - 10 * scale;
  const center = (t: string, font: PDFFont, size: number) => {
    for (const l of wrap(clean(t), font, size, w)) {
      page.drawText(l, { x: m + (w - font.widthOfTextAtSize(l, size)) / 2, y: y - size, size, font, color });
      y -= size * 1.3;
    }
  };
  center(p.title.toUpperCase(), bold, 30 * scale);
  y -= 6 * scale;
  center(p.establishment, reg, 14 * scale);
  y -= 24 * scale;
  for (const line of p.lines) {
    for (const l of wrap(clean(line), reg, 17 * scale, w)) {
      if (y < m + 90 * scale) break;
      page.drawText(l, { x: m, y: y - 17 * scale, size: 17 * scale, font: reg, color });
      y -= 17 * scale * 1.45;
    }
    y -= 8 * scale;
  }
  let fy = m + 10 * scale;
  const foot = [`Mis à jour le ${p.updatedOn.split("-").reverse().join("/")}`, POSTING_DISCLAIMER, ...(p.officialNote ? [p.officialNote] : [])];
  for (const f of foot.reverse()) {
    for (const l of wrap(clean(f), reg, 8 * scale, w).reverse()) {
      page.drawText(l, { x: m, y: fy, size: 8 * scale, font: reg, color: rgb(0.35, 0.35, 0.4) });
      fy += 8 * scale * 1.35;
    }
  }
}

/** Un PDF de une ou plusieurs affiches (une par page), au format choisi. */
export async function renderPosters(posters: PosterInput[], paper: Paper, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setAuthor("ALTAIR"); doc.setCreator("ALTAIR"); doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const size = PAPER[paper];
  const scale = paper === "A3" ? Math.SQRT2 : 1;
  for (const p of posters) drawPoster(doc.addPage([size[0], size[1]]), p, reg, bold, scale);
  return doc.save();
}
