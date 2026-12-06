import { describe, expect, it } from "vitest";
import { compareOffers, comparisonBase, normalizeStockPrice, normalizedOfferPrice, offerUnitPrice, potentialSaving } from "@/lib/finance";

describe("Offres fournisseurs normalisées (FIN-PURCH-006)", () => {
  it("base de comparaison : kg, L ou l'unité elle-même", () => {
    expect(comparisonBase("g")).toEqual({ unit: "kg", label: "par kg" });
    expect(comparisonBase("cl")).toEqual({ unit: "L", label: "par L" });
    expect(comparisonBase("pièce")).toEqual({ unit: "pièce", label: "par pièce" });
  });
  it("prix au kg ou au litre", () => {
    expect(normalizedOfferPrice({ priceHt: "12", contentQuantity: "5", contentUnit: "kg" }, "kg").value!.toString()).toBe("2.4");
    expect(normalizedOfferPrice({ priceHt: "1.50", contentQuantity: "75", contentUnit: "cl" }, "L").value!.toString()).toBe("2");
    expect(normalizedOfferPrice({ priceHt: "3", contentQuantity: "250", contentUnit: "g" }, "kg").value!.toString()).toBe("12");
    expect(normalizeStockPrice("0.012", "g", "kg")!.toString()).toBe("12");
  });
  it("unité incompatible : Donnée manquante avec motif, jamais 0", () => {
    expect(normalizedOfferPrice({ priceHt: "3", contentQuantity: "1", contentUnit: "pièce" }, "kg")).toEqual({ value: null, reason: "unité incompatible : pièce ↔ kg" });
  });
  it("meilleure offre et écart en %", () => {
    const r = compareOffers([
      { id: "a", priceHt: "12", contentQuantity: "5", contentUnit: "kg" },
      { id: "b", priceHt: "2.64", contentQuantity: "1", contentUnit: "kg" },
      { id: "c", priceHt: "3", contentQuantity: "1", contentUnit: "pièce" },
    ], comparisonBase("kg"));
    expect(r.best!.toString()).toBe("2.4");
    expect(r.rows.map((x) => [x.offer.id, x.best, x.gapPct?.toString() ?? null, x.reason])).toEqual([
      ["a", true, "0", null], ["b", false, "10", null], ["c", false, null, "unité incompatible : pièce ↔ kg"],
    ]);
  });
  it("meilleure offre toujours en premier, offres non comparables à la fin", () => {
    const r = compareOffers([
      { id: "c", priceHt: "3", contentQuantity: "1", contentUnit: "pièce" },
      { id: "b", priceHt: "2.64", contentQuantity: "1", contentUnit: "kg" },
      { id: "d", priceHt: "3", contentQuantity: "1", contentUnit: "kg" },
      { id: "a", priceHt: "12", contentQuantity: "5", contentUnit: "kg" },
    ], comparisonBase("kg"));
    expect(r.rows.map((x) => [x.offer.id, x.best])).toEqual([["a", true], ["b", false], ["d", false], ["c", false]]);
  });
  it("économie potentielle : (dernier prix payé − meilleure offre) × Q12", () => {
    const f = potentialSaving({ lastPaidNormalized: "2.64", best: "2.4", quantity12mInBase: "100", baseLabel: "par kg", firstPurchaseDate: "2025-01-01", today: "2026-11-28", isDemo: false });
    expect(f.value).toBe("24.00");
    expect(f.status).toBe("estimated");
    expect(potentialSaving({ lastPaidNormalized: null, best: "2.4", quantity12mInBase: "100", baseLabel: "par kg", firstPurchaseDate: null, today: "2026-11-28", isDemo: false }).value).toBeNull();
    expect(potentialSaving({ lastPaidNormalized: "2.64", best: "2.4", quantity12mInBase: "0", baseLabel: "par kg", firstPurchaseDate: null, today: "2026-11-28", isDemo: false }).status).toBe("missing");
  });
});

describe("Prix de l'offre par unité de stock (bons de commande, K-122)", () => {
  it("kg ↔ g, L ↔ cl, pièce ; 6 décimales arrondies au plus proche", () => {
    expect(offerUnitPrice({ priceHt: "25", contentQuantity: "5", contentUnit: "kg" }, "kg")!.toFixed()).toBe("5");
    expect(offerUnitPrice({ priceHt: "25", contentQuantity: "5", contentUnit: "kg" }, "g")!.toFixed()).toBe("0.005");
    expect(offerUnitPrice({ priceHt: "12", contentQuantity: "500", contentUnit: "g" }, "kg")!.toFixed()).toBe("24");
    expect(offerUnitPrice({ priceHt: "9", contentQuantity: "75", contentUnit: "cl" }, "L")!.toFixed()).toBe("12");
    expect(offerUnitPrice({ priceHt: "10", contentQuantity: "3", contentUnit: "pièce" }, "pièce")!.toFixed()).toBe("3.333333");
    expect(offerUnitPrice({ priceHt: "20", contentQuantity: "3", contentUnit: "pièce" }, "pièce")!.toFixed()).toBe("6.666667");
  });
  it("unité incompatible ou prix nul : null (jamais 0)", () => {
    expect(offerUnitPrice({ priceHt: "25", contentQuantity: "5", contentUnit: "kg" }, "L")).toBeNull();
    expect(offerUnitPrice({ priceHt: "25", contentQuantity: "1", contentUnit: "carton" }, "kg")).toBeNull();
    expect(offerUnitPrice({ priceHt: "0", contentQuantity: "5", contentUnit: "kg" }, "kg")).toBeNull();
  });
});
