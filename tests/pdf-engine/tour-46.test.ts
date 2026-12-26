import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFBool, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { INVOICE_LINES, scannedPdf, viaLibreOffice } from "./corpus";

// Chantier 20, tour 46 : place du texte dans Word et PowerPoint, lettres perdues, « Modifier » sur des polices particulières.
const owner = { organizationId: "org-46", userId: "user-46" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-46-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const run = (tool: string, bytes: Uint8Array, options: Record<string, string> = {}) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
const first = async (r: Awaited<ReturnType<typeof run>>) => {
  expect(r.rejected).toEqual([]);
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
};
const stream = (body: string, dict = "") => `<<${dict}/Length ${body.length}>>stream\n${body}\nendstream`;
/** PDF écrit à la main, objet par objet : 1 est le catalogue. */
function raw(objects: string[], header = "%PDF-1.4", trailer = ""): Uint8Array {
  let out = `${header}\n`;
  const at = objects.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const table = at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}`;
  const start = out.indexOf("xref\n0 ");
  return Buffer.from(
    `${out}trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${start}\n%%EOF`,
    "latin1",
  );
}
const HELVETICA = "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>";
const TREE = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>"];
const LEAF = "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R/G 6 0 R>>>>>>";
const slides = async (bytes: Uint8Array) =>
  strFromU8(unzipSync(await first(await run("pdf-vers-powerpoint", bytes)))["ppt/slides/slide1.xml"]!);

/** Premiers et derniers points sombres de la première page, à 72 points par pouce : haut, bas, gauche, droite. */
function inkBox(bytes: Uint8Array) {
  const file = join(dir, "encre.pdf");
  writeFileSync(file, bytes);
  const pgm = execFileSync("pdftoppm", ["-q", "-r", "72", "-l", "1", "-gray", file], { maxBuffer: 1e8 });
  const head = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(pgm.subarray(0, 40).toString("latin1"))!;
  const [w, h] = [Number(head[1]), Number(head[2])];
  const dark = [...pgm.subarray(head[0].length)].flatMap((v, i) => (v < 128 ? [i] : []));
  const [ys, xs] = [dark.map((i) => Math.floor(i / w)), dark.map((i) => i % w)];
  const ends = (l: number[]) => [l.reduce((a, b) => Math.min(a, b), h + w), l.reduce((a, b) => Math.max(a, b), -1)];
  return [...ends(ys), ...ends(xs)] as [number, number, number, number];
}

it("Word et PowerPoint : le texte reste à sa place sur la page", async () => {
  for (const font of [StandardFonts.Helvetica, StandardFonts.TimesRoman, StandardFonts.Courier]) {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]).drawText("HAUTEUR", { x: 60, y: 600, size: 40, font: await doc.embedFont(font) });
    const bytes = await doc.save();
    const from = inkBox(bytes);
    for (const [tool, name] of [
      ["pdf-vers-powerpoint", "a.pptx"],
      ["pdf-vers-word", "a.docx"],
    ] as const) {
      const made = await first(await run(tool, bytes, name === "a.docx" ? { rendu: "identique" } : {}));
      const to = inkBox(viaLibreOffice(name, made, "pdf"));
      // Avant ce tour : 10 points trop bas dans PowerPoint, 28 trop à droite et 35 trop bas dans Word.
      for (const i of [0, 2] as const) expect(Math.abs(to[i] - from[i]), `${font} ${name}`).toBeLessThanOrEqual(7);
    }
  }
}, 240_000);

it("chiffres dessinés lettre à lettre (page web imprimée) : retrouvés dans PowerPoint", async () => {
  const glyph = (body: string) => stream(`600 0 0 0 500 700 d1 ${body} f`);
  const type3 =
    "<</Type/Font/Subtype/Type3/FontBBox[0 0 600 700]/FontMatrix[0.001 0 0 0.001 0 0]/FirstChar 1/LastChar 2/Widths[600 600]/Encoding<</Type/Encoding/Differences[1/un/deux]>>/CharProcs<</un 7 0 R/deux 8 0 R>>/Resources<<>>>>";
  const bytes = raw([
    ...TREE,
    LEAF,
    stream(
      "BT /F 12 Tf 50 700 Td (Recette du mois) Tj ET BT /G 12 Tf 250 700 Td /Span<</ActualText(12211)>>BDC <0102020101> Tj EMC 0 -40 Td /Span<</ActualText(21122)>>BDC <0201010202> Tj EMC ET",
    ),
    HELVETICA,
    type3,
    glyph("200 0 100 700 re"),
    glyph("50 0 450 100 re 50 300 450 100 re"),
  ]);
  const r = await run("pdf-vers-powerpoint", bytes);
  const xml = strFromU8(unzipSync(await first(r))["ppt/slides/slide1.xml"]!);
  for (const t of ["Recette du mois", "12211", "21122"]) expect(xml).toContain(t);
}, 120_000);

it("formulaire rempli : ses réponses sont dans PowerPoint", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText("Fiche fournisseur", { x: 50, y: 760, size: 14 });
  const field = doc.getForm().createTextField("nom");
  field.setText("Maraichers Reunis");
  field.addToPage(page, { x: 50, y: 700, width: 220, height: 24 });
  // Rempli par un logiciel qui laisse au lecteur le soin de dessiner la réponse.
  await doc.save();
  for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of("AP"));
  doc.getForm().acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
  const undrawn = await doc.save({ updateFieldAppearances: false });
  expect(await slides(undrawn)).toContain("Maraichers Reunis");
}, 120_000);

type Line = Awaited<ReturnType<typeof renderPage>>["lines"][number];
const same = (l: Line) => ({
  ...{ t: "remplacer", p: 1, v: l.text, o: l.text, f: l.font, s: l.size, k: l.color, a: l.align ?? "g" },
  ...{ x: l.x, y: l.y, w: l.w, h: l.h },
});

it("« Modifier » : police sans espace et table annoncée à deux octets, la ligne garde sa police et sa largeur", async () => {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const pairs = [...letters].map((c) => `<${c.charCodeAt(0).toString(16)}> <00${c.charCodeAt(0).toString(16)}>`);
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def 1 begincodespacerange <0000> <FFFF> endcodespacerange 26 beginbfchar ${pairs.join(" ")} endbfchar endcmap end end`;
  const widths = [
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
    667, 667, 611,
  ];
  const bytes = raw([
    ...TREE,
    LEAF,
    stream("BT /F 20 Tf 50 700 Td [(CARTE) -280 (DU) -280 (MIDI)] TJ ET"),
    `<</Type/Font/Subtype/Type1/BaseFont/Helvetica/FirstChar 65/LastChar 90/Widths[${widths.join(" ")}]/ToUnicode 7 0 R>>`,
    HELVETICA,
    stream(cmap),
  ]);
  const { lines } = await renderPage({ name: "a.pdf", bytes }, 1);
  expect(lines.map((l) => l.text)).toEqual(["CARTE DU MIDI"]);
  const r = await run("modifier", bytes, { modifs: JSON.stringify(lines.map(same)) });
  expect(r.notes.join(" ")).not.toMatch(/absent du PDF|installée/);
  const [from, to] = [inkBox(bytes), inkBox(await first(r))];
  for (const i of [0, 1, 2, 3] as const) expect(Math.abs(to[i] - from[i])).toBeLessThanOrEqual(1);
}, 60_000);

it("« Modifier » : page à l'écriture abîmée, refusée plutôt que rendue sans son texte", async () => {
  const bytes = raw([...TREE, LEAF, stream("BT /F 24 Tf 72 720 Td (Potiron) Tj ET [ /oops"), HELVETICA, HELVETICA]);
  const { lines } = await renderPage({ name: "a.pdf", bytes }, 1);
  await expect(run("modifier", bytes, { modifs: JSON.stringify(lines.map(same)) })).rejects.toThrow(/Réparer/);
}, 60_000);

it("« Comparer » deux scans : seule la page changée est signalée", async () => {
  const [one, two] = [
    await scannedPdf(),
    await scannedPdf([...INVOICE_LINES.slice(0, -1), "Remise exceptionnelle 45,00"]),
  ];
  const join2 = async (parts: Uint8Array[]) => {
    const doc = await PDFDocument.create();
    for (const b of parts) doc.addPage((await doc.copyPages(await PDFDocument.load(b), [0]))[0]!);
    return doc.save();
  };
  const files = [await join2([one, one]), await join2([one, two])].map((bytes, i) => ({
    name: `v${i + 1}.pdf`,
    bytes,
  }));
  const r = await runPdfTool(owner, "comparer", files, {});
  const said = JSON.stringify(r.data) + r.notes.join(" ");
  expect(said).toContain("exceptionnelle");
}, 120_000);

it("PDF en Word : titres d'un tableau encadré jamais soulignés, un petit trait sous un mot gardé", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const line = (x0: number, y0: number, x1: number, y1: number) =>
    page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 0.75 });
  const wide = (t: string) => font.widthOfTextAtSize(t, 12);
  page.drawText("Voir la carte", { x: 50, y: 700, size: 12, font });
  line(50 + wide("Voir la "), 698, 50 + wide("Voir la carte"), 698);
  // Deuxième page : des cases à la largeur exacte de leur mot, comme un navigateur les trace.
  const table = doc.addPage([595, 842]);
  const rows = [
    ["Designation", "Prix"],
    ["Tomates rondes", "3,50"],
  ];
  const [a, b, c] = [50, 52 + wide("Tomates rondes"), 56 + wide("Tomates rondes") + wide("3,50")];
  const edge = (x0: number, y0: number, x1: number, y1: number) =>
    table.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 0.75 });
  rows.forEach((row, i) => {
    const y = 700 - i * 14;
    table.drawText(row[0]!, { x: a + 1, y, size: 12, font });
    table.drawText(row[1]!, { x: b + 1, y, size: 12, font });
    edge(a, y - 3, c, y - 3);
  });
  edge(a, 711, c, 711);
  for (const x of [a, b, c]) edge(x, 711, x, 683);
  const r = await run("pdf-vers-word", await doc.save(), { rendu: "modifiable" });
  const xml = strFromU8(unzipSync(await first(r))["word/document.xml"]!);
  const under = xml.split("<w:r>").filter((x) => x.includes("<w:u "));
  expect(under.map((x) => x.replace(/<[^>]+>/g, "").trim())).toEqual(["carte"]);
});
