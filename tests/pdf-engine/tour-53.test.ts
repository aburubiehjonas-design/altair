import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runEngine } from "@/lib/pdf-engine/exec";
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
async function run(tool: string, bytes = deck, options = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "bilan.pdf", bytes }], options);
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

it("« PDF en Word », même mise en page : chaque page reste une page, à son format, et un logo n'est rangé qu'une fois", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const canvas = createCanvas(60, 40);
  canvas.getContext("2d").fillRect(5, 5, 40, 20);
  const logo = await doc.embedPng(await canvas.encode("png"));
  for (const [i, size] of (
    [
      [595, 842],
      [842, 595],
      [595, 842],
    ] as [number, number][]
  ).entries()) {
    const page = doc.addPage(size);
    page.drawImage(logo, { x: 40, y: size[1] - 80, width: 60, height: 40 });
    for (const [k, t] of ["Bon de livraison", "Tomates grappe", "Signature du chef"].entries())
      page.drawText(`${t} ${i + 1}`, { x: 60, y: size[1] - 150 - k * 40, size: 14, font });
  }
  const { r, files } = await run("pdf-vers-word", await doc.save(), { rendu: "identique" });
  expect(r.notes[0]).toContain("cadre de texte");
  expect(JSON.stringify(r.files)).toContain("3 pages dans le PDF, 3 pages produites");
  const body = strFromU8(files["word/document.xml"]!);
  const sizes = [...body.matchAll(/<w:pgSz w:w="(\d+)" w:h="(\d+)"/g)].map((m) => [
    Number(m[1]) / 20,
    Number(m[2]) / 20,
  ]);
  expect(sizes).toEqual([
    [595, 842],
    [842, 595],
    [595, 842],
  ]);
  expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toHaveLength(1);
});

it("« Word en PDF » : Calibri, Cambria et Aptos gardent la largeur de leurs lettres, sans passer par DejaVu", async () => {
  const [office, relations] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://schemas.openxmlformats.org/package/2006",
  ];
  const line = (font: string) =>
    `<w:p><w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>Commande de ${font}</w:t></w:r></w:p>`;
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(
      `<Types xmlns="${relations}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${relations}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${["Calibri", "Cambria", "Aptos"].map(line).join("")}</w:body></w:document>`,
    ),
  });
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "bon.docx", bytes }], {});
  const path = join(dir, "polices.pdf");
  writeFileSync(path, (await readResult(owner, r.token!, 0))!.data);
  const fonts = (await runEngine("pdffonts", [path], { cwd: dir })).stdout.toString("utf8");
  for (const name of ["Carlito", "Caladea", "LiberationSans"]) expect(fonts).toContain(name);
  expect(fonts).not.toContain("DejaVu");
});
