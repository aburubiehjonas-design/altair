import { describe, expect, it } from "vitest";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { turnFromOsd } from "@/lib/ocr/tesseract";
import { PriceListError } from "@/lib/imports/price-list";

// Mercuriale en photo ou PDF (audit ACHATS-001) : texte de l'OCR locale → lignes de prix, sans flottant.
describe("priceRowsFromText", () => {
  it("garde le dernier prix à centimes de chaque ligne produit, écarte en-têtes et totaux", () => {
    const l = priceRowsFromText(
      [
        "Réf Désignation Prix HT",
        "TOM1 Tomates grappe cat. 1 kg 3,20",
        "Huile d'olive 5 L 1 234,50 €",
        "Saumon entier 12,5 kg 15.90",
        "TOTAL 1 253,60",
        "Livraison le mardi",
      ].join("\n"),
    ).rows;
    expect(l.map((r) => [r.line, r.ref, r.price])).toEqual([
      [2, "TOM1", "3.20"],
      [3, null, "1234.50"],
      [4, null, "15.90"],
    ]);
  });
  // Textes réellement lus par Tesseract 5 sur un tarif de boucherie photographié (24/12/2026).
  it("prix à trois décimales : lu, au lieu de prendre le prix public de la colonne d'à côté", () => {
    const l = priceRowsFromText(
      [
        "| VB2210          | Joue de bœuf parée           | kg    |     15,62 |       14,20 |",
        "| VLO450              Filet mignon de veau         | kg          45,10          41,00 |",
        "| CH2010           | Chipolatas aux herbes        | kg   |      10,04 |       9,125 |",
        "Farine T55 sac 2,500 kg 3,10 2,90",
      ].join("\n"),
    );
    expect(l.rows.map((r) => r.price)).toEqual(["14.20", "41.00", "9.125", "2.90"]);
    expect(l.priceColumns).toEqual({ count: 2, chosen: 2 });
  });
  it("virgule perdue à la lecture : ligne gardée « illisible », jamais ignorée ni remplacée", () => {
    const l = priceRowsFromText(
      ["VB1305 Bavette d'aloyau kg 18,75 €", "PC0410 Lardons fumés 1kg pièce 849€", "Os à moelle kg 280€"].join("\n"),
    ).rows;
    expect(l.map((r) => [r.name, r.unit, r.price, r.rawPrice])).toEqual([
      ["Bavette d'aloyau", "kg", "18.75", "18,75"],
      ["Lardons fumés 1kg", "pièce", null, "849€"],
      ["Os à moelle", "kg", null, "280€"],
    ]);
  });
  it("sens de la photo : tournée seulement si Tesseract en est sûr", () => {
    expect(turnFromOsd("Rotate: 270\nOrientation confidence: 6.64\n")).toBe(270);
    expect(turnFromOsd("Rotate: 180\nOrientation confidence: 0.31\n")).toBeNull();
    expect(turnFromOsd("Rotate: 0\nOrientation confidence: 4.57\n")).toBeNull();
    expect(turnFromOsd("Too few characters. Skipping this page")).toBeNull();
  });
  it("plusieurs prix par ligne (kilo et colis, OPS-18) : colonnes signalées, colonne choisie lue, jamais complétée", () => {
    const text = ["Tomates grappe 3,20 16,00", "Courgettes 2,10 10,50", "Persil botte 0,90"].join("\n");
    const d = priceRowsFromText(text);
    expect(d.priceColumns).toEqual({ count: 2, chosen: 2 });
    expect(d.rows.map((r) => r.price)).toEqual(["16.00", "10.50", "0.90"]);
    const kilo = priceRowsFromText(text, 1);
    expect(kilo.priceColumns).toEqual({ count: 2, chosen: 1 });
    expect(kilo.rows.map((r) => r.price)).toEqual(["3.20", "2.10", "0.90"]);
    expect(priceRowsFromText(text, 2).rows.map((r) => r.price)).toEqual(["16.00", "10.50", null]);
    expect(priceRowsFromText("Tomates 3,20").priceColumns).toBeUndefined();
  });
  it("aucun prix lisible : message clair", () => {
    expect(() => priceRowsFromText("photo floue\nrien ici")).toThrow(PriceListError);
  });
});

describe("recognizeSupplier", () => {
  const sups = [
    { id: "1", name: "Metro" },
    { id: "2", name: "Metro Cash" },
    { id: "3", name: "Crèmerie Martin" },
    { id: "4", name: "Bio" },
  ];
  it("nom du fichier ou texte, sans accents ni majuscules, le plus long l'emporte", async () => {
    const { recognizeSupplier } = await import("@/lib/imports/price-list-text");
    expect(recognizeSupplier(sups, "tarifs_CREMERIE-MARTIN_dec.xlsx", "")?.id).toBe("3");
    expect(recognizeSupplier(sups, "scan.jpg", "METRO CASH & CARRY\nTarifs")?.id).toBe("2");
    expect(recognizeSupplier(sups, "scan.jpg", "Biologique")).toBeNull(); // mot entier seulement
    expect(recognizeSupplier(sups, "tarifs.xlsx", "rien")).toBeNull();
  });
});
