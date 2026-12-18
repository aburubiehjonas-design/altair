import { describe, expect, it } from "vitest";
import { PACK_UNIT, lossQuantityInStock, lossUnits } from "@/lib/purchasing/loss-units";

// Audit Achats du 18/12/2026, AC-16 (v0.589) : pertes en cl d'une bouteille, en g d'une barquette, ou au colis.
const vin = {
  name: "Bordeaux rouge",
  unit: "bouteille",
  netQuantity: "75",
  netUnit: "cl",
  packSize: "6",
  packLabel: "Carton",
};

describe("unités d'une perte", () => {
  it("bouteille de 75 cl en carton de 6 : bouteille, L, cl, ml et carton", () => {
    expect(lossUnits(vin).map((u) => u.value)).toEqual(["bouteille", "L", "cl", "ml", PACK_UNIT]);
    expect(lossUnits(vin).at(-1)?.label).toBe("carton de 6");
  });
  it("ramène la quantité à l'unité de stock, exactement", () => {
    expect(lossQuantityInStock("15", "cl", vin).toString()).toBe("0.2");
    expect(lossQuantityInStock("1", PACK_UNIT, vin).toString()).toBe("6");
    expect(lossQuantityInStock("2", "bouteille", vin).toString()).toBe("2");
    expect(lossQuantityInStock("500", "g", { name: "Beurre", unit: "kg" }).toString()).toBe("0.5");
  });
  it("refuse une unité impossible (contenance inconnue, poids pour un liquide)", () => {
    expect(() => lossQuantityInStock("4", "cl", { name: "Citron", unit: "pièce" })).toThrow(/impossible/);
    expect(() => lossQuantityInStock("100", "g", vin)).toThrow(/impossible/);
    expect(() => lossQuantityInStock("1", PACK_UNIT, { name: "Citron", unit: "pièce" })).toThrow(/colis/);
  });
});
