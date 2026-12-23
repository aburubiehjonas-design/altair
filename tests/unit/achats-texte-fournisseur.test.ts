import { describe, expect, it } from "vitest";
import { lineQuantityText, supplierComment, templateNote } from "@/lib/purchasing/order-note";
import { unpricedNote } from "@/lib/purchasing/unpriced-note";

describe("Texte lu par le fournisseur", () => {
  it("retire les notes de relecture d'ALTAIR, garde ce que la personne a écrit", () => {
    const auto = `${templateNote("Crèmerie du lundi")}${unpricedNote(["Beurre", "Lait 1.5 %"])}`;
    expect(supplierComment(auto)).toBeNull();
    expect(supplierComment(`${auto} Livrer par la cour.`)).toBe("Livrer par la cour.");
    expect(supplierComment(`Sonner deux fois.${unpricedNote(["Beurre"])}`)).toBe("Sonner deux fois.");
    expect(supplierComment("Livrer avant 9 h.\nMerci")).toBe("Livrer avant 9 h.\nMerci");
    expect(supplierComment(null)).toBeNull();
  });

  it("accorde les quantités", () => {
    const l = { packs: "2.0000", packLabel: "Carton", packSize: "6.0000", quantity: "12" };
    expect(lineQuantityText(l, "bouteille")).toBe("2 cartons de 6 bouteilles");
    expect(lineQuantityText({ ...l, packs: null }, "kg")).toBe("12 kg");
    expect(lineQuantityText({ ...l, packs: null, quantity: "3" }, "bouteille")).toBe("3 bouteilles");
  });
});
