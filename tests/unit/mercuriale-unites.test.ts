import { expect, it } from "vitest";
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

it("même unité, unité inconnue ou prix proche du dernier : rien ne change", () => {
  expect(p("9", "Kg", kg, "4")).toEqual(["9", false]);
  expect(p("9", null, kg)).toEqual(["9", false]);
  expect(p("9", "SPC", kg)).toEqual(["9", false]);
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

it("espaces en trop dans la cellule : même lecture, sans attente", () => {
  expect(readFileUnit(`  100 ${" ".repeat(40)} g `)).toEqual({ quantity: "100", unit: "g" });
  const start = performance.now();
  expect(readFileUnit(" ".repeat(20_000))).toBeNull();
  expect(performance.now() - start).toBeLessThan(500);
});
