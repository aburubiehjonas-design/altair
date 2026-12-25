import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PORTION_UNIT,
  costRecipeGraph,
  recipesAround,
  type GraphItem,
  type GraphRecipe,
} from "@/lib/finance/recipe-graph";

/**
 * Audit 360°, chantier 10, tour 23 : l'effet d'une hausse de prix se calcule sur les seules fiches concernées. Le résultat
 * doit être celui de la carte entière, y compris avec des préparations en chaîne, une boucle et une fiche introuvable.
 */
const N = 60;
/** Suite d'entiers fixe : mêmes cartes à chaque passage. */
const draw = (seed: number) => {
  let x = seed;
  return (max: number) => ((x = (x * 1103515245 + 12345) % 2147483648) >> 8) % max;
};
const card = (seed: number): GraphRecipe[] => {
  const next = draw(seed);
  return Array.from({ length: N }, (_, i) => ({
    id: `r${i}`,
    portions: String(1 + next(8)),
    yieldQuantity: i % 3 ? null : "2",
    yieldUnit: i % 3 ? null : "kg",
    sellingPriceTtc: "15.00",
    vatRate: "0.10",
    lines: Array.from({ length: 1 + next(5) }, () => {
      const prep = next(4) === 0 && i < N - 1;
      return {
        itemId: prep ? null : `p${next(20)}`,
        // Le plus souvent une fiche plus loin ; une fois sur vingt n'importe laquelle : boucle, elle-même ou fiche supprimée (« r60 »).
        subRecipeId: prep ? `r${next(20) ? Math.min(i + 1 + next(N), N - 1) : next(N + 3)}` : null,
        quantity: String(1 + next(9)),
        unit: prep ? PORTION_UNIT : "kg",
        wastePct: "0",
      };
    }),
  })) as unknown as GraphRecipe[];
};
const items = (changed?: string) =>
  new Map<string, GraphItem>(
    Array.from({ length: 20 }, (_, i) => [
      `p${i}`,
      { unit: "kg", content: null, price: `p${i}` === changed ? "9.50" : `${i + 1}.00` } as unknown as GraphItem,
    ]),
  );

describe("hausse de prix : seulement les fiches concernées", () => {
  it("mêmes coûts que la carte entière, et aucune fiche touchée oubliée", () => {
    let touched = 0;
    for (const seed of [3, 17, 2026]) {
      const recipes = card(seed);
      const around = recipesAround(recipes);
      for (let p = 0; p < 20; p++) {
        const before = costRecipeGraph(recipes, items());
        const after = costRecipeGraph(recipes, items(`p${p}`));
        const near = around(`p${p}`);
        const small = costRecipeGraph(near, items(`p${p}`));
        for (const r of recipes) {
          const full = JSON.stringify(after.get(r.id));
          if (full !== JSON.stringify(before.get(r.id))) {
            touched++;
            expect(near.map((x) => x.id)).toContain(r.id);
          }
        }
        // Une boucle se signale selon la fiche visitée en premier : l'ordre de la carte est gardé, le coût reste absent.
        for (const r of near)
          expect(small.get(r.id)!.totalCost?.toString()).toBe(after.get(r.id)!.totalCost?.toString());
      }
    }
    expect(touched).toBeGreaterThan(100);
  });
  it("produit absent de la carte : rien à recalculer", () => {
    expect(recipesAround(card(3))("inconnu")).toEqual([]);
  });
  it("l'export des clients garde un seul formateur de date", () => {
    const code = readFileSync("src/app/(app)/clients/export/route.ts", "utf8");
    expect(code.match(/new Intl\./g)).toHaveLength(1);
    expect(code).toMatch(/^const SHORT = new Intl\./m);
  });
});
