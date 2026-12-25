import { describe, expect, it } from "vitest";
import { totalsHint } from "@/lib/purchasing/invoice-preview";

const line = (quantity: string, unitPriceHt: string) => ({ quantity, unitPriceHt });

describe("message à la place des totaux d'une facture en cours de saisie (C03-016)", () => {
  it("facture vide : une invitation, pas une erreur technique", () => {
    expect(totalsHint([line("1", "")])).toBe("Les totaux s'affichent dès que la quantité et le prix sont saisis.");
  });
  it("plusieurs lignes : dit laquelle reste à remplir", () => {
    expect(totalsHint([line("1", "2.5"), line("", "3")])).toContain("ligne 2");
  });
  it("valeur illisible : dit quelle case corriger, avant les cases vides", () => {
    expect(totalsHint([line("1", ""), line("2", "abc")])).toContain("Vérifiez le prix de la ligne 2");
    expect(totalsHint([line("x", "1")])).toContain("Vérifiez la quantité de la ligne 1");
  });
  it("tout est lisible : rien à dire", () => {
    expect(totalsHint([line("1", "2.50"), line("3", "0")])).toBeNull();
  });
});
