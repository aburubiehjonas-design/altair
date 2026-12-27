/**
 * Facture d'ALTAIR en PDF : une page, le logo, l'essentiel en grand, et les mentions obligatoires en petit au pied
 * (Code de commerce, art. L441-9, D441-5, R123-237 ; CGI, ann. II, art. 242 nonies A).
 */
import "@/lib/documents/pdf-rapide";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { pdfPen } from "@/lib/documents/pdf-scripts";
import { pdfText } from "@/lib/documents/pdf-text";
import { LOGO_PNG, LOGO_RATIO } from "./logo";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export type InvoiceSheet = {
  title: string;
  number: string;
  author: string;
  buyer: { name: string; lines: string[] };
  /** Date, période, restaurant : un libellé et sa valeur. */
  facts: [string, string][];
  /** Montant en grand, et ce qu'il reste à faire en une ligne. */
  amount: string;
  status: string;
  rows: { label: string; quantity: string; vat: string; amount: string }[];
  totals: [string, string][];
  total: [string, string];
  payment: { title: string; lines: [string, string][] } | null;
  legal: string[];
};

const W = 595.28;
const H = 841.89;
const LEFT = 56;
const RIGHT = W - 56;
const INNER = RIGHT - LEFT;
const INK = rgb(0.06, 0.11, 0.21);
const NAVY = rgb(0.047, 0.224, 0.455);
const GREY = rgb(0.42, 0.46, 0.54);
const LINE = rgb(0.89, 0.9, 0.92);
const SOFT = rgb(0.965, 0.97, 0.98);
type Ink = typeof INK;

export async function drawInvoice(s: InvoiceSheet): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${s.title} ${s.number}`);
  doc.setAuthor(s.author);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  doc.setLanguage("fr-FR");
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pen = await pdfPen(doc, s, reg, bold);
  const known = new Set(reg.getCharacterSet());
  const clean = (t: string) =>
    [...t.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\u2212/g, "-")]
      .map((c) => (known.has(c.codePointAt(0)!) || pen.knows(c) ? c : pdfText(c, known)))
      .join("");
  let page: PDFPage = doc.addPage([W, H]);

  const text = (t: string, x: number, y: number, size: number, font: PDFFont = reg, color: Ink = INK) =>
    pen.draw(page, clean(t), { x, y, size, font, color });
  const right = (t: string, x: number, y: number, size: number, font: PDFFont = reg, color: Ink = INK) =>
    text(t, x - pen.width(clean(t), font, size), y, size, font, color);
  const wrap = (t: string, w: number, size: number, font: PDFFont = reg): string[] => {
    const out: string[] = [];
    let line = "";
    for (const word of clean(t).split(/\s+/)) {
      let rest = word;
      const next = line ? `${line} ${word}` : word;
      if (pen.width(next, font, size) <= w) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      // Mot plus large que sa colonne : coupé, jamais débordant.
      while (pen.width(rest, font, size) > w) {
        let n = rest.length - 1;
        while (n > 1 && pen.width(rest.slice(0, n), font, size) > w) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    return [...out, line];
  };
  const rule = (y: number) =>
    page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness: 0.6, color: LINE });

  // En-tête : le logo à gauche, le numéro à droite.
  const logo = await doc.embedPng(Buffer.from(LOGO_PNG, "base64"));
  page.drawImage(logo, { x: LEFT, y: H - 82, width: 26 * LOGO_RATIO, height: 26 });
  right(s.title, RIGHT, H - 66, 11, bold);
  right(s.number, RIGHT, H - 81, 10, reg, GREY);

  // Le montant, puis ce qu'il reste à faire.
  text(s.amount, LEFT, H - 168, 34, bold, NAVY);
  let y = H - 190;
  for (const l of wrap(s.status, INNER, 11)) {
    text(l, LEFT, y, 11, reg, GREY);
    y -= 15;
  }

  // À qui, et pour quand.
  y -= 25;
  const middle = LEFT + INNER / 2 + 12;
  let a = y;
  text("Facturé à", LEFT, a, 8.5, reg, GREY);
  a -= 16;
  const half = INNER / 2 - 12;
  for (const l of wrap(s.buyer.name, half, 10.5, bold)) {
    text(l, LEFT, a, 10.5, bold);
    a -= 14;
  }
  for (const l of s.buyer.lines.flatMap((t) => wrap(t, half, 9.5))) {
    text(l, LEFT, a, 9.5, reg, GREY);
    a -= 13.5;
  }
  let b = y;
  for (const [label, value] of s.facts) {
    text(label, middle, b, 9.5, reg, GREY);
    for (const l of wrap(value, RIGHT - middle - 78, 9.5)) {
      right(l, RIGHT, b, 9.5);
      b -= 13.5;
    }
    b -= 3.5;
  }

  // Le détail.
  y = Math.min(a, b) - 24;
  const COL = { quantity: RIGHT - 142, vat: RIGHT - 92 };
  const head = () => {
    text("Description", LEFT, y, 8.5, reg, GREY);
    right("Qté", COL.quantity, y, 8.5, reg, GREY);
    right("TVA", COL.vat, y, 8.5, reg, GREY);
    right("Montant HT", RIGHT, y, 8.5, reg, GREY);
    y -= 10;
    rule(y);
  };
  const room = (h: number, again = false) => {
    if (y - h > 110) return;
    page = doc.addPage([W, H]);
    y = H - 72;
    if (again) head();
  };
  head();
  for (const r of s.rows) {
    const lines = wrap(r.label, COL.quantity - LEFT - 40, 10);
    room(lines.length * 14 + 14, true);
    y -= 19;
    right(r.quantity, COL.quantity, y, 10, reg, GREY);
    right(r.vat, COL.vat, y, 10, reg, GREY);
    right(r.amount, RIGHT, y, 10);
    lines.forEach((l, i) => text(l, LEFT, y - i * 14, 10));
    y -= (lines.length - 1) * 14 + 11;
    rule(y);
  }

  // Les totaux.
  room(80);
  y -= 24;
  for (const [label, value] of s.totals) {
    text(label, middle, y, 10, reg, GREY);
    right(value, RIGHT, y, 10);
    y -= 17;
  }
  y -= 5;
  text(s.total[0], middle, y, 12, bold);
  right(s.total[1], RIGHT, y, 12, bold);

  // Comment c'est payé.
  if (s.payment) {
    const rows = s.payment.lines.map(([label, value]) => ({ label, value: wrap(value, INNER - 32 - 130, 9.5) }));
    const h = 42 + rows.reduce((n, r) => n + r.value.length * 14 + 2, 0);
    room(h + 36);
    y -= 36;
    page.drawRectangle({ x: LEFT, y: y - h, width: INNER, height: h, color: SOFT });
    let p = y - 23;
    text(s.payment.title, LEFT + 16, p, 10.5, bold);
    p -= 19;
    for (const r of rows) {
      text(r.label, LEFT + 16, p, 9.5, reg, GREY);
      for (const l of r.value) {
        text(l, LEFT + 146, p, 9.5);
        p -= 14;
      }
      p -= 2;
    }
  }

  // Les mentions obligatoires, au pied de la dernière page.
  const legal = s.legal.flatMap((t) => wrap(t, INNER, 7));
  let foot = 40 + (legal.length - 1) * 10;
  rule(foot + 16);
  for (const l of legal) {
    text(l, LEFT, foot, 7, reg, GREY);
    foot -= 10;
  }
  return enregistrerPdf(doc);
}
