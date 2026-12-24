import { describe, expect, it } from "vitest";
import { inPacks, stockQuantity, stockUnitPrice } from "@/lib/purchasing/reception-packs";

describe("réception dans le conditionnement commandé (bug 14/12 : 90 fûts pour 3 colis)", () => {
  const keg = { quantity: "90.0000", unitPriceHt: "1.700000", unit: "fût", packs: "3.0000", packLabel: "colis" };
  it("affiche 3 colis au prix du colis", () => {
    const l = inPacks(keg);
    expect(l.quantity).toBe("3");
    expect(l.unit).toBe("colis");
    expect(l.unitPriceHt).toBe("51");
    expect(l.size?.toString()).toBe("30");
  });
  it("renvoie les unités de stock à l'enregistrement", () => {
    const l = inPacks(keg);
    expect(stockQuantity(l, "2")).toBe("60.0000");
    expect(stockUnitPrice(l, "51")).toBe("1.700000");
    expect(stockUnitPrice(l, "54")).toBe("1.8");
  });
  it("laisse une ligne sans colis telle quelle", () => {
    const l = inPacks({ quantity: "2.5000", unitPriceHt: "12.345", unit: "kg", packs: null, packLabel: null });
    expect(l.size).toBeNull();
    expect(stockQuantity(l, "2")).toBe("2");
    expect(stockUnitPrice(l, "12.345")).toBe("12.345");
  });
  it("colis d'une unité : reçu à l'unité", () => {
    expect(
      inPacks({ quantity: "4.0000", unitPriceHt: "3", unit: "pièce", packs: "4.0000", packLabel: "colis" }).size,
    ).toBeNull();
  });
  it("carton à 20 € : aucun écart avant la première saisie, le prix commandé exact repart (C03-134)", () => {
    const l = inPacks({ quantity: "48", unitPriceHt: "0.833333", unit: "bouteille", packs: "2", packLabel: "carton" });
    expect(l.unitPriceHt).toBe("20");
    expect(stockUnitPrice(l, "20")).toBe("0.833333");
    const one = inPacks({ quantity: "5", unitPriceHt: "0.416667", unit: "pièce", packs: null, packLabel: null });
    expect(one.unitPriceHt).toBe("0.4167");
    expect(stockUnitPrice(one, "0.4167")).toBe("0.416667");
  });
});
