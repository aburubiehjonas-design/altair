import { describe, expect, it } from "vitest";
import { recipeDoubt } from "@/lib/recipes/recipe-doubts";

const dish = { preparation: false, portions: "1", yieldQuantity: null, yieldUnit: null };
const line = (quantity: string, unit: string, name = "Frites") => ({ name, quantity, unit });

describe("fiche technique : unité probablement fausse", () => {
  it("250 kg pour une portion : propose 250 g", () => {
    expect(recipeDoubt({ ...dish, lines: [line("250", "kg")] })).toBe(
      "Enregistrer cette fiche ? À vérifier d'abord : Frites, 250 kg pour 1 portion. Vouliez-vous écrire 250 g ?",
    );
  });
  it("compte par portion : 5 kg pour 20 personnes ne pose pas de question", () => {
    expect(recipeDoubt({ ...dish, portions: "20", lines: [line("5", "kg")] })).toBeNull();
    expect(recipeDoubt({ ...dish, portions: "2", lines: [line("5", "kg")] })).toContain("5 kg pour 2 portions");
  });
  it("laisse passer les grosses portions vraies, les pièces et les portions de préparation", () => {
    const lines = [line("1.5", "L"), line("1200", "g"), line("12", "pièce"), line("3", "portion")];
    expect(recipeDoubt({ ...dish, lines })).toBeNull();
  });
  it("préparation : compare au rendement, un fond qui réduit reste normal", () => {
    const fond = { preparation: true, portions: "1", yieldQuantity: "2", yieldUnit: "L" };
    expect(recipeDoubt({ ...fond, lines: [line("8", "kg", "Os"), line("6", "L", "Eau")] })).toBeNull();
    expect(recipeDoubt({ ...fond, lines: [line("800", "kg", "Os")] })).toContain("plus de 10 fois");
    expect(recipeDoubt({ ...fond, yieldQuantity: null, yieldUnit: null, lines: [line("8", "kg")] })).toBeNull();
  });
});
