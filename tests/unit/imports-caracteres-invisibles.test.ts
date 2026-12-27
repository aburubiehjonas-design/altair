import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { strictColdCategories } from "@/lib/haccp/rules";
import { itemsText } from "@/lib/files/pdf-sandbox";
import { readPriceFile } from "@/lib/imports/price-list";
import { readRecipeFile } from "@/lib/imports/recipe-file";
import { SUPPLIER_FIELDS, parseSetupFile } from "@/lib/imports/setup-files";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";

const csv = (s: string) => new Uint8Array(Buffer.from(s));
const classeur = (lignes: string[][]) =>
  zipSync({
    "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="Prix" sheetId="1" r:id="r0"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="r0" Target="worksheets/s0.xml"/></Relationships>`,
    ),
    "xl/worksheets/s0.xml": strToU8(
      `<worksheet><sheetData>${lignes.map((l) => `<row>${l.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`,
    ),
  });
/** Trait d'union conditionnel, espace de largeur nulle, sens de lecture inversé. */
const [TRAIT, NUL, ENVERS] = ["\u00AD", "\u200B", "\u202E"];

describe("caractères invisibles dans un fichier importé (C13-239)", () => {
  const lignes = [
    ["Désignation", "Prix HT", "Unité"],
    [`Viande ha${TRAIT}chée`, `1${NUL}2,50`, "kg"],
    [`${ENVERS}Persil`, "3,00", "kg"],
  ];
  const lu = [
    ["Viande hachée", "12.5"],
    ["Persil", "3"],
  ];

  it("mercuriale CSV : le prix se lit, le produit est reconnu, le nom n'est plus à l'envers", () => {
    const { rows } = readPriceFile("prix.csv", csv(lignes.map((l) => l.join(";")).join("\n"))).list();
    expect(rows.map((r) => [r.name, r.price])).toEqual(lu);
    expect(strictColdCategories([rows[0]!.name!])).toEqual(["viande_hachee"]);
  });

  it("mercuriale Excel : pareil", () => {
    const { rows } = readPriceFile("prix.xlsx", classeur(lignes)).list();
    expect(rows.map((r) => [r.name, r.price])).toEqual(lu);
  });

  it("fournisseurs : l'adresse de commande est utilisable, le nom est celui déjà connu", () => {
    const texte = `Nom;E-mail\nMet${NUL}ro;com${NUL}mandes@exemple.fr\n`;
    expect(parseSetupFile("f.csv", csv(texte), SUPPLIER_FIELDS).rows[0]!.values).toEqual({
      name: "Metro",
      email: "commandes@exemple.fr",
    });
    expect(readCatalogueFiles([{ name: "f.csv", bytes: csv(texte) }]).suppliers[0]).toMatchObject({
      name: "Metro",
      email: "commandes@exemple.fr",
    });
  });

  it("recettes : la quantité se lit", () => {
    const { recipes } = readRecipeFile(
      "r.csv",
      csv(`Fiche;Ingrédient;Quantité;Unité\nTarte;Fro${TRAIT}mage;2${NUL}00;g\n`),
    );
    expect(recipes[0]!.lines[0]).toMatchObject({ ingredient: "Fromage", quantity: "200" });
  });

  it("texte d'un PDF : un mot que le fichier pouvait couper reste entier", () => {
    expect(itemsText([[{ str: `Viande ha${TRAIT}chée`, x: 0, y: 0, hasEOL: true }]]).trim()).toBe("Viande hachée");
  });
});
