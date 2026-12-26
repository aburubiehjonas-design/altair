import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractPriceRows, readPriceFile } from "@/lib/imports/price-list";

/** Petit classeur Excel fictif : des feuilles de textes et de nombres. */
type Sheet = { name: string; rows: (string | number)[][]; hidden?: boolean };
const col = (k: number) => String.fromCharCode(65 + k);
const book = (...sheets: Sheet[]) =>
  zipSync({
    "xl/workbook.xml": strToU8(
      `<workbook><sheets>${sheets.map((s, k) => `<sheet name="${s.name}" sheetId="${k + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="r${k}"/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships>${sheets.map((_, k) => `<Relationship Id="r${k}" Target="worksheets/s${k}.xml"/>`).join("")}</Relationships>`,
    ),
    ...Object.fromEntries(
      sheets.map((s, k) => [
        `xl/worksheets/s${k}.xml`,
        strToU8(
          `<worksheet><sheetData>${s.rows
            .map(
              (r, y) =>
                `<row r="${y + 1}">${r.map((v, x) => (typeof v === "number" ? `<c r="${col(x)}${y + 1}"><v>${v}</v></c>` : `<c r="${col(x)}${y + 1}" t="inlineStr"><is><t>${v}</t></is></c>`)).join("")}</row>`,
            )
            .join("")}</sheetData></worksheet>`,
        ),
      ]),
    ),
  });
const read = (...sheets: Sheet[]) => readPriceFile("tarif.xlsx", book(...sheets)).list();
const names = (l: { rows: { name: string | null; price: string | null }[] }) => l.rows.map((r) => [r.name, r.price]);

describe("classeur de mercuriale à plusieurs feuilles (C03-251)", () => {
  const legumes: Sheet = {
    name: "Légumes",
    rows: [
      ["Produit", "Prix HT"],
      ["Tomate", 2.1],
      ["Navet", 1.5],
    ],
  };
  const fruits: Sheet = {
    name: "Fruits",
    rows: [
      ["Produit", "Prix HT"],
      ["Pomme", 1.8],
    ],
  };

  it("un tarif après une page de garde est lu", () => {
    const l = read({ name: "Accueil", rows: [["Maison fictive"], ["Conditions générales"]] }, legumes);
    expect(names(l)).toEqual([
      ["Tomate", "2.1"],
      ["Navet", "1.5"],
    ]);
    expect(l.sheets).toBeUndefined();
  });
  it("toutes les feuilles sont lues, chaque ligne garde un numéro unique et son endroit", () => {
    const l = read(legumes, fruits);
    expect(l.sheets).toEqual(["Légumes", "Fruits"]);
    expect(l.rows.map((r) => [r.name, r.place])).toEqual([
      ["Tomate", "Légumes, ligne 2"],
      ["Navet", "Légumes, ligne 3"],
      ["Pomme", "Fruits, ligne 2"],
    ]);
    expect(new Set(l.rows.map((r) => r.line)).size).toBe(3);
  });
  it("une feuille masquée est ignorée et un produit déjà lu garde le prix de la première feuille", () => {
    const old: Sheet = {
      name: "Ancien tarif",
      rows: [
        ["Produit", "Prix HT"],
        ["Tomate", 9],
        ["Radis", 1],
      ],
    };
    expect(names(read({ ...old, hidden: true }, legumes))).toEqual([
      ["Tomate", "2.1"],
      ["Navet", "1.5"],
    ]);
    expect(names(read(legumes, old))).toEqual([
      ["Tomate", "2.1"],
      ["Navet", "1.5"],
      ["Radis", "1"],
    ]);
  });
  it("le nom du fournisseur se cherche aussi sur la page de garde", () => {
    const f = readPriceFile("tarif.xlsx", book({ name: "Accueil", rows: [["Maison fictive"]] }, fruits));
    expect(f.text).toContain("Maison fictive");
  });
  it("aucune feuille de prix : refusé avec une explication", () => {
    expect(() => read({ name: "Accueil", rows: [["Bonjour"]] })).toThrow(/En-tête introuvable/);
  });
});

describe("titres d'une mercuriale (C03-251)", () => {
  it("« Prix » au-dessus de « TTC | HT » : le prix hors taxes", () => {
    const l = extractPriceRows([
      ["Code", "Désignation", "Prix", ""],
      ["", "", "TTC", "HT"],
      ["1", "Tomate", "2,479", "2,35"],
    ]);
    expect(l.rows).toMatchObject([{ name: "Tomate", price: "2.35", line: 3 }]);
    expect(l.columns.price).toBe("Prix HT");
  });
  it("un rayon ou un produit sous le titre n'est pas pris pour un titre", () => {
    const l = extractPriceRows([
      ["Désignation", "Prix"],
      ["LÉGUMES", ""],
      ["Tomate", "2,35"],
    ]);
    expect(names(l)).toEqual([
      ["LÉGUMES", null],
      ["Tomate", "2.35"],
    ]);
  });
  it("« P.U. H.T. » et « T.V.A. » sont reconnus", () => {
    const l = extractPriceRows([
      ["Article", "P.U. T.T.C.", "P.U. H.T.", "T.V.A."],
      ["Eau", "0,475", "0,45", "5,5 %"],
    ]);
    expect(l.rows).toMatchObject([{ price: "0.45", vat: "0.0550" }]);
  });
  it("deux tableaux côte à côte sont lus tous les deux", () => {
    const l = extractPriceRows([
      ["Produit", "Prix", "", "Produit", "Prix"],
      ["Tomate", "2,10", "", "Pomme", "1,80"],
      ["Navet", "1,50", "", "", ""],
    ]);
    expect(names(l)).toEqual([
      ["Tomate", "2.1"],
      ["Navet", "1.5"],
      ["Pomme", "1.8"],
    ]);
    expect(new Set(l.rows.map((r) => r.line)).size).toBe(3);
  });
  it("le titre répété en haut de chaque page n'est pas un produit", () => {
    const l = extractPriceRows([
      ["Produit", "Prix HT"],
      ["Tomate", "2,10"],
      ["Produit", "Prix HT"],
      ["Pomme", "1,80"],
    ]);
    expect(l.rows.map((r) => r.name)).toEqual(["Tomate", "Pomme"]);
  });
});
