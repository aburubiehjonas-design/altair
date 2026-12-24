/** Tour 23 : « Vérifier une facture » sur un tableau quadrillé, dont le texte sort case par case. */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import type { FinanceReport } from "@/lib/pdf-engine/finance-check";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-a", userId: "u1" };
const X = [60, 260, 330, 440];

/** Cases éloignées et encadrées : Poppler les lit l'une sous l'autre. */
async function invoice(ttc: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const row = (y: number, cells: string[], from = 0) =>
    cells.forEach((t, i) => {
      page.drawRectangle({ x: X[from + i]! - 4, y: y - 6, width: 100, height: 20, borderWidth: 0.5, opacity: 0 });
      page.drawText(t, { x: X[from + i]!, y, size: 10, font });
    });
  page.drawText("Facture n° F-2026-118 du 24/12/2026", { x: 60, y: 790, size: 10, font });
  row(740, ["Désignation", "Qté", "PU HT", "Total HT"]);
  row(720, ["Tomates", "10", "2,35 €", "23,50 €"]);
  row(700, ["Huile", "2", "38,00 €", "76,00 €"]);
  row(640, ["Total HT", "99,50 €"], 2);
  row(620, ["TVA 5,5 %", "5,47 €"], 2);
  row(600, ["Total TTC", ttc], 2);
  return doc.save();
}

it.each([
  ["104,97 €", "ok"],
  ["114,97 €", "incoherent"],
])("facture quadrillée, TTC %s : %s", async (ttc, verdict) => {
  const r = await runPdfTool(owner, "verifier-facture", [{ name: "f.pdf", bytes: await invoice(ttc) }], {});
  const { report } = r.data as { report: FinanceReport };
  expect(report.lines).toHaveLength(2);
  expect(report.totals).toMatchObject({ ht: "99.50", tva: "5.47" });
  expect(report.verdict).toBe(verdict);
});
