import { describe, expect, it } from "vitest";
import { extractPriceRows, isNewer } from "@/lib/imports/price-list";

/** Tour 106 : deux colonnes voisines disent presque la même chose, une seule est la bonne (données fictives). */
describe("mercuriale : la bonne colonne parmi deux voisines", () => {
  it.each([
    ["Prix S51", "Prix S52", true],
    ["Tarif sem. 2", "Tarif sem. 1", false],
    ["Prix S52", "Prix S1", true],
    ["Prix S52 2026", "Prix S1 2027", true],
    ["Prix S10 2026", "Prix S50 2026", true],
  ])("« %s | %s » : la seconde est plus récente : %s (C03-400)", (first, second, newer) => {
    expect(isNewer(second, first)).toBe(newer);
    const { rows } = extractPriceRows([
      ["Produit", first, second],
      ["Tomate", "2,30", "2,40"],
    ]);
    expect(rows[0]!.price).toBe(newer ? "2.4" : "2.3");
  });

  it("« Article » plein de codes est la référence, « Description » le nom (C03-401)", () => {
    const { rows } = extractPriceRows([
      ["Article", "Description", "Prix", "Unité"],
      ["A1", "Tomate", "2,30", "kg"],
      ["100234", "Carotte", "1,10", "kg"],
    ]);
    expect(rows.map((r) => [r.ref, r.name])).toEqual([
      ["A1", "Tomate"],
      ["100234", "Carotte"],
    ]);
  });

  it("« Article » plein de noms reste le nom", () => {
    const { rows } = extractPriceRows([
      ["Article", "Description", "Prix"],
      ["Tomate", "Grappe, origine France", "2,30"],
      ["7up 33cl", "Canette", "0,50"],
    ]);
    expect(rows.map((r) => [r.ref, r.name])).toEqual([
      [null, "Tomate"],
      [null, "7up 33cl"],
    ]);
  });

  it("le prix est celui de l'unité de facturation, pas de l'unité de vente (C03-402)", () => {
    const { rows } = extractPriceRows([
      ["Produit", "Prix", "Unité de vente", "Unité de facturation"],
      ["Saumon entier", "18", "pièce", "kg"],
    ]);
    expect(rows[0]).toMatchObject({ price: "18", unit: "kg" });
  });
});
