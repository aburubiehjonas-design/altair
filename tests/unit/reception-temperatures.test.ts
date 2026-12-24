import { describe, expect, it } from "vitest";
import { stillToMeasure } from "@/lib/purchasing/reception-temperatures";

describe("températures à relever pendant la réception", () => {
  const lines = [
    { id: "boeuf", temp: { max: "4" } },
    { id: "glace", temp: { max: "-18" } },
    { id: "vin", temp: null },
  ];
  const all = { boeuf: { q: "2" }, glace: { q: "1" }, vin: { q: "6" } };
  const ids = (vals: Record<string, { q: string }>, temps: Record<string, string>) =>
    stillToMeasure(lines, vals, temps).map((l) => l.id);

  it("produits frais livrés, jamais ceux sans température", () => expect(ids(all, {})).toEqual(["boeuf", "glace"]));
  it("un produit mesuré sort du rappel", () => expect(ids(all, { boeuf: "3", glace: " " })).toEqual(["glace"]));
  it("un produit pas arrivé n'est pas à mesurer ; une saisie en cours, si", () =>
    expect(ids({ ...all, boeuf: { q: "0,0" }, glace: { q: "" } }, {})).toEqual(["glace"]));
});
