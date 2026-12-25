import { describe, expect, it } from "vitest";
import {
  extractFreeLines,
  extractInventoryRows,
  parseQuantityCell,
  InventoryFileError,
} from "@/lib/imports/inventory-file";
import { guessCategory, matchInventoryRows, stockUnitOf } from "@/lib/services/purchasing/inventory-import";
import { minimumProgress } from "@/lib/purchasing/order-progress";

describe("Fichier d'inventaire", () => {
  it("lit les quantités françaises sans flottant", () => {
    expect(["2,5", "1 250,75", "1.250,5", "3 kg", "", "abc", "-2"].map(parseQuantityCell)).toEqual([
      "2.5",
      "1250.75",
      "1250.5",
      "3",
      null,
      null,
      null,
    ]);
  });
  it("exige une colonne désignation et une colonne quantité", () => {
    expect(() =>
      extractInventoryRows([
        ["Produit", "Prix"],
        ["Lait", "1"],
      ]),
    ).toThrow(InventoryFileError);
    const f = extractInventoryRows([
      ["Article", "Stock réel"],
      ["Lait", "4"],
      ["", ""],
      ["Sel", "1,5"],
    ]);
    expect(f.rows.map((r) => [r.line, r.name, r.quantity])).toEqual([
      [2, "Lait", "4"],
      [4, "Sel", "1.5"],
    ]);
  });
  it("PDF sans tableau : « libellé quantité unité »", () => {
    const f = extractFreeLines("INVENTAIRE CUISINE\nBeurre doux 2,5 kg\nCrème liquide 35% 6 L\nPage 1\nTotal 12");
    expect(f.rows.map((r) => [r.name, r.quantity, r.unit])).toEqual([
      ["Beurre doux", "2.5", "kg"],
      ["Crème liquide 35%", "6", "L"],
    ]);
    // C19-199 : un millésime ou un format n'est pas collé à la quantité ; les milliers restent lus.
    const g = extractFreeLines("Bordeaux 2019 12 bouteilles\nBeurre 250 10 kg\nFarine 1 250,5 kg");
    expect(g.rows.map((r) => [r.name, r.quantity])).toEqual([
      ["Bordeaux 2019", "12"],
      ["Beurre 250", "10"],
      ["Farine", "1250.5"],
    ]);
    expect(["2019 12", "2 5", "1 250"].map(parseQuantityCell)).toEqual([null, null, "1250"]);
    expect(() => extractFreeLines("rien d'utile")).toThrow(InventoryFileError);
  });
  it("unités, catégories et rapprochement par ressemblance", () => {
    expect(["Kilos", "gr", "Btl", "litres", "pce", "boîte"].map(stockUnitOf)).toEqual([
      "kg",
      "g",
      "bouteille",
      "L",
      "pièce",
      null,
    ]);
    expect([
      guessCategory("Boissons", "X"),
      guessCategory(null, "Vin rouge Bordeaux"),
      guessCategory("Épicerie", "Vin"),
    ]).toEqual(["beverage", "beverage", "food"]);
    const items = [
      { id: "a", name: "Crème liquide 35%", unit: "L", packSize: null, supplierRef: null, barcode: "3017620422003" },
    ];
    const [x, y] = matchInventoryRows(
      [
        {
          line: 1,
          ref: null,
          name: "CREME LIQUIDE 35% UHT",
          quantity: "50",
          rawQuantity: "50",
          unit: "cl",
          category: null,
          price: null,
        },
        {
          line: 2,
          ref: "3017620422003",
          name: "autre libellé",
          quantity: "1",
          rawQuantity: "1",
          unit: "kg",
          category: null,
          price: null,
        },
      ],
      items,
    );
    expect([x!.matchedBy, x!.status, x!.quantity]).toEqual(["ressemblance", "converti", "0.5"]);
    expect([y!.matchedBy, y!.status]).toEqual(["code_barres", "unite_incompatible"]);
  });
});

describe("Barre du minimum de commande", () => {
  it("rouge sous la moitié, orange ensuite, vert atteint ; null sans minimum", () => {
    expect(minimumProgress("10", null)).toBeNull();
    expect(minimumProgress("20", "100")).toEqual({ pct: 20, missing: "80", tone: "danger" });
    expect(minimumProgress("75.5", "100")).toEqual({ pct: 75, missing: "24.5", tone: "warning" });
    expect(minimumProgress("130", "100")).toEqual({ pct: 100, missing: "0", tone: "success" });
  });
});
