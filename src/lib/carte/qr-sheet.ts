/**
 * Ma carte en ligne (v0.379) : planche A4 de quatre chevalets A6 (105 × 148 mm) à découper, avec le QR code de la carte.
 * QR code en chemins vectoriels (net à toutes les tailles). Couleurs ALTAIR (marine et rouge). Rien n'est envoyé.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { qrPath } from "@/lib/reputation/review-card";

const MM = 72 / 25.4;
const NAVY = rgb(0.047, 0.157, 0.31);
const RED = rgb(0.78, 0.11, 0.16);
const GREY = rgb(0.4, 0.42, 0.47);

/** Coupe un texte trop long pour la largeur (points) avec « … ». */
function fit(font: PDFFont, text: string, size: number, max: number): string {
  if (font.widthOfTextAtSize(text, size) <= max) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Caractères que les polices standard du PDF (WinAnsi) savent écrire. */
const winAnsi = (s: string) => s.normalize("NFC").replace(/[’‘]/g, "'").replace(/[“”«»]/g, '"').replace(/[^\x20-\x7e -ÿ€œŒ…–—]/g, "");

function tent(page: PDFPage, ox: number, oy: number, o: { name: string; title: string; url: string; allergens: boolean }, fonts: { bold: PDFFont; reg: PDFFont }) {
  const W = 105 * MM, H = 148 * MM;
  const center = (text: string, y: number, size: number, font: PDFFont, color = NAVY) => {
    const t = fit(font, winAnsi(text), size, W - 16 * MM);
    page.drawText(t, { x: ox + (W - font.widthOfTextAtSize(t, size)) / 2, y: oy + y, size, font, color });
  };
  page.drawRectangle({ x: ox + 8 * MM, y: oy + H - 12 * MM, width: W - 16 * MM, height: 1.6 * MM, color: NAVY });
  page.drawRectangle({ x: ox + 8 * MM, y: oy + H - 12 * MM, width: 18 * MM, height: 1.6 * MM, color: RED });
  center(o.name, H - 26 * MM, 15, fonts.bold);
  center("Notre carte", H - 36 * MM, 22, fonts.bold, RED);
  const qr = qrPath(o.url);
  const side = 52 * MM, scale = side / qr.size;
  const qx = ox + (W - side) / 2, qy = oy + H - 44 * MM;
  page.drawRectangle({ x: qx - 3 * MM, y: qy - side - 3 * MM, width: side + 6 * MM, height: side + 6 * MM, color: rgb(1, 1, 1), borderColor: NAVY, borderWidth: 0.8 });
  page.drawSvgPath(qr.d, { x: qx, y: qy, scale, color: rgb(0, 0, 0) });
  center("Scannez avec l'appareil photo", H - 108 * MM, 10.5, fonts.reg);
  center("de votre téléphone", H - 113 * MM, 10.5, fonts.reg);
  if (o.title && o.title.toLowerCase() !== "ma carte") center(o.title, H - 122 * MM, 9, fonts.reg, GREY);
  center(o.allergens ? "Allergènes : sur la carte en ligne ou auprès du personnel" : "Allergènes : demandez au personnel", 12 * MM, 7.5, fonts.reg, GREY);
  center("Carte imprimée disponible sur demande", 8 * MM, 7.5, fonts.reg, GREY);
}

export async function qrSheetPdf(o: { name: string; title: string; url: string; allergens: boolean }): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.setTitle(`QR code de la carte · ${o.name}`);
  d.setCreator("ALTAIR");
  const page = d.addPage([210 * MM, 297 * MM]);
  const fonts = { bold: await d.embedFont(StandardFonts.HelveticaBold), reg: await d.embedFont(StandardFonts.Helvetica) };
  const W = 105 * MM, H = 148 * MM, y0 = (297 - 296) / 2 * MM;
  for (const [cx, cy] of [[0, 1], [1, 1], [0, 0], [1, 0]] as const) tent(page, cx * W, y0 + cy * H, o, fonts);
  // Traits de coupe (gris clair, pointillés).
  const cut = { color: rgb(0.78, 0.8, 0.84), thickness: 0.5, dashArray: [3, 3] };
  page.drawLine({ start: { x: W, y: 0 }, end: { x: W, y: 297 * MM }, ...cut });
  page.drawLine({ start: { x: 0, y: y0 + H }, end: { x: 210 * MM, y: y0 + H }, ...cut });
  return d.save();
}
