import { describe, expect, it } from "vitest";
import { changedSettings } from "@/lib/stock/changed-settings";

// Appli Commande, tour 62 : deux personnes règlent les seuils de produits différents. Données fictives.
describe("Seuils de stock : seules les lignes changées partent", () => {
  const was = JSON.stringify(["kg", "2", "5", ""]);
  const row = { itemId: "a", minStock: "2", targetStock: "5", overstockDays: "" };
  it("ligne intacte laissée de côté, ligne changée envoyée avec l'unité affichée", () => {
    expect(changedSettings([row], () => was)).toEqual([]);
    expect(changedSettings([{ itemId: "a", minStock: "2", targetStock: "5" }], () => was)).toEqual([]);
    expect(changedSettings([{ ...row, minStock: "3" }], () => was)).toEqual([{ ...row, minStock: "3", unit: "kg" }]);
    expect(changedSettings([{ ...row, targetStock: "" }], () => was)).toHaveLength(1);
  });
  it("page ouverte avant la mise à jour : tout part, comme avant", () => {
    for (const x of ["", "{", "[]", "[1,2,3,4]"]) expect(changedSettings([row], () => x)).toEqual([row]);
  });
});
