import { describe, expect, it } from "vitest";
import { extractInventoryRows, parseQuantityCell } from "@/lib/imports/inventory-file";
import { extractRecipes } from "@/lib/imports/recipe-file";
import { importedStock } from "@/lib/purchasing/imported-stock";
import { guessCategory, matchInventoryRows } from "@/lib/services/purchasing/inventory-import";

const item = (id: string, name: string, unit: string, x: Record<string, string> = {}) => ({
  id,
  name,
  unit,
  packSize: x.packSize ?? null,
  netQuantity: x.netQuantity ?? null,
  netUnit: x.netUnit ?? null,
  supplierRef: x.ref ?? null,
  barcode: null,
});
const read = (rows: string[][], items: ReturnType<typeof item>[], head = ["Référence", "Produit", "Quantité"]) =>
  matchInventoryRows(extractInventoryRows([head, ...rows]).rows, items);

describe("Import d'inventaire : quantités justes (C03-210 à C03-212)", () => {
  it("lit l'unité écrite dans la cellule de quantité", () => {
    const [r] = read([["", "Safran", "500 g"]], [item("a", "Safran", "kg")]);
    expect([r!.quantity, r!.rawQuantity, r!.rawUnit, r!.status]).toEqual(["0.5", "500", "g", "converti"]);
  });

  it("refuse un calcul dans la cellule au lieu de garder le premier nombre", () => {
    expect(["2 x 6", "3+2", "12 kg", "4"].map(parseQuantityCell)).toEqual([null, null, "12", "4"]);
  });

  it("convertit aussi pour un produit choisi à la main", () => {
    expect(importedStock(item("a", "Beurre", "kg"), "500", "g").quantity).toBe("0.5");
    expect(
      importedStock(item("b", "Vin rouge", "bouteille", { netQuantity: "75", netUnit: "cl" }), "3", "L").quantity,
    ).toBe("4");
    expect(importedStock(item("c", "Œufs", "pièce"), "500", "g").quantity).toBeNull();
  });

  it("ne confond pas deux produits qui portent la même référence", () => {
    const items = [item("a", "Beurre doux", "kg", { ref: "1001" }), item("b", "Saumon frais", "kg", { ref: "1001" })];
    const rows = read(
      [
        ["1001", "Beurre doux", "2"],
        ["1001", "Saumon frais entier", "3"],
        ["1001", "Farine", "4"],
      ],
      items,
    );
    expect(rows.map((r) => r.itemId)).toEqual(["a", "b", null]);
  });

  it("signale une référence reconnue sous un autre nom, et préfère l'unité comptable entre deux jumeaux", () => {
    const [r] = read([["77", "Farine T55", "4"]], [item("a", "Saumon frais", "kg", { ref: "77" })]);
    expect([r!.itemId, r!.note]).toEqual(["a", "Même référence, mais un autre nom : vérifiez le produit."]);
    const [c] = read([["", "Citron", "3 kg"]], [item("k", "Citron", "kg"), item("p", "Citron", "pièce")]);
    expect(c!.itemId).toBe("k");
  });

  it("range le vinaigre de vin et le jus de veau en cuisine", () => {
    expect(["Vinaigre de vin", "Jus de veau", "Vin rouge", "Tequila"].map((n) => guessCategory(null, n))).toEqual([
      "food",
      "food",
      "beverage",
      "beverage",
    ]);
  });
});

describe("Import de fiches : nombres écrits avec leur mot (C03-214)", () => {
  const head = ["Fiche", "Portions", "Prix de vente TTC", "Rendement", "Ingrédient", "Quantité"];
  it("lit « 10 personnes », « 8,50 € TTC », « 2 L » et « 150 g »", () => {
    const [r] = extractRecipes([head, ["Fond", "10 personnes", "8,50 € TTC", "2 L", "Beurre", "150 g"]]).recipes;
    expect([r!.portions, r!.sellingPriceTtc, r!.yieldQuantity, r!.yieldUnit]).toEqual(["10", "8.50", "2", "L"]);
    expect([r!.lines[0]!.quantity, r!.lines[0]!.unit, r!.lines[0]!.problem]).toEqual(["150", "g", null]);
    expect(r!.issues).toBeUndefined();
  });
  it("bloque des portions illisibles au lieu de compter une seule portion", () => {
    const [r] = extractRecipes([head, ["Fond", "8 à 10", "", "", "Beurre", "150 g"]]).recipes;
    expect(r!.issues?.[0]).toContain("8 à 10");
  });
});
