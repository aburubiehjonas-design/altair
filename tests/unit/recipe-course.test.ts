import { describe, expect, it } from "vitest";
import { guessCourseOf, isAlcoholicDrink } from "@/lib/recipes/course";

const course = (name: string, category: string | null = null, price: string | null = "12") =>
  guessCourseOf({ name, category, sellingPriceTtc: price });

describe("Type de plat deviné à l'import (C03-144)", () => {
  it("la catégorie du fichier passe d'abord", () => {
    expect(course("Ti-punch", "Cocktails")).toBe("boisson");
    expect(course("Verre de vin", "Boissons")).toBe("boisson");
    expect(course("Café gourmand", "Desserts")).toBe("dessert");
    expect(course("Mousse de canard", "Entrées")).toBe("entree");
    expect(course("Burger", "Cuisine")).toBe("plat");
  });

  it("un ingrédient au milieu du nom ne change pas le type", () => {
    for (const name of [
      "Moules au vin blanc",
      "Carbonade à la bière",
      "Magret au jus de cerise",
      "Entrecôte sauce poivre",
      "Pâtes carbonara",
      "Carottes glacées",
      "Homard thermidor",
      "Saumon, sauce vierge",
      "Burger maison",
    ])
      expect([name, course(name)]).toEqual([name, "plat"]);
  });

  it("desserts, boissons et préparations restent reconnus", () => {
    expect(["Fondant au chocolat", "Tarte aux pommes", "Café gourmand"].map((n) => course(n))).toEqual([
      "dessert",
      "dessert",
      "dessert",
    ]);
    expect(["Bière pression", "Thé à la menthe", "Jus d'orange"].map((n) => course(n))).toEqual([
      "boisson",
      "boisson",
      "boisson",
    ]);
    expect(["Fond brun", "Sauce béarnaise", "Pâte brisée"].map((n) => course(n, null, null))).toEqual([
      "preparation",
      "preparation",
      "preparation",
    ]);
    expect(guessCourseOf({ name: "Ganache", category: null, yieldQuantity: "2" })).toBe("preparation");
    // Vendu à la carte : jamais une préparation de base, qui disparaîtrait de l'analyse des ventes.
    expect(course("Sauce poivre")).toBe("plat");
  });

  it("boisson alcoolisée : TVA à 20 %, pas pour une boisson sans alcool ni un plat au vin", () => {
    const yes = (name: string, category: string | null = null) => isAlcoholicDrink({ name, category });
    expect([yes("Mojito", "Cocktails"), yes("Bière pression"), yes("Verre de vin")]).toEqual([true, true, true]);
    expect([yes("Virgin mojito", "Cocktails sans alcool"), yes("Coq au vin"), yes("Café")]).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("C03-388 : alcools et plats salés importés sans catégorie", () => {
  const drink = (name: string, category: string | null = null) => isAlcoholicDrink({ name, category });
  it.each([
    "Kir royal",
    "Ricard",
    "Verre de Chablis",
    "Côtes du Rhône",
    "Aperol Spritz",
    "Rosé de Provence",
    "Irish coffee",
  ])("%s : boisson à 20 %%", (name) => {
    expect(guessCourseOf({ name, category: null, sellingPriceTtc: "8" })).toBe("boisson");
    expect(drink(name)).toBe(true);
  });
  it("Kir rangé dans « Apéritifs » : 20 %", () => expect(drink("Kir cassis", "Apéritifs")).toBe(true));
  it.each(["Virgin Mojito", "Mocktail ananas", "Bière 0,0", "Jus d'orange"])("%s : sans alcool", (name) =>
    expect(drink(name)).toBe(false),
  );
  it.each(["Tarte aux poireaux", "Mousse de canard", "Cocktail de crevettes"])("%s : entrée", (name) => {
    expect(guessCourseOf({ name, category: null, sellingPriceTtc: "8" })).toBe("entree");
    expect(drink(name)).toBe(false);
  });
  it.each([
    ["Tarte aux pommes", "dessert"],
    ["Mousse au chocolat", "dessert"],
    ["Bœuf bourguignon", "plat"],
    ["Martinique grillée", "plat"],
  ])("%s : %s", (name, course) => expect(guessCourseOf({ name, category: null, sellingPriceTtc: "8" })).toBe(course));
});
