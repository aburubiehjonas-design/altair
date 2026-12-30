import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { missingAnswer } from "@/lib/help";
import { inventoryExport } from "@/lib/purchasing/inventory-export";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxBook, xlsxDoc } from "@/lib/reports/xlsx";

// Audit 360° du 23/12/2026, chantier 07 (Réglages), tour 174 : impression et export.
const files = async (b: Promise<Uint8Array>) => {
  const z = unzipSync(await b);
  return { sheet: strFromU8(z["xl/worksheets/sheet1.xml"]!), book: strFromU8(z["xl/workbook.xml"]!) };
};

describe("C07-282 : un fichier Excel s'imprime sur une page de large", () => {
  it("toutes les colonnes tiennent, l'en-tête se répète, les pages sont numérotées", async () => {
    const { sheet, book } = await files(xlsxDoc("L'argent & moi", ["Période", "CA HT"], [["Total", "12,50"]]));
    expect(sheet).toContain('<pageSetUpPr fitToPage="1"/>');
    expect(sheet).toContain('orientation="portrait" fitToWidth="1" fitToHeight="0"');
    expect(sheet).toContain("&amp;LL'argent &amp;&amp; moi&amp;RPage &amp;P / &amp;N");
    expect(book).toContain("'L''argent &amp; moi'!$1:$1</definedName>");
    // Ordre imposé par le format : Excel refuse le fichier sinon.
    const order = ["<sheetPr", "<sheetViews", "<cols", "<sheetData", "<autoFilter", "<pageMargins", "<pageSetup"];
    const at = [...order, "<headerFooter"].map((t) => sheet.indexOf(t));
    expect(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]!))).toBe(true);
  });

  it("un tableau large se couche, dans un export comme dans un classeur converti", async () => {
    const wide = Array.from({ length: 12 }, (_, i) => `Colonne numéro ${i}`);
    expect((await files(xlsxDoc("Large", wide, [wide]))).sheet).toContain('orientation="landscape"');
    const book = await files(xlsxBook([{ name: "Large", rows: [wide.map((text) => ({ text }))] }]));
    expect(book.sheet).toContain('orientation="landscape"');
    expect(book.sheet).toContain('<pageSetUpPr fitToPage="1"/>');
  });
});

it("un très large tableau reste lisible : plusieurs feuilles, le nom répété sur chacune", async () => {
  const { sheet, book } = await files(xlsxDoc("Variables", Array(23).fill("Une colonne de paie"), []));
  expect(sheet).toContain('orientation="landscape" fitToWidth="3" fitToHeight="0"');
  expect(book).toContain("'Variables'!$A:$A,'Variables'!$1:$1</definedName>");
});

const line = {
  name: "Farine",
  unit: "kg",
  category: "FOOD",
  zone: null,
  quantity: "15",
  unitCost: "1.1",
  value: "16.50",
};
const inv = { countDate: "2026-12-08", label: null, validatedAt: null };

describe("C07-284 : l'inventaire en Excel se suffit à lui-même", () => {
  it("le restaurant, la date et la remarque suivent le total ; les totaux restent hors du tri", () => {
    const t = inventoryExport(inv, "Brasserie", [line, { ...line, name: "Sel", value: null }], { withNote: true });
    expect(t.rows.at(-1)![0]).toBe("Inventaire du 08/12/2026 · Brasserie");
    expect(t.rows.at(-2)![0]).toContain("1 produit compté n'a pas de prix connu");
    expect(t.rows.length - t.tail!).toBe(2);
    expect(t.rows.every((r) => r.length === t.head.length)).toBe(true);
  });

  it("le PDF garde sa remarque sous le tableau, une seule fois", () => {
    const t = inventoryExport(inv, "Brasserie", [line]);
    expect(t.rows.at(-1)![0]).toBe("Total de l'inventaire HT");
    expect(t.rows.length - t.tail!).toBe(1);
  });

  it("C07-283 : une longue remarque passe à la page suivante sans perdre de texte ni planter", async () => {
    const t = inventoryExport(
      inv,
      "Brasserie",
      Array.from({ length: 28 }, (_, i) => ({ ...line, name: `Produit ${i}` })),
    );
    const pdf = await PDFDocument.load(await renderExportPdf({ ...t, note: "Une remarque assez longue. ".repeat(60) }));
    expect(pdf.getPageCount()).toBe(2);
  });
});

it.each([
  ["devise", /en euros/],
  ["fuseau horaire", /heure de Paris/],
  ["papier à en-tête", /carte d'avis Google/],
  ["mettre mon logo sur les bons de commande", /n'affiche pas votre logo/],
])("C07-286 : « %s » n'a pas de réglage, la recherche le dit", (q, text) => expect(missingAnswer(q)).toMatch(text));
it.each(["facture en devise étrangère d'un fournisseur", "payer en dollar un fournisseur"])(
  "« %s » ne parle pas de la monnaie d'ALTAIR",
  (q) => expect(missingAnswer(q) ?? "").not.toMatch(/compte en euros/),
);
