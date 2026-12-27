/**
 * Bon de commande en PDF (v0.216, nouvelle mise en page v0.225 sur le modèle fourni par le porteur — mise en page seulement,
 * aux couleurs et au logo d'ALTAIR, jamais le nom ni l'apparence d'un autre logiciel) :
 * bandeau « BON DE COMMANDE » + numéro, date de commande / livraison souhaitée / code client, blocs Livré à / Facturé à /
 * Fournisseur, tableau Référence-Désignation | Qté | Colisage | Qté fact. | Unité fact. | P.U. HT | Total HT, totaux,
 * commentaire et pied « numéro · établi via ALTAIR » + « page x / y ».
 * Montants : chaînes décimales déjà calculées par le service (aucun flottant).
 */
import { fitText, canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { wrap } from "@/lib/compliance/posting-pdf";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { D } from "@/lib/finance";
import { logged } from "@/lib/fallback";
import { PRICE_TO_CONFIRM, isUnpriced, noPriceKnown, unpricedInTotal } from "./unpriced-note";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface OrderPdfLine {
  name: string;
  ref: string | null;
  /** Quantité commandée (nombre de colis, ou quantité dans l'unité du produit sans colisage). */
  quantity: string;
  /** Colisage (« Colis de 40 pièce ») ; null sans colisage. */
  packaging: string | null;
  /** Quantité et unité facturées (unité du produit) ; P.U. HT exprimé dans cette unité. */
  billedQuantity: string;
  billedUnit: string;
  unitPriceHt: string;
  lineHt: string;
}
export interface OrderPdfParty {
  name: string;
  lines: string[];
}
export interface OrderPdfData {
  number: string;
  orderedOn: string;
  deliveryOn: string;
  supplier: OrderPdfParty;
  delivery: OrderPdfParty;
  billing: OrderPdfParty;
  customerRef?: string | null;
  lines: OrderPdfLine[];
  linesHt: string;
  deliveryFeeHt: string | null;
  totalHt: string;
  /** TVA par taux d'après les produits (v0.290) ; TOTAL TTC imprimé seulement si tous les produits ont un taux ; frais de livraison à 20 % (v0.300). */
  vat?: { rates: { label: string; vat: string }[]; missing: number };
  comment: string | null;
  issuer: string;
}

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 36, top: 40, bottom: 52 };
// Couleurs du logo ALTAIR (marine, rouge) et encre de l'application.
const NAVY = rgb(0x0c / 255, 0x39 / 255, 0x74 / 255),
  RED = rgb(0xc4 / 255, 0x2f / 255, 0x33 / 255);
const INK = rgb(0x13 / 255, 0x21 / 255, 0x3f / 255),
  MUTED = rgb(0x56 / 255, 0x60 / 255, 0x79 / 255);
const RULE = rgb(0.88, 0.87, 0.84),
  SOFT = rgb(0xf4 / 255, 0xf0 / 255, 0xe6 / 255),
  WHITE = rgb(1, 1, 1);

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

let logoBytes: Promise<Uint8Array | null> | null = null;
/** Logo ALTAIR (public/brand/icon-192.png) ; absent → bandeau sans logo, jamais d'erreur. */
function altairLogo(): Promise<Uint8Array | null> {
  logoBytes ??= readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "public", "brand", "icon-192.png"))
    .then((b) => new Uint8Array(b))
    .catch(logged("order-pdf", null));
  return logoBytes;
}

export async function renderOrderPdf(d: OrderPdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Bon de commande ${d.number}`);
  doc.setAuthor(d.issuer);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, d, reg, bold);
  const png = await altairLogo();
  const logo: PDFImage | null = png ? await doc.embedPng(png).catch(logged("order-pdf", null)) : null;
  const charset = new Set(reg.getCharacterSet());
  const clean = (t: string) =>
    [...pdfCompose(t).replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[–—−]/g, "-")]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(reg, c) ? c : pdfFallback(c, charset)))
      .join("");
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const text = (t: string, x: number, yy: number, size: number, font: PDFFont = reg, color = INK) =>
    drawText(page, clean(t), { x, y: yy, size, font, color });
  const right = (t: string, xr: number, yy: number, size: number, font: PDFFont = reg, color = INK) =>
    text(t, xr - textWidth(font, clean(t), size), yy, size, font, color);
  const fit = (t: string, font: PDFFont, size: number, w: number) => fitText(font, clean(t), size, w);
  const W = A4.w - 2 * M.x;

  // Bandeau marine : logo, titre, numéro ; filet rouge du logo dessous.
  const banner = (first: boolean) => {
    const h = first ? 64 : 34;
    page.drawRectangle({ x: 0, y: A4.h - h, width: A4.w, height: h, color: NAVY });
    page.drawRectangle({ x: 0, y: A4.h - h - 3, width: A4.w, height: 3, color: RED });
    const lx = M.x;
    let tx = lx;
    if (logo) {
      const s = first ? 40 : 22;
      page.drawImage(logo, { x: lx, y: A4.h - h / 2 - s / 2, width: s, height: s });
      tx = lx + s + 12;
    }
    if (first) {
      text("BON DE COMMANDE", tx, A4.h - 30, 17, bold, WHITE);
      text(`N° ${d.number}`, tx, A4.h - 47, 10, reg, WHITE);
      right("ALTAIR", A4.w - M.x, A4.h - 30, 11, bold, WHITE);
      right(fit(d.issuer, reg, 8.5, 200), A4.w - M.x, A4.h - 45, 8.5, reg, WHITE);
    } else {
      text(`BON DE COMMANDE · N° ${d.number}`, tx, A4.h - 22, 10, bold, WHITE);
    }
    y = A4.h - h - 3 - 24;
  };
  const newPage = (first = false) => {
    page = doc.addPage([A4.w, A4.h]);
    pages.push(page);
    banner(first);
  };

  newPage(true);
  // Rangée d'informations : date de commande / livraison souhaitée / code client.
  const infos: [string, string][] = [
    ["DATE DE COMMANDE", frDate(d.orderedOn)],
    ["LIVRAISON SOUHAITÉE", frDate(d.deliveryOn)],
    ["CODE CLIENT", d.customerRef?.trim() || "-"],
  ];
  const cw = W / 3;
  page.drawRectangle({ x: M.x, y: y - 30, width: W, height: 42, color: SOFT });
  infos.forEach(([l, v], i) => {
    text(l, M.x + 12 + i * cw, y - 2, 7.5, bold, MUTED);
    text(fit(v, bold, 11, cw - 20), M.x + 12 + i * cw, y - 19, 11, bold, INK);
  });
  y -= 56;

  // Trois blocs : Livré à / Facturé à / Fournisseur.
  const parties: [string, OrderPdfParty][] = [
    ["LIVRÉ À", d.delivery],
    ["FACTURÉ À", d.billing],
    ["FOURNISSEUR", d.supplier],
  ];
  let yMin = y;
  parties.forEach(([label, p], i) => {
    const x = M.x + i * cw;
    text(label, x, y, 7.5, bold, NAVY);
    page.drawLine({ start: { x, y: y - 5 }, end: { x: x + cw - 14, y: y - 5 }, thickness: 1, color: NAVY });
    // Raison sociale et adresse entières : coupées, le livreur ne lisait ni la rue ni la fin du nom (tour 129).
    let yy = y - 19;
    for (const l of wrap(clean(p.name), bold, 9.5, cw - 14)) {
      text(l, x, yy, 9.5, bold);
      yy -= 12;
    }
    yy -= 1;
    for (const l of p.lines.slice(0, 6).flatMap((t) => wrap(clean(t), reg, 8.5, cw - 14))) {
      text(l, x, yy, 8.5, reg, MUTED);
      yy -= 11.5;
    }
    yMin = Math.min(yMin, yy);
  });
  y = yMin - 18;

  // Tableau. Bords droits des colonnes numériques.
  const c = {
    qty: M.x + W * 0.43,
    pack: M.x + W * 0.46,
    billed: M.x + W * 0.7,
    unit: M.x + W * 0.72,
    price: M.x + W * 0.88,
    total: M.x + W,
  };
  const header = () => {
    page.drawRectangle({ x: M.x, y: y - 7, width: W, height: 20, color: NAVY });
    const s = 7.5;
    text("RÉFÉRENCE / DÉSIGNATION", M.x + 8, y, s, bold, WHITE);
    right("QTÉ", c.qty, y, s, bold, WHITE);
    text("COLISAGE", c.pack, y, s, bold, WHITE);
    right("QTÉ FACT.", c.billed, y, s, bold, WHITE);
    text("UNITÉ FACT.", c.unit, y, s, bold, WHITE);
    right("P.U. HT", c.price, y, s, bold, WHITE);
    right("TOTAL HT", c.total - 8, y, s, bold, WHITE);
    y -= 26;
  };
  header();
  d.lines.forEach((l, i) => {
    // Nom entier : coupé à 38 lettres, « Huile d'olive vierge extra bio… » ne disait plus quel bidon livrer (C03-215).
    const name = wrap(clean(l.name), bold, 9, c.qty - M.x - 34);
    const pack = wrap(clean(l.packaging ?? "-"), reg, 8, c.billed - c.pack - 40);
    const h = Math.max((l.ref ? 30 : 22) + (name.length - 1) * 11, (l.ref ? 27 : 22) + (pack.length - 1) * 10);
    if (y - h < M.bottom + 30) {
      newPage();
      header();
    }
    if (i % 2 === 1) page.drawRectangle({ x: M.x, y: y - h + 12, width: W, height: h, color: SOFT });
    name.forEach((t, k) => text(t, M.x + 8, y - k * 11, 9, bold));
    if (l.ref)
      text(fit(`Réf. ${l.ref}`, reg, 7.5, c.qty - M.x - 40), M.x + 8, y - 12 - (name.length - 1) * 11, 7.5, reg, MUTED);
    const ym = l.ref ? y - 5 : y;
    right(qty(l.quantity), c.qty, ym, 9, bold);
    pack.forEach((t, k) => text(t, c.pack, ym - k * 10, 8, reg, MUTED));
    right(qty(l.billedQuantity), c.billed, ym, 8.5);
    text(fit(l.billedUnit, reg, 8, c.price - c.unit - 50), c.unit, ym, 8, reg, MUTED);
    const known = !isUnpriced(l.unitPriceHt);
    right(known ? unitEuros(l.unitPriceHt) : PRICE_TO_CONFIRM, c.price, ym, 8.5);
    right(known ? euros(l.lineHt) : "-", c.total - 8, ym, 9, bold);
    y -= h;
  });
  page.drawLine({ start: { x: M.x, y: y + 8 }, end: { x: M.x + W, y: y + 8 }, thickness: 0.6, color: RULE });
  y -= 8;

  const totalRow = (label: string, v: string, strong: boolean) => {
    if (y < M.bottom + 30) newPage();
    if (strong) {
      y -= 5; // le bandeau touchait la ligne du dessus
      page.drawRectangle({ x: c.unit - 6, y: y - 8, width: c.total - c.unit + 6, height: 22, color: NAVY });
      text(label, c.unit + 2, y, 9.5, bold, WHITE);
      right(v, c.total - 8, y, 10.5, bold, WHITE);
      y -= 26;
    } else {
      text(label, c.unit + 2, y, 9, reg, MUTED);
      right(v, c.total - 8, y, 9, reg);
      y -= 16;
    }
  };
  // Aucun prix connu : « TOTAL HT 0,00 € » se lisait « gratuit » chez le fournisseur (C03-351).
  const prices = d.lines.map((l) => l.unitPriceHt);
  const unknown = noPriceKnown(prices);
  if (d.deliveryFeeHt && new D(d.deliveryFeeHt).gt(0)) {
    totalRow("Sous-total HT", unknown ? PRICE_TO_CONFIRM : euros(d.linesHt), false);
    totalRow("Frais de livraison HT", euros(d.deliveryFeeHt), false);
  }
  totalRow("TOTAL HT", unknown ? PRICE_TO_CONFIRM : euros(d.totalHt), true);
  if (!unknown && d.vat && !d.vat.missing && d.vat.rates.length) {
    for (const r of d.vat.rates) totalRow(`TVA ${r.label}`, euros(r.vat), false);
    totalRow("TOTAL TTC", euros(d.vat.rates.reduce((a, r) => a.plus(r.vat), new D(d.totalHt)).toFixed(2)), true);
  }
  const without = unknown ? "" : unpricedInTotal(prices);
  if (without) {
    if (y < M.bottom) newPage();
    right(`Total ${without}`, c.total - 8, y, 8, reg);
    y -= 14;
  }
  if (d.comment?.trim()) {
    y -= 8;
    if (y < M.bottom + 40) newPage();
    text("COMMENTAIRE", M.x, y, 7.5, bold, NAVY);
    y -= 14;
    // La consigne de livraison en entier, sur autant de lignes qu'il faut : le fournisseur n'en lisait que le début.
    for (const raw of d.comment.trim().split(/\r?\n/))
      for (const l of raw.trim() ? wrap(clean(raw), reg, 9, W) : [""]) {
        if (y < M.bottom) newPage();
        text(l, M.x, y, 9, reg, INK);
        y -= 12.5;
      }
  }
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M.x, y: 40 }, end: { x: A4.w - M.x, y: 40 }, thickness: 0.5, color: RULE });
    const t = `${i + 1} / ${pages.length}`;
    drawText(p, t, { x: A4.w - M.x - textWidth(reg, t, 8), y: 26, size: 8, font: reg, color: INK });
    drawText(p, clean(`${d.number} · Établi via ALTAIR pour ${d.delivery.name}`).slice(0, 110), {
      x: M.x,
      y: 26,
      size: 7.5,
      font: reg,
      color: MUTED,
    });
  });
  return enregistrerPdf(doc);
}
