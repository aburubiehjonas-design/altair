import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 53 : une présentation convertie en Word et en PowerPoint.
const owner = { organizationId: "org-53", userId: "user-53" };
let dir = "";
let deck: Uint8Array;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "altair-53-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
  const doc = await PDFDocument.create();
  const [font, italic] = [
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.TimesRomanItalic),
  ];
  for (const n of [1, 2]) {
    const page = doc.addPage([960, 540]);
    page.drawText(`Bilan du trimestre ${n}`, { x: 60, y: 470, size: 32, font });
    page.drawEllipse({ x: 200, y: 250, xScale: 120, yScale: 70 + 10 * n, color: rgb(0.1, 0.3, 0.7) });
    page.drawText("Objectif atteint", { x: 140, y: 245, size: 16, font, color: rgb(1, 1, 1) });
    page.drawEllipse({ x: 700, y: 180, xScale: 120, yScale: 80, color: rgb(0.7, 0.2, 0.1) });
    page.drawText("Marge en hausse", { x: 635, y: 175, size: 16, font, color: rgb(1, 1, 1) });
    for (const [i, t] of ["Terrasse ouverte", "Carte raccourcie"].entries()) {
      page.drawText("•", { x: 420, y: 400 - i * 24, size: 18, font });
      page.drawText(t, { x: 445, y: 400 - i * 24, size: 18, font: italic });
    }
  }
  deck = await doc.save();
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});
async function run(tool: string) {
  const r = await runPdfTool(owner, tool, [{ name: "bilan.pdf", bytes: deck }], {});
  expect(r.rejected).toEqual([]);
  return { r, files: unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data)) };
}

it("« PDF en Word » : une présentation garde ses pages, ses dessins en image et ses textes modifiables", async () => {
  const { r, files } = await run("pdf-vers-word");
  expect(r.notes[0]).toContain("présentation");
  expect(JSON.stringify(r.files)).toContain("2 pages dans le PDF, 2 pages produites");
  const body = strFromU8(files["word/document.xml"]!);
  for (const t of ["Objectif", "Marge", "Terrasse"]) expect(body).toContain(t);
  // Un dessin par page, pas des formes par dizaines.
  expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toHaveLength(2);
});

it("« PDF en PowerPoint » : de vraies puces, et l'italique gardé", async () => {
  const { files } = await run("pdf-vers-powerpoint");
  const slide = strFromU8(files["ppt/slides/slide1.xml"]!);
  expect(slide.match(/<a:buChar char="•"\/>/g)).toHaveLength(2);
  expect(slide).toMatch(/ i="1"[^>]*>(?:(?!<\/a:rPr>).)*typeface="Times New Roman"/);
});
