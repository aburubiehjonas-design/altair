import { describe, expect, it } from "vitest";
import { searchRank } from "@/lib/purchasing/product-search";

describe("recherche de produits au fil de la frappe (v0.419)", () => {
  it("garde seulement les mots qui commencent par la saisie", () => {
    expect(searchRank("Beurre doux", null, "b")).toBe(0);
    expect(searchRank("Eau San Benedetto gazeuse 50clx20", null, "b")).toBe(1);
    expect(searchRank("Tomate", null, "b")).toBeNull();
    expect(searchRank("Cabillaud", null, "b")).toBeNull(); // b au milieu d'un mot : retiré
  });
  it("plusieurs mots, accents et majuscules ignorés, famille comprise", () => {
    expect(searchRank("Eau San Benedetto gazeuse", null, "eau GA")).toBe(1);
    expect(searchRank("Crème fraîche", null, "creme fr")).toBe(0);
    expect(searchRank("Saumon", "Poissons", "pois")).toBe(1);
    expect(searchRank("Eau plate", null, "eau ga")).toBeNull();
  });
  it("saisie vide : tout reste", () => {
    expect(searchRank("Tomate", null, "  ")).toBe(0);
  });
});
