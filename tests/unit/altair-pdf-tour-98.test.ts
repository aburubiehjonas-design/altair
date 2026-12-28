import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { docFonts, isSerif, keptSpacing } from "@/lib/pdf-engine/text-edit";

// Chantier 20, tour 98 : un mot plus court ne laisse pas de trous entre les mots.
const line = (width: number, free = false) =>
  keptSpacing({ text: "San Bernardino", width, natural: 70 }, { text: "San maison", natural: 50 }, 10, free).word;

describe("espacement d'une ligne dont un mot change", () => {
  it("un écart léger est gardé tel quel, la ligne se raccourcit", () => {
    expect(line(70.5)).toBeCloseTo(0.5);
  });
  it("une ligne justifiée garde sa largeur, dans la limite d'un espace lisible", () => {
    expect(line(72)).toBeCloseTo(4.5);
  });
  it("une ligne centrée garde son axe et ses espaces, pas sa largeur", () => {
    expect(line(72, true)).toBeCloseTo(2);
  });
});

it("police de remplacement : penchée si le nom le dit en abrégé, sans empattements pour une « Gothic »", async () => {
  const doc = await PDFDocument.create();
  const c = doc.context;
  const F1 = { Type: "Font", Subtype: "Type1", BaseFont: "NimbusSanL-BoldItal", Encoding: "WinAnsiEncoding" };
  doc.addPage().node.set(PDFName.of("Resources"), c.obj({ Font: { F1 } }));
  expect(docFonts(doc)[0]).toMatchObject({ bold: true, italic: true, serif: false });
  expect(isSerif("CenturyGothic-Bold")).toBe(false);
  expect(isSerif("CenturySchoolbook")).toBe(true);
});
