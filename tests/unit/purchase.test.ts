import { describe, expect, it } from "vitest";
import {
  computePurchaseTotals,
  dueDateFrom,
  priceChangePct,
  formatUnitPrice,
  formatVatRate,
  formatQuantity,
} from "@/lib/finance";

describe("Totaux d'une facture d'achat", () => {
  it("HT de ligne arrondi au centime, TVA par taux sur la base", () => {
    const t = computePurchaseTotals([
      { quantity: "2.5", unitPriceHt: "12.345", vatRate: "0.055" }, // 30,8625 → 30,86
      { quantity: "3", unitPriceHt: "1.335", vatRate: "0.055" }, // 4,005 → 4,01 (demi supérieur)
      { quantity: "6", unitPriceHt: "8.90", vatRate: "0.20" }, // 53,40
    ]);
    expect(t.lines.map((l) => l.lineHt.toFixed())).toEqual(["30.86", "4.01", "53.40"]);
    // 5,5 % sur 34,87 = 1,91785 → 1,92 ; 20 % sur 53,40 = 10,68
    expect(t.byRate.map((r) => [r.rate.toString(), r.ht.toFixed(), r.vat.toFixed()])).toEqual([
      ["0.2", "53.40", "10.68"],
      ["0.055", "34.87", "1.92"],
    ]);
    expect([t.ht.toFixed(), t.vat.toFixed(), t.ttc.toFixed()]).toEqual(["88.27", "12.60", "100.87"]);
  });

  it("la TVA par taux diffère de la somme des TVA de ligne arrondies (cas documenté)", () => {
    const t = computePurchaseTotals([1, 2, 3].map(() => ({ quantity: "1", unitPriceHt: "0.05", vatRate: "0.10" })));
    // par ligne : 0,005 → 0,01 ×3 = 0,03 ; par taux : 0,15 × 10 % = 0,015 → 0,02
    expect(t.vat.toFixed()).toBe("0.02");
  });

  it("refuse quantité nulle, prix négatif, taux inconnu, facture vide, flottants JS", () => {
    expect(() => computePurchaseTotals([])).toThrow(/au moins une ligne/);
    expect(() => computePurchaseTotals([{ quantity: "0", unitPriceHt: "1", vatRate: "0.2" }])).toThrow(/quantité/);
    expect(() => computePurchaseTotals([{ quantity: "1", unitPriceHt: "-1", vatRate: "0.2" }])).toThrow(/négatif/);
    expect(() => computePurchaseTotals([{ quantity: "1", unitPriceHt: "1", vatRate: "0.07" }])).toThrow(/TVA/);
    expect(() =>
      computePurchaseTotals([{ quantity: 0.1 as unknown as string, unitPriceHt: "1", vatRate: "0.2" }]),
    ).toThrow();
  });

  it("grands montants sans perte de précision", () => {
    const t = computePurchaseTotals([{ quantity: "1000.5", unitPriceHt: "99999.999999", vatRate: "0.20" }]);
    expect(t.ht.toFixed()).toBe("100050000.00"); // 100 049 999,9989995 arrondi
  });
});

describe("Variation de prix et échéance", () => {
  it("variation en %", () => {
    expect(priceChangePct("10", "10.5")!.toFixed(1)).toBe("5.0");
    expect(priceChangePct("3", "2")!.toFixed(1)).toBe("-33.3");
    expect(priceChangePct("0", "2")).toBeNull();
  });
  it("échéance calendaire, passage de mois et d'année", () => {
    expect(dueDateFrom("2026-11-28", 30)).toBe("2026-12-28");
    expect(dueDateFrom("2026-12-15", 30)).toBe("2027-01-14");
    expect(dueDateFrom("2028-02-01", 28)).toBe("2028-02-29");
    expect(dueDateFrom("2026-03-29", 0)).toBe("2026-03-29");
    expect(dueDateFrom("2026-01-01", null)).toBeNull();
  });
  it("formats d'affichage", () => {
    expect(formatUnitPrice("2.456700")).toBe("2,4567 €");
    expect(formatUnitPrice("1234.5")).toBe("1 234,50 €");
    expect(formatVatRate("0.0550")).toBe("5,5 %");
    expect(formatVatRate("0.2")).toBe("20 %");
    expect(formatQuantity("2.5000")).toBe("2,5");
  });
});

describe("Frais de livraison et colis", () => {
  it("fixe, pourcentage, paliers (seuil inclus), refus de paliers non croissants", async () => {
    const { deliveryFee, packsFor, Money, D } = await import("@/lib/finance");
    expect(deliveryFee({ mode: "none" }, Money.of("10")).toFixed()).toBe("0.00");
    expect(deliveryFee({ mode: "fixed", fixed: "15" }, Money.of("10")).toFixed()).toBe("15.00");
    expect(deliveryFee({ mode: "percent", percent: "0.035" }, Money.of("199.99")).toFixed()).toBe("7.00"); // 6,99965
    const tiers = [
      { from: "0", fee: "25" },
      { from: "150", fee: "10" },
      { from: "300", fee: "0" },
    ];
    expect(deliveryFee({ mode: "tiers", tiers }, Money.of("149.99")).toFixed()).toBe("25.00");
    expect(deliveryFee({ mode: "tiers", tiers }, Money.of("150")).toFixed()).toBe("10.00");
    expect(deliveryFee({ mode: "tiers", tiers }, Money.of("300")).toFixed()).toBe("0.00");
    expect(deliveryFee({ mode: "tiers", tiers: [{ from: "50", fee: "5" }] }, Money.of("20")).toFixed()).toBe("0.00");
    expect(() =>
      deliveryFee(
        {
          mode: "tiers",
          tiers: [
            { from: "100", fee: "5" },
            { from: "100", fee: "2" },
          ],
        },
        Money.of("1"),
      ),
    ).toThrow(/supérieur/);
    expect(packsFor(new D("13"), new D("6")).toString()).toBe("3");
    expect(packsFor(new D("12"), new D("6")).toString()).toBe("2");
    expect(packsFor(new D("2.5"), null).toString()).toBe("2.5");
  });
});
