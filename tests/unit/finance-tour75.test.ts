import { describe, expect, it } from "vitest";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { newProductPrice, priceInItemUnit } from "@/lib/purchasing/file-unit";

const read = (line: string) => priceRowsFromText(line).rows[0]!;
const created = (line: string) => {
  const r = read(line);
  return newProductPrice(r.price!, r.unit, "kg");
};

/** Contre-audit CA19-02 : tarif en PDF ou en photo, contenance collée ou multipliée. */
describe("C19-239 : la contenance collée ou multipliée d'un tarif lu en PDF ou en photo", () => {
  it.each([
    ["Sucre morceaux 4 x 5 kg 28,00 €", "kg", "1.4"],
    ["Vinaigre 6 x 1 L 9,00 €", "L", "1.5"],
    ["Beurre doux 250g 2,10 €", "kg", "8.4"],
    ["Beurre - 250g 2,10 €", "kg", "8.4"],
    ["Moutarde seau 5kg 11,25 €", "kg", "2.25"],
    ["Frites 4x2,5kg 11,90 €", "kg", "1.19"],
    ["Coca Cola 24x33cl 12,00 €", "L", "1.515152"],
    ["Yaourt 125gx4 1,80 €", "kg", "3.6"],
    ["Vinaigre carton 5 kg x 4 20,00 €", "kg", "1"],
    ["Lait UHT 1L 6x1L 5,40 €", "L", "0.9"],
  ])("« %s » : prix par %s", (line, unit, price) => {
    expect(created(line)).toEqual({ unit, price });
  });

  it.each([
    ["Saumon 4/5kg 18,50 €", "18.50"],
    ["Crevettes 40/60 kg 14,50 €", "14.50"],
    ["T-bone 800g/1kg 24,90 €", "24.90"],
    ["Filet 200 g à 300 g 25,00 €", "25.00"],
    ["Steak haché 150g kg 12,50 €", "12.50"],
    ["Steak haché 150g 12,50 €/kg", "12.50"],
    ["Tomates grappe 12,50 kg", "12.50"],
  ])("« %s » : déjà un prix au kilo", (line, price) => {
    expect(created(line)).toEqual({ unit: "kg", price });
  });

  it("contenances qui se contredisent ou emboîtées : au colis, jamais au kilo", () => {
    expect(created("Miel 250g 1 kg 9,00 €").unit).toBe("colis");
    expect(created("Sirop 2 x 24 x 33 cl 40,00 €").unit).toBe("colis");
  });

  it("produit déjà connu à la pièce : son prix reste celui d'une pièce, sans doute inutile", () => {
    const r = read("Beurre doux 250g 2,10 €");
    const item = { name: "Beurre doux 250g", unit: "pièce" };
    expect(priceInItemUnit(r.price!, r.unit, item, "2.05")).toEqual({ price: "2.10", doubt: false });
    expect(priceInItemUnit(r.price!, r.unit, { name: "Beurre doux", unit: "kg" }, "8.20").price).toBe("8.4");
  });
});
