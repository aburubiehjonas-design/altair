import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// C13-159 : une page immense couverte de traits garde son texte, sans occuper le serveur plusieurs minutes.
const owner = { organizationId: "org-immense", userId: "user-immense" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-immense-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function dashed(side: number) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([side, side]);
  page.drawText("Total 12,00", { x: 40, y: side - 40, size: 10, font: await doc.embedFont(StandardFonts.Helvetica) });
  for (let y = 5; y < side - 60; y += 6)
    page.drawLine({ start: { x: 0, y }, end: { x: side, y }, thickness: 0.5, dashArray: [10, 4] });
  return { name: "plan.pdf", bytes: await doc.save() };
}

it.each([
  ["pdf-vers-excel", "xl/worksheets/sheet1.xml"],
  ["pdf-vers-word", "word/document.xml"],
])("%s : le texte est repris", async (tool, part) => {
  const start = performance.now();
  const r = await runPdfTool(owner, tool, [await dashed(4320)], {});
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  expect(strFromU8(files[part]!)).toContain("Total");
  if (tool === "pdf-vers-word") expect(r.notes.join(" ")).toContain("1 page trop grande : texte repris");
  expect(performance.now() - start).toBeLessThan(40_000);
});
