import { describe, expect, it } from "vitest";
import {
  NO_FAMILY,
  SUPPLIER_FAMILY_PRESETS,
  groupByFamily,
  resolveSupplierFamily,
  supplierFamilyOptions,
} from "@/lib/purchasing/supplier-families";

describe("familles de fournisseurs (v0.362)", () => {
  it("propose les familles prédéfinies et celles du compte, sans doublon", () => {
    const o = supplierFamilyOptions(["boucherie", "Vins & Champagne", "Truffes", null, " ", "Fruits et legumes"]);
    for (const f of SUPPLIER_FAMILY_PRESETS) expect(o).toContain(f);
    expect(o).toContain("Truffes");
    expect(o).toContain("Vins & Champagne");
    expect(o.filter((f) => f.toLowerCase().startsWith("boucherie"))).toEqual(["Boucherie"]);
    expect(o).not.toContain("Fruits et legumes");
    expect(o).toEqual([...o].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })));
  });

  it("ramène une nouvelle famille mal tapée à la famille existante", () => {
    const o = supplierFamilyOptions([]);
    expect(resolveSupplierFamily("cremerie", o)).toBe("Crèmerie");
    expect(resolveSupplierFamily("Boucheries", o)).toBe("Boucherie");
    expect(resolveSupplierFamily("truffes", o)).toBe("Truffes");
    expect(resolveSupplierFamily("poissons", o)).toBe("Poissons");
    expect(
      resolveSupplierFamily(
        "Poissons",
        o.filter((f) => f !== "Poissons"),
      ),
    ).toBe("Poissons");
    expect(resolveSupplierFamily("  ", o)).toBeNull();
  });

  it("regroupe par famille, « Sans famille » en dernier", () => {
    const g = groupByFamily([{ family: "Marée" }, { family: null }, { family: "Boucherie" }, { family: "Marée" }]);
    expect(g.map((x) => [x.family, x.rows.length])).toEqual([
      ["Boucherie", 1],
      ["Marée", 2],
      [NO_FAMILY, 1],
    ]);
  });
});
