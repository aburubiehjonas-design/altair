import { describe, expect, it } from "vitest";
import { extractInventoryRows, parseQuantityCell } from "@/lib/imports/inventory-file";
import { extractRecipes } from "@/lib/imports/recipe-file";
import { extractPriceRows } from "@/lib/imports/price-list";
import { readPackaging } from "@/lib/imports/supplier-file";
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

  it("produit à créer : compté au kilo ou au litre, jamais 8,50 € le gramme (C03-228)", () => {
    const rows = read(
      [
        ["", "Beurre", "500 g", "8,50"],
        ["", "Farine", "250 g", "0,0012"],
        ["", "Sel", "800 g", "0,45"],
        ["", "Vin", "75 cl", "12"],
        ["", "Lait", "3 L", "1,1"],
      ],
      [],
      ["Référence", "Produit", "Quantité", "Prix HT"],
    );
    expect(rows.map((r) => [r.quantity, r.create!.unit, r.create!.priceHt])).toEqual([
      ["0.5", "kg", "8.5"],
      ["0.25", "kg", "1.2"],
      ["0.8", "kg", null],
      ["0.75", "L", "12"],
      ["3", "L", "1.1"],
    ]);
    expect(rows[2]!.note).toContain("Prix non repris");
    expect(rows[4]!.note).toBeNull();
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
  it("texte après l'unité : jamais perdue en silence, et le décilitre est lu (C03-227)", () => {
    const read = (c: string, unit = "kg", column = "") => {
      const r = extractInventoryRows([
        ["Désignation", "Quantité", "Unité"],
        ["Beurre", c, column],
      ]).rows[0]!;
      return r.quantity && importedStock({ name: "Beurre", unit, packSize: null }, r.quantity, r.unit).quantity;
    };
    expect(["500g (2 sachets)", "5 kg environ", "0,5kg.", "3 (frigo)"].map((c) => read(c))).toEqual([
      "0.5",
      "5",
      "0.5",
      "3",
    ]);
    expect(["1 kg 500", "2 colis de 6", "4 à 5 kg", "4 a 5 kg", "17 dl", "4 sachets"].map((c) => read(c))).toEqual(
      Array(6).fill(null),
    );
    expect([read("17 dl", "L"), read("17", "L", "dl"), read("4 sachets", "sachet")]).toEqual(["1.7", "1.7", "4"]);
    expect([read("1.2E-2"), read("500", "kg", "g"), read("1 250,5")]).toEqual(["0.012", "0.5", "1250.5"]);
  });
});

describe("Conditionnements et prix écrits autrement (C03-230)", () => {
  it.each([
    ["100 g", "kg", "Colis", "0.1000"],
    ["500g", "kg", "Colis", "0.5000"],
    ["Pack de 24 canettes 33cl", "L", "Pack", "7.9200"],
    ["Carton 6 bt 75cl", "L", "Carton", "4.5000"],
    ["5 kg (2 sachets)", "kg", "Colis", "5.0000"],
    ["Colis 10 kg env.", "kg", "Colis", "10.0000"],
    ["Plateau 30 œufs", "pièce", "Plateau", "30.0000"],
    ["Colis de 6", "pièce", "Colis", "6.0000"],
    ["Sac de 25 kg", "kg", "Sac", "25.0000"],
    ["Kg", "kg", null, null],
    ["1 pièce", "pièce", null, null],
    ["Bouteille 75cl", "bouteille", null, null],
    ["1 bouteille 75cl", "bouteille", null, null],
  ])("%s", (label, unit, packLabel, packSize) =>
    expect(readPackaging(label, null, "")).toEqual({ unit, packLabel, packSize }),
  );
  it("« 12,50 €/kg » : prix et unité lus dans la même case", () => {
    const rows = extractPriceRows([
      ["Désignation", "Prix HT"],
      ["Bavette", "12,50 €/kg"],
      ["Huile", "4,20 € HT / L"],
      ["Persil", "0,80"],
    ]).rows;
    expect(rows.map((r) => [r.price, r.unit])).toEqual([
      ["12.5", "kg"],
      ["4.2", "L"],
      ["0.8", null],
    ]);
  });
});
