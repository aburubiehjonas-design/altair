import { describe, expect, it } from "vitest";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { newProductPrice, readFileUnit } from "@/lib/purchasing/file-unit";

const read = (text: string) => priceRowsFromText(text).rows.map((r) => [r.name, r.unit, r.price]);

describe("C03-363 : le calibre reste dans le nom lu sur une mercuriale en PDF ou en photo", () => {
  it("deux calibres sont deux produits", () => {
    expect(read("Crevettes 16/20 2kg 32,00\nCrevettes 21/30 2kg 28,00")).toEqual([
      ["Crevettes 16/20", "2 kg", "32.00"],
      ["Crevettes 21/30", "2 kg", "28.00"],
    ]);
  });
  it("poids de la pièce, format de boîte, numéro, mots qui suivent", () => {
    expect(
      read(
        "Saumon 3/4 kg 14,90\nTomates concassées boîte 4/4 2,10\nHuîtres n°3 5kg 28,00\nCôte de boeuf 1/2 maturée 28,00",
      ).map((r) => r[0]),
    ).toEqual(["Saumon 3/4 kg", "Tomates concassées boîte 4/4", "Huîtres n°3", "Côte de boeuf 1/2 maturée"]);
  });
  it("le kilo d'un calibre de fruit est l'unité du prix, pas une partie du nom", () => {
    expect(read("Pommes golden 80/85 kg 2,15")).toEqual([["Pommes golden 80/85", "kg", "2.15"]]);
  });
  it("sans calibre, rien ne change", () => {
    const [row] = priceRowsFromText("Farine T45 25 kg 17,00").rows;
    expect(row).toMatchObject({ name: "Farine T45", unit: "25 kg" });
    expect(row).not.toHaveProperty("shortName");
  });
});

describe("C03-364 : « 12/carton » est un carton de douze, « bte » une boîte", () => {
  it("le contenu écrit avant le colis", () => {
    expect(readFileUnit("12/carton")).toEqual({ quantity: "1", unit: "carton", count: "12" });
    expect(readFileUnit("6 btl / colis")).toEqual({ quantity: "1", unit: "colis", count: "6" });
    expect(readFileUnit("5 kg par sac")).toEqual({ quantity: "1", unit: "sac", each: { quantity: "5", unit: "kg" } });
    // Avant : 24 € les douze cartons, soit 2 € le carton.
    expect(newProductPrice("24", "12/carton", "pièce")).toEqual({ unit: "pièce", price: "2" });
  });
  it("les écritures connues des bons de livraison le sont aussi des mercuriales", () => {
    expect(readFileUnit("bte")?.unit).toBe("boîte");
    expect(readFileUnit("btls")?.unit).toBe("bouteille");
    expect(readFileUnit("100 pces")).toEqual({ quantity: "100", unit: "pièce" });
    expect(readFileUnit("1/2 kg")).toEqual({ quantity: "0.5", unit: "kg" });
  });
});
