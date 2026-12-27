import { describe, expect, it } from "vitest";
import { extractFreeLines, extractInventoryRows } from "@/lib/imports/inventory-file";
import { inventoryExport } from "@/lib/purchasing/inventory-export";

describe("C03-365 : aucune ligne d'inventaire perdue ni inventée", () => {
  it("un PDF sans tableau garde les sacs, boîtes, bidons et barquettes", () => {
    const { rows } = extractFreeLines(
      "Farine T55 3 sacs\nTomates pelées 12 boîtes\nHuile de friture 2 bidons\nFraises 4 barq.\nVin rouge 6 bout.\nBeurre 2,5 kg",
    );
    expect(rows.map((r) => [r.name, r.quantity, r.unit])).toEqual([
      ["Farine T55", "3", "sacs"],
      ["Tomates pelées", "12", "boîtes"],
      ["Huile de friture", "2", "bidons"],
      ["Fraises", "4", "barq"],
      ["Vin rouge", "6", "bout"],
      ["Beurre", "2.5", "kg"],
    ]);
  });
  it("un mot qui n'est pas une unité ne fait pas une quantité", () => {
    const { rows } = extractFreeLines("Cuvée 2019 rouge\nBeurre 2 kg");
    expect(rows.map((r) => r.name)).toEqual(["Beurre"]);
  });
  it("l'inventaire exporté se relit sans ses lignes de total", () => {
    const line = { category: "food", zone: null, unitCost: "5", value: "12.5" };
    const t = inventoryExport({ countDate: "2026-12-01", label: null, validatedAt: null }, "Restaurant exemple", [
      { ...line, name: "Beurre", unit: "kg", quantity: "2.5000" },
      { ...line, name: "Total Orange 33cl", unit: "pièce", quantity: "4.0000" },
    ]);
    const { rows } = extractInventoryRows([[t.title], t.head, ...t.rows.map((r) => r.map((c) => c ?? ""))]);
    expect(rows.map((r) => [r.name, r.quantity])).toEqual([
      ["Beurre", "2.5"],
      ["Total Orange 33cl", "4"],
    ]);
  });
});
