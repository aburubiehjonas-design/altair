import { describe, expect, it } from "vitest";
import { extractInventoryRows } from "@/lib/imports/inventory-file";
import { extractRecipes } from "@/lib/imports/recipe-file";

const inventory = (rows: [string, string][]) =>
  extractInventoryRows([["Produit", "Quantité", "Unité"], ...rows.map(([q, u]) => ["Tomate", q, u])]).rows.map(
    (r) => r.quantity,
  );
const recipe = (rows: [string, string][]) =>
  extractRecipes([
    ["Fiche", "Ingrédient", "Quantité", "Unité"],
    ...rows.map(([q, u]) => ["Plat", "Tomate", q, u]),
  ]).recipes[0]!.lines.map((l) => Number(l.quantity));

describe("C03-369 : « 1.500 g » au milieu de « 250 » fait mille cinq cents grammes", () => {
  it("fiche technique", () => {
    expect(
      recipe([
        ["250", "g"],
        ["1.500", "g"],
        ["2.000 ml", ""],
        ["1.500", "kg"],
        ["0.500", "g"],
        ["1.500", "pièce"],
        ["1.234", "g"],
      ]),
    ).toEqual([250, 1500, 2000, 1.5, 0.5, 1.5, 1.234]);
  });
  it("inventaire, pièces comprises", () => {
    expect(
      inventory([
        ["12", "pièce"],
        ["1.500", "pièces"],
        ["2.500 g", ""],
        ["1.500", "kg"],
      ]),
    ).toEqual(["12", "1500", "2500", "1.5"]);
  });
  it("un logiciel qui écrit tout à trois décimales est lu tel quel", () => {
    expect(
      inventory([
        ["150.000", "g"],
        ["12.000", "pièce"],
      ]),
    ).toEqual(["150", "12"]);
  });
});
