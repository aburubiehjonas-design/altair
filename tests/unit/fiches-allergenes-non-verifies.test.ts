import { describe, expect, it } from "vitest";
import { menuAllergensText } from "@/lib/compliance/postings";
import { allergenLabel } from "@/lib/recipes/allergens";
import { type AllergenItem, recipeAllergensReader, uncheckedAllergens } from "@/lib/recipes/recipe-allergens";

const item = (name: string, allergens: string[], verified: boolean): AllergenItem => ({
  name,
  allergens,
  allergenTraces: [],
  allergensVerifiedAt: verified ? new Date("2026-12-01") : null,
});
const items = new Map([
  ["beurre", item("Beurre", ["lait"], true)],
  ["farine", item("Farine", [], false)],
  ["sel", item("Sel", [], true)],
]);
const recipe = (id: string, itemIds: string[], subs: string[] = []) =>
  [
    id,
    {
      recipe: { id, name: id, allergens: [], allergenTraces: [] },
      lines: [
        ...itemIds.map((itemId) => ({ itemId, subRecipeId: null })),
        ...subs.map((subRecipeId) => ({ itemId: null, subRecipeId })),
      ],
    },
  ] as const;
const read = recipeAllergensReader(
  new Map([
    recipe("Pâte", ["farine", "beurre"]),
    recipe("Tarte", ["sel"], ["Pâte"]),
    recipe("Eau salée", ["sel"]),
    recipe("Vide", []),
    recipe("Boucle", ["sel"], ["Boucle"]),
    recipe("Perdue", [], ["absente"]),
  ]),
  items,
);

describe("allergènes d'une fiche technique (C03-328)", () => {
  it("un ingrédient non vérifié d'une préparation remonte jusqu'au plat", () => {
    const tarte = read("Tarte");
    expect(tarte).toMatchObject({ contains: ["lait"], undeclared: ["Farine"] });
    expect(uncheckedAllergens(tarte)).toBe("Liste incomplète : allergènes pas encore vérifiés pour Farine.");
  });

  it("« aucun » seulement quand tout est vérifié", () => {
    expect(uncheckedAllergens(read("Eau salée"))).toBeNull();
    for (const id of ["Vide", "Boucle", "Perdue", "inconnue"])
      expect(uncheckedAllergens(read(id))).toMatch(/^Allergènes pas/);
  });

  it("affiche des allergènes : une liste incomplète le dit au client", () => {
    const line = (allergens: ReturnType<typeof read>) =>
      menuAllergensText([{ name: "Plat", courseLabel: "Plat", priceTtc: "10", allergens }], allergenLabel);
    expect(line(read("Tarte"))).toBe("Plat : contient Lait ; liste à compléter, demandez au personnel");
    expect(line({ ...read("Tarte"), undeclared: [] })).toBe("Plat : contient Lait");
  });
});
