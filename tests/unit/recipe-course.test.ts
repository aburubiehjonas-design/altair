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
