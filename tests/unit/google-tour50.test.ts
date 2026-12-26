import { describe, expect, it } from "vitest";
import { citedInReviews, keywordPlan, searchesText, type KeywordPlanInput } from "@/lib/seo/keyword-plan";
import { restaurantSlug } from "@/lib/seo/public-page";
import { auditChecks, type SeoInput } from "@/lib/seo/rules";

/** Tour 50 : mots-clés, page publique et contrôle de la fiche. Restaurant et avis inventés pour ce test. */
const plan = (over: Partial<KeywordPlanInput>) =>
  keywordPlan({
    name: "Le Lion d'Argent",
    city: "Paris",
    postalCode: "75011",
    cuisines: ["Italienne"],
    googleCategories: [],
    dishes: [],
    goodReviews: [],
    history: [],
    chosen: [],
    description: null,
    recentPosts: [],
    ...over,
  });

describe("mots-clés proposés d'après les avis", () => {
  it.each([
    "Très bon, dommage qu'il n'y ait pas de terrasse",
    "Il manque une terrasse",
    "Aucune terrasse mais on y mange bien",
  ])("un thème absent du restaurant n'est pas proposé : %s", (t) => {
    expect(citedInReviews([t, t], []).themes).toEqual([]);
  });
  it("lit l'expression entière, pas ses mots séparés", () => {
    const apart = "Petit bistrot charmant, déjeuner parfait";
    expect(citedInReviews([apart, apart], []).themes).toEqual([]);
    const said = "Le petit-déjeuner est copieux";
    expect(citedInReviews([said, "Petits déjeuners au top"], []).themes).toEqual(["petit déjeuner"]);
  });
  it("garde les thèmes cités en bien, pluriel et « sans gluten » compris", () => {
    const t = "Belles terrasses, et des plats sans gluten";
    expect(citedInReviews([t, t], []).themes).toEqual(["terrasse", "sans gluten"]);
  });
});

describe("suivi des recherches Google", () => {
  const month = (keyword: string) => [{ month: "2026-11", keywords: [{ keyword, count: 1200, below: null }] }];
  const find = (p: ReturnType<typeof plan>, k: string) => p.keywords.find((x) => x.keyword === k)!;

  it("une recherche sur le nom du restaurant ne prouve pas que Google le montre sur « restaurant paris »", () => {
    const p = plan({ history: month("lion d'argent restaurant paris 11e") });
    expect(find(p, "restaurant paris 11e")).toMatchObject({ status: "a_travailler", matchedSearch: null });
    expect(p.branded).toHaveLength(1);
  });
  it("une vraie recherche plus longue compte toujours, et un mot-clé choisi avec le nom aussi", () => {
    expect(find(plan({ history: month("bon restaurant paris 11e") }), "restaurant paris 11e").status).toBe("trouve");
    const own = plan({ chosen: ["lion d'argent"], history: month("lion d'argent restaurant") });
    expect(find(own, "lion d'argent").status).toBe("trouve");
  });
  it("un mot-clé choisi de trois lettres reste visible, donc retirable", () => {
    expect(plan({ chosen: ["bar"] }).keywords[0]).toMatchObject({ keyword: "bar", chosen: true });
  });
  it("écrit les milliers à la française", () => {
    expect(searchesText({ count: 1200, below: null })).toBe("1\u202f200");
  });
});

it("l'adresse de la page publique garde « œ »", () => {
  expect(restaurantSlug("Au Bœuf d'Or", "Lyon")).toBe("au-boeuf-d-or-lyon");
});

it("« Restaurant italien à Lyon » cite bien la cuisine « Italienne »", () => {
  const input = {
    name: "Le Lion d'Argent",
    addressLine: null,
    postalCode: null,
    city: "Lyon",
    phone: null,
    website: null,
    cuisines: ["Italienne"],
    priceRange: null,
    email: null,
    menuUrl: null,
    links: {},
    keywords: [],
    hours: [],
    bookingUrl: null,
  };
  const cited = (description: string) =>
    auditChecks({
      input: { ...input, description } satisfies SeoInput,
      listings: [],
      reviewUrl: null,
      recentReviews: 0,
      repliedRecentReviews: 0,
    }).find((c) => c.code === "local_words")!.ok;
  expect(cited("Restaurant italien à Lyon.")).toBe(true);
  expect(cited("Restaurant japonais à Lyon.")).toBe(false);
});
