import { describe, expect, it } from "vitest";
import { guessReceptionCategory } from "@/lib/haccp/reception-category";

describe("catégorie de contrôle à réception devinée (v0.250)", () => {
  it("par le nom, puis par la famille ; surgelé l'emporte ; ambiant sinon", () => {
    expect(guessReceptionCategory("Saumon frais", null)).toBe("poisson");
    expect(guessReceptionCategory("Steak haché 15 %", "Boucherie")).toBe("viande_hachee");
    expect(guessReceptionCategory("Entrecôte", "Boucherie")).toBe("viande");
    expect(guessReceptionCategory("Foie de veau", "Boucherie")).toBe("abats");
    expect(guessReceptionCategory("Rognons de veau")).toBe("abats");
    expect(guessReceptionCategory("Suprême de poulet", null)).toBe("volaille");
    expect(guessReceptionCategory("Beurre doux", "Crèmerie")).toBe("laitier");
    expect(guessReceptionCategory("Frites", "Surgelés")).toBe("surgele");
    expect(guessReceptionCategory("Crevettes surgelées", "Marée")).toBe("surgele");
    expect(guessReceptionCategory("Sorbet citron", null)).toBe("glace");
    expect(guessReceptionCategory("Laitue", "Fruits et légumes")).toBe("ambiant");
    expect(guessReceptionCategory("Farine T55", "Épicerie")).toBe("ambiant");
    expect(guessReceptionCategory("Crème de nettoyage", null, "cleaning_maintenance")).toBe("ambiant");
  });
});
