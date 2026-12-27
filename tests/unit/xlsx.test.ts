import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { dateSerial, numericCell, xlsxDoc } from "@/lib/reports/xlsx";

describe("export Excel natif", () => {
  it("numericCell : montants français en nombres, le reste en texte", () => {
    expect(numericCell("1234,56")).toBe("1234.56");
    expect(numericCell("-12")).toBe("-12");
    expect(numericCell("0,50")).toBe("0.50");
    expect(numericCell(3)).toBe("3");
    expect(numericCell("02/11/2026")).toBeNull();
    expect(numericCell("0612345678")).toBeNull();
    expect(numericCell("10 %")).toBeNull();
    expect(numericCell("T1")).toBeNull();
    // Code-barres et SIRET : du texte, sinon Excel affiche « 3,01762E+12 ».
    expect(numericCell("3017620422003")).toBeNull();
    expect(numericCell("12345678901,50")).toBe("12345678901.50");
    expect(numericCell(null)).toBeNull();
    expect(numericCell("12345678901234567")).toBeNull();
  });

  it("xlsxDoc : classeur valide, en-tête en gras, caractères échappés", async () => {
    const z = unzipSync(
      await xlsxDoc(
        "Ventes/caisse",
        ["Date", "Libellé", "Montant"],
        [
          ["02/11/2026", "Café & <thé>", "100,00"],
          ["03/11/2026", null, "-5,5"],
        ],
      ),
    );
    expect(Object.keys(z).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    const sheet = strFromU8(z["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Date</t></is></c>');
    expect(sheet).toContain('<c r="C2"><v>100.00</v></c>');
    expect(sheet).toContain('<c r="C3"><v>-5.5</v></c>');
    expect(sheet).toContain('<c r="A2" s="3"><v>46328</v></c>');
    expect(sheet).toContain('<autoFilter ref="A1:C3"/>');
    expect(sheet).toContain("Café &amp; &lt;thé&gt;");
    expect(sheet).toContain('state="frozen"');
    expect(sheet).not.toContain('r="B3"');
    expect(strFromU8(z["xl/workbook.xml"]!)).toContain('name="Ventes caisse"');
  });

  it("dates en numéros de série Excel, dates impossibles laissées en texte", () => {
    expect(dateSerial("01/03/1900")).toBe(61);
    expect(dateSerial("01/01/1900")).toBeNull();
    expect(dateSerial("29/11/2026")).toBe(46355);
    expect(dateSerial("31/02/2026")).toBeNull();
    expect(dateSerial("2026-11-29")).toBeNull();
    expect(dateSerial(12)).toBeNull();
  });

  it("colonnes de montants au format euros ; styles déclarés", async () => {
    const z = unzipSync(
      await xlsxDoc("Achats", ["Fournisseur", "TTC", "Quantité"], [["Exemple", "1234,56", "3"]], {
        moneyColumns: ["TTC"],
      }),
    );
    const sheet = strFromU8(z["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="B2" s="2"><v>1234.56</v></c>');
    expect(sheet).toContain('<c r="C2"><v>3</v></c>');
    const styles = strFromU8(z["xl/styles.xml"]!);
    expect(styles).toContain('formatCode="#,##0.00\\ &quot;€&quot;"');
    // Défaut, en-tête, euros, date, deux décimales, trois pourcentages, prix à quatre décimales : le nombre annoncé est celui des styles écrits, sinon Excel répare.
    const declared = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(styles)!;
    expect(declared[1]).toBe("9");
    expect(declared[2]!.match(/<xf /g)).toHaveLength(9);
  });
});
