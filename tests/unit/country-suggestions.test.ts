/** Pays de naissance et nationalité : propositions pendant la frappe (demande de Jonas du 19/12). */
import { describe, expect, it } from "vitest";
import { countrySuggestions } from "@/lib/team/nationalities";

describe("propositions de pays", () => {
  it("France et Espagne en tête quand rien n'est tapé", () => {
    expect(
      countrySuggestions("", "country")
        .slice(0, 3)
        .map(([c]) => c),
    ).toEqual(["France", "Espagne", "Afghanistan"]);
  });
  it("début du nom, sans accents ni majuscules", () => {
    expect(countrySuggestions("ban", "country")[0]![0]).toBe("Bangladesh");
    expect(countrySuggestions("ALGE", "country")[0]![0]).toBe("Algérie");
    expect(countrySuggestions("benin", "country")[0]![0]).toBe("Bénin");
  });
  it("nationalité : on peut taper la nationalité ; apatride seulement pour la nationalité", () => {
    expect(countrySuggestions("marocai", "nationality")[0]).toEqual(["Maroc", "marocaine"]);
    expect(countrySuggestions("apat", "country")).toEqual([]);
    expect(countrySuggestions("apat", "nationality")[0]![0]).toBe("Apatride");
  });
});
