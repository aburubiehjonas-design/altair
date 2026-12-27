import { describe, expect, it } from "vitest";
import { creditMissing, withKey, type CreditLineInit } from "@/app/(app)/achats/avoirs/avoir-commun";

// Audit 360°, chantier 03 (C03-349) : une erreur de prix demandait un « prix HT » que la ligne n'affiche pas.
const ligne = (x: Partial<CreditLineInit> = {}) =>
  withKey({
    itemId: null,
    label: "Beurre",
    unit: "kg",
    category: "food",
    reason: "manquant",
    quantity: "2",
    unitPriceHt: "9.10",
    note: "",
    ...x,
  });

describe("Demande d'avoir : ce qui manque avant l'envoi", () => {
  it("suit l'ordre de l'écran : fournisseur, produit, quantité, prix", () => {
    expect(creditMissing("", [ligne({ label: "", unitPriceHt: "" })])).toMatch(/choisissez le fournisseur/);
    expect(creditMissing("f", [])).toMatch(/au moins un produit/);
    expect(creditMissing("f", [ligne(), ligne({ label: " ", unitPriceHt: "" })])).toMatch(/produit de la ligne 2/);
    expect(creditMissing("f", [ligne({ quantity: "" })])).toMatch(/quantité de la ligne 1/);
    expect(creditMissing("f", [ligne({ unitPriceHt: "" })])).toMatch(/prix HT de la ligne 1/);
    expect(creditMissing("f", [ligne({ unitPriceHt: "0" })])).toMatch(/0 €/);
    expect(creditMissing("f", [ligne()])).toBeNull();
  });
  it("erreur de prix : nomme les deux prix demandés, puis le sens de l'écart", () => {
    const erreur = (expected: string, delivered: string) =>
      creditMissing("f", [
        ligne({
          reason: "erreur_prix",
          unitPriceHt: "",
          expectedUnitPriceHt: expected,
          deliveredUnitPriceHt: delivered,
        }),
      ]);
    expect(erreur("9.10", "")).toMatch(/prix mercuriale et le prix du BL de la ligne 1/);
    expect(erreur("9.10", "8")).toMatch(/doit dépasser/);
    expect(erreur("9.10", "9.50")).toBeNull();
  });
});
