import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { francoAmount, francoOf, francoStatus, lineFrancoQuantity } from "@/lib/purchasing/franco";

describe("Franco en euros, bouteilles ou litres (v0.429)", () => {
  it("lit le franco du fournisseur (la quantité l'emporte)", () => {
    expect(francoOf({ minOrderHt: "200.0000" })).toEqual({ unit: "eur", min: "200" });
    expect(francoOf({ minOrderHt: null, minOrderQuantity: "24.0000", minOrderUnit: "bouteille" })).toEqual({
      unit: "bouteille",
      min: "24",
    });
    expect(francoOf({ minOrderHt: "50", minOrderQuantity: "30", minOrderUnit: "L" })).toEqual({ unit: "L", min: "30" });
    expect(francoOf({ minOrderHt: "0" })).toBeNull();
    expect(francoOf({ minOrderHt: null, minOrderQuantity: "5", minOrderUnit: "kg" })).toBeNull();
  });

  it("compte bouteilles et litres d'après l'unité et la contenance", () => {
    expect(lineFrancoQuantity("bouteille", { unit: "bouteille" }, "18")?.toString()).toBe("18");
    expect(lineFrancoQuantity("bouteille", { unit: "pièce", netQuantity: "33", netUnit: "cl" }, "24")?.toString()).toBe(
      "24",
    );
    expect(lineFrancoQuantity("bouteille", { unit: "kg" }, "3")).toBeNull();
    expect(lineFrancoQuantity("L", { unit: "cl" }, "150")?.toString()).toBe("1.5");
    expect(lineFrancoQuantity("L", { unit: "ml" }, "2500")?.toString()).toBe("2.5");
    expect(lineFrancoQuantity("L", { unit: "bouteille", netQuantity: "75", netUnit: "cl" }, "6")?.toString()).toBe(
      "4.5",
    );
    expect(lineFrancoQuantity("L", { unit: "fût", netQuantity: "30", netUnit: "L" }, "2")?.toString()).toBe("60");
    expect(lineFrancoQuantity("L", { unit: "carton" }, "2")).toBeNull();
  });

  it("état du franco : atteint, manquant, produits non comptés", () => {
    const st = francoStatus({ unit: "bouteille", min: "24" }, [
      { item: { unit: "bouteille" }, stockQty: "18", ht: "90" },
      { item: { unit: "kg" }, stockQty: "2", ht: "10" },
    ]);
    expect([st.ok, st.reached.toString(), st.missing.toString(), st.uncounted, st.progress.pct]).toEqual([
      false,
      "18",
      "6",
      1,
      75,
    ]);
    const eur = francoStatus({ unit: "eur", min: "100" }, [{ item: { unit: "kg" }, stockQty: "2", ht: "100.00" }]);
    expect([eur.ok, eur.progress.tone]).toEqual([true, "success"]);
    expect(francoAmount("bouteille", new D(1))).toBe("1 bouteille");
    expect(francoAmount("L", "22.5")).toBe("22,5 L");
    expect(francoAmount("eur", "200")).toMatch(/^200,00\s€ HT$/);
  });
});

// Audit Achats du 18/12/2026, AC-17 (v0.589) : une bouteille du franco fait 1,5 L au plus.
describe("Franco en bouteilles : fûts exclus, 1,5 L au plus", () => {
  it("un fût ou un BIB ne compte pas, un magnum compte, un colis est déjà converti en bouteilles", () => {
    expect(lineFrancoQuantity("bouteille", { unit: "fût", netQuantity: "30", netUnit: "L" }, "2")).toBeNull();
    expect(lineFrancoQuantity("bouteille", { unit: "pièce", netQuantity: "5", netUnit: "L" }, "1")).toBeNull();
    expect(
      lineFrancoQuantity("bouteille", { unit: "bouteille", netQuantity: "150", netUnit: "cl" }, "6")?.toString(),
    ).toBe("6");
    expect(lineFrancoQuantity("bouteille", { unit: "bouteille", netQuantity: "3", netUnit: "L" }, "2")).toBeNull();
    // 2 colis de 12 bouteilles = 24 bouteilles en unité de stock.
    expect(
      lineFrancoQuantity("bouteille", { unit: "bouteille", netQuantity: "75", netUnit: "cl" }, "24")?.toString(),
    ).toBe("24");
  });
});
