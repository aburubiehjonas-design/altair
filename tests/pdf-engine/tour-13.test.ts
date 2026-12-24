import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFOperator, PDFString, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readGuide } from "@/lib/pdf-engine/bookmarks";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 13 : métadonnées d'un PDF à signets, calques éteints par l'auteur.
const owner = { organizationId: "org-tour-13", userId: "user-tour-13" };
const N = PDFName.of;
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-tour13-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function run(tool: string, files: Uint8Array[], o: Record<string, string> = {}) {
  const r = await runPdfTool(
    owner,
    tool,
    files.map((bytes, i) => ({ name: `f${i}.pdf`, bytes })),
    o,
  );
  expect(r.rejected).toEqual([]);
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
}
const textOf = (b: Uint8Array) => {
  const file = join(dir, "lu.pdf");
  writeFileSync(file, b);
  return execFileSync("pdftotext", [file, "-"]).toString();
};

it.each(["metadonnees", "assainir"])("%s : accepte un PDF à signets, retire aussi l'auteur des notes", async (tool) => {
  const d = await PDFDocument.create();
  const page = d.addPage();
  page.drawText("Une page", { x: 50, y: 700 });
  d.setAuthor("Camille Fictif");
  const c = d.context;
  const mark = c.register(c.obj({ Title: PDFString.of("Chapitre"), Dest: [page.ref, "Fit"] }));
  d.catalog.set(N("Outlines"), c.obj({ First: mark, Last: mark, Count: 1 }));
  const note = { Type: "Annot", Subtype: "Text", Rect: [9, 9, 29, 29] };
  page.node.addAnnot(
    c.register(c.obj({ ...note, T: PDFString.of("Camille Fictif"), Contents: PDFString.of("À revoir") })),
  );
  const out = await PDFDocument.load(await run(tool, [new Uint8Array(await d.save())]), { updateMetadata: false });
  expect(out.getAuthor()).toBeUndefined();
  expect(readGuide(out).marks.map((m) => m.title)).toEqual(["Chapitre"]);
  const all = out.context.enumerateIndirectObjects().map(([, o]) => o.toString());
  expect(all.some((s) => s.includes("Camille"))).toBe(false);
  expect(all.some((s) => s.includes("/Contents"))).toBe(true);
});

it("calque éteint par l'auteur : toujours éteint après une fusion et une division", async () => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const c = d.context;
  const layer = c.register(c.obj({ Type: "OCG", Name: PDFString.of("Brouillon") }));
  d.catalog.set(N("OCProperties"), c.obj({ OCGs: [layer], D: { Order: [layer], OFF: [layer] } }));
  for (const n of [1, 2]) {
    const page = d.addPage([595, 842]);
    page.drawText(`Page visible ${n}`, { x: 50, y: 700, font });
    page.node.Resources()!.set(N("Properties"), c.obj({ MC0: layer }));
    page.pushOperators(PDFOperator.of("BDC" as never, [N("OC"), N("MC0")]));
    page.drawText("PRIX CACHE", { x: 50, y: 500, font });
    page.pushOperators(PDFOperator.of("EMC" as never));
  }
  const source = new Uint8Array(await d.save());
  expect(textOf(source)).not.toContain("PRIX CACHE");
  for (const out of [
    await run("fusionner", [source, source]),
    await run("diviser", [source], { decoupe: "taille", taille: "1" }),
  ]) {
    expect(textOf(out)).toContain("Page visible 1");
    expect(textOf(out)).not.toContain("PRIX CACHE");
  }
});
