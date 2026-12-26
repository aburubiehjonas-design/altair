import { describe, expect, it } from "vitest";
import { anonymizeReviewExcerpt, foodEmoji, isGenericSearch, isShowableReview } from "@/lib/google-posts/rules";

/** Tour 28 : une actualité Google ne montre jamais un avis qui contient un reproche, même bien noté. */
describe("Avis montrés dans une actualité", () => {
  it.each([
    [5, "Très bon repas mais une souris est passée dans la salle"],
    [4, "Plats délicieux mais service très lent"],
    [4, "Bon restaurant même si les portions sont petites"],
    [5, "おいしい (Translated by Google) Delicious but I got food poisoning"],
  ])("%s ★ écarté : « %s »", (rating, text) => {
    expect(isShowableReview({ rating, text })).toBe(false);
  });
  it.each([
    [5, "Accueil chaleureux, plats délicieux, on reviendra !"],
    [5, "Service rapide, pas cher et copieux"],
    [4, "The food was great and the staff very friendly"],
  ])("%s ★ gardé : « %s »", (rating, text) => {
    expect(isShowableReview({ rating, text })).toBe(true);
  });
  it("aucune adresse internet dans l'extrait", () => {
    expect(
      anonymizeReviewExcerpt("Parfait du début à la fin. Photos sur https://exemple.test/a?b=1 à voir", null),
    ).toBe("Parfait du début à la fin.");
  });
});

describe("Émojis des plats : début de mot seulement", () => {
  it.each([
    ["Nouveau cocktail maison", "🍸"],
    ["Nouveau menu", null],
    ["Marathon de Paris", null],
    ["Première impression", null],
    ["Notre bar à cocktails", "🍸"],
    ["Bar rôti au fenouil", "🐟"],
    ["Filet de bar", "🐟"],
    ["Rôti de veau", "🥩"],
    ["Cheeseburger", "🍔"],
    ["Galette des rois", "👑"],
    ["Steak-frites", "🥩"],
  ])("« %s »", (t, e) => {
    expect(foodEmoji(t)).toBe(e);
  });
});

describe("Recherches Google reprises en mots-dièse", () => {
  it("jamais le nom d'un autre établissement", () => {
    for (const k of [
      "brasserie paris 11",
      "brunch terrasse",
      "restaurant italien pas cher",
      "meilleur burger paris",
      "où manger à Paris",
    ])
      expect(isGenericSearch(k, "Paris"), k).toBe(true);
    for (const k of [
      "chez marcel fictif",
      "restaurant l'exemple",
      "burger dupont",
      "restaurant près de moi",
      "lyon brunch",
      "",
    ])
      expect(isGenericSearch(k, "Paris"), k).toBe(false);
  });
});
