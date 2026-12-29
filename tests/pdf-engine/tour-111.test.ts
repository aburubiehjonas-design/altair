import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { preparePdf } from "@/lib/pdf-engine/prepare";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { straightPdf } from "@/lib/pdf-engine/tilt";

const owner = { organizationId: "o-tour-111", userId: "u" };
const LINES = [
  "Menu du midi, entrée plat dessert",
  "Velouté de potiron et noisettes",
  "Bavette grillée aux échalotes",
  "Tarte fine aux pommes, 12,50 €",
];

/** Une affichette dont toutes les lignes sont penchées, puis une page droite. */
async function leaflet(angle: number, turn = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.setRotation(degrees(turn));
  const a = (angle * Math.PI) / 180;
  LINES.forEach((text, i) =>
    page.drawText(text, {
      x: 200 + i * 24 * Math.sin(a),
      y: 420 - i * 24 * Math.cos(a),
      size: 14,
      font,
      rotate: degrees(angle),
    }),
  );
  doc.addPage([595, 842]).drawText("Une page droite", { x: 50, y: 700, size: 14, font });
  return doc.save();
}

// Chantier 20, tour 111 : Word et Excel d'une page penchée sortaient en lettres éparpillées.
describe("Word et Excel d'une page penchée", () => {
  it.each([
    ["pdf-vers-word", { rendu: "modifiable" }, "word/document.xml"],
    ["pdf-vers-excel", {}, "xl/worksheets/sheet1.xml"],
  ])("%s : chaque ligne est entière, à la bonne page", async (tool, options, part) => {
    const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await leaflet(30) }], options as never);
    const zip = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
    const xml = (name: string) => (zip[name] ? strFromU8(zip[name]).replace(/<[^>]{1,2000}>/g, "") : "");
    const text = xml(part) + xml("xl/sharedStrings.xml");
    for (const line of LINES) expect(text.replace(/\s+/g, "")).toContain(line.replace(/\s+/g, ""));
    expect(r.notes.join(" ")).toContain("Texte penché redressé");
  });
  it("les liens suivent, et la page prend le format de son contenu", async () => {
    const doc = await PDFDocument.load(await leaflet(30));
    const link = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [200, 415, 240, 430], Border: [0, 0, 0] });
    doc.getPage(0).node.set(PDFName.of("Annots"), doc.context.obj([doc.context.register(link)]));
    const dir = await mkdtemp(join(tmpdir(), "tour-111-"));
    try {
      const p = await preparePdf(dir, 0, { name: "a.pdf", bytes: await doc.save() });
      const done = await straightPdf(dir, p);
      const out = await PDFDocument.load(await readFile(done.p.viewPath));
      const [page, flat] = out.getPages();
      expect(page!.getWidth()).toBeLessThan(350);
      expect(page!.getHeight()).toBeLessThan(200);
      expect(flat!.getSize()).toEqual({ width: 595, height: 842 });
      const rect = page!.node.Annots()!.lookup(0, PDFDict).lookup(PDFName.of("Rect"), PDFArray).asRectangle();
      const box = page!.getMediaBox();
      expect(rect.x).toBeGreaterThan(box.x);
      expect(rect.x + rect.width).toBeLessThan(box.x + 100);
      expect(rect.y).toBeGreaterThan(box.y + box.height / 2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("une ligne droite à côté du texte penché : rien n'est tourné, et le résultat le dit", async () => {
    const doc = await PDFDocument.load(await leaflet(30));
    doc.getPage(0).drawText("Réservation au 01 23 45 67 89", { x: 60, y: 780, size: 14 });
    const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "a.pdf", bytes: await doc.save() }], {});
    expect(r.notes.join(" ")).toContain("Texte penché à côté de lignes droites, mal repris : page 1.");
    const zip = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
    const text = Object.values(zip)
      .map((part) => strFromU8(part).replace(/<[^>]{1,2000}>/g, ""))
      .join(" ");
    expect(text).toContain("Réservation au");
  });
});
