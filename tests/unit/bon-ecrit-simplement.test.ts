import { describe, expect, it } from "vitest";
import { parseDeliveryNoteText } from "@/lib/ocr/delivery-note-text";

/** Tour 107 : bons courts ou écrits à la main (produits fictifs). */
const read = (text: string, names: string[] = []) =>
  parseDeliveryNoteText(text, names).lines.map((l) => [l.label, l.quantity, l.unit]);

describe("bon de livraison écrit simplement", () => {
  it.each([
    ["Basilic 3 BOT RUPTURE", ["Basilic", "0", "BOT"]],
    ["MANQUANT : TOMATE 5 KG", ["TOMATE", "0", "KG"]],
    ["1 carton salades (non livré)", ["salades", "0", "carton"]],
  ])("« %s » : annoncé manquant, compté 0 reçu (C03-403)", (text, expected) => {
    expect(read(text)).toEqual([expected]);
  });

  it("quantité et unité avant le nom, sans prix (C03-404)", () => {
    expect(read("4 KG CITRON\n3 cartons coca 33cl\n2,5 kg farine T55\n6 bouteilles d'eau 1L")).toEqual([
      ["CITRON", "4", "KG"],
      ["coca 33cl", "3", "cartons"],
      ["farine T55", "2.5", "kg"],
      ["eau 1L", "6", "bouteilles"],
    ]);
  });

  it("sans unité : seulement pour un produit commandé, jamais une adresse", () => {
    expect(read("4 citrons\n12 rue de Rivoli\n30 jours fin de mois", ["Citron"])).toEqual([["citrons", "4", null]]);
    expect(read("4 citrons\n12 rue de Rivoli")).toEqual([]);
  });

  it("les bons avec prix se lisent comme avant", () => {
    expect(parseDeliveryNoteText("4 KG CITRON  2,10  8,40").lines[0]).toMatchObject({
      quantity: "4",
      unitPriceHt: "2.1",
      lineHt: "8.4",
    });
  });

  it("« 5 PK » et « 3 BOT » gardent leur unité (C03-405)", () => {
    expect(read("EVIAN 50CL X24 5 PK 6,20 31,00\nPersil 3 BOT 1,20 3,60")).toEqual([
      ["EVIAN 50CL X24", "5", "PK"],
      ["Persil", "3", "BOT"],
    ]);
  });

  it("transport, éco-participation et numéro du bon ne sont pas des produits (C03-406)", () => {
    expect(
      read("Bon de livraison N° BL-45871\nPARTICIPATION TRANSPORT 1 8,00 8,00\nECO PARTICIPATION 0,12\nTomate 5 kg"),
    ).toEqual([["Tomate", "5", "kg"]]);
  });
});
