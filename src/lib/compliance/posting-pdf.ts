/**
 * Affiche imprimable (A4 ou A3, portrait) avec pdf-lib et les polices standard : titre en grand, corps, établissement,
 * pied de page « modèle à valider » et date de mise à jour. Les caractères hors WinAnsi sont remplacés.
 * v0.409 : texte long sur plusieurs pages (rien n'est coupé), références légales, QR codes vers le texte officiel à jour et
 * ligne « Date et signature » quand la loi la demande.
 */
import { fittingLength, canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { souffleur } from "@/lib/web/souffleur";
import { PAPER, POSTING_DISCLAIMER, type Paper } from "./postings";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface PosterInput {
  title: string;
  lines: string[];
  establishment: string;
  updatedOn: string;
  officialNote?: string | null;
  refs?: readonly string[];
  qr?: readonly { label: string; url: string }[];
  signature?: boolean;
}

export function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  // Les retours à la ligne des champs longs sont gardés (découpés ensuite par wrap) : ils ne font pas partie du jeu de la police.
  return (t: string) =>
    [...pdfCompose(t).replace(/\r\n?/g, "\n").replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"')]
      .map((c) => (c === "\n" || charset.has(c.codePointAt(0)!) || canDraw(font, c) ? c : pdfFallback(c, charset)))
      .join("");
}

export function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    for (const word of raw.split(/ +/)) {
      const t = line ? `${line} ${word}` : word;
      if (textWidth(font, t, size) <= width) {
        line = t;
        continue;
      }
      if (line) out.push(line);
      line = word;
      // Mot plus large que la ligne (adresse de site) : coupé, sinon il sortait de la feuille (C05-070).
      while (textWidth(font, line, size) > width && line.length > 1) {
        const n = fittingLength(font, line, size, width);
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}

const INK = rgb(0.08, 0.08, 0.1),
  GREY = rgb(0.35, 0.35, 0.4);

async function drawPoster(
  doc: PDFDocument,
  size: readonly [number, number],
  p: PosterInput,
  reg: PDFFont,
  bold: PDFFont,
  scale: number,
) {
  const clean = cleaner(reg);
  const m = 48 * scale;
  const W = size[0],
    H = size[1],
    w = W - 2 * m;
  const qrs: { label: string; img: PDFImage }[] = [];
  for (const q of p.qr ?? [])
    qrs.push({
      label: q.label,
      img: await doc.embedPng(await QRCode.toBuffer(q.url, { type: "png", margin: 1, width: 300 })),
    });
  const qrSize = 92 * scale;
  const foot = [
    ...(p.refs?.length ? [`Références : ${p.refs.join(" ; ")}`] : []),
    `Mis à jour le ${p.updatedOn.split("-").reverse().join("/")}`,
    POSTING_DISCLAIMER,
    ...(p.officialNote ? [p.officialNote] : []),
  ];
  const footLines = foot.flatMap((f) => wrap(clean(f), reg, 8 * scale, w));
  const footH = footLines.length * 8 * scale * 1.35 + 14 * scale;

  // Taille du corps : 17 pt, réduite jusqu'à 9 pt pour tenir sur une page ; au-delà, pages suivantes.
  const bottomReserve = footH + (qrs.length ? qrSize + 26 * scale : 0) + (p.signature ? 50 * scale : 0);
  let body = 17;
  const heightOf = (sz: number) =>
    p.lines.reduce((h, l) => h + wrap(clean(l), reg, sz * scale, w).length * sz * scale * 1.45 + 8 * scale, 0);
  const headH =
    (10 + 6 + 24) * scale +
    wrap(clean(p.title.toUpperCase()), bold, 30 * scale, w).length * 30 * scale * 1.3 +
    wrap(clean(p.establishment), reg, 14 * scale, w).length * 14 * scale * 1.3;
  const available = H - m - headH - (m + footH + 8 * scale) - bottomReserve;
  while (body > 9 && heightOf(body) > available) body -= 1;
  const bs = body * scale;

  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  const frame = (pg: PDFPage) => {
    pg.drawRectangle({ x: m / 2, y: m / 2, width: W - m, height: H - m, borderColor: INK, borderWidth: 2 * scale });
    let fy = m + 10 * scale;
    for (const l of [...footLines].reverse()) {
      drawText(pg, l, { x: m, y: fy, size: 8 * scale, font: reg, color: GREY });
      fy += 8 * scale * 1.35;
    }
  };
  const center = (t: string, font: PDFFont, sz: number) => {
    for (const l of wrap(clean(t), font, sz, w)) {
      drawText(page, l, { x: m + (w - textWidth(font, l, sz)) / 2, y: y - sz, size: sz, font, color: INK });
      y -= sz * 1.3;
    }
  };
  const head = (suite: boolean) => {
    frame(page);
    y = H - m - 10 * scale;
    center(suite ? `${p.title.toUpperCase()} (suite)` : p.title.toUpperCase(), bold, (suite ? 20 : 30) * scale);
    y -= 6 * scale;
    center(p.establishment, reg, 14 * scale);
    y -= 24 * scale;
  };
  head(false);
  const limit = () => m + footH + 8 * scale;
  for (const line of p.lines) {
    for (const l of wrap(clean(line), reg, bs, w)) {
      if (y - bs < limit()) {
        page = doc.addPage([W, H]);
        head(true);
      }
      drawText(page, l, { x: m, y: y - bs, size: bs, font: reg, color: INK });
      y -= bs * 1.45;
    }
    y -= 8 * scale;
  }
  if (p.signature) {
    if (y - 40 * scale < limit()) {
      page = doc.addPage([W, H]);
      head(true);
    }
    y -= 10 * scale;
    drawText(page, clean("Date : ____ / ____ / ________        Signature de l'employeur :"), {
      x: m,
      y: y - 12 * scale,
      size: 12 * scale,
      font: bold,
      color: INK,
    });
    y -= 40 * scale;
  }
  if (qrs.length) {
    if (y - qrSize - 20 * scale < limit()) {
      page = doc.addPage([W, H]);
      head(true);
    }
    const gap = 30 * scale,
      total = qrs.length * qrSize + (qrs.length - 1) * gap;
    let x = m + (w - total) / 2;
    const top = y - 6 * scale;
    for (const q of qrs) {
      page.drawImage(q.img, { x, y: top - qrSize, width: qrSize, height: qrSize });
      const lines = wrap(clean(q.label), reg, 8 * scale, qrSize + gap - 6 * scale);
      lines.forEach((l, i) =>
        drawText(page, l, {
          x: x + (qrSize - textWidth(reg, l, 8 * scale)) / 2,
          y: top - qrSize - 10 * scale - i * 9 * scale,
          size: 8 * scale,
          font: reg,
          color: GREY,
        }),
      );
      x += qrSize + gap;
    }
  }
}

/** Un PDF de une ou plusieurs affiches (une par page, plus si le texte est long), au format choisi. */
export async function renderPosters(posters: PosterInput[], paper: Paper, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setLanguage("fr-FR");
  doc.setAuthor("ALTAIR");
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, [posters, title], reg, bold);
  const size = PAPER[paper];
  const scale = paper === "A3" ? Math.SQRT2 : 1;
  // Toutes les affiches d'un coup : les autres personnes sont servies entre deux affiches (C10-116).
  const souffler = souffleur();
  for (const p of posters) {
    await souffler();
    await drawPoster(doc, size, p, reg, bold, scale);
  }
  return enregistrerPdf(doc);
}
