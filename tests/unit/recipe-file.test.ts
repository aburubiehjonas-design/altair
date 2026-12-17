import { describe, expect, it } from "vitest";
import {
  RECIPE_TEMPLATE_HEAD,
  RECIPE_TEMPLATE_ROWS,
  RecipeFileError,
  extractRecipes,
  normalizeUnit,
  readRecipeFile,
} from "@/lib/imports/recipe-file";
import { guessCourse } from "@/lib/services/purchasing/recipe-import";
import { xlsxDoc } from "@/lib/reports/xlsx";

describe("Import de fiches techniques : lecture du fichier (v0.325)", () => {
  it("relit le modèle Excel téléchargé : deux fiches, lignes regroupées", () => {
    const f = readRecipeFile("modele.xlsx", xlsxDoc("Fiches", RECIPE_TEMPLATE_HEAD, RECIPE_TEMPLATE_ROWS));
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

  it("unités et type de plat", () => {
    expect(["Kg", "gr", "Litre", "CL", "ml", "pce", "U"].map(normalizeUnit)).toEqual([
      "kg",
      "g",
      "L",
      "cl",
      "ml",
      "pièce",
      "pièce",
    ]);
    expect(guessCourse({ name: "Ti-punch", category: "Cocktails", yieldQuantity: null })).toBe("boisson");
    expect(guessCourse({ name: "Fond brun", category: null, yieldQuantity: "2" })).toBe("preparation");
    expect(guessCourse({ name: "Burger maison", category: null, yieldQuantity: null })).toBe("plat");
  });
});
