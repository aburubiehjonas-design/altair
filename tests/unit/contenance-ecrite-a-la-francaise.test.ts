import { describe, expect, it } from "vitest";
import { contentFromName } from "@/lib/finance/stock";
import { parseQuantityCell } from "@/lib/imports/inventory-file";

const read = (name: string, unit = "pièce") => {
  const c = contentFromName(name, unit);
  return c && `${c.quantity} ${c.unit}`;
};

describe("Contenance lue dans le nom d'un produit (C03-362)", () => {
  it("« 1kg200 », « 1L5 » : la partie après l'unité compte", () => {
    expect(["Saumon 1kg200", "Filet 2 kg 500", "Crème 1L5", "Vin 0L75", "Huile 1 000 ml"].map((n) => read(n))).toEqual([
      "1.2 kg",
      "2.5 kg",
      "1.5 L",
      "0.75 L",
      "1000 ml",
    ]);
  });
  it("une référence, un pourcentage ou un nombre de pièces n'est pas une contenance", () => {
    expect(
      ["Café 1kg 100% arabica", "Riz 1 kg 123", "Pâtes 5 kg 200 pièces", "Lait 1L 12"].map((n) => read(n)),
    ).toEqual(["1 kg", "1 kg", "5 kg", "1 L"]);
  });
  it("unités écrites en entier", () => {
    expect(["Sucre 10 kilos", "Beurre 500 grammes", "Riz 20KGS", "Vin 75 centilitres"].map((n) => read(n))).toEqual([
      "10 kg",
      "500 g",
      "20 kg",
      "75 cl",
    ]);
  });
  it("colis à deux niveaux : tous les nombres comptent, sauf un nombre répété", () => {
    expect(["Coca 6x4x33cl", "Yaourt 4x125g x6", "Coca 24x33cl x24"].map((n) => read(n, "carton"))).toEqual([
      "792 cl",
      "3000 g",
      "792 cl",
    ]);
    expect(read("Coca 6x4x33cl")).toBe("33 cl");
  });
  it("inventaire : milliers à la suisse", () => {
    expect(["1'250", "1’250,5", "12,5"].map(parseQuantityCell)).toEqual(["1250", "1250.5", "12.5"]);
  });
});
