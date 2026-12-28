import { describe, expect, it } from "vitest";
import { extractRecipes } from "@/lib/imports/recipe-file";

/** Tour 104 : écritures de fichiers de cuisine qui bloquaient la fiche ou faussaient son coût (données fictives). */
const HEAD = ["Fiche", "Ingrédient", "Quantité", "Unité"];
const line = (quantity: string, unit = "", ingredient = "Farine") =>
  extractRecipes([HEAD, ["Tarte", ingredient, quantity, unit]]).recipes[0]!.lines[0]!;

describe("import des fiches techniques : fichiers de cuisine", () => {
  it.each([
    ["Quantité (kg)", "kg"],
    ["Poids (g)", "g"],
    ["Poids en g", "g"],
    ["Grammage", "g"],
    ["Quantité (cl)", "cl"],
  ])("unité lue dans le titre « %s » (C03-394)", (head, unit) => {
    const [l] = extractRecipes([
      ["Plat", "Ingrédient", head],
      ["Tarte", "Farine", "250"],
    ]).recipes[0]!.lines;
    expect(l).toMatchObject({ quantity: "250", unit, problem: null });
  });

  it("l'unité de la ligne passe avant celle du titre, deux unités au titre restent à préciser", () => {
    const read = (head: string, q: string) =>
      extractRecipes([
        ["Plat", "Ingrédient", head],
        ["Tarte", "Lait", q],
      ]).recipes[0]!.lines[0]!;
    expect(read("Quantité (kg)", "20 cl")).toMatchObject({ quantity: "20", unit: "cl" });
    expect(read("Quantité (kg/L)", "2").problem).toBe("unité manquante");
  });

  it.each([
    [["Désignation", "Ingrédient", "Qté", "Unité"]],
    [["Intitulé", "Ingrédient", "Quantité utilisée", "UM"]],
    [["Plats", "Denrée", "Dosage", "Unité"]],
    [["Dish", "Ingredient", "Quantity", "Unit"]],
  ])("en-tête %j reconnu", (head) => {
    const [r] = extractRecipes([head, ["Tarte", "Farine", "250", "g"]]).recipes;
    expect(r).toMatchObject({ name: "Tarte", lines: [{ ingredient: "Farine", quantity: "250", unit: "g" }] });
  });

  it("les lignes de total ne sont ni une fiche ni un ingrédient (C03-395)", () => {
    const { recipes } = extractRecipes([
      HEAD,
      ["Tarte", "Farine", "1", "kg"],
      ["", "TOTAL", "1", "kg"],
      ["Sous-total matières", "", "", ""],
      ["Quiche", "Total Quiche surprise", "1", "kg"],
    ]);
    expect(recipes.map((r) => [r.name, r.lines.map((l) => l.ingredient)])).toEqual([
      ["Tarte", ["Farine"]],
      ["Quiche", ["Total Quiche surprise"]],
    ]);
  });

  it.each([
    "Totaux",
    "Total poids",
    "Total brut",
    "Poids net total",
    "Coût matière total",
    "Coût matière",
    "Total : HT",
    "Sous-total",
  ])("« %s » est un total (CA03-22)", (label) => {
    const [r] = extractRecipes([HEAD, ["Tarte", "Farine", "1", "kg"], ["", label, "1", "kg"]]).recipes;
    expect(r!.lines.map((l) => l.ingredient)).toEqual(["Farine"]);
  });

  it("un vrai ingrédient n'est jamais pris pour un total", () => {
    for (const name of ["Farine totale", "Matière grasse", "Net de porc", "Fromage total 0 %"])
      expect(extractRecipes([HEAD, ["Tarte", name, "1", "kg"]]).recipes[0]!.lines).toHaveLength(1);
  });

  it("un rendement en % est une perte, un rendement en kg reste la production (C03-396)", () => {
    const read = (head: string, v: string) =>
      extractRecipes([
        [...HEAD, head],
        ["Purée", "Carotte", "2", "kg", v],
      ]).recipes[0]!;
    for (const r of [read("Rendement %", "80"), read("Rendement", "80 %")]) {
      expect(r.yieldQuantity).toBeNull();
      expect(r.lines[0]).toMatchObject({ wastePct: "20", problem: null });
    }
    expect(read("Rendement", "100 %").lines[0]!.wastePct).toBeNull();
    expect(read("Rendement", "2 kg")).toMatchObject({ yieldQuantity: "2", yieldUnit: "kg" });
  });

  it("quantités écrites à la main (C03-397)", () => {
    expect(line("~150", "g")).toMatchObject({ quantity: "150", unit: "g" });
    expect(line("150g env.")).toMatchObject({ quantity: "150", unit: "g" });
    expect(line("2 x 150 g")).toMatchObject({ quantity: "300", unit: "g" });
    expect(line("3 œufs", "", "Œuf plein air")).toMatchObject({ quantity: "3", unit: "pièce", problem: null });
    expect(line("2 gousses", "", "Gousse d'ail")).toMatchObject({ quantity: "2", unit: "pièce" });
    // Une gousse n'est pas une tête d'ail : à corriger par la personne.
    expect(line("2 gousses", "", "Ail").problem).toContain("inconnue");
    expect(line("2 à 3", "pièce").problem).toContain("illisible");
  });

  it.each(["pour 10", "x10", "10 pax"])("portions « %s »", (v) => {
    const [r] = extractRecipes([
      [...HEAD, "Portions"],
      ["Tarte", "Farine", "1", "kg", v],
    ]).recipes;
    expect(r).toMatchObject({ portions: "10" });
    expect(r!.issues).toBeUndefined();
  });
});
