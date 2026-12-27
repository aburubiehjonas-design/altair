import { describe, expect, it } from "vitest";
import { newProductPrice, priceInItemUnit, readFileUnit } from "@/lib/purchasing/file-unit";
import { autoDecision } from "@/lib/purchasing/price-list-inbox";

/** C03-220 : l'unité écrite dans une mercuriale est comparée à celle de la fiche. */
const kg = { name: "Beurre doux", unit: "kg" };
const p = (price: string, unit: string | null, item: { name: string; unit: string }, old: string | null = null) => {
  const r = priceInItemUnit(price, unit, item, old);
  return [r.price, r.doubt];
};

it("lit l'unité du fichier, avec son nombre", () => {
  const u = (raw: string | null) => {
    const r = readFileUnit(raw);
    return r && `${r.quantity} ${r.unit}`;
  };
  expect(["KG", "€/kg", "les 100 g", "5 kg", "Pce", "Carton de 6", "Caisse", "Boîte", "???", "", null].map(u)).toEqual([
    "1 kg",
    "1 kg",
    "100 g",
    "5 kg",
    "1 pièce",
    "1 carton",
    "1 caisse",
    "1 boîte",
    null,
    null,
    null,
  ]);
  expect(u("constructor")).toBeNull();
  expect(u("0 kg")).toBeNull();
});

it("un prix au carton n'est jamais pris pour un prix au kilo", () => {
  expect(p("48", "Carton", kg, "8")).toEqual(["48", true]);
  expect(p("48", "Carton", kg)).toEqual(["48", true]);
  expect(p("2.5", "Pièce", kg)).toEqual(["2.5", true]);
  expect(p("24", "Caisse", { name: "Limonade", unit: "bouteille" })).toEqual(["24", true]);
});

it("même unité, colonne vide ou prix proche du dernier : rien ne change", () => {
  expect(p("9", "Kg", kg, "4")).toEqual(["9", false]);
  expect(p("9", null, kg)).toEqual(["9", false]);
  expect(p("9", "-", kg)).toEqual(["9", false]);
  expect(p("8.2", "Carton", kg, "8")).toEqual(["8.2", false]);
  expect(p("3", "Pièce", { name: "Limonade", unit: "bouteille" })).toEqual(["3", false]);
});

it("poids et volumes convertis, signalés tant que le dernier prix ne les confirme pas", () => {
  expect(p("1.2", "100 g", kg, "11.5")).toEqual(["12", false]);
  expect(p("1.2", "100 g", kg)).toEqual(["12", true]);
  expect(p("40", "5 kg", kg, "8")).toEqual(["8", false]);
  expect(p("10", "L", { name: "Vin rouge 75cl", unit: "bouteille" }, "7")).toEqual(["7.5", false]);
});

it("produit créé : prix ramené à une unité entière", () => {
  expect(newProductPrice("1.2", "100 g", "g")).toEqual({ unit: "kg", price: "12" });
  expect(newProductPrice("22.5", "5 kg", "kg")).toEqual({ unit: "kg", price: "4.5" });
  expect(newProductPrice("9", "kg", "kg")).toEqual({ unit: "kg", price: "9" });
});

it("par e-mail, un prix dans une autre unité attend une personne", () => {
  expect(
    autoDecision({ status: "unite_differente", itemId: "i", newPrice: "48", variation: null, trusted: true }),
  ).toBe("unite");
});

// Contre-audit CA03-02 : une unité non comprise passait sans avertir, « CTN » à 48 € devenait 48 € / kg.
it("une unité écrite mais non comprise, ou un contenant sans contenance, est toujours signalée", () => {
  for (const u of ["CTN", "Palette", "Cart.", "SPC", "Plq", "Boîte 4/4", "COL", "Bourriche", "SAC25"])
    expect([u, ...p("48", u, kg)]).toEqual([u, "48", true]);
  expect(p("8.2", "CTN", kg, "8")).toEqual(["8.2", false]);
  expect(p("9", "Boîte", { name: "Œuf plein air", unit: "pièce" })).toEqual(["9", true]);
  expect(p("9", "Boîte", { name: "Tomates concassées boîte 4/4", unit: "pièce" })).toEqual(["9", false]);
});

it("les contenances des grossistes sont converties", () => {
  expect(p("80", "10x1kg", kg, "8")).toEqual(["8", false]);
  expect(p("18", "6 x 1L", { name: "Huile", unit: "L" }, "3")).toEqual(["3", false]);
  expect(p("4", "1/2 kg", kg, "8")).toEqual(["8", false]);
  expect(p("300", "hl", { name: "Huile", unit: "L" }, "3")).toEqual(["3", false]);
  const oeuf = { name: "Œuf", unit: "pièce" };
  expect(p("4.8", "Douzaine", oeuf, "0.4")).toEqual(["0.4", false]);
  expect(p("40", "le 100", oeuf, "0.4")).toEqual(["0.4", false]);
  expect(p("12", "Plateau de 30 œufs", oeuf, "0.4")).toEqual(["0.4", false]);
  expect(p("80", "10x1kg", kg)).toEqual(["8", true]);
});

it("« 75 cl » est converti même quand le dernier prix est proche ; en cas de doute, signalé", () => {
  const huile = { name: "Huile", unit: "L" };
  expect(p("2.25", "75 cl", huile, "3.06")).toEqual(["3", false]);
  expect(p("2.25", "75 cl", huile, "2.4")).toEqual(["3", true]);
});

it("produit créé : contenance, compte ou colis, jamais un prix au kilo inventé", () => {
  const n = (price: string, raw: string, unit: string) => Object.values(newProductPrice(price, raw, unit)).join(" ");
  expect(n("62", "10x1kg", "pièce")).toBe("kg 6.2");
  expect(n("55", "CTN", "kg")).toBe("carton 55");
  expect(n("900", "Palette", "kg")).toBe("colis 900");
  expect(n("9", "SPC", "kg")).toBe("colis 9");
  expect(n("4.8", "Douzaine", "pièce")).toBe("pièce 0.4");
  expect(n("36", "Carton 6x75cl", "bouteille")).toBe("bouteille 6");
  expect(n("6", "Bouteille 75cl", "bouteille")).toBe("bouteille 6");
  expect(n("3", "Barquette", "kg")).toBe("pièce 3");
});

it("espaces en trop dans la cellule : même lecture, sans attente", () => {
  expect(readFileUnit(`  100 ${" ".repeat(40)} g `)).toEqual({ quantity: "100", unit: "g" });
  const start = performance.now();
  expect(readFileUnit(" ".repeat(20_000))).toBeNull();
  expect(performance.now() - start).toBeLessThan(500);
});

// Contre-audit du 25/12/2026 : « 5/6 kg » créait un produit au kilo avec un prix inventé.
it("un calibre n'est pas une contenance", () => {
  for (const u of ["5/6 kg", "1-2 kg", "200/300g", "200 à 300 g", "0,8-1 kg", "3/4 kg", "100 200 g"]) {
    expect([u, ...p("40", u, kg)]).toEqual([u, "40", true]);
    expect([u, newProductPrice("40", u, "kg")]).toEqual([u, { unit: "colis", price: "40" }]);
  }
  expect(newProductPrice("4", "1/2 kg", "kg")).toEqual({ unit: "kg", price: "8" });
  expect(newProductPrice("48", "Boîte 4/4 x 6", "kg").unit).not.toBe("kg");
});

it("« 1 kg 500 » et « 1L5 » sont lus", () => {
  for (const u of ["1 kg 500", "1kg500", "1 kg 500 g"]) expect([u, ...p("12", u, kg, "8")]).toEqual([u, "8", false]);
  expect(p("4.5", "1L5", { name: "Huile", unit: "L" }, "3")).toEqual(["3", false]);
  expect(p("18", "6 x 1L", { name: "Huile", unit: "L" }, "3")).toEqual(["3", false]);
});

describe("Prix au fût d'un produit compté en litres (CMD-337)", () => {
  const biere = { name: "Fût blonde 30L", unit: "L", packSize: "30", packLabel: "Fût" };
  it("le colis de la fiche donne le prix du litre ; un autre contenant reste à vérifier", () => {
    expect(priceInItemUnit("51", "fût", biere, "1.65")).toEqual({ price: "1.7", doubt: false });
    expect(priceInItemUnit("51", "fût", biere, "4").doubt).toBe(true);
    expect(priceInItemUnit("51", "carton", biere, "1.65")).toEqual({ price: "51", doubt: true });
    expect(priceInItemUnit("1.7", "fût", biere, "1.65")).toEqual({ price: "1.7", doubt: false });
  });
});
