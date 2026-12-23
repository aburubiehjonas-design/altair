import { describe, expect, it } from "vitest";
import {
  computeRecipeCost,
  contentFromName,
  conversionIssue,
  convertToItemUnit,
  costRecipeGraph,
  explodeRecipe,
  recipeUnitChoices,
  resolveItemContent,
} from "@/lib/finance";

describe("Fiches techniques : L, cl, ml et contenance (v0.327)", () => {
  it("convertit L ↔ cl ↔ ml sans flottant", () => {
    expect(convertToItemUnit("4", "cl", "L").toString()).toBe("0.04");
    expect(convertToItemUnit("15", "ml", "cl").toString()).toBe("1.5");
    expect(convertToItemUnit("0.5", "L", "ml").toString()).toBe("500");
  });

  it("4 cl d'une bouteille de 75 cl à 9 € HT coûte 0,48 €", () => {
    const content = { quantity: "75", unit: "cl" };
    expect(convertToItemUnit("4", "cl", "bouteille", content).times(75).toString()).toBe("4");
    const c = computeRecipeCost(
      [{ quantity: "4", unit: "cl", itemUnit: "bouteille", unitPriceHt: "9", itemContent: content }],
      "1",
      null,
      "0.10",
    );
    expect(c.totalCost!.round().toFixed()).toBe("0.48");
    expect(c.unconvertible).toBe(0);
    // Même résultat en L ou en ml.
    const l = computeRecipeCost(
      [{ quantity: "0.04", unit: "L", itemUnit: "bouteille", unitPriceHt: "9", itemContent: content }],
      "1",
      null,
      "0.10",
    );
    const ml = computeRecipeCost(
      [{ quantity: "40", unit: "ml", itemUnit: "bouteille", unitPriceHt: "9", itemContent: content }],
      "1",
      null,
      "0.10",
    );
    expect(l.totalCost!.round().toFixed()).toBe("0.48");
    expect(ml.totalCost!.round().toFixed()).toBe("0.48");
  });

  it("ne convertit jamais poids ↔ volume : coût « Donnée manquante » et motif", () => {
    expect(conversionIssue("cl", "kg")).toBe("density");
    expect(conversionIssue("g", "L")).toBe("density");
    expect(conversionIssue("cl", "bouteille", null)).toBe("content");
    expect(conversionIssue("g", "bouteille", { quantity: "75", unit: "cl" })).toBe("density");
    expect(conversionIssue("pièce", "botte")).toBe("unit");
    expect(() => convertToItemUnit("1", "cl", "kg")).toThrow(/incompatibles/);
    const c = computeRecipeCost(
      [
        { quantity: "4", unit: "cl", itemUnit: "kg", unitPriceHt: "10" },
        { quantity: "1", unit: "kg", itemUnit: "kg", unitPriceHt: "2" },
      ],
      "1",
      null,
      "0.10",
    );
    expect(c.lineCosts[0]).toBeNull();
    expect(c.lineCosts[1]!.toFixed()).toBe("2.00");
    expect(c.totalCost).toBeNull();
    expect([c.unconvertible, c.missingPrices]).toEqual([1, 0]);
  });

  it("lit la contenance dans le nom, sans rien inventer", () => {
    expect(contentFromName("Vin rouge Bordeaux 75cl", "bouteille")).toEqual({
      quantity: "75",
      unit: "cl",
      detected: true,
    });
    expect(contentFromName("Huile d'olive 1 L", "bouteille")).toEqual({ quantity: "1", unit: "L", detected: true });
    expect(contentFromName("Sirop de canne 70 cl", "pièce")).toEqual({ quantity: "70", unit: "cl", detected: true });
    expect(contentFromName("Coca-Cola 6x33 cl", "bouteille")).toEqual({ quantity: "33", unit: "cl", detected: true });
    expect(contentFromName("Coca-Cola 6x33 cl", "carton")).toEqual({ quantity: "198", unit: "cl", detected: true });
    // Audit 23/12 : multiplicateur après la contenance, courant dans les mercuriales (METRO, Promocash).
    expect(contentFromName("Coca-Cola 33 cl x24", "carton")).toEqual({ quantity: "792", unit: "cl", detected: true });
    expect(contentFromName("Lait 1L X 6", "colis")).toEqual({ quantity: "6", unit: "L", detected: true });
    expect(contentFromName("Coca-Cola 33cl x24", "bouteille")).toEqual({ quantity: "33", unit: "cl", detected: true });
    expect(contentFromName("Sirop 70 cl x 1 kg", "carton")).toEqual({ quantity: "70", unit: "cl", detected: true });
    expect(contentFromName("Crème 35% 1,5 kg", "pièce")).toEqual({ quantity: "1.5", unit: "kg", detected: true });
    expect(contentFromName("Citron vert", "pièce")).toBeNull();
    expect(contentFromName("Vin rouge 75cl", "L")).toBeNull();
    expect(contentFromName("Bière Gallia T2", "bouteille")).toBeNull();
    // La contenance saisie sur le produit l'emporte sur le nom.
    expect(resolveItemContent({ name: "Vin 75cl", unit: "bouteille", netQuantity: "1.5000", netUnit: "L" })).toEqual({
      quantity: "1.5000",
      unit: "L",
    });
  });

  it("propose L, cl, ml, kg et g pour tout produit, unité d'achat en premier", () => {
    expect(recipeUnitChoices("bouteille")).toEqual(["bouteille", "L", "cl", "ml", "kg", "g"]);
    expect(recipeUnitChoices("L")[0]).toBe("L");
    expect(recipeUnitChoices("L")).toContain("ml");
  });

  it("coût des fiches (sous-recettes) et stock théorique suivent la contenance", () => {
    const graph = [
      {
        id: "r",
        portions: "1",
        yieldQuantity: null,
        yieldUnit: null,
        sellingPriceTtc: null,
        vatRate: "0.10",
        lines: [{ itemId: "rhum", subRecipeId: null, quantity: "4", unit: "cl" }],
      },
    ];
    const content = { quantity: "70", unit: "cl" };
    const costs = costRecipeGraph(graph, new Map([["rhum", { unit: "bouteille", price: "21", content }]]));
    expect(costs.get("r")!.totalCost!.toFixed()).toBe("1.20");
    const ex = explodeRecipe(
      new Map(graph.map((g) => [g.id, g])),
      new Map([["rhum", { unit: "bouteille", content }]]),
      "r",
      "35",
    );
    expect(ex.ok && ex.byItem.get("rhum")!.toString()).toBe("2");
    expect(
      explodeRecipe(new Map(graph.map((g) => [g.id, g])), new Map([["rhum", { unit: "bouteille" }]]), "r", "1"),
    ).toEqual({ ok: false, reason: "unit" });
  });
});
