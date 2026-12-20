import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { salesSheet, salesXlsxToCsv, SalesXlsxError } from "@/lib/imports/sales-xlsx";
import { parseSalesImport } from "@/lib/imports/sales-format";
import { readXlsxSheets } from "@/lib/imports/price-list";

/** Classeur minimal écrit à la main : styles (date, date-heure, heure, euros) et valeurs brutes telles qu'Excel les range. */
function rawWorkbook(cells: { r: string; v: string; s?: number; t?: string }[][], sheets = 1): Uint8Array {
  const row = (cs: { r: string; v: string; s?: number; t?: string }[], i: number) =>
    `<row r="${i + 1}">${cs
      .map((c) =>
        c.t === "inlineStr"
          ? `<c r="${c.r}" t="inlineStr"><is><t>${c.v}</t></is></c>`
          : `<c r="${c.r}"${c.s !== undefined ? ` s="${c.s}"` : ""}><v>${c.v}</v></c>`,
      )
      .join("")}</row>`;
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook xmlns:r="r"><sheets>${Array.from({ length: sheets }, (_, i) => `<sheet name="F${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships>${Array.from({ length: sheets }, (_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    ),
    "xl/styles.xml": strToU8(
      `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.00[$€-409];-0.00[$€-409]"/><numFmt numFmtId="165" formatCode="DD\\-MM\\-YYYY"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="165"/><xf numFmtId="22"/><xf numFmtId="20"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
    ),
  };
  if (sheets === 2)
    files["xl/worksheets/sheet1.xml"] = strToU8(
      `<worksheet><sheetData>${row([{ r: "A1", v: "Titre", t: "inlineStr" }], 0)}</sheetData></worksheet>`,
    );
  files[`xl/worksheets/sheet${sheets}.xml`] = strToU8(
    `<worksheet><sheetData>${cells.map(row).join("")}</sheetData></worksheet>`,
  );
  return zipSync(files);
}

describe("import des ventes en Excel (v0.650.1)", () => {
  it("un export Excel au modèle ALTAIR passe par le même contrôle qu'un CSV", () => {
    const bytes = xlsxDoc(
      "Ventes",
      ["date", "reference", "categorie", "montant_ttc", "taux_tva"],
      [
        ["02/11/2026", "T-1", "Plats", "22,00", "10"],
        ["02/11/2026", "T-2", "Boissons", "6,00", "20"],
      ],
    );
    const csv = salesXlsxToCsv(bytes);
    expect(csv.split("\n")[1]).toBe("02/11/2026;T-1;Plats;22;10");
    const parsed = parseSalesImport(csv, { today: "2026-12-20" });
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((r) => r.amountTtc)).toEqual(["22.00", "6.00"]);
  });

  it("dates, heures et montants Excel lus comme Excel les affiche", () => {
    const rows = readXlsxSheets(
      rawWorkbook([
        [
          { r: "A1", v: "46328", s: 1 }, // 02/11/2026 au format JJ-MM-AAAA
          { r: "B1", v: "46328.5", s: 2 }, // date et heure
          { r: "C1", v: "0.75", s: 3 }, // heure seule
          { r: "D1", v: "12.300000000000001", s: 4 }, // montant en euros, reste de calcul Excel
          { r: "E1", v: "1.5E-2" },
        ],
      ]),
      { typed: true },
    )[0]!.rows;
    expect(rows[0]).toEqual(["02/11/2026", "02/11/2026 12:00:00", "18:00:00", "12.3", "0.015"]);
    // Sans l'option : valeurs brutes comme avant (autres imports inchangés).
    expect(readXlsxSheets(rawWorkbook([[{ r: "A1", v: "46328", s: 1 }]]))[0]!.rows[0]).toEqual(["46328"]);
  });

  it("le premier onglet qui contient un tableau est pris ; lignes et colonnes vides retirées", () => {
    const bytes = rawWorkbook(
      [
        [],
        [
          { r: "B2", v: "date", t: "inlineStr" },
          { r: "C2", v: "montant", t: "inlineStr" },
        ],
        [
          { r: "B3", v: "46328", s: 1 },
          { r: "C3", v: "10.5" },
        ],
      ],
      2,
    );
    const sh = salesSheet(bytes);
    expect(sh.name).toBe("F2");
    expect(sh.rows).toEqual([
      ["", "date", "montant"],
      ["", "02/11/2026", "10.5"],
    ]);
  });

  it("cellule avec ; ou guillemet protégée dans le CSV ; classeur sans tableau refusé", () => {
    const csv = salesXlsxToCsv(xlsxDoc("V", ["date", "categorie"], [["02/11/2026", 'Vin "maison"; carafe']]));
    expect(csv.split("\n")[1]).toBe('02/11/2026;"Vin ""maison""; carafe"');
    expect(() => salesXlsxToCsv(rawWorkbook([[{ r: "A1", v: "Seul", t: "inlineStr" }]]))).toThrow(SalesXlsxError);
  });

  it("titres au-dessus du tableau retirés ; Synthèse Cashpad refusée avec une explication", () => {
    const t = (r: string, v: string) => ({ r, v, t: "inlineStr" });
    const titled = rawWorkbook([
      [t("A1", "Ventes de novembre")],
      [t("A2", "date"), t("B2", "montant")],
      [
        { r: "A3", v: "46328", s: 1 },
        { r: "B3", v: "10.5" },
      ],
    ]);
    expect(salesSheet(titled).rows).toEqual([
      ["date", "montant"],
      ["02/11/2026", "10.5"],
    ]);
    const summary = rawWorkbook([
      [t("A1", "CA par date")],
      [t("A4", "Regroupement : Par mois")],
      [t("A9", "TTC/HT : HT")],
      [t("A12", "Date"), t("B12", "Montant")],
      [
        { r: "A13", v: "46328", s: 1 },
        { r: "B13", v: "1000" },
      ],
    ]);
    expect(() => salesXlsxToCsv(summary)).toThrow(/Synthèse/);
  });
});
