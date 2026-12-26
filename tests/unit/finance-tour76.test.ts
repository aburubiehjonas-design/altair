import { describe, expect, it } from "vitest";
import { extractPriceRows, headerPriceUnit } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { newProductPrice } from "@/lib/purchasing/file-unit";
import { contentInName } from "@/lib/purchasing/written-content";

const created = (line: string) => {
  const r = priceRowsFromText(line).rows[0]!;
  return newProductPrice(r.price!, r.unit, "kg");
};

describe("C19-240 : écritures de contenance d'un tarif PDF ou photo", () => {
  const names = ["Farine T55", "Vin rouge 2022", "Crevettes 40/60", "Riz n°3", "Emmental 45% MG", "Lait 1/2 écrémé"];
  it.each([
    ["1 kg 500", "kg", "8.333333"],
    ["1kg500", "kg", "8.333333"],
    ["1L5", "L", "8.333333"],
    ["1/2 kg", "kg", "25"],
    ["1 000 g", "kg", "12.5"],
    ["10 kilos", "kg", "1.25"],
    ["500 grs", "kg", "25"],
    ["500 grammes", "kg", "25"],
    ["5 LT", "L", "2.5"],
    ["5 dl", "L", "25"],
    ["1 hl", "L", "0.125"],
    ["colis 10kg", "kg", "1.25"],
    ["carton de 6 x 1L", "L", "2.083333"],
    ["sac de 25 kg", "kg", "0.5"],
    ["kg", "kg", "12.5"],
  ])("« %s » : même prix quel que soit le nom, millésime et numéro compris", (pack, unit, price) => {
    for (const name of names)
      for (const tail of ["12,50 €", "| 12,50 |"]) {
        const got = created(`${name} ${pack} ${tail}`);
        expect({ line: `${name} ${pack}`, unit: got.unit, price: Number(got.price) }).toEqual({
          line: `${name} ${pack}`,
          unit,
          price: Number(price),
        });
      }
  });
  it("« 6 bouteilles de 75 cl » : le prix d'une bouteille", () => {
    expect(created("Vin rouge 2022 6 bouteilles de 75cl 30,00 €")).toEqual({ unit: "bouteille", price: "5" });
  });
});

describe("C19-240 : tarif Excel", () => {
  const read = (table: string[][]) => {
    const r = extractPriceRows(table).rows[0]!;
    return newProductPrice(r.price!, r.unit, "pièce");
  };
  it("« Prix au kg » dit de quoi est le prix, même à côté de « Sac 25 kg »", () => {
    for (const price of ["Prix au kg", "Prix HT/kg", "Tarif € HT le kilo"])
      expect(
        read([
          ["Désignation", "Unité", price],
          ["Farine T55", "Sac 25 kg", "0,90"],
        ]),
      ).toEqual({
        unit: "kg",
        price: "0.9",
      });
    expect(
      read([
        ["Désignation", "Prix au litre"],
        ["Lait", "0,95"],
      ]),
    ).toEqual({ unit: "L", price: "0.95" });
    expect(
      read([
        ["Désignation", "Unité", "Prix HT (kg ou pièce)"],
        ["Melon", "pièce", "2,10"],
      ]).unit,
    ).toBe("pièce");
  });
  it("« Prix de l'unité » n'est pas un prix au litre, « Prix (kg ou unité) » laisse la colonne « Unité » décider", () => {
    for (const h of [
      "Prix de l'unité",
      "Prix à l’unité",
      "Prix de l'article",
      "Prix (kg ou unité)",
      "Prix unité ou kg",
    ])
      expect(headerPriceUnit(h)).toBeNull();
    expect([headerPriceUnit("Prix HT / L"), headerPriceUnit("Prix de la pièce")]).toEqual(["L", "pièce"]);
  });
  it("colonne « Conditionnement » lue quand elle porte un poids ou un volume, jamais un nombre seul", () => {
    const of = (pack: string) =>
      read([
        ["Désignation", "Conditionnement", "Prix HT"],
        ["Farine T55", pack, "22,50"],
      ]);
    expect(of("Sac 25 kg")).toEqual({ unit: "kg", price: "0.9" });
    expect(of("(25 kg)")).toEqual({ unit: "kg", price: "0.9" });
    expect(of("6")).toEqual({ unit: "pièce", price: "22.5" });
    expect(of("Carton de 6")).toEqual({ unit: "pièce", price: "22.5" });
    // La colonne « Unité » garde la main.
    expect(
      read([
        ["Désignation", "Conditionnement", "Unité", "Prix HT"],
        ["Farine T55", "Sac 25 kg", "kg", "0,90"],
      ]),
    ).toEqual({ unit: "kg", price: "0.9" });
  });
  it("sans unité, un produit au kilo prend la contenance de son nom, sauf une portion ou un calibre", () => {
    expect(contentInName("Tomates grappe 5kg", "kg")).toBe("5 kg");
    expect(contentInName("Frites 4x2,5kg", "kg")).toBe("4 x 2,5 kg");
    expect(contentInName("Huile 5L", "L")).toBe("5 L");
    // CA19-240 : la même chose avec une espace, en fin de nom.
    expect(contentInName("Tomates grappe 5 kg", "kg")).toBe("5 kg");
    expect(contentInName("Farine T55 25 KG", "kg")).toBe("25 kg");
    expect(contentInName("Huile tournesol 10 L", "L")).toBe("10 L");
    expect(contentInName("Steaks hachés 20 pièces de 100 g", "kg")).toBe("20 x 100 g");
    expect(contentInName("Steak haché 150g kg", "kg")).toBeNull();
    for (const name of ["Pavé de saumon 150g", "Saumon 4/5 kg", "Tomates 5kg kg", "Tomates", "Lait 5L"])
      expect(contentInName(name, "kg")).toBeNull();
    expect(contentInName("Beurre 5kg", "pièce")).toBeNull();
  });
});
