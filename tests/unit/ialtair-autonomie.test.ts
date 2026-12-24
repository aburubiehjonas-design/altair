/** « Combien de temps je peux tenir sans vendre ? » (C19-174), au centime. */
import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { dureeSansVente } from "@/lib/ialtair/autonomie";

const m = (x: string) => Money.of(x);
const dit = (solde: string, mois: (Money | null)[]) =>
  dureeSansVente("Café", solde, mois).replace(/[\u202f\u00a0]/g, " ");

describe("durée sans aucune vente", () => {
  it("solde divisé par la moyenne des mois, arrondi vers le bas", () => {
    expect(dit("10000", [m("2000"), m("3000"), m("2500")])).toBe(
      "Café : environ 4 mois sans aucune vente (10 000,00 € en banque, 2 500,00 € de charges par mois hors marchandises).",
    );
    expect(dit("9999", [m("2500")])).toContain("environ 3,9 mois");
    expect(dit("2499.99", [m("2500")])).toContain("moins d'un mois");
  });
  it("ne donne aucune durée quand un mois est incomplet ou sans charge", () => {
    expect(dit("10000", [m("2000"), null, m("2500")])).toContain("durée inconnue");
    expect(dit("10000", [m("0")])).toContain("durée inconnue");
  });
  it("un compte à zéro ou à découvert ne tient pas", () => {
    expect(dit("0", [m("100")])).toBe("Café : le compte est déjà à sec.");
    expect(dit("-50", [m("100")])).toBe("Café : le compte est déjà à sec.");
  });
});
