import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import {
  DEFAULT_RECIPE_CATEGORIES,
  RECIPE_CATEGORY_ICONS,
  effectiveRecipeCategory,
  guessRecipeCategoryKey,
  recipeCategoryIconUrl,
} from "@/lib/recipes/categories";

describe("catégories des fiches techniques (v0.221)", () => {
  it("la liste par défaut couvre les catégories demandées, avec des clés et noms uniques", () => {
    const names = DEFAULT_RECIPE_CATEGORIES.map((c) => c.name);
    for (const n of [
      "Sauces et condiments",
      "Entrées",
      "Plats",
      "Salades",
      "Pizzas",
      "Pâtes",
      "Crêpes et galettes",
      "Viennoiseries",
      "Desserts",
      "Boissons fraîches",
    ])
      expect(names).toContain(n);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(DEFAULT_RECIPE_CATEGORIES.map((c) => c.key)).size).toBe(DEFAULT_RECIPE_CATEGORIES.length);
  });

  it("chaque icône proposée existe dans public/produits", () => {
    for (const i of [...RECIPE_CATEGORY_ICONS, ...DEFAULT_RECIPE_CATEGORIES.map((c) => c.icon)]) {
      expect(RECIPE_CATEGORY_ICONS).toContain(i);
      expect(existsSync(`public/produits/${i}.webp`), i).toBe(true);
    }
    expect(recipeCategoryIconUrl("inconnue")).toBe("/produits/fork-and-knife-with-plate.webp");
  });

  it.each([
    ["Pizza margherita", "plat", "pizzas"],
    ["Pâtes sauce tomate", "plat", "pates"],
    ["Sauce bolognaise", "preparation", "sauces"],
    ["Vinaigrette maison", "accompagnement", "sauces"],
    ["Salade César", "entree", "salades"],
    ["Salade de fruits frais", "dessert", "desserts"],
    ["Crêpe beurre sucre", "dessert", "crepes"],
    ["Galette complète", "plat", "crepes"],
    ["Croissant", "dessert", "viennoiseries"],
    ["Pain au chocolat", "dessert", "viennoiseries"],
    ["Tarte Tatin", "dessert", "desserts"],
    ["Tarte au citron meringuée", "dessert", "patisseries"],
    ["Café gourmand", "dessert", "desserts"],
    ["Café allongé", "boisson", "boissons-chaudes"],
    ["Mojito", "boisson", "cocktails"],
    ["Jus d'orange pressé", "boisson", "boissons-fraiches"],
    ["Entrecôte frites", "plat", "viandes"],
    ["Pavé de saumon", "plat", "poissons"],
    ["Burger du chef", "plat", "burgers"],
    ["Risotto aux champignons", "plat", "riz"],
    ["Velouté de potimarron", "entree", "soupes"],
    ["Œuf mayo", "entree", "entrees"],
    ["Omelette aux herbes", "plat", "brunch"],
    ["Fond brun", "preparation", "preparations"],
    ["Mélange secret", "preparation", "preparations"],
    ["Création du jour", "entree", "entrees"],
    ["Création du jour", "plat", "plats"],
  ])("« %s » (%s) → %s", (name, course, key) => {
    expect(guessRecipeCategoryKey(name, course)).toBe(key);
  });

  it("la catégorie choisie l'emporte, sinon la catégorie devinée de l'organisation", () => {
    const cats = [
      { id: "a", key: "pizzas", name: "Pizzas", icon: "pizza" },
      { id: "b", key: null, name: "Suggestions", icon: "cooking" },
    ];
    expect(effectiveRecipeCategory({ name: "Pizza 4 fromages", course: "plat", categoryId: "b" }, cats)).toEqual({
      category: cats[1],
      guessed: false,
    });
    expect(effectiveRecipeCategory({ name: "Pizza 4 fromages", course: "plat", categoryId: null }, cats)).toEqual({
      category: cats[0],
      guessed: true,
    });
    // Catégorie devinée supprimée par le restaurant : sans catégorie.
    expect(
      effectiveRecipeCategory({ name: "Tiramisu", course: "dessert", categoryId: null }, cats).category,
    ).toBeNull();
  });
});
