/** Exports HACCP fictifs (aucune donnée réelle, aucun logiciel nommé), dans les formes que prennent les vrais exports. */
import { PDFDocument, StandardFonts } from "pdf-lib";

export const TEMP_HEAD = [
  "Date et Heure",
  "Équipement",
  "Type d'équipement",
  "Température",
  "Conforme / Non Conforme",
  "Fait par",
  "Date de création",
];
export const TEMP_ROWS = [
  ["07/11/2026 08:42", "Frigo bar", "Froid positif", "3.50", "Conforme", "Camille", "07/11/2026 08:43"],
  ["07/11/2026 08:43", "Congélateur 1", "Froid négatif", "-22.00", "Conforme", "Camille", "07/11/2026 08:43"],
  ["08/11/2026 21:05", "Frigo bar", "Froid positif", "9.10", "Non conforme", "Sacha", "08/11/2026 21:06"],
];
export const CLEAN_HEAD = ["Date et Heure", "Zone", "Poste(s)", "Fait par", "Date de création"];
export const CLEAN_ROWS = [
  ["07/11/2026 23:10", "Cuisine", "Plan de travail, sols", "Sacha", "07/11/2026 23:10"],
  ["08/11/2026 23:02", "Bar", "Tireuse", "Camille", "08/11/2026 23:02"],
];
export const TRACE_HEAD = [
  "Date",
  "Utilisation",
  "Catégorie",
  "Nom du Produit",
  "Marque",
  "Poids / Volume",
  "DLC",
  "DLC conforme / non conforme",
  "N° de lot",
  "Réalisé par",
];
export const TRACE_ROWS = [
  [
    "07/11/2026",
    "Ouverture",
    "Crémerie",
    "Crème entière",
    "Maison Test",
    "1 L",
    "20/11/2026",
    "Conforme",
    "LOT-4471",
    "Camille",
  ],
];

export const csv = (rows: readonly (readonly string[])[], sep = ";") =>
  new TextEncoder().encode("\ufeff" + rows.map((r) => r.map((c) => `"${c}"`).join(sep)).join("\r\n"));

export const htmlXls = (title: string, rows: readonly (readonly string[])[]) =>
  new TextEncoder().encode(
    `<html><head><meta charset="utf-8"><title>${title}</title></head><body><table>${rows
      .map((r, i) => `<tr>${r.map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join("")}</tr>`)
      .join("")}</table></body></html>`,
  );

/** PDF avec un tableau : titre, en-tête, une ligne tous les 26 points, 20 lignes par page, en-tête répété. */
export async function pdfTable(title: string, head: readonly string[], rows: readonly (readonly string[])[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const step = 780 / head.length;
  for (let i = 0; i < Math.max(1, rows.length); i += 20) {
    const page = doc.addPage([842, 595]);
    const line = (cells: readonly string[], y: number) =>
      cells.forEach((c, k) => c && page.drawText(c, { x: 30 + k * step, y, size: 7, font }));
    page.drawText(title, { x: 30, y: 565, size: 14, font });
    if (head.length > 1) line(head, 535);
    rows.slice(i, i + 20).forEach((r, k) => line(r, 510 - k * 22));
    page.drawText(`Page ${i / 20 + 1}`, { x: 400, y: 20, size: 7, font });
  }
  return doc.save();
}
