import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 44 : un relevé de deux pages passé en PowerPoint et en Excel se modifie vraiment.
const owner = { organizationId: "org-44", userId: "user-44" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-44-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const xs = [50, 200, 350];
async function records(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2]) {
    const page = doc.addPage([595, 842]);
    const put = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 11, font });
    put("Relevé des températures", 50, 800);
    put("La chambre froide est relevée chaque matin et chaque soir par la", 50, 760);
    put("personne qui ouvre ou qui ferme le restaurant.", 50, 746);
    const rows = [["Frigo", "Matin"], ...[1, 2, 3].map((i) => [`Frigo ${n}${i}`, `${n},${i} °C`])];
    for (const x of xs) page.drawLine({ start: { x, y: 700 }, end: { x, y: 700 - 20 * rows.length }, thickness: 0.7 });
    for (let r = 0; r <= rows.length; r++)
      page.drawLine({ start: { x: 50, y: 700 - 20 * r }, end: { x: 350, y: 700 - 20 * r }, thickness: 0.7 });
    rows.forEach((row, r) => row.forEach((t, c) => put(t, xs[c]! + 5, 686 - 20 * r)));
    put(`Page ${n}/2`, 280, 40);
  }
  return doc.save();
}
async function convert(tool: string, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "r.pdf", bytes: await records() }], options);
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  return { notes: r.notes.join(" "), xml: (name: string) => strFromU8(files[name]!) };
}

describe("fichiers modifiables", () => {
  it("PowerPoint : une phrase, un paragraphe ; un tableau, un tableau", async () => {
    const { notes, xml } = await convert("pdf-vers-powerpoint");
    const slide = xml("ppt/slides/slide1.xml");
    expect(notes).toContain("2 tableaux");
    expect(slide.match(/<a:tbl>/g)).toHaveLength(1);
    expect(slide).toMatch(/soir par la personne qui ouvre/);
    expect(slide.match(/<p:sp>/g)!.length).toBeLessThanOrEqual(3);
  }, 60_000);
  it("Excel : « 1,2 °C » est un nombre", async () => {
    const { xml } = await convert("pdf-vers-excel", { feuilles: "une" });
    expect(xml("xl/worksheets/sheet1.xml")).toMatch(/s="8"><v>1\.2<\/v>/);
    expect(xml("xl/styles.xml")).toContain("°C");
  }, 60_000);
});
