import { describe, expect, it } from "vitest";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { PriceListError } from "@/lib/imports/price-list";

// Mercuriale en photo ou PDF (audit ACHATS-001) : texte de l'OCR locale → lignes de prix, sans flottant.
describe("priceRowsFromText", () => {
  it("garde le dernier prix à centimes de chaque ligne produit, écarte en-têtes et totaux", () => {
    const l = priceRowsFromText([
      "Réf Désignation Prix HT",
      "TOM1 Tomates grappe cat. 1 kg 3,20",
      "Huile d'olive 5 L 1 234,50 €",
      "Saumon entier 12,5 kg 15.90",
      "TOTAL 1 253,60",
      "Livraison le mardi",
    ].join("\n")).rows;
    expect(l.map((r) => [r.line, r.ref, r.price])).toEqual([[2, "TOM1", "3.20"], [3, null, "1234.50"], [4, null, "15.90"]]);
  });
  it("aucun prix lisible : message clair", () => {
    expect(() => priceRowsFromText("photo floue\nrien ici")).toThrow(PriceListError);
  });
});
