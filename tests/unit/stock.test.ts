import { describe, expect, it } from "vitest";
import {
  compatibleUnits,
  computeRecipeCost,
  consumption,
  convertQuantity,
  inventoryLineValue,
  Money,
} from "@/lib/finance";

describe("Unités", () => {
  it("convertit g → kg et cl → L sans flottant, refuse l'incompatible", () => {
    expect(convertQuantity("250", "g", "kg").toString()).toBe("0.25");
    expect(convertQuantity("33", "cl", "L").toString()).toBe("0.33");
    expect(convertQuantity("1.5", "kg", "g").toString()).toBe("1500");
    expect(() => convertQuantity("1", "g", "L")).toThrow(/incompatibles/);
    expect(() => convertQuantity("1", "pièce", "kg")).toThrow(/incompatibles/);
    expect(compatibleUnits("kg").sort()).toEqual(["g", "kg"]);
    expect(compatibleUnits("pièce")).toEqual(["pièce"]);
  });
});

describe("Coût d'une fiche technique", () => {
  const lines = [
    { quantity: "180", unit: "g", itemUnit: "kg", unitPriceHt: "24.50" }, // 4,41
    { quantity: "0.25", unit: "kg", itemUnit: "kg", unitPriceHt: "1.333" }, // 0,33325
    { quantity: "2", unit: "cl", itemUnit: "L", unitPriceHt: "9.90" }, // 0,198
  ];
  it("coût par portion, food cost sur le HT, coefficient et marge", () => {
    const c = computeRecipeCost(lines, "1", "22.00", "0.10");
    expect(c.totalCost!.round().toFixed()).toBe("4.94"); // 4,94125
    expect(c.sellingPriceHt!.round().toFixed()).toBe("20.00");
    expect(c.foodCostPct!.toString()).toBe("24.7"); // 4,94125 / 20 = 24,706 %
    expect(c.coefficient!.toString()).toBe("4.05"); // 20 / 4,94125 = 4,0475
    expect(c.marginPerPortionHt!.round().toFixed()).toBe("15.06");
    expect(c.missingPrices).toBe(0);
  });
  it("divise par le nombre de portions", () => {
    const c = computeRecipeCost([{ quantity: "2", unit: "kg", itemUnit: "kg", unitPriceHt: "10" }], "8", null, "0.10");
    expect(c.costPerPortion!.toFixed()).toBe("2.50");
    expect(c.foodCostPct).toBeNull();
  });
  it("un prix manquant rend le total indisponible (jamais 0)", () => {
    const c = computeRecipeCost(
      [...lines, { quantity: "1", unit: "kg", itemUnit: "kg", unitPriceHt: null }],
      "1",
      "22",
      "0.10",
    );
    expect(c.totalCost).toBeNull();
    expect(c.costPerPortion).toBeNull();
    expect(c.foodCostPct).toBeNull();
    expect(c.missingPrices).toBe(1);
    expect(computeRecipeCost([], "1", "10", "0.10").totalCost).toBeNull();
  });
  it("refuse des portions nulles et un taux de TVA inconnu", () => {
    expect(() => computeRecipeCost(lines, "0", null, "0.10")).toThrow();
    expect(() => computeRecipeCost(lines, "1", null, "0.07")).toThrow();
  });
});

describe("Inventaire et consommation", () => {
  it("valorise au centime et applique initial + achats − final", () => {
    expect(inventoryLineValue("3.333", "2.50")!.toFixed()).toBe("8.33");
    expect(inventoryLineValue("1", null)).toBeNull();
    expect(consumption(Money.of("1200"), Money.of("3400.50"), Money.of("1100.25")).toFixed()).toBe("3500.25");
  });
});
