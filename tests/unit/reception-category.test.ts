import { describe, expect, it } from "vitest";
import { guessReceptionCategory, receptionTemperatureDoubt } from "@/lib/haccp/reception-category";

describe("catégorie de contrôle à réception devinée (v0.250)", () => {
  it("par le nom, puis par la famille ; surgelé l'emporte ; ambiant sinon", () => {
    expect(guessReceptionCategory("Saumon frais", null)).toBe("poisson");
    expect(guessReceptionCategory("Steak haché 15 %", "Boucherie")).toBe("viande_hachee");
    expect(guessReceptionCategory("Entrecôte", "Boucherie")).toBe("viande");
    expect(guessReceptionCategory("Foie de veau", "Boucherie")).toBe("abats");
    expect(guessReceptionCategory("Rognons de veau")).toBe("abats");
    expect(guessReceptionCategory("Suprême de poulet", null)).toBe("volaille");
    expect(guessReceptionCategory("Beurre doux", "Crèmerie")).toBe("laitier");
    expect(guessReceptionCategory("Frites", "Surgelés")).toBe("surgele");
    expect(guessReceptionCategory("Crevettes surgelées", "Marée")).toBe("surgele");
    expect(guessReceptionCategory("Sorbet citron", null)).toBe("glace");
    expect(guessReceptionCategory("Laitue", "Fruits et légumes")).toBe("ambiant");
    expect(guessReceptionCategory("Farine T55", "Épicerie")).toBe("ambiant");
    expect(guessReceptionCategory("Crème de nettoyage", null, "cleaning_maintenance")).toBe("ambiant");
  });

  // Contre-audit CA01-01 : même règle que la réception HACCP, sans demander 2 °C à un persil haché.
  it.each([
    ["poisson", ["Merlan entier", "Églefin", "Rouget barbet", "Coques", "Noix de Saint-Jacques", "Tartare de saumon"]],
    ["frais", ["Haddock fumé", "Saumon fumé", "Œufs de saumon", "Terrine de poisson", "Tarama", "Haché végétal"]],
    ["viande_hachee", ["Tartare de bœuf", "Merguez", "Farce fine de veau", "Bœuf haché"]],
    ["laitier", ["Lait frais entier", "Yaourt nature", "Camembert boîte bois"]],
    ["viande", ["Merlan de bœuf"]],
    ["ambiant", ["Persil haché", "Ail haché", "Échalotes hachées", "Farce de légumes", "Thon en boîte"]],
    ["ambiant", ["Sardines à l'huile", "Nuoc mam", "Bière blonde bar", "Moule à gâteau", "Lait UHT", "Crème UHT 35 %"]],
    ["ambiant", ["Lait de coco", "Chocolat au lait", "Beurre de cacahuète", "Fond de veau", "Bouillon de volaille"]],
  ])("%s : %j", (attendu, noms) => {
    for (const n of noms) expect(guessReceptionCategory(n), n).toBe(attendu);
  });
  it("une conserve reste sans température même dans la famille « Marée », et la famille rattrape un nom inconnu", () => {
    expect(guessReceptionCategory("Thon en boîte", "Marée")).toBe("ambiant");
    expect(guessReceptionCategory("Arrivage du jour", "Marée")).toBe("poisson");
  });

  // Contre-audit CA01-03 et CA01-04.
  it.each([
    ["viande", ["Boudin noir", "Andouillette", "Knacks", "Pâté en croûte", "Mortadelle", "Terrine de campagne"]],
    // Produits que l'import des tarifs reconnaît depuis C03-252 : ils restent au froid, sans qu'on ait à les signaler.
    ["frais", ["Seitan", "Feuilles de brick", "Betteraves cuites", "Tortilla de pommes de terre"]],
    ["frais", ["Surimi", "Anguille fumée", "Escargots", "Cuisses de grenouille", "Tartare d'algues"]],
    ["poisson", ["Couteaux vivants", "Anguille"]],
    ["laitier", ["Saint-Nectaire", "Cantal", "Tartare ail et fines herbes"]],
    ["ambiant", ["Éponge raie", "Couteau d'office", "Pâte à tartiner", "Tomates grappe", "Escargots en conserve"]],
  ])("sans famille, %s : %j", (attendu, noms) => {
    for (const n of noms) expect(guessReceptionCategory(n), n).toBe(attendu);
  });
  it("un aliment inconnu est signalé, jamais ce qui est connu sans froid", () => {
    for (const n of ["Produit du chef", "Spécialité artisanale", "Echine confite"])
      expect(receptionTemperatureDoubt(n, null, "food"), n).toBe(true);
    for (const n of [
      "Farine T55",
      "Tomates grappe",
      "Coca-Cola",
      "Thon en boîte",
      "Lait UHT",
      "Saumon frais",
      "Éponge raie",
    ])
      expect(receptionTemperatureDoubt(n), n).toBe(false);
    expect(receptionTemperatureDoubt("Produit du chef", "Épicerie")).toBe(false);
    expect(receptionTemperatureDoubt("Produit inconnu", null, "cleaning_maintenance")).toBe(false);
  });
});
