import { describe, expect, it } from "vitest";
import { compareNoms, rangerParNom } from "@/lib/format/ordre";

describe("ordre des noms affichés", () => {
  it("accents et minuscules à leur place, nombres comptés", () => {
    const noms = ["Zoé", "metro", "Épicerie", "Frigo 10", "Frigo 2", "Eau", "Métro Nord", "abricot"];
    expect([...noms].sort(compareNoms)).toEqual([
      "abricot",
      "Eau",
      "Épicerie",
      "Frigo 2",
      "Frigo 10",
      "metro",
      "Métro Nord",
      "Zoé",
    ]);
  });

  it("le prénom départage deux noms égaux, sans toucher à la liste reçue", () => {
    const equipe = [
      { nom: "Petit", prenom: "Zoé" },
      { nom: "Petit", prenom: "Élodie" },
      { nom: "Évrard", prenom: "Ali" },
    ];
    const range = rangerParNom(
      equipe,
      (p) => p.nom,
      (p) => p.prenom,
    );
    expect(range.map((p) => p.prenom)).toEqual(["Ali", "Élodie", "Zoé"]);
    expect(equipe[0]!.prenom).toBe("Zoé");
  });
});
