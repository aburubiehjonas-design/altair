/** Fiche urgences A4 (v0.801) : numéros nationaux, adresse à donner aux secours et dépanneurs du restaurant, à coller près du téléphone. */
import { drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { cleaner, wrap } from "@/lib/compliance/posting-pdf";
import { NATIONAL_EMERGENCY, formatPhone, tradeOf } from "./directory";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface EmergencySheet {
  establishment: string;
  address: string | null;
  /** Parties absentes de l'adresse, laissées à remplir à la main. */
  missing: readonly string[];
  contacts: { name: string; trade: string; phone: string | null; note: string | null }[];
}

const W = 595.28,
  H = 841.89,
  M = 44;
const INK = rgb(0.06, 0.11, 0.21),
  GREY = rgb(0.35, 0.38, 0.44),
  NAVY = rgb(0.04, 0.13, 0.28),
  RED = rgb(0.72, 0.13, 0.13),
  LINE = rgb(0.85, 0.87, 0.9),
  WHITE = rgb(1, 1, 1);

export async function emergencyPdf(s: EmergencySheet, updatedOn: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Numéros d'urgence · ${s.establishment}`);
  doc.setLanguage("fr-FR");
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, [s, updatedOn], reg, bold);
  const clean = cleaner(reg);
  const w = W - 2 * M;
  let page: PDFPage = doc.addPage([W, H]);
  const text = (t: string, x: number, y: number, size: number, font: PDFFont = reg, color = INK) =>
    drawText(page, clean(t).replaceAll("\n", " "), { x, y, size, font, color });
  const foot = () =>
    text(`Mis à jour le ${updatedOn.split("-").reverse().join("/")} · ${s.establishment}`, M, 28, 9, reg, GREY);

  page.drawRectangle({ x: 0, y: H - 104, width: W, height: 104, color: NAVY });
  text("En cas d'urgence", M, H - 52, 30, bold, WHITE);
  text("À garder près du téléphone", M, H - 78, 13, reg, WHITE);
  let y = H - 134;
  const box = (w - 3 * 12) / 4;
  NATIONAL_EMERGENCY.forEach((n, i) => {
    const x = M + i * (box + 12);
    page.drawRectangle({ x, y: y - 74, width: box, height: 74, borderColor: RED, borderWidth: 1.6 });
    text(n.phone, x + (box - textWidth(bold, n.phone, 32)) / 2, y - 40, 32, bold, RED);
    text(n.label, x + (box - textWidth(reg, clean(n.label), 11)) / 2, y - 60, 11);
  });
  y -= 102;
  text("Notre adresse, à donner aux secours", M, y, 11, reg, GREY);
  y -= 20;
  for (const l of wrap(clean(`${s.establishment}${s.address ? `, ${s.address}` : ""}`), bold, 15, w)) {
    text(l, M, y, 15, bold);
    y -= 20;
  }
  for (const part of s.missing) {
    const label = `${part} : à compléter à la main`;
    text(label, M, y - 4, 11, reg, RED);
    const x = M + textWidth(reg, clean(label), 11) + 10;
    page.drawLine({ start: { x, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.8, color: INK });
    y -= 26;
  }
  y -= 14;
  text("Nos dépanneurs", M, y, 17, bold);
  y -= 12;
  if (!s.contacts.length) {
    text("Donnée manquante : aucun contact n'est marqué « En urgence » dans l'annuaire.", M, y - 16, 11, reg, RED);
  }
  for (const c of s.contacts) {
    const phone = c.phone ?? "Donnée manquante";
    const pw = textWidth(bold, clean(phone).replaceAll("\n", " "), 21);
    const left = w - pw - 16;
    // Note entière : elle porte souvent le numéro de contrat ou le code de la porte.
    const lines = wrap(
      clean(
        [c.phone && !formatPhone(c.phone) ? "Numéro à vérifier" : null, c.name, c.note].filter(Boolean).join(" · "),
      ),
      reg,
      11,
      left,
    );
    const h = 54 + (lines.length - 1) * 14;
    if (y - h < 50) {
      foot();
      page = doc.addPage([W, H]);
      y = H - 60;
    }
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
    text(wrap(clean(tradeOf(c.trade).label), bold, 14, left)[0]!, M, y - 22, 14, bold);
    lines.forEach((l, i) => text(l, M, y - 40 - i * 14, 11, reg, GREY));
    text(phone, W - M - pw, y - 34, 21, bold);
    y -= h;
  }
  foot();
  return enregistrerPdf(doc);
}
