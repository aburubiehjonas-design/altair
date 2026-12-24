import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { scannedPdf } from "./corpus";

// Chantier 20, tour 11 : « PDF en Word » garde les dessins faits de traits et lit les scans.
const owner = { organizationId: "org-word-2", userId: "user-word-2" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-word-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function word(bytes: Uint8Array) {
  const r = await runPdfTool(owner, "pdf-vers-word", [{ name: "f.pdf", bytes }], {});
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const xml = strFromU8(files["word/document.xml"]!);
  const pictures = Object.keys(files).filter((f) => f.startsWith("word/media/")).length;
  return { xml, pictures, notes: r.notes.join(" ") };
}
const textOf = (xml: string) => [...xml.matchAll(/<w:t [^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(" ");

describe("PDF en Word : dessins et scans", () => {
  it("graphique et signature repris en images, encadré gardé en texte", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    const say = (t: string, x: number, y: number, size = 11) => page.drawText(t, { x, y, size, font });
    say("Les ventes du soir compensent celles du midi, plus calmes en mars à cause des travaux.", 50, 780);
    page.drawLine({ start: { x: 80, y: 600 }, end: { x: 300, y: 600 } });
    page.drawLine({ start: { x: 80, y: 600 }, end: { x: 80, y: 740 } });
    ["Janvier", "Mars", "Avril"].forEach((m, i) => {
      page.drawRectangle({ x: 100 + i * 65, y: 600, width: 36, height: 50 + i * 35, color: rgb(0.1, 0.4, 0.7) });
      say(m, 100 + i * 65, 588, 9);
    });
    page.drawRectangle({ x: 50, y: 500, width: 495, height: 40, color: rgb(0.07, 0.23, 0.42) });
    page.drawText("À retenir avant la prochaine réunion d'équipe", {
      x: 62,
      y: 515,
      size: 11,
      font,
      color: rgb(1, 1, 1),
    });
    page.drawSvgPath("M 0 20 C 20 -20 30 50 50 10 S 80 -10 95 20", { x: 60, y: 440, borderWidth: 2 });
    const { xml, pictures, notes } = await word(await doc.save());
    expect(pictures).toBe(2);
    expect(notes).toContain("2 dessins repris en image");
    // Les étiquettes du graphique suivent l'image, et restent lisibles à voix haute.
    expect(xml).toMatch(/descr="[^"]*Janvier[^"]*Avril/);
    expect(textOf(xml)).not.toContain("Janvier");
    expect(textOf(xml)).toContain("À retenir avant la prochaine réunion d'équipe");
    expect(xml).toMatch(/w:fill="123b6b"/);
  }, 60_000);
  it("scan : texte lu et modifiable, à relire", async () => {
    const { xml, notes } = await word(await scannedPdf());
    expect(textOf(xml)).toMatch(/FACTURE/i);
    expect(notes).toContain("1 page scannée lue par OCR");
  }, 90_000);
  it("affiche plus grande que le maximum de Word : page réduite", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([2384, 3370]);
    page.drawText("Grande affiche du samedi", { x: 200, y: 2900, size: 150 });
    const { xml } = await word(await doc.save());
    expect(xml).toContain('w:h="31680"');
    expect(Number(/<w:sz w:val="(\d+)"/.exec(xml)![1])).toBeLessThan(160);
  }, 60_000);
});
