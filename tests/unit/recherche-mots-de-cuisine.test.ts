import { describe, expect, it } from "vitest";
import { closeNames, searchRank } from "@/lib/purchasing/product-search";

const found = (name: string, ...queries: string[]) => queries.filter((q) => searchRank(name, null, q) === null);

describe("C03-370 : un produit se trouve comme on l'écrit en cuisine", () => {
  it("la contenance collée ou non", () => {
    expect(found("Coca 33 cl", "coca 33cl", "coca 33 cl", "33cl", "coca33cl")).toEqual([]);
    expect(found("Coca 33cl x24", "coca 33cl", "coca 33 cl", "coca 33")).toEqual([]);
    expect(found("Eau 1,5L", "eau 1.5 l", "eau 1,5l", "eau1,5l")).toEqual([]);
    expect(searchRank("Coca 50cl", null, "coca 33 cl")).toBeNull();
  });
  it("St ou Saint, pdt, chou-fleur", () => {
    expect(found("Noix de Saint-Jacques", "st jacques", "saint jacques")).toEqual([]);
    expect(found("Noix St Jacques", "saint jacques", "st jacques")).toEqual([]);
    expect(found("Pommes de terre grenaille", "pdt", "pdt grenaille", "pomme de terre")).toEqual([]);
    expect(found("PDT Agata", "pomme de terre", "pommes terre agata")).toEqual([]);
    expect(found("Chou-fleur", "choufleur", "chou fleur", "chou-fleur")).toEqual([]);
  });
  it("sans ramener n'importe quoi", () => {
    expect(searchRank("Steak haché", null, "st")).toBe(0);
    expect(searchRank("Steak haché", null, "saint")).toBeNull();
    expect(searchRank("Pomme golden", null, "pdt")).toBeNull();
    expect(searchRank("Farine T55", null, "farine t55")).toBe(0);
    expect(closeNames(["Mozzarella 125 g", "Beurre"], "mozarella 125g")).toEqual(new Set(["Mozzarella 125 g"]));
  });
});
