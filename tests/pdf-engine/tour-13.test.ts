import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, PDFName, PDFOperator, PDFString, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readGuide } from "@/lib/pdf-engine/bookmarks";
import { listImages } from "@/lib/pdf-engine/page-objects";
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

it("numéros : couverture sautée, premier numéro choisi, pied de page déjà pris signalé", async () => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2, 3]) {
    const page = d.addPage([595, 842]);
    page.drawText(`Texte ${n}`, { x: 50, y: 700, font });
    if (n === 3) page.drawText("Pied de page de la société", { x: 220, y: 18, size: 9, font });
  }
  const r = await runPdfTool(owner, "numeroter", [{ name: "a.pdf", bytes: new Uint8Array(await d.save()) }], {
    format: "page",
    premier: "5",
    pages: "2-3",
  });
  const text = textOf(new Uint8Array((await readResult(owner, r.token!, 0))!.data)).split("\f");
  expect(text[0]).not.toContain("Page");
  expect(text[1]).toContain("Page 5 sur 6");
  expect(r.notes.join(" ")).toContain("2 pages numérotées sur 3");
  expect(r.notes.join(" ")).toContain("déjà présent à la page 3");
});

it("filigrane sur une page choisie ; petite image jamais étirée", async () => {
  const d = await PDFDocument.create();
  for (const n of [1, 2]) d.addPage([595, 842]).drawText(`Texte ${n}`, { x: 50, y: 700 });
  const marked = await run("filigrane", [new Uint8Array(await d.save())], { texte: "X", pages: "2" });
  const out = await PDFDocument.load(marked);
  const size = (i: number) => out.getPage(i).node.Contents()!.toString().length;
  expect(size(1)).not.toBe(size(0));
  const c = createCanvas(60, 40);
  c.getContext("2d").fillRect(0, 0, 60, 40);
  const r = await runPdfTool(
    owner,
    "images-vers-pdf",
    [{ name: "logo.png", bytes: new Uint8Array(await c.encode("png")) }],
    {},
  );
  const page = (await PDFDocument.load((await readResult(owner, r.token!, 0))!.data)).getPage(0);
  expect(listImages(page)[0]!.w * page.getWidth()).toBeCloseTo(60, 0);
});

it("comparer : le rapport nomme les pages dont seul l'aspect change, et dit quand rien ne change", async () => {
  const make = async (box: boolean) => {
    const d = await PDFDocument.create();
    for (const n of [1, 2]) {
      const page = d.addPage([595, 842]);
      page.drawText(`Contrat ${n}`, { x: 50, y: 700 });
      if (box && n === 2) page.drawRectangle({ x: 300, y: 100, width: 150, height: 80 });
    }
    return { name: "c.pdf", bytes: new Uint8Array(await d.save()) };
  };
  const report = async (box: boolean) => {
    const r = await runPdfTool(owner, "comparer", [await make(false), await make(box)], {});
    return new TextDecoder().decode((await readResult(owner, r.token!, 0))!.data);
  };
  expect(await report(true)).toContain("Aspect modifié : page 2");
  expect(await report(false)).toContain("Aucune différence trouvée");
});
