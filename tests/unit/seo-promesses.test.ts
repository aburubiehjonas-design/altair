import { describe, expect, it } from "vitest";
import { claimsSupported, ownWords } from "@/lib/seo/claims";
import { keywordPlan } from "@/lib/seo/keyword-plan";
import { auditChecks, draftDescription, restaurantWord } from "@/lib/seo/rules";
import { weeklyTasks, type WeeklyInput } from "@/lib/seo/weekly";
import { emptyWeek } from "@/lib/google/fiche-edit";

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

describe("à faire cette semaine", () => {
  const base: WeeklyInput = {
    name: "Le Grand Comptoir",
    city: "Lyon",
    description: "Une table de quartier à Lyon.",
    own: ["Italienne", "Restaurant italien"],
    keywords: [],
    hours: { ...emptyWeek(), MONDAY: [{ open: "12:00", close: "15:00" }] },
    googlePostsLast7Days: 1,
    unrepliedReviews: 0,
    mismatchSites: 0,
    publicPage: true,
    missingMain: [],
  };
  const tasks = (searches: string[], extra: Partial<WeeklyInput> = {}) =>
    weeklyTasks({ ...base, ...extra, keywords: searches.map((keyword) => ({ keyword, count: 1240, below: null })) });
  it("jamais le nom d'un autre, « près de moi », « pas cher » ni une autre cuisine", () => {
    expect(
      tasks(["chez marcel lyon", "restaurant près de moi", "restaurant pas cher lyon", "restaurant japonais lyon"]),
    ).toEqual([]);
  });
  it("sa propre cuisine sans réserve, le reste « seulement si vous le proposez »", () => {
    const t = tasks(["restaurant italien lyon", "brunch lyon"]);
    expect(t.map((x) => x.code)).toEqual(["desc:restaurant italien lyon", "desc:brunch lyon"]);
    expect(t[0]!.detail!.replace(/\s/g, " ")).toBe("1 240 recherches en un mois");
    expect(t[1]!.detail).toMatch(/, seulement si vous le proposez$/);
  });
  it("fermé le dimanche : on demande si l'horaire est juste, pas d'écrire « ouvert dimanche »", () => {
    expect(tasks(["restaurant ouvert dimanche lyon"]).map((x) => x.code)).toEqual(["jour:SUNDAY"]);
  });
  it("cuisine inconnue d'ALTAIR : rien n'est écarté à ce titre", () => {
    expect(tasks(["restaurant japonais lyon"], { own: [] })).toHaveLength(1);
  });
  it("actualité sur un thème jamais cité par le restaurant : à condition de le proposer", () => {
    const post = (own: string[]) =>
      tasks(["brunch lyon"], { googlePostsLast7Days: 0, own }).find((x) => x.code === "post");
    expect(post(["Italienne"])!.detail).toMatch(/^Si vous le proposez/);
    expect(post(["Brunch"])!.detail).toBe("Une par semaine garde la fiche active.");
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
