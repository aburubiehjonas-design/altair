import { describe, expect, it } from "vitest";
import {
  RECIPE_TEMPLATE_HEAD,
  RECIPE_TEMPLATE_ROWS,
  RecipeFileError,
  extractRecipes,
  normalizeUnit,
  readRecipeFile,
} from "@/lib/imports/recipe-file";
import { xlsxDoc } from "@/lib/reports/xlsx";

describe("Import de fiches techniques : lecture du fichier (v0.325)", () => {
  it("relit le modèle Excel téléchargé : deux fiches, lignes regroupées", async () => {
    const f = readRecipeFile("modele.xlsx", await xlsxDoc("Fiches", RECIPE_TEMPLATE_HEAD, RECIPE_TEMPLATE_ROWS));
    expect(f.recipes.map((r) => [r.name, r.portions, r.sellingPriceTtc, r.lines.length])).toEqual([
      ["Ti-punch (exemple)", "1", "8.50", 3],
      ["Purée maison (exemple)", "10", null, 3],
    ]);
    expect(f.recipes[0]!.lines[0]).toMatchObject({
      ingredient: "Rhum agricole blanc 70cl",
      quantity: "4",
      unit: "cl",
      problem: null,
    });
    expect(f.recipes[1]).toMatchObject({ yieldQuantity: "2", yieldUnit: "kg" });
    expect(f.recipes[1]!.lines[0]).toMatchObject({ quantity: "2.2", wastePct: "20" });
  });

  it("rendement en ml : gardé en cl, la base n'accepte pas les ml", () => {
    const f = extractRecipes([
      ["Fiche", "Portions", "Rendement", "Unité de rendement", "Ingrédient", "Quantité", "Unité"],
      ["Sirop", "1", "750", "ml", "Sucre", "500", "g"],
    ]);
    expect(f.recipes[0]).toMatchObject({ yieldQuantity: "75", yieldUnit: "cl" });
  });

  it("reconnaît d'autres titres, un titre au-dessus de l'en-tête et signale les lignes illisibles", () => {
    const f = extractRecipes([
      ["Export recettes du 01/12"],
      ["Nom de la recette", "Nb couverts", "Produit", "Qté", "U."],
      ["Mojito", "1", "Rhum blanc", "5", "centilitres"],
      ["", "", "Menthe", "", "g"],
      ["", "", "Sucre", "2", "cuillère"],
      ["Mojito", "", "Eau gazeuse", "0,1", "litre"],
    ]);
    expect(f.headerLine).toBe(2);
    expect(f.recipes).toHaveLength(1);
    const l = f.recipes[0]!.lines;
    expect(l.map((x) => [x.unit, x.problem])).toEqual([
      ["cl", null],
      ["g", "quantité « vide » illisible"],
      [null, "unité « cuillère » inconnue (L, cl, ml, kg, g, pièce…)"],
      ["L", null],
    ]);
  });

  it("refuse un fichier sans colonnes Fiche et Ingrédient", () => {
    expect(() =>
      extractRecipes([
        ["Nom", "Prix"],
        ["A", "1"],
      ]),
    ).toThrow(RecipeFileError);
  });

  it("unités", () => {
    expect(["Kg", "gr", "Litre", "CL", "ml", "pce", "U"].map(normalizeUnit)).toEqual([
      "kg",
      "g",
      "L",
      "cl",
      "ml",
      "pièce",
      "pièce",
    ]);
  });

  it("décilitres : « 2 dl » de crème et un rendement en dl deviennent des cl", () => {
    const f = extractRecipes([
      ["Fiche", "Rendement", "Unité de rendement", "Ingrédient", "Quantité", "Unité"],
      ["Crème anglaise", "5", "dl", "Crème", "2,5", "dl"],
      ["", "", "", "Lait", "3 dl", ""],
      ["Fond blanc", "15 dl", "", "Eau", "0,2", "décilitres"],
    ]);
    expect(f.recipes.map((r) => [r.yieldQuantity, r.yieldUnit])).toEqual([
      ["50", "cl"],
      ["150", "cl"],
    ]);
    expect(f.recipes.flatMap((r) => r.lines.map((l) => [l.quantity, l.unit, l.problem]))).toEqual([
      ["25", "cl", null],
      ["30", "cl", null],
      ["2", "cl", null],
    ]);
  });

  it("fractions de recette lues, écritures douteuses laissées à corriger (C03-278)", () => {
    const read = (quantity: string, unit: string) => {
      const l = extractRecipes([
        ["Fiche", "Ingrédient", "Quantité", "Unité"],
        ["Salade", "Citron", quantity, unit],
      ]).recipes[0]!.lines[0]!;
      return [l.quantity, l.unit, l.problem === null];
    };
    expect(read("1/2", "pièce")).toEqual(["0.5", "pièce", true]);
    expect(read("½ botte", "")).toEqual(["0.5", "botte", true]);
    expect(read("1 1/2 kg", "")).toEqual(["1.5", "kg", true]);
    expect(read("1½", "L")).toEqual(["1.5", "L", true]);
    expect(read("2 et 1/4", "L")).toEqual(["2.25", "L", true]);
    expect(read("⅔", "L")).toEqual(["0.666667", "L", true]);
    expect(read("1/2 dl", "")).toEqual(["5", "cl", true]);
    for (const q of ["2/3", "1/2/2026", "01/02/2026", "11/2", "1/20", "1/2,5", "1/0"])
      expect([q, read(q, "pièce")[2]]).toEqual([q, false]);
  });

  it.each(["utf-16le", "utf-16be"])("fichier « Texte Unicode » d'Excel (%s)", (kind) => {
    const text = "\uFEFFFiche\tIngrédient\tQuantité\tUnité\r\nPurée\tCrème épaisse\t20\tcl\r\n";
    const bytes = Uint8Array.from(Buffer.from(text, "utf16le"));
    if (kind === "utf-16be") Buffer.from(bytes.buffer).swap16();
    const f = readRecipeFile("fiches.txt", bytes);
    expect(f.recipes[0]).toMatchObject({ name: "Purée", lines: [{ ingredient: "Crème épaisse", quantity: "20" }] });
  });
});
