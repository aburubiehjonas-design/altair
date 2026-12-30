import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { dateSerial, numericCell, xlsxDoc } from "@/lib/reports/xlsx";

describe("export Excel natif", () => {
  it("imprimé : tient en largeur, titres répétés, paysage quand il y a beaucoup de colonnes (C02-320)", async () => {
    const lit = async (nom: string, n: number) => {
      const titres = Array.from({ length: n }, (_, i) => `Colonne ${i}`);
      const z = unzipSync(await xlsxDoc(nom, titres, [titres.map(() => "1,00")]));
      return [strFromU8(z["xl/worksheets/sheet1.xml"]!), strFromU8(z["xl/workbook.xml"]!)] as const;
    };
    const [large, livre] = await lit("Variables d'été", 12);
    expect(large).toContain('<pageSetUpPr fitToPage="1"/>');
    expect(large).toContain('orientation="landscape" fitToWidth="1" fitToHeight="0"');
    expect(livre).toContain("'Variables d''été'!$1:$1");
    // Très large : partagé sur deux pages, la première colonne rappelée sur la seconde.
    const [tresLarge, livre2] = await lit("Paie", 24);
    expect(tresLarge).toContain('fitToWidth="2"');
    expect(livre2).toContain("'Paie'!$A:$A,'Paie'!$1:$1");
    expect((await lit("Petit", 3))[0]).toContain('orientation="portrait"');
  });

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

  it("une colonne contient toujours ses nombres : total du bas, milliers et signe euro compris (C12-221)", async () => {
    const largeurs = async (rows: (string | null)[][]) => {
      const z = unzipSync(await xlsxDoc("Factures", ["Du", "HT", "Nb"], rows, { moneyColumns: ["HT"], tail: 1 }));
      const xml = strFromU8(z["xl/worksheets/sheet1.xml"]!);
      return [...xml.matchAll(/<col [^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    };
    const lignes = Array.from({ length: 800 }, () => [null, "154,32", "1"] as (string | null)[]);
    // Trop étroite, la colonne affichait « ##### » à la place du total.
    const [, ht] = await largeurs([...lignes, ["Total", "1234567,00", "800"]]);
    expect(ht).toBeGreaterThan("1 234 567,00 €".length);
    // Une date qui n'apparaît qu'après les 500 premières lignes compte aussi.
    const [du] = await largeurs([...lignes, ["01/12/2026", "1,00", "1"], ["Total", "1,00", "1"]]);
    expect(du).toBeGreaterThan("01/12/2026".length);
  });
});
