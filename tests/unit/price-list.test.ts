import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { extractPriceRows, parsePriceCell, readTable, variationPct } from "@/lib/imports/price-list";

export function makeXlsx(rows: (string | number)[][]): Uint8Array {
  const strings: string[] = [];
  const cell = (v: string | number, r: number, c: number) => {
    const ref = `${String.fromCharCode(65 + c)}${r}`;
    if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
    strings.push(v);
    return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
  };
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, i + 1, j)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns:r="r"><sheets><sheet name="Tarifs" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
    "xl/sharedStrings.xml": strToU8(`<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`),
  });
}

describe("mercuriale", () => {
  it("lit les prix français, scientifiques et refuse le reste", () => {
    expect(parsePriceCell("1 234,50 €")).toBe("1234.5");
    expect(parsePriceCell("2.5")).toBe("2.5");
    expect(parsePriceCell("0.30000000000000004")).toBe("0.3");
    expect(parsePriceCell("1.2E-2")).toBe("0.012");
    expect(parsePriceCell("1.234,5")).toBe("1234.5");
    expect(parsePriceCell("sur demande")).toBeNull();
    expect(parsePriceCell("-3")).toBeNull();
  });

  it("CSV : en-tête repéré sous un titre, colonne HT préférée à TTC", () => {
    const csv =
      "Tarifs Crèmerie novembre\n\nRéf.;Désignation;Prix TTC;Prix HT;Unité\nB01;Beurre doux;8,44;8,00;kg\n;Crème 35 %;5,28;5,00;L\nB03;Lait;n.c.;;L\n";
    const t = readTable("tarifs.csv", new TextEncoder().encode(csv));
    const p = extractPriceRows(t);
    expect(p.headerLine).toBe(3);
    expect(p.columns.price).toBe("Prix HT");
    expect(p.rows.map((r) => [r.ref, r.name, r.price, r.unit])).toEqual([
      ["B01", "Beurre doux", "8", "kg"],
      [null, "Crème 35 %", "5", "L"],
      ["B03", "Lait", null, "L"],
    ]);
  });

  it("CSV Windows-1252 (Excel français)", () => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode("D"),
      0xe9,
      ...new TextEncoder().encode("signation;Prix\nP"),
      0xe2,
      ...new TextEncoder().encode("te;2,10\n"),
    ]);
    expect(extractPriceRows(readTable("x.csv", bytes)).rows[0]).toMatchObject({ name: "Pâte", price: "2.1" });
  });

  it("Excel .xlsx : première feuille, textes partagés et nombres", () => {
    const bytes = makeXlsx([
      ["Code article", "Libellé", "Tarif HT"],
      ["F55", "Farine T55 & co", 0.95],
      ["S01", "Sucre", 1.1],
    ]);
    const p = extractPriceRows(readTable("tarifs.xlsx", bytes));
    expect(p.rows.map((r) => [r.ref, r.name, r.price])).toEqual([
      ["F55", "Farine T55 & co", "0.95"],
      ["S01", "Sucre", "1.1"],
    ]);
  });

  it("erreurs claires : format, en-tête absent ; variation en %", () => {
    expect(() => readTable("vieux.xls", new Uint8Array([1]))).toThrow(/xlsx ou \.csv/);
    expect(() => readTable("a.pdf", new Uint8Array([1]))).toThrow(/Format attendu/);
    expect(() => readTable("a.xlsx", new Uint8Array([1, 2, 3]))).toThrow(/illisible/);
    expect(() =>
      extractPriceRows([
        ["a", "b"],
        ["1", "2"],
      ]),
    ).toThrow(/En-tête introuvable/);
    expect(variationPct("2", "2.5")!.toString()).toBe("25");
    expect(variationPct(null, "2")).toBeNull();
  });
});

describe("séparateur CSV", () => {
  it("titre au-dessus de l'en-tête, prix à virgule décimale", () => {
    const t = readTable(
      "m.csv",
      new TextEncoder().encode("Mercuriale\nDésignation;Prix HT\nTomates;15,90\nOignons;3,00\n"),
    );
    expect(extractPriceRows(t).rows.map((r) => r.price)).toEqual(["15.9", "3"]);
    const c = readTable("m.csv", new TextEncoder().encode("Designation,Prix\nTomates,15.90\nOignons,3\n"));
    expect(extractPriceRows(c).rows.map((r) => r.price)).toEqual(["15.9", "3"]);
  });
});
