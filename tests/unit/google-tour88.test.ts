import { describe, expect, it } from "vitest";
import { isBranded } from "@/lib/seo/branded";
import { keywordPlan } from "@/lib/seo/keyword-plan";
import { cuisineKeywords, kitchenWords } from "@/lib/seo/rules";

/** Tour 88 (C21-242) : un mot courant du nom ne suffit plus à dire « recherche sur votre nom ». */
describe("recherches sur le nom du restaurant", () => {
  it.each([
    ["petit déjeuner paris", "Le Petit Soleil", false],
    ["petit soleil paris", "Le Petit Soleil", true],
    ["soleil paris", "Le Petit Soleil", true],
    ["cuisine italienne paris", "Trattoria Italiana", false],
    ["trattoria italiana paris", "Trattoria Italiana", true],
    ["terrasse paris", "La Terrasse", false],
    ["la terrasse paris", "La Terrasse", true],
    ["petit bistrot paris", "Le Petit Bistrot", true],
    ["bouillon paris", "Bouillon Lumière", false],
  ])("« %s » pour « %s » : %s", (search, name, expected) => {
    expect(isBranded(search, name, "Paris")).toBe(expected);
  });

  it("« petit déjeuner » reste dans les mots-clés à travailler du Petit Soleil", () => {
    const plan = keywordPlan({
      name: "Le Petit Soleil",
      city: "Paris",
      postalCode: "75011",
      cuisines: [],
      googleCategories: [],
      dishes: [],
      goodReviews: [],
      history: [
        {
          month: "2027-02",
          keywords: [
            { keyword: "petit déjeuner paris", count: 120, below: null },
            { keyword: "le petit soleil", count: 300, below: null },
          ],
        },
      ],
      chosen: [],
      description: null,
      recentPosts: [],
    });
    expect(plan.branded.map((b) => b.keyword)).toEqual(["le petit soleil"]);
    expect(plan.keywords.map((k) => k.keyword)).toContain("petit déjeuner paris");
  });
});

it("« Cuisine italienne » saisie en entier donne « restaurant italien » (C21-243)", () => {
  expect(cuisineKeywords("Cuisine italienne")).toEqual({ restaurant: "restaurant italien", dish: "cuisine italienne" });
  expect(kitchenWords(["Cuisine française"])).toEqual({
    restaurant: "Restaurant français",
    kitchen: "cuisine française",
  });
  expect(cuisineKeywords("Cuisine du monde")?.dish).toBe("cuisine du monde");
});

it("une recherche d'une autre cuisine ne prouve pas « restaurant lyon » (C21-244)", () => {
  const plan = (keyword: string) =>
    keywordPlan({
      name: "Chez Ida",
      city: "Lyon",
      postalCode: "69000",
      cuisines: ["Japonaise"],
      googleCategories: [],
      dishes: [],
      goodReviews: [],
      history: [{ month: "2027-01", keywords: [{ keyword, count: 20, below: null }] }],
      chosen: [],
      description: null,
      recentPosts: [],
    }).keywords.find((k) => k.keyword === "restaurant lyon")?.status;
  expect(plan("restaurant coréen lyon")).toBe("a_travailler");
  expect(plan("restaurant japonais lyon")).toBe("trouve");
});
