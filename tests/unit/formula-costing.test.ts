import { describe, expect, it } from "vitest";
import { D, Money } from "@/lib/finance";
import { coursesOf, formulaCost } from "@/lib/set-menus/costing";

const costs = new Map<string, Money | null>([
  ["oeuf", Money.of("1.20")],
  ["foie", Money.of("4.80")],
  ["boeuf", Money.of("7.50")],
  ["poisson", Money.of("6.00")],
  ["tarte", Money.of("1.10")],
  ["fondant", Money.of("1.40")],
  ["sans", null],
]);
const courses = [
  {
    label: "Entrée",
    choices: [
      { recipeId: "oeuf", supplementTtc: "0" },
      { recipeId: "foie", supplementTtc: "5.50" },
    ],
  },
  {
    label: "Plat",
    choices: [
      { recipeId: "boeuf", supplementTtc: "0" },
      { recipeId: "poisson", supplementTtc: "0" },
    ],
  },
  {
    label: "Dessert",
    choices: [
      { recipeId: "tarte", supplementTtc: "0" },
      { recipeId: "fondant", supplementTtc: "0" },
    ],
  },
];

describe("coût d'une formule à choix", () => {
  it("fourchette, moyenne simple, marges et food cost des combinaisons extrêmes (supplément compris)", () => {
    const f = formulaCost(courses, costs, Money.of("30.00"), "10");
    expect(f.costMin!.toFixed()).toBe("8.30"); // 1,20 + 6,00 + 1,10
    expect(f.costMax!.toFixed()).toBe("13.70"); // 4,80 + 7,50 + 1,40
    expect(f.costAvg!.toFixed()).toBe("11.00"); // 3,00 + 6,75 + 1,25
    // Supplément foie gras 5,50 TTC = 5,00 HT : marge foie = 5,00 − 4,80 = 0,20 ; œuf = −1,20 → le pire est l'œuf.
    expect(f.worstPath).toEqual(["oeuf", "boeuf", "fondant"]);
    expect(f.marginMin!.toFixed()).toBe("19.90"); // 30 − (1,20 + 7,50 + 1,40)
    expect(f.marginMax!.toFixed()).toBe("23.10"); // 30 + 5 − (4,80 + 6,00 + 1,10)
    expect(f.foodCostWorstPct).toBe("33.7"); // 10,10 / 30
    expect(f.foodCostBestPct).toBe("34.0"); // 11,90 / 35
    expect(f.weighted).toBe(false);
  });

  it("moyenne pondérée par les ventes de chaque plat", () => {
    const sold = new Map([
      ["boeuf", new D(30)],
      ["poisson", new D(10)],
    ]);
    const f = formulaCost(courses, costs, Money.of("30.00"), "10", sold);
    expect(f.weighted).toBe(true);
    expect(f.courses[1]!.avg!.toFixed()).toBe("7.13"); // 7,50 × 0,75 + 6,00 × 0,25 = 7,125
    expect(f.courses[1]!.choices[0]!.share).toBe("0.7500");
  });

  it("un coût manquant : fourchette « Donnée manquante », jamais 0", () => {
    const f = formulaCost(
      [{ label: "Plat", choices: [{ recipeId: "sans", supplementTtc: "0" }] }],
      costs,
      Money.of("20"),
      "10",
    );
    expect(f.costMin).toBeNull();
    expect(f.marginMin).toBeNull();
    expect(f.missing).toEqual(["sans"]);
  });

  it("menus d'avant la v0.171 : chaque fiche liée devient une étape à un seul choix", () => {
    expect(coursesOf({ courses: [], recipeIds: ["a", "b"] })).toEqual([
      { label: "Plat 1", choices: [{ recipeId: "a", supplementTtc: "0" }] },
      { label: "Plat 2", choices: [{ recipeId: "b", supplementTtc: "0" }] },
    ]);
  });
});
