import { describe, expect, it } from "vitest";
import { keywordPlan, type KeywordPlanInput } from "@/lib/seo/keyword-plan";
import { cuisineKeywords, restaurantWord, suggestKeywords } from "@/lib/seo/rules";
import { presenceReport, type PresenceInput } from "@/lib/seo/presence";

const base: KeywordPlanInput = {
  name: "Le Grand Comptoir",
  city: "Lyon",
  postalCode: "69002",
  cuisines: ["Italienne"],
  googleCategories: ["Restaurant italien"],
  dishes: ["Osso buco"],
  goodReviews: [],
  history: [],
  chosen: [],
  description: null,
  recentPosts: [],
};
const plan = (searches: string[], extra: Partial<KeywordPlanInput> = {}) =>
  keywordPlan({
    ...base,
    history: [{ month: "2026-11", keywords: searches.map((keyword) => ({ keyword, count: 30, below: null })) }],
    ...extra,
  });
const caution = (search: string, extra: Partial<KeywordPlanInput> = {}) =>
  plan([search], extra).keywords.find((k) => k.keyword === search)?.caution;

describe("mots-clés : le nom d'un autre restaurant n'est pas proposé comme les autres", () => {
  it("signale les recherches qui contiennent un nom inconnu", () => {
    for (const s of ["chez marcel lyon", "trattoria bellini", "le petit gaston lyon 2"])
      expect(caution(s), s).toBe("nom");
  });
  it("laisse les recherches ordinaires, la ville et les mots du restaurant", () => {
    for (const s of [
      "restaurant lyon",
      "brunch dimanche lyon",
      "restaurants ouverts le lundi lyon",
      "restaurant terrasse lyon 2e",
      "restaurant 69002",
      "osso buco lyon",
      "menu du jour lyon",
      "petit-déjeuner lyon",
      "restaurant pas cher lyon",
      "meilleures pizzas lyon",
    ])
      expect(caution(s), s).toBeNull();
  });
  it("« près de moi » : inutile à écrire", () => {
    expect(caution("restaurant près de moi")).toBe("proche");
    expect(caution("restaurant à proximité")).toBe("proche");
  });
  it("choisi par le restaurant : plus d'avertissement ; jamais compté dans le score sinon", () => {
    expect(caution("chez marcel lyon", { chosen: ["chez marcel lyon"] })).toBeNull();
    const p = plan(["chez marcel lyon"], { city: null, postalCode: null, cuisines: [], googleCategories: [] });
    expect(p.keywords.map((k) => k.keyword)).toContain("chez marcel lyon");
    expect(p.main).toEqual([]);
  });
});

describe("cuisine au féminin, restaurant au masculin", () => {
  it.each([
    ["Italienne", "italien"],
    ["française", "français"],
    ["Marocaine", "marocain"],
    ["chinoise", "chinois"],
    ["Grecque", "grec"],
    ["traditionnelle", "traditionnel"],
    ["Restaurant italien", "italien"],
    ["pizza", "pizza"],
    ["viande à la braise", "viande à la braise"],
    ["végétarienne", "végétarien"],
  ])("%s", (a, b) => expect(restaurantWord(a)).toBe(b));
  it("mots-clés proposés en bon français", () => {
    expect(suggestKeywords("Lyon", ["italienne", "pizza"])).toEqual(
      expect.arrayContaining([
        "restaurant italien Lyon",
        "cuisine italienne Lyon",
        "restaurant pizza Lyon",
        "pizza Lyon",
      ]),
    );
    expect(cuisineKeywords("cuisine italienne")?.dish).toBe("cuisine italienne");
    expect(cuisineKeywords("Restaurant")).toBeNull();
  });
});

describe("présence : téléphone lisible", () => {
  it("même écriture des deux côtés", () => {
    const issue = presenceReport({
      reference: { name: null, address: null, phone: "+33198765432", website: null, hours: null },
      establishmentId: "e",
      google: { linked: false, error: null, fields: null, description: null, categories: 0 },
      facebook: { linked: true, error: null, page: { about: "x", phone: "0123456789", website: null, hours: {} } },
      sites: [],
    }).issues.find((x) => x.code === "facebook.phone")!;
    expect(issue.advice).toBe("Facebook affiche « 01 23 45 67 89 » au lieu de « 01 98 76 54 32 ».");
  });
});

describe("présence : quoi faire d'un site à revérifier", () => {
  const input = (checked: boolean): PresenceInput => ({
    reference: { name: "X", address: null, phone: null, website: null, hours: null },
    establishmentId: "e",
    google: { linked: false, error: null, fields: null, description: null, categories: 0 },
    facebook: { linked: false, error: null, page: null },
    sites: [{ code: "bing", label: "Bing", check: "a_verifier", url: "https://bing.com/x", checked }],
  });
  it("jamais vérifié n'est pas « changé depuis la dernière vérification », et le bouton à toucher est nommé", () => {
    const never = presenceReport(input(false)).issues[0]!.advice;
    expect(never).toContain("jamais été vérifiées");
    expect(presenceReport(input(false)).issues[0]!.label).toBe("Bing à vérifier");
    expect(never).toContain("« Inscrit et à jour »");
    expect(presenceReport(input(true)).issues[0]!.advice).toContain("ont changé depuis la dernière vérification");
  });
});
