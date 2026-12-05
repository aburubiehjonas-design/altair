/**
 * Bon de commande en PDF (v0.216, demande du porteur avec un modèle) : titre, numéro et date de commande, date de livraison
 * souhaitée, adresse du fournisseur, adresse de livraison (l'établissement), tableau Article (référence dessous) /
 * Conditionnement / Prix HT / Quantité / Total HT, total HT, commentaire et pied « page x / y ».
 * Mise en page seulement inspirée du modèle : en-tête de l'établissement qui commande, jamais celui d'un autre logiciel.
 * Montants : chaînes décimales déjà calculées par le service (aucun flottant).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { D } from "@/lib/finance";

export interface OrderPdfLine { name: string; ref: string | null; packaging: string; unitPriceHt: string; quantity: string; lineHt: string }
export interface OrderPdfData {
  number: string; orderedOn: string; deliveryOn: string;
  supplier: { name: string; lines: string[] };
  delivery: { name: string; lines: string[] };
  customerRef?: string | null;
  lines: OrderPdfLine[];
  linesHt: string; deliveryFeeHt: string | null; totalHt: string;
  comment: string | null;
  issuer: string;
}

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 40, top: 48, bottom: 56 };
const INK = rgb(0.08, 0.08, 0.1), MUTED = rgb(0.42, 0.42, 0.46), RULE = rgb(0.85, 0.85, 0.87);

/** « 12.5 » → « 12,50 € » (deux décimales, espace des milliers). */
export function euros(v: string): string {
  const [i = "0", f = "00"] = new D(v).toDecimalPlaces(2).toFixed(2).split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${f} €`;
}
/** Prix unitaire : 2 décimales, jusqu'à 4 si nécessaire (« 0,1234 € »). */
export function unitEuros(v: string): string {
  const d = new D(v);
  const s = d.toDecimalPlaces(4).toFixed(d.toDecimalPlaces(2).eq(d.toDecimalPlaces(4)) ? 2 : 4);
  const [i = "0", f = ""] = s.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${f} €`;
}
/** Quantité sans zéros inutiles, virgule décimale. */
export function qty(v: string): string {
  return new D(v).toDecimalPlaces(3).toString().replace(".", ",");
}
const frDate = (iso: string) => iso.split("-").reverse().join("/");

export async function renderOrderPdf(d: OrderPdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Bon de commande ${d.number}`); doc.setAuthor(d.issuer); doc.setCreator("ALTAIR"); doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(reg.getCharacterSet());
  const clean = (t: string) => [...t.replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[–—−]/g, "-")].map((c) => (charset.has(c.codePointAt(0)!) ? c : "?")).join("");
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const newPage = () => { page = doc.addPage([A4.w, A4.h]); pages.push(page); y = A4.h - M.top; };
  const text = (t: string, x: number, yy: number, size: number, font: PDFFont = reg, color = INK) => page.drawText(clean(t), { x, y: yy, size, font, color });
  const right = (t: string, xr: number, yy: number, size: number, font: PDFFont = reg, color = INK) => text(t, xr - font.widthOfTextAtSize(clean(t), size), yy, size, font, color);
  const fit = (t: string, font: PDFFont, size: number, w: number) => {
    let s = clean(t);
    if (font.widthOfTextAtSize(s, size) <= w) return s;
    while (s.length > 1 && font.widthOfTextAtSize(`${s}…`.replace("…", "..."), size) > w) s = s.slice(0, -1);
    return `${s}...`;
  };
  const W = A4.w - 2 * M.x, colR = M.x + W / 2 + 10;

  newPage();
  text("Bon de commande", M.x, y - 20, 20);
  y -= 50;
  const field = (label: string, lines: string[], x: number, yy: number) => {
    text(label, x, yy, 9, bold);
    lines.forEach((l, i) => text(fit(l, reg, 9, W / 2 - 20), x, yy - 14 - i * 12.5, 9, reg, MUTED));
    return yy - 14 - lines.length * 12.5;
  };
  const yA = field("Numéro de commande :", [d.number], M.x, y);
  let yB = field("Date de la commande :", [frDate(d.orderedOn)], colR, y);
  yB = field("Date de livraison souhaitée :", [frDate(d.deliveryOn)], colR, yB - 12);
  if (d.customerRef) field("Numéro client :", [d.customerRef], M.x, yA - 12);
  y = Math.min(yA - (d.customerRef ? 40 : 0), yB) - 16;
  const ySup = field("Adresse du fournisseur :", [d.supplier.name, ...d.supplier.lines], M.x, y);
  const yDel = field("Adresse de livraison :", [d.delivery.name, ...d.delivery.lines], colR, y);
  y = Math.min(ySup, yDel) - 22;

  // Tableau : Article | Conditionnement | Prix HT | Quantité | Total HT (bords droits des colonnes numériques).
  const cols = { pack: M.x + W * 0.66, price: M.x + W * 0.77, qty: M.x + W * 0.88, total: M.x + W };
  const header = () => {
    text("Article", M.x, y, 9.5, bold);
    right("Conditionnement", cols.pack, y, 9.5, bold); right("Prix HT", cols.price, y, 9.5, bold);
    right("Quantité", cols.qty, y, 9.5, bold); right("Total HT", cols.total, y, 9.5, bold);
    y -= 8; page.drawLine({ start: { x: M.x, y }, end: { x: M.x + W, y }, thickness: 0.6, color: RULE }); y -= 16;
  };
  header();
  for (const l of d.lines) {
    const h = l.ref ? 32 : 24;
    if (y - h < M.bottom + 40) { newPage(); header(); }
    text(fit(l.name, bold, 9, W * 0.5), M.x, y, 9, bold);
    if (l.ref) text(fit(l.ref, reg, 8.5, W * 0.5), M.x, y - 13, 8.5, reg, MUTED);
    const ym = l.ref ? y - 6 : y;
    right(fit(l.packaging, reg, 8.5, W * 0.15), cols.pack, ym, 8.5, reg, MUTED);
    right(unitEuros(l.unitPriceHt), cols.price, ym, 8.5, reg, MUTED);
    right(qty(l.quantity), cols.qty, ym, 9, bold);
    right(euros(l.lineHt), cols.total, ym, 9, bold);
    y -= h - 8;
    page.drawLine({ start: { x: M.x, y }, end: { x: M.x + W, y }, thickness: 0.5, color: RULE });
    y -= 16;
  }
  const totalRow = (label: string, v: string, strong: boolean) => {
    if (y < M.bottom + 20) newPage();
    right(label, cols.qty, y, 9.5, strong ? bold : reg); right(euros(v), cols.total, y, 9.5, strong ? bold : reg); y -= 16;
  };
  if (d.deliveryFeeHt && new D(d.deliveryFeeHt).gt(0)) { totalRow("Sous-total HT", d.linesHt, false); totalRow("Frais de livraison HT", d.deliveryFeeHt, false); }
  totalRow("Total HT", d.totalHt, true);
  if (d.comment?.trim()) {
    y -= 10;
    if (y < M.bottom + 40) newPage();
    text("Commentaire :", M.x, y, 9, bold); y -= 14;
    for (const raw of d.comment.trim().split("\n").slice(0, 12)) { if (y < M.bottom) newPage(); text(fit(raw, reg, 9, W), M.x, y, 9, reg, MUTED); y -= 12.5; }
  }
  pages.forEach((p, i) => {
    const t = `${i + 1} / ${pages.length}`;
    p.drawText(t, { x: A4.w - M.x - reg.widthOfTextAtSize(t, 8), y: 28, size: 8, font: reg, color: INK });
    p.drawText(clean(`${d.issuer} · bon ${d.number}`), { x: M.x, y: 28, size: 7.5, font: reg, color: MUTED });
  });
  return doc.save();
}
