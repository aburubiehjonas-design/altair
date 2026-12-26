import { describe, expect, it } from "vitest";
import { teamEntries } from "@/lib/stock/team-counts";

describe("Inventaire compté à plusieurs (appli Commande, tour 100)", () => {
  const rows = [
    { itemId: "vin", packSize: "6" },
    { itemId: "sel", packSize: null },
    { itemId: "lait", packSize: "6" },
  ];
  const vide = { packs: "", units: "" };

  it("montre ce que le collègue a enregistré, sans toucher à ce qui est tapé ici", () => {
    const ici = { vin: vide, sel: { packs: "", units: "3" }, lait: vide };
    const saved = [
      { itemId: "vin", quantity: "13.0000" },
      { itemId: "sel", quantity: "9.0000" },
    ];
    expect(teamEntries(rows, ici, saved, new Set(["sel"]))).toEqual({
      vin: { packs: "2", units: "1" },
      sel: { packs: "", units: "3" },
      lait: vide,
    });
  });
  it("même quantité : la saisie garde sa forme et l'écran ne se redessine pas", () => {
    const ici = { vin: { packs: "", units: "12" }, sel: { packs: "", units: "2,5" }, lait: vide };
    const saved = [
      { itemId: "vin", quantity: "12.0000" },
      { itemId: "sel", quantity: "2.5000" },
    ];
    expect(teamEntries(rows, ici, saved, new Set())).toBe(ici);
  });
  it("une ligne vidée par le collègue redevient non comptée, un vrai zéro reste compté", () => {
    const ici = { vin: { packs: "1", units: "" }, sel: vide, lait: vide };
    const r = teamEntries(rows, ici, [{ itemId: "sel", quantity: "0.0000" }], new Set());
    expect(r.vin).toEqual(vide);
    expect(r.sel).toEqual({ packs: "", units: "0" });
  });
});
