/** Tour 36 (C13-103, C13-104) : un petit fichier au texte démesuré n'arrête plus le serveur. */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readXlsx } from "@/lib/imports/price-list";
import { parseDeliveryNoteText } from "@/lib/ocr/delivery-note-text";
import { hasWordThenDigit } from "@/lib/ocr/tesseract";
import { feeFromText } from "@/lib/pennylane/invoice-file";

const quickly = <T>(job: () => T): T => {
  const start = performance.now();
  const out = job();
  expect(performance.now() - start).toBeLessThan(1500);
  return out;
};

describe("ligne démesurée", () => {
  it("texte d'un PDF : reconnu en une lecture", () => {
    expect(quickly(() => hasWordThenDigit("a".repeat(100_000)))).toBe(false);
    expect(quickly(() => hasWordThenDigit("total ".repeat(100_000)))).toBe(false);
  });

  it("texte d'un PDF : même réponse qu'avant sur de vrais documents", () => {
    expect(hasWordThenDigit("METRO\nTomate grappe 12,50")).toBe(true);
    expect(hasWordThenDigit("12 a\nTomate\n14")).toBe(false);
    expect(hasWordThenDigit("")).toBe(false);
  });

  it("en-tête de bon de livraison", () => {
    const note = quickly(() =>
      parseDeliveryNoteText(`designation qte prix ${"cmd ".repeat(60_000)}\nTomate grappe 2 kg 3,50 7,00`, [
        "Tomate grappe",
      ]),
    );
    expect(note.lines).toHaveLength(1);
  });

  it("frais de port", () => {
    expect(quickly(() => feeFromText(`Frais de port ${"1".repeat(200_000)}`))).toBeNull();
    expect(feeFromText("Frais de port 15,00")).toBe("15");
    expect(feeFromText("Frais de port 12.50")).toBe("12.5");
    expect(feeFromText("Frais de port HT 1 250,00 €")).toBe("1250");
    // Sans séparateur de milliers, ou avec l'espace insécable des logiciels : « 1500,00 » était lu 500.
    expect(feeFromText("Frais de port 1500,00")).toBe("1500");
    expect(feeFromText("Frais de port 1\u202f250,00")).toBe("1250");
  });

  it("format de nombre d'un classeur Excel", () => {
    const sheet = `<worksheet><sheetData><row r="1"><c r="A1" s="0"><v>46000</v></c></row></sheetData></worksheet>`;
    const styles = (code: string) =>
      `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${code}"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs></styleSheet>`;
    const book = (code: string) =>
      zipSync({
        "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>`),
        "xl/_rels/workbook.xml.rels": strToU8(
          `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
        ),
        "xl/worksheets/sheet1.xml": strToU8(sheet),
        "xl/styles.xml": strToU8(styles(code)),
      });
    quickly(() => readXlsx(book("[".repeat(100_000)), { typed: true }));
    expect(readXlsx(book("[$-40C]dd/mm/yyyy"), { typed: true })[0]![0]).toBe("09/12/2025");
  });
});
