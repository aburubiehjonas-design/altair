/** Tours 60 à 62 : conversions comparées signe par signe à l'original. */
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, PDFName, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t61", userId: "u1" };
const convert = async (tool: string, bytes: Uint8Array) => {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], {});
  expect(r.files, JSON.stringify(r.rejected)).toHaveLength(1);
  return { ...r, parts: unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data)) };
};
const texts = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, "g"))].map((m) => m[1]!);

const table = (page: PDFPage, font: PDFFont, rows: string[][], top: number) =>
  rows.forEach((r, i) => r.forEach((t, j) => page.drawText(t, { x: 50 + j * 130, y: top - i * 20, size: 11, font })));

describe("PDF en Excel : document américain", () => {
  it("dates et milliers gardent leur valeur", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const rows = [
      ["Date", "Company", "Amount"],
      ["06/22/2015", "Leidos", "4,500"],
      ["07/01/2015", "Boeing", "1,234.56"],
      ["07/02/2015", "Alphatec", "12.50"],
    ];
    table(doc.addPage([595, 842]), font, rows, 760);
    const { parts, notes } = await convert("pdf-vers-excel", await doc.save());
    const values = texts(strFromU8(parts["xl/worksheets/sheet1.xml"]!), "v");
    // 22/06/2015, 01/07/2015 et 02/07/2015 en jours d'Excel.
    for (const v of ["42177", "42186", "42187", "4500", "1234.56"]) expect(values).toContain(v);
    expect(notes.join(" ")).toMatch(/le mois d'abord/);
    expect(notes.join(" ")).toMatch(/à l'anglaise/);
  });
});

describe("PDF en Excel : document français", () => {
  const docs = {
    "titres numérotés": [
      ...[["1.1 Viandes"], ["Produit", "Poids (kg)", "Colis"], ["Boeuf", "4,500", "2"], ["Veau", "2,250", "1"]],
      ...[["1.2 Poissons"], ["Produit", "Poids (kg)", "Colis"], ["Cabillaud", "1,750", "3"], ["1.3 Volailles"]],
    ],
    "poids et prix": [
      ["Produit", "Poids (kg)", "Prix (EUR)"],
      ["Boeuf", "4,500", "12,50"],
      ["Veau", "2,250", "18,90"],
    ],
    "poids seuls": [
      ["Produit", "Poids (kg)", "Colis"],
      ["Boeuf", "4,500", "2"],
      ["Veau", "2,250", "1"],
    ],
    "TVA avec un point": [
      ["Produit", "Poids", "TVA"],
      ["Boeuf", "4,500 kg", "5.5 %"],
      ["Veau", "2,250 kg", "5.5 %"],
    ],
  };
  for (const [name, rows] of Object.entries(docs))
    it(`${name} : 4,500 reste quatre et demi`, async () => {
      const doc = await PDFDocument.create();
      table(doc.addPage([595, 842]), await doc.embedFont(StandardFonts.Helvetica), rows, 760);
      const { parts } = await convert("pdf-vers-excel", await doc.save());
      const values = texts(strFromU8(parts["xl/worksheets/sheet1.xml"]!), "v");
      for (const v of ["4.500", "2.250"]) expect(values).toContain(v);
    });
});

describe("PDF en PowerPoint", () => {
  it("pages de formats différents : tout tient dans la diapositive", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const [w, h] of [
      [595, 842],
      [420, 595],
      [420, 595],
    ] as const) {
      const page = doc.addPage([w, h]);
      page.drawText("Menu du midi", { x: 40, y: h - 60, size: 14, font });
      page.drawText("Prix nets, service compris", { x: 40, y: 30, size: 11, font });
    }
    const { parts, notes } = await convert("pdf-vers-powerpoint", await doc.save());
    const tall = Number(/<p:sldSz[^>]* cy="(\d+)"/.exec(strFromU8(parts["ppt/presentation.xml"]!))![1]);
    const first = strFromU8(parts["ppt/slides/slide1.xml"]!);
    expect(texts(first, "a:t").join(" ")).toContain("Prix nets");
    for (const [, y, h] of first.matchAll(/<a:off x="-?\d+" y="(-?\d+)"\/><a:ext cx="\d+" cy="(\d+)"/g))
      expect(Number(y) + Number(h)).toBeLessThanOrEqual(tall);
    expect(notes.join(" ")).toMatch(/1 page d'une autre taille a été centrée/);
  });
  it("parenthèses dessinées à part (page imprimée depuis Chrome) : gardées", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    const glyph = (x: number) => doc.context.register(doc.context.stream(`500 0 ${x} 0 200 800 d1 ${x} 0 80 800 re f`));
    const drawn = doc.context.register(
      doc.context.obj({
        Type: "Font",
        Subtype: "Type3",
        FontBBox: [0, 0, 500, 800],
        FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
        CharProcs: { parenleft: glyph(100), parenright: glyph(300) },
        Encoding: { Type: "Encoding", Differences: [40, "parenleft", "parenright"] },
        FirstChar: 40,
        LastChar: 41,
        Widths: [500, 500],
        Resources: {},
      }),
    );
    page.drawText("Mont Everest", { x: 60, y: 700, size: 12, font });
    page.drawText("Chine et Tibet, hauteur mesurée en mètres au-dessus de la mer", { x: 60, y: 680, size: 12, font });
    page.node.setFontDictionary(PDFName.of("Dessin"), drawn);
    page.node.addContentStream(
      doc.context.register(doc.context.stream("BT /Dessin 12 Tf 140 700 Td (\\() Tj 30 0 Td (\\)) Tj ET")),
    );
    const { parts } = await convert("pdf-vers-powerpoint", await doc.save());
    const all = texts(strFromU8(parts["ppt/slides/slide1.xml"]!), "a:t").join("");
    expect(all).toContain("(");
    expect(all).toContain(")");
  });
});

describe("PDF en Word : même tableau en plusieurs exemplaires", () => {
  it("chaque exemplaire garde toutes ses lignes", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let p = 0; p < 3; p++) {
      const page = doc.addPage([842, 595]);
      for (let i = 0; i < 9; i++)
        for (let j = 0; j < 4; j++) {
          page.drawRectangle({ x: 60 + j * 180, y: 510 - i * 58, width: 180, height: 58, borderWidth: 1 });
          if (i < 9) page.drawText(`Case ${i}-${j}`, { x: 70 + j * 180, y: 545 - i * 58, size: 11, font });
        }
    }
    const { parts } = await convert("pdf-vers-word", await doc.save());
    const all = texts(strFromU8(parts["word/document.xml"]!), "w:t").join(" ");
    expect(all.match(/Case 0-0/g)).toHaveLength(3);
    expect(all.match(/Case 8-3/g)).toHaveLength(3);
  });
});
