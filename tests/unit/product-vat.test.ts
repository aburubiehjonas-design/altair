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
    const v = orderVat([
      { lineHt: "100.00", vatRate: "0.0550" },
      { lineHt: "33.33", vatRate: "0.0550" },
      { lineHt: "50.00", vatRate: "0.2000" },
    ]);
    expect(v.rates.map((r) => [r.label, r.ht.toFixed(), r.vat.toFixed()])).toEqual([
      ["5,5 %", "133.33", "7.33"],
      ["20 %", "50.00", "10.00"],
    ]);
    expect(v.vat.toFixed()).toBe("17.33");
    expect(v.missing).toBe(0);
    expect(orderVat([{ lineHt: "10.00", vatRate: null }]).missing).toBe(1);
  });
});

describe("frais de livraison (v0.300)", () => {
  it("TVA 20 % sur les frais, ajoutée au taux 20 %", async () => {
    const { orderVat } = await import("@/lib/purchasing/product-vat");
    const v = orderVat(
      [
        { lineHt: "100.00", vatRate: "0.0550" },
        { lineHt: "50.00", vatRate: "0.2000" },
      ],
      "15.00",
    );
    expect(v.rates.map((r) => [r.label, r.ht.toFixed(), r.vat.toFixed()])).toEqual([
      ["5,5 %", "100.00", "5.50"],
      ["20 %", "65.00", "13.00"],
    ]);
    expect(v.vat.toFixed()).toBe("18.50");
    expect(orderVat([{ lineHt: "10.00", vatRate: "0.0550" }], "0").rates).toHaveLength(1);
    expect(orderVat([], "12.00").rates[0]!.vat.toFixed()).toBe("2.40");
  });
  it("formulaire : deux paliers X € puis 0 € = offerts à partir de", async () => {
    const { feeForm } = await import("@/lib/purchasing/delivery-fee-form");
    expect(
      feeForm({
        deliveryFeeMode: "tiers",
        deliveryFeeFixed: null,
        deliveryFeeTiers: [
          { from: "0", fee: "15" },
          { from: "150", fee: "0" },
        ],
      }),
    ).toEqual({ mode: "free_from", amount: "15", freeFrom: "150" });
    expect(feeForm({ deliveryFeeMode: "fixed", deliveryFeeFixed: "9.5", deliveryFeeTiers: null })).toEqual({
      mode: "fixed",
      amount: "9,5",
      freeFrom: "",
    });
    expect(
      feeForm({
        deliveryFeeMode: "tiers",
        deliveryFeeFixed: null,
        deliveryFeeTiers: [
          { from: "0", fee: "20" },
          { from: "100", fee: "10" },
          { from: "200", fee: "0" },
        ],
      }).mode,
    ).toBe("tiers");
    expect(feeForm(null).mode).toBe("none");
  });
});

// Audit 60 métiers A-33 (v0.556) : « rose » d'un sirop ou d'un poivre n'est pas du vin.
describe("TVA proposée : rosé", () => {
  it("vin rosé à 20 %, sirop et poivre de rose à 5,5 %", () => {
    expect(suggestProductVat("beverage", "Côtes de Provence rosé 75 cl")).toBe("0.2000");
    expect(suggestProductVat("beverage", "Rosé Tavel")).toBe("0.2000");
    expect(suggestProductVat("beverage", "Sirop de rose 70 cl")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Eau de rose")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Thé rose et litchi")).toBe("0.0550");
  });
});

// Audit Achats du 18/12/2026, AC-18 (v0.589) : une boisson sans alcool n'est pas un alcool.
describe("TVA proposée : sans alcool", () => {
  it("bière et vin sans alcool à 5,5 %, la vraie bière reste à 20 %", () => {
    expect(suggestProductVat("beverage", "Bière sans alcool 33 cl")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Vin rouge désalcoolisé 75 cl")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Heineken 0,0 % 25 cl")).toBe("0.0550");
    expect(suggestProductVat("beverage", "Bière blonde 25 cl")).toBe("0.2000");
    expect(suggestProductVat("beverage", "Champagne brut 75 cl")).toBe("0.2000");
  });
});
