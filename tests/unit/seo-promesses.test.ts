import { describe, expect, it } from "vitest";
import { claimsSupported, ownWords } from "@/lib/seo/claims";
import { keywordPlan } from "@/lib/seo/keyword-plan";
import { auditChecks, draftDescription, restaurantWord } from "@/lib/seo/rules";

const italien = ownWords(["Italienne", "Pizzeria", "Restaurant italien", "Notre terrasse au calme"]);

describe("recherche Google reprise dans un texte public", () => {
  it("ce que le restaurant dit de lui-même, et les mots sans promesse, passent", () => {
    for (const s of [
      "restaurant paris 11",
      "brasserie bastille",
      "restaurant italien paris",
      "cuisine italienne paris",
      "pizza paris",
      "pizzerias paris",
      "restaurant avec terrasse paris",
      "café paris",
      "où manger ce soir",
    ])
      expect(claimsSupported(s, italien), s).toBe(true);
  });
  it("une promesse que le restaurant n'a pas faite ne passe pas", () => {
    for (const s of [
      "restaurant japonais paris",
      "restaurant halal paris",
      "restaurant sans gluten",
      "sushi paris",
      "brunch paris",
      "restaurant ouvert dimanche",
      "meilleur restaurant paris",
      "restaurant pas cher paris",
      "livraison pizza paris",
    ])
      expect(claimsSupported(s, italien), s).toBe(false);
  });
});

it("page Mots-clés : une cuisine qui n'est pas la vôtre est signalée et ne compte pas dans le score", () => {
  const p = keywordPlan({
    name: "Le Grand Comptoir",
    city: "Lyon",
    postalCode: null,
    cuisines: ["Italienne"],
    googleCategories: [],
    dishes: [],
    goodReviews: [],
    history: [{ month: "2026-11", keywords: [{ keyword: "restaurant japonais lyon", count: 30, below: null }] }],
    chosen: [],
    description: null,
    recentPosts: [],
  });
  expect(p.keywords.find((k) => k.keyword === "restaurant japonais lyon")?.caution).toBe("cuisine");
  expect(p.main.map((k) => k.keyword)).not.toContain("restaurant japonais lyon");
});

describe("textes proposés", () => {
  const d = (city: string | null, cuisines: string[]) =>
    draftDescription({ name: "Chez Ida", city, cuisines, priceRange: null, bookingUrl: null }).split(" Une adresse")[0];
  it("description proposée en bon français", () => {
    expect(d("Le Mans", ["Italienne", "Pizza"])).toBe(
      "Chez Ida est un restaurant au Mans qui propose une cuisine italienne. À la carte : pizza.",
    );
    expect(d("Lyon", ["Restaurant italien"])).toBe("Chez Ida est un restaurant italien à Lyon.");
    expect(d(null, ["Française", "Méditerranéenne"])).toBe(
      "Chez Ida est un restaurant qui propose une cuisine française et méditerranéenne.",
    );
    expect(d("Lyon", ["Burger", "Pizza"])).toBe("Chez Ida est un restaurant à Lyon. À la carte : burger et pizza.");
  });
  it("cuisines régionales au masculin", () => {
    for (const [a, b] of [
      ["allemande", "allemand"],
      ["Savoyarde", "savoyard"],
      ["normande", "normand"],
      ["catalane", "catalan"],
    ])
      expect(restaurantWord(a!)).toBe(b);
  });
  it("demander un avis à tous les clients, pas seulement aux contents (règle de Google)", () => {
    const c = auditChecks({
      input: { cuisines: [], hours: [], links: {} } as never,
      listings: [],
      reviewUrl: null,
      recentReviews: 0,
      repliedRecentReviews: 0,
    } as never).find((x) => x.code === "recent_reviews")!;
    expect(c.advice).toContain("à tous vos clients");
  });
});
