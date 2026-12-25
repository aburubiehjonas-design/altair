import { describe, expect, it } from "vitest";
import { extractPriceRows } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { readPackaging } from "@/lib/imports/supplier-file";
import { newProductPrice, priceInItemUnit, readFileUnit } from "@/lib/purchasing/file-unit";

const read = (unit: string, price: string) => {
  const r = extractPriceRows([
    ["Réf", "Désignation", "Unité", "Prix HT"],
    ["A1", "Saumon frais", unit, price],
  ]).rows[0]!;
  return [r.price, r.unit];
};

describe("Prix au kilo à côté d'un conditionnement (C19-234)", () => {
  it("« 12,50 €/kg » avec « Colis 5 kg » reste 12,50 € le kilo", () => {
    expect(read("Colis 5 kg", "12,50 €/kg")).toEqual(["12.5", "kg"]);
    expect(newProductPrice("12.5", "kg", "kg")).toEqual({ unit: "kg", price: "12.5" });
    expect(priceInItemUnit("12.5", "kg", { name: "Saumon frais", unit: "kg" }, null)).toEqual({
      price: "12.5",
      doubt: false,
    });
  });
  it("« €/pièce », « €/100 g » et « €/bouteille » sont lus", () => {
    expect(read("Pack 24 canettes 33cl", "0,55 €/pièce")).toEqual(["0.55", "pièce"]);
    expect(read("", "12 €/100 g")).toEqual(["12", "100 g"]);
    expect(read("", "4,20 € HT / bouteille")).toEqual(["4.2", "bouteille"]);
  });
  it("un prix au carton garde le détail de la colonne", () => {
    expect(read("Carton 6x75cl", "24 €/carton")).toEqual(["24", "Carton 6x75cl"]);
    expect(read("Colis 5 kg", "24 €")).toEqual(["24", "Colis 5 kg"]);
    expect(read("Colis 5 kg", "24 € / HT")).toEqual([null, "Colis 5 kg"]);
  });
});

describe("Contenance écrite avant le nombre (C19-234)", () => {
  it("« Carton 2,5kg x 4 » : 10 kg", () => {
    expect(readPackaging("Carton 2,5kg x 4", null, "")).toEqual({
      unit: "kg",
      packLabel: "Carton",
      packSize: "10.0000",
    });
    expect(readPackaging("Caisse 75cl x 6", null, "")).toEqual({ unit: "L", packLabel: "Caisse", packSize: "4.5000" });
    expect(readPackaging("Carton 4 x 2,5kg", null, "").packSize).toBe("10.0000");
  });
  it("dans une mercuriale, le prix devient un prix au kilo", () => {
    expect(readFileUnit("Carton 2,5kg x 4")).toEqual(readFileUnit("Carton 4 x 2,5 kg"));
    expect(newProductPrice("40", "Carton 2,5kg x 4", "kg")).toEqual({ unit: "kg", price: "4" });
  });
});

describe("Mercuriale lue sur un PDF ou une photo (C19-234)", () => {
  const line = (l: string) => {
    const r = priceRowsFromText(`Désignation Prix\n${l}`).rows[0]!;
    return [r.name, newProductPrice(r.price!, r.unit, "kg")];
  };
  it("la contenance compte dans le prix", () => {
    expect(line("Vin rouge 75 cl 4,20 €")).toEqual(["Vin rouge", { unit: "L", price: "5.6" }]);
    expect(line("Farine sac 25 kg 22,50 €")).toEqual(["Farine sac", { unit: "kg", price: "0.9" }]);
    expect(line("Paprika 500 g 6,00 €")).toEqual(["Paprika", { unit: "kg", price: "12" }]);
  });
  it("l'unité écrite après le prix l'emporte", () => {
    expect(line("Saumon frais 5 kg 12,50 €/kg")).toEqual(["Saumon frais", { unit: "kg", price: "12.50" }]);
    expect(line("Coca 33 cl 0,55 €/pièce")).toEqual(["Coca", { unit: "pièce", price: "0.55" }]);
  });
  it("un calibre ou une unité seule laisse le prix au kilo", () => {
    expect(line("Saumon entier 4/5 kg 12,50 €")[1]).toEqual({ unit: "kg", price: "12.50" });
    expect(line("Tomate kg 2,10 €")).toEqual(["Tomate", { unit: "kg", price: "2.10" }]);
  });
});
