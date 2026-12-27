import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { productionList } from "@/lib/recipes/production";

// Audit 60 métiers A-45 (v0.562) : mise en place calculée depuis les fiches techniques. Données fictives.
describe("mise en place", () => {
  const recipes = [
    { id: "tarte", name: "Tarte", portions: "8", yieldQuantity: null, yieldUnit: null },
    { id: "pate", name: "Pâte brisée", portions: "1", yieldQuantity: "1", yieldUnit: "kg" },
    { id: "salade", name: "Salade", portions: "1", yieldQuantity: null, yieldUnit: null },
    { id: "sauce", name: "Vinaigrette", portions: "1", yieldQuantity: null, yieldUnit: null },
  ];
  const lines = [
    { recipeId: "tarte", itemId: null, subRecipeId: "pate", quantity: "0.4", unit: "kg" },
    { recipeId: "tarte", itemId: "oeuf", subRecipeId: null, quantity: "4", unit: "pièce" },
    { recipeId: "pate", itemId: "farine", subRecipeId: null, quantity: "0.6", unit: "kg" },
    { recipeId: "pate", itemId: "beurre", subRecipeId: null, quantity: "0.3", unit: "kg" },
    { recipeId: "salade", itemId: "laitue", subRecipeId: null, quantity: "0.1", unit: "kg", wastePct: "20" },
    { recipeId: "salade", itemId: null, subRecipeId: "sauce", quantity: "3", unit: "cl" },
  ];
  const items = [
    { id: "oeuf", name: "Œufs" },
    { id: "farine", name: "Farine" },
    { id: "beurre", name: "Beurre" },
    { id: "laitue", name: "Laitue" },
  ];
  it("multiplie par les couverts, déroule les sous-recettes et ajoute les pertes", () => {
    const r = productionList(recipes, lines, items, [
      { recipeId: "tarte", servings: 16 },
      { recipeId: "salade", servings: 10 },
    ]);
    expect(r.preparations).toEqual([
      { recipeId: "pate", name: "Pâte brisée", quantity: "0.8", unit: "kg" },
      { recipeId: "sauce", name: "Vinaigrette", quantity: "30", unit: "cl" },
    ]);
    expect(r.products).toEqual([
      { itemId: "beurre", name: "Beurre", quantity: "0.24", unit: "kg" },
      { itemId: "farine", name: "Farine", quantity: "0.48", unit: "kg" },
      { itemId: "laitue", name: "Laitue", quantity: "1.25", unit: "kg" },
      { itemId: "oeuf", name: "Œufs", quantity: "8", unit: "pièce" },
    ]);
    expect(r.unknownYield).toEqual(["Vinaigrette"]);
  });
  it("les toutes petites doses restent dans la liste, jamais « 0 g » (C03-354)", () => {
    const r = productionList(
      [{ id: "risotto", name: "Risotto", portions: "10", yieldQuantity: null, yieldUnit: null }],
      [{ recipeId: "risotto", itemId: "safran", subRecipeId: null, quantity: "0.001", unit: "kg" }],
      [{ id: "safran", name: "Safran" }],
      [{ recipeId: "risotto", servings: 4 }],
    );
    expect(r.products[0]!.quantity).toBe("0.0004");
    expect(kitchenQty(new D(r.products[0]!.quantity), "kg")).toBe("0,4 g");
  });
  it("ignore les couverts nuls, négatifs ou non entiers", () => {
    const r = productionList(recipes, lines, items, [
      { recipeId: "tarte", servings: 0 },
      { recipeId: "salade", servings: -2 },
      { recipeId: "inconnu", servings: 3 },
    ]);
    expect(r.preparations).toEqual([]);
    expect(r.products).toEqual([]);
  });
});
