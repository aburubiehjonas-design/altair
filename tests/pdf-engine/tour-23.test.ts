/** Tours 23 et 24 : « Vérifier une facture » sur un tableau quadrillé, dont le texte sort case par case, natif ou scanné. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import type { FinanceReport } from "@/lib/pdf-engine/finance-check";
import { readResult } from "@/lib/pdf-engine/results";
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

/** Facture imprimée puis passée au scanner, posée de `degrees`. */
async function scanned(degrees: number) {
  const pdf = { name: "f.pdf", bytes: await invoice("104,97 €") };
  const png = await runPdfTool(owner, "pdf-vers-image", [pdf], { format: "png", dpi: "200" });
  const img = await loadImage(Buffer.from((await readResult(owner, png.token!, 0))!.data));
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.rotate((degrees * Math.PI) / 180);
  g.drawImage(img, 0, 0);
  return { name: "scan.png", bytes: new Uint8Array(await c.encode("png")) };
}

it("la même facture scannée un peu de travers", async () => {
  const scan = await scanned(0.8);
  const { report } = (await runPdfTool(owner, "verifier-facture", [scan], {})).data as { report: FinanceReport };
  expect(report.totals).toMatchObject({ ht: "99.50", tva: "5.47", ttc: "104.97" });
  expect(report.lines.length).toBeGreaterThan(0);
  // Selon la version de Tesseract, la virgule de « 2,35 » se perd : la ligne est alors à vérifier, avec la bonne lecture proposée.
  const doubts = report.findings.filter((f) => f.status !== "ok");
  expect(doubts.every((f) => f.status === "a_verifier" && f.suggestion?.includes("2,35"))).toBe(true);
});

it("les traits du tableau scanné ne deviennent pas du texte dans Excel", async () => {
  const pdf = await runPdfTool(owner, "images-vers-pdf", [await scanned(0)], {});
  const file = { name: "scan.pdf", bytes: (await readResult(owner, pdf.token!, 0))!.data };
  const r = await runPdfTool(owner, "pdf-vers-excel", [file], {});
  const files = unzipSync((await readResult(owner, r.token!, 0))!.data);
  const xml =
    strFromU8(files["xl/worksheets/sheet1.xml"]!) + strFromU8(files["xl/sharedStrings.xml"] ?? new Uint8Array());
  expect(xml).not.toContain("|");
  // « 38,00)€ », mal lu contre un trait, reste en texte : aucun montant n'est deviné.
  for (const n of ["23.50", "76.00", "99.50", "104.97"]) expect(xml).toContain(`<v>${n}</v>`);
});
