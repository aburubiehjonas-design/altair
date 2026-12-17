import { describe, expect, it } from "vitest";
import { inventoryGroupOf, inventoryTotals, productCategories } from "@/lib/stock/inventory-groups";
import { guessCategory } from "@/lib/services/purchasing/inventory-import";

describe("groupes de chiffrage de l'inventaire", () => {
  it("catégorie de la fiche produit → liquide / solide alimentaire / solide non alimentaire", () => {
    expect(["beverage", "food", "cleaning_maintenance", "other", "rent"].map(inventoryGroupOf)).toEqual([
      "liquide",
      "solide_alimentaire",
      "solide_non_alimentaire",
      "solide_non_alimentaire",
      "solide_non_alimentaire",
    ]);
  });

  it("totaux par groupe et inventaire complet, lignes sans valeur signalées", () => {
    const t = inventoryTotals([
      { category: "beverage", value: "120.50" },
      { category: "beverage", value: "9.50" },
      { category: "food", value: "300.00" },
      { category: "food", value: null },
      { category: "cleaning_maintenance", value: "42.10" },
    ]);
    expect(t.total.toFixed()).toBe("472.10");
    expect(t.groups.map((g) => [g.code, g.value.toFixed(), g.lines, g.missing])).toEqual([
      ["liquide", "130.00", 2, 0],
      ["solide_alimentaire", "300.00", 2, 1],
      ["solide_non_alimentaire", "42.10", 1, 0],
    ]);
  });

  it("fiche produit : quatre catégories, une ancienne catégorie reste proposée", () => {
    expect(productCategories().map((c) => c.code)).toEqual(["beverage", "food", "cleaning_maintenance", "other"]);
    expect(productCategories("energy").map((c) => c.code)).toContain("energy");
  });

  it("import d'inventaire : produits ménagers et d'entretien reconnus", () => {
    expect([
      guessCategory("Hygiène et entretien", "X"),
      guessCategory(null, "Liquide vaisselle 5 L"),
      guessCategory(null, "Sacs poubelle 100 L"),
      guessCategory(null, "Tomates"),
      guessCategory("Boissons", "Coca"),
    ]).toEqual(["cleaning_maintenance", "cleaning_maintenance", "cleaning_maintenance", "food", "beverage"]);
  });
});
