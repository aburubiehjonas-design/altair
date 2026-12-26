import { describe, expect, it } from "vitest";
import { extractPriceRows, headerPriceUnit, readTable } from "@/lib/imports/price-list";

const read = (csv: string) => extractPriceRows(readTable("tarif.csv", new TextEncoder().encode(csv))).rows;

describe("titres des colonnes d'une mercuriale (C03-250)", () => {
  it("« Prix au kg » donne l'unité, même à côté d'un colis", () => {
    const rows = read("Désignation;Conditionnement;Unité;Prix au kg\nPoulet;Colis;Colis 5 kg;4,20\nCanard;Colis;;9,00");
    expect(rows.map((r) => [r.price, r.unit])).toEqual([
      ["4.2", "kg"],
      ["9", "kg"],
    ]);
  });
  it("l'unité écrite dans la case reste la plus précise", () => {
    expect(read("Produit;Prix au kg\nCitron;0,50 €/L")[0]).toMatchObject({ price: "0.5", unit: "L" });
  });
  it("un titre qui nomme un contenant, une quantité ou deux unités ne dit rien", () => {
    for (const h of ["Prix colis 5 kg", "Prix HT", "PU", "Prix carton", "Prix kg ou pièce", "Prix 100 g"])
      expect(headerPriceUnit(h), h).toBeNull();
    expect([headerPriceUnit("PU HT / litre"), headerPriceUnit("Prix/kg HT"), headerPriceUnit("Prix pièce")]).toEqual([
      "L",
      "kg",
      "pièce",
    ]);
  });
  it("les totaux ne deviennent pas des produits", () => {
    const rows = read("Désignation;Prix HT\nTomate;2,35\nTotal cacao 70 %;8,00\nSous-total HT;2,35\nTOTAL;4,15");
    expect(rows.map((r) => r.name)).toEqual(["Tomate", "Total cacao 70 %"]);
  });
  it("titres en anglais d'un fournisseur étranger", () => {
    expect(read("Item code;Description;Unit;Unit price\n10;Flour;kg;0.85")[0]).toMatchObject({
      ref: "10",
      name: "Flour",
      unit: "kg",
      price: "0.85",
    });
  });
});
