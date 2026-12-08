import { describe, expect, it } from "vitest";
import { normalizeProductVat, orderVat, suggestProductVat, vatOptionValue } from "@/lib/purchasing/product-vat";

describe("TVA des produits achetés (v0.290)", () => {
  it("accepte 0, 5,5, 10 et 20 % sous toutes leurs écritures, refuse les autres", () => {
    expect(normalizeProductVat("5,5")).toBe("0.0550");
    expect(normalizeProductVat("5,5 %")).toBe("0.0550");
    expect(normalizeProductVat("0.055")).toBe("0.0550");
    expect(normalizeProductVat("20")).toBe("0.2000");
    expect(normalizeProductVat("0")).toBe("0.0000");
    expect(normalizeProductVat("")).toBeNull();
    expect(() => normalizeProductVat("2,1")).toThrow();
    expect(() => normalizeProductVat("7")).toThrow();
    expect(vatOptionValue("0.0550")).toBe("0.055");
    expect(vatOptionValue(null)).toBe("");
  });
  it("propose un taux d'après la catégorie et le nom", () => {
    expect(suggestProductVat("food", "Tomate grappe")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Coca-Cola 33 cl")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Bordeaux rouge 75 cl")).toBe("0.2000");
    expect(suggestProductVat("beverage", "Blonde 25 cl", "Bières")).toBe("0.2000");
    expect(suggestProductVat("cleaning_maintenance", "Liquide vaisselle")).toBe("0.2000");
  });
  it("TVA de commande par taux, au centime ; une ligne sans taux rend la TVA incomplète", () => {
    const v = orderVat([{ lineHt: "100.00", vatRate: "0.0550" }, { lineHt: "33.33", vatRate: "0.0550" }, { lineHt: "50.00", vatRate: "0.2000" }]);
    expect(v.rates.map((r) => [r.label, r.ht.toFixed(), r.vat.toFixed()])).toEqual([["5,5 %", "133.33", "7.33"], ["20 %", "50.00", "10.00"]]);
    expect(v.vat.toFixed()).toBe("17.33");
    expect(v.missing).toBe(0);
    expect(orderVat([{ lineHt: "10.00", vatRate: null }]).missing).toBe(1);
  });
});
