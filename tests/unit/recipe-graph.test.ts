import { describe, expect, it } from "vitest";
import {
  Money,
  costRecipeGraph,
  costShares,
  createsCycle,
  recipeDepth,
  subRecipeUnits,
  suggestedPrice,
} from "@/lib/finance";
import { mergeAllergens, normalizeAllergens } from "@/lib/recipes/allergens";

const R = (
  id: string,
  lines: { itemId?: string; subRecipeId?: string; quantity: string; unit: string }[],
  extra: Partial<{ portions: string; yieldQuantity: string; yieldUnit: string }> = {},
) => ({
  id,
  portions: extra.portions ?? "1",
  yieldQuantity: extra.yieldQuantity ?? null,
  yieldUnit: extra.yieldUnit ?? null,
  sellingPriceTtc: null,
  vatRate: "0.10",
  lines: lines.map((l) => ({
    itemId: l.itemId ?? null,
    subRecipeId: l.subRecipeId ?? null,
    quantity: l.quantity,
    unit: l.unit,
  })),
});
const items = new Map([
  ["sucre", { unit: "kg", price: "1.5" }],
  ["citron", { unit: "pièce", price: null }],
]);

describe("coût des sous-recettes", () => {
  it("propage le coût exact, au rendement ou à la portion", () => {
    const sirop = R("sirop", [{ itemId: "sucre", quantity: "1", unit: "kg" }], {
      portions: "3",
      yieldQuantity: "1.5",
      yieldUnit: "L",
    });
    const cocktail = R("cocktail", [
      { subRecipeId: "sirop", quantity: "2", unit: "cl" },
      { subRecipeId: "sirop", quantity: "1", unit: "portion" },
    ]);
    const c = costRecipeGraph([sirop, cocktail], items).get("cocktail")!;
    // 2 cl = 0,02 L × (1,50 / 1,5) = 0,02 ; 1 portion = 1,50 / 3 = 0,50
    expect(c.totalCost!.amount.toString()).toBe("0.52");
  });
  it("donnée manquante si un prix manque dans une préparation", () => {
    const base = R("base", [{ itemId: "citron", quantity: "1", unit: "pièce" }]);
    const plat = R("plat", [{ subRecipeId: "base", quantity: "1", unit: "portion" }]);
    const c = costRecipeGraph([base, plat], items).get("plat")!;
    expect(c.totalCost).toBeNull();
    expect(c.missingPrices).toBe(1);
  });
  it("détecte les boucles et la profondeur", () => {
    const a = R("a", [{ subRecipeId: "b", quantity: "1", unit: "portion" }]);
    const b = R("b", [{ subRecipeId: "a", quantity: "1", unit: "portion" }]);
    const costs = costRecipeGraph([a, b], items);
    expect(costs.get("a")!.cycle || costs.get("b")!.cycle).toBe(true);
    expect(costs.get("a")!.totalCost).toBeNull();
    expect(createsCycle([R("x", []), R("y", [{ subRecipeId: "x", quantity: "1", unit: "portion" }])], "x", "y")).toBe(
      true,
    );
    expect(createsCycle([R("x", []), R("y", [])], "x", "y")).toBe(false);
    const chain = Array.from({ length: 7 }, (_, i) =>
      R(
        `n${i}`,
        i < 6
          ? [{ subRecipeId: `n${i + 1}`, quantity: "1", unit: "portion" }]
          : [{ itemId: "sucre", quantity: "1", unit: "kg" }],
      ),
    );
    expect(recipeDepth(chain, "n0")).toBe(7);
    expect(costRecipeGraph(chain, items).get("n0")!.tooDeep).toBe(true);
  });
  it("unités possibles d'une préparation", () => {
    expect(subRecipeUnits({ yieldQuantity: null, yieldUnit: null })).toEqual(["portion"]);
    expect(subRecipeUnits({ yieldQuantity: "2", yieldUnit: "L" })).toEqual(["portion", "L", "cl", "ml"]);
  });
});

describe("prix conseillé et parts", () => {
  it("arrondit le TTC aux 10 centimes supérieurs", () => {
    const s = suggestedPrice(Money.of("3"), "70", "0.10")!;
    expect(s.ht.amount.toString()).toBe("10");
    expect(s.ttcRounded.toFixed()).toBe("11.00");
    expect(suggestedPrice(Money.of("3"), "100", "0.10")).toBeNull();
  });
  it("calcule la part de chaque ligne", () => {
    expect(costShares([Money.of("1"), Money.of("3")]).map((x) => x!.toString())).toEqual(["25", "75"]);
    expect(costShares([Money.of("1"), null])).toEqual([null, null]);
  });
});

describe("allergènes", () => {
  it("normalise et fusionne", () => {
    expect(normalizeAllergens(["lait", "gluten", "x", "lait"])).toEqual(["gluten", "lait"]);
    expect(
      mergeAllergens([
        { contains: ["lait"], traces: ["soja"] },
        { contains: ["soja"], traces: ["lait", "sesame"] },
      ]),
    ).toEqual({ contains: ["soja", "lait"], traces: ["sesame"] });
  });
});
