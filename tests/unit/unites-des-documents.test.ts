import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { normalizeUnit } from "@/lib/imports/recipe-file";
import { knownUnit, toStock } from "@/lib/finance/document-match";

const wine = { unit: "bouteille", packSize: "6", content: { quantity: "75", unit: "cl" as const } };
const flour = { unit: "kg", packSize: "25", content: null };
const eggs = { unit: "pièce", packSize: "30", content: null };
const q = (e: Parameters<typeof toStock>[0], n: string, unit: string) =>
  toStock(e, new D(n), unit).q?.toFixed() ?? null;

describe("Unités d'une fiche technique importée (C03-359)", () => {
  it("mêmes écritures que les documents, mais jamais un colis", () => {
    expect(["pcs", "bout.", "kg net", "Portions", "carton", "zorglub"].map(normalizeUnit)).toEqual([
      "pièce",
      "bouteille",
      "kg",
      "portion",
      null,
      null,
    ]);
  });
});

describe("Unités lues sur un inventaire, un bon ou une facture (C03-359)", () => {
  it("toutes les écritures courantes sont reconnues", () => {
    for (const [raw, unit] of [
      ["Kilogrammes", "kg"],
      ["le kg", "kg"],
      ["kg net", "kg"],
      ["Centilitres", "cl"],
      ["millilitre", "ml"],
      ["L", "L"],
      ["1 L", "L"],
      ["par pièce", "pièce"],
      ["PCS", "pièce"],
      ["bout.", "bouteille"],
      ["btes", "boîte"],
      ["CRT", "carton"],
    ] as const)
      expect(knownUnit(raw), raw).toBe(unit);
    expect(knownUnit("zorglub")).toBeNull();
    expect(knownUnit("constructor")).toBeNull();
  });
  it("une bouteille n'est jamais comptée comme un carton", () => {
    expect(q(wine, "2", "bout.")).toBe("2");
    expect(q(wine, "2", "par pièce")).toBe("2");
    expect(q(wine, "2", "cartons")).toBe("12");
    expect(q(wine, "150", "centilitres")).toBe("2");
  });
  it("un mot inconnu est à vérifier, sauf si la commande tombe juste en colis", () => {
    expect(q(wine, "2", "zorglub")).toBeNull();
    expect(q({ ...wine, quantity: "12" } as typeof wine, "2", "zorglub")).toBe("12");
    expect(q({ ...wine, unit: "zorglub" }, "2", "zorglub")).toBe("2");
  });
  it("tonne, milligramme, décilitre, hectolitre et douzaine gardent leur valeur", () => {
    expect(q(flour, "2", "kilogrammes")).toBe("2");
    expect(q(flour, "2", "tonnes")).toBe("2000");
    expect(q({ ...flour, unit: "g" }, "500", "mg")).toBe("0.5");
    expect(q({ ...flour, unit: "L" }, "5", "dl")).toBe("0.5");
    expect(q({ ...flour, unit: "L" }, "1", "hl")).toBe("100");
    expect(q(eggs, "2", "douzaines")).toBe("24");
    expect(q(flour, "1", "douzaine")).toBeNull();
  });
});
