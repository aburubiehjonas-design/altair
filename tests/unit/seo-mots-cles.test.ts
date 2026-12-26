import { describe, expect, it } from "vitest";
import {
  citedInReviews,
  focusKeyword,
  keywordPlan,
  localScore,
  searchesText,
  type KeywordPlanInput,
} from "@/lib/seo/keyword-plan";
import { textCovers } from "@/lib/seo/words";

const base: KeywordPlanInput = {
  name: "Le Lion d'Argent",
  city: "Paris",
  postalCode: "75011",
  cuisines: ["Italienne"],
  googleCategories: ["Restaurant italien", "Restaurant"],
  dishes: ["Tiramisu", "Burger maison", "Fond blanc de volaille"],
  goodReviews: [
    "Super tiramisu et belle terrasse, on reviendra",
    "La terrasse est top, le tiramisu aussi !",
    "Service rapide",
  ],
  history: [
    {
      month: "2026-10",
      keywords: [{ keyword: "restaurant italien paris 11e", count: null, below: 15 }],
    },
    {
      month: "2026-11",
      keywords: [
        { keyword: "restaurant italien paris 11e", count: 40, below: null },
        { keyword: "lion d'argent paris", count: 120, below: null },
        { keyword: "pizzeria oberkampf", count: 22, below: null },
      ],
    },
  ],
  chosen: ["brunch paris 11e"],
  description: "Restaurant italien à Paris 11e, terrasse au calme.",
  recentPosts: ["Notre tiramisu maison vous attend à Paris 11e ! #Paris11e"],
};

describe("plan de mots-clés local (v0.677)", () => {
  const plan = keywordPlan(base);
  const find = (k: string) => plan.keywords.find((x) => x.keyword === k);

  it("propose quartier, cuisine, catégorie Google, plats et thèmes cités dans les avis", () => {
    expect(plan.place).toBe("Paris 11e");
    expect(find("restaurant paris 11e")?.sources).toContain("quartier");
    expect(find("cuisine italienne paris")?.sources).toContain("cuisine");
    expect(find("restaurant italien paris 11e")?.sources).toEqual(expect.arrayContaining(["categorie", "google"]));
    expect(find("tiramisu paris 11e")?.sources).toEqual(["plat"]);
    expect(find("terrasse paris 11e")?.sources).toEqual(["avis"]);
    // Plat jamais cité dans un avis, catégorie « Restaurant » seule : rien d'inventé.
    expect(plan.keywords.some((k) => k.keyword.includes("burger"))).toBe(false);
    expect(plan.keywords.some((k) => k.keyword === "restaurant")).toBe(false);
  });

  it("met les mots-clés choisis en tête et sépare les recherches sur le nom", () => {
    expect(plan.keywords[0]).toMatchObject({ keyword: "brunch paris 11e", chosen: true, status: "travaille" });
    expect(plan.branded.map((b) => b.keyword)).toEqual(["lion d'argent paris"]);
    expect(find("lion d'argent paris")).toBeUndefined();
    expect(find("pizzeria oberkampf")?.sources).toEqual(["google"]);
  });

  it("suit les recherches mois par mois et calcule le statut", () => {
    const it = find("restaurant italien paris 11e")!;
    expect(it.months).toEqual([
      { month: "2026-10", count: null, below: 15 },
      { month: "2026-11", count: 40, below: null },
    ]);
    expect(it.status).toBe("trouve");
    expect(it.inDescription).toBe(true);
    expect(find("tiramisu paris 11e")).toMatchObject({ inPosts: true, status: "travaille" });
    expect(find("déjeuner paris 11e")?.status).toBe("a_travailler");
    expect(plan.months).toEqual(["2026-10", "2026-11"]);
  });

  it("mots-clés comptés dans le score : ceux du restaurant, même quand Google se met à les montrer", () => {
    expect(plan.main).toHaveLength(10);
    expect(plan.main[0]!.keyword).toBe("brunch paris 11e");
    const avec = keywordPlan({
      ...base,
      history: [
        ...base.history,
        {
          month: "2026-12",
          keywords: plan.main.map((m) => ({ keyword: m.keyword, count: 50, below: null })),
        },
      ],
    });
    // Avant : triés par statut, les mots-clés trouvés sortaient des 10 comptés et le score baissait.
    expect(avec.main.map((m) => m.keyword)).toEqual(plan.main.map((m) => m.keyword));
    expect(avec.main.every((m) => m.status === "trouve")).toBe(true);
  });

  it("mois pas encore publié par Google : rien ne change dans le plan", () => {
    expect(keywordPlan({ ...base, history: [...base.history, { month: "2099-01", keywords: [] }] })).toEqual(plan);
  });

  it("sans ville ni données, le plan reste vide (pas de mot-clé inventé)", () => {
    const empty = keywordPlan({
      ...base,
      city: null,
      postalCode: null,
      cuisines: [],
      googleCategories: [],
      goodReviews: [],
      history: [],
      chosen: [],
    });
    expect(empty.keywords).toEqual([]);
  });
});

describe("outils du plan", () => {
  it("compare les mots sans accents, ordre ni pluriel", () => {
    expect(textCovers("Les meilleures pizzas du 11e à Paris", "pizza paris 11e")).toBe(true);
    expect(textCovers("Brasserie à Lyon", "brasserie paris")).toBe(false);
    expect(textCovers(null, "x")).toBe(false);
    expect(textCovers("Des œufs cocotte à Paris", "oeuf paris")).toBe(true);
  });
  it("un plat ou un thème doit être cité dans au moins deux bons avis", () => {
    expect(citedInReviews(["tiramisu", "Tiramisu !", "brunch"], ["Tiramisu", "Tiramisu"])).toEqual({
      themes: [],
      dishes: ["tiramisu"],
    });
  });
  it("affiche la valeur Google exacte ou « moins de N »", () => {
    expect(searchesText({ count: 40, below: null })).toBe("40");
    expect(searchesText({ count: 12500, below: null })!.replace(/\s/g, " ")).toBe("12 500");
    expect(searchesText({ count: null, below: 15 })).toBe("moins de 15");
    expect(searchesText({ count: null, below: null })).toBeNull();
  });
  it("met en avant un mot-clé choisi pas encore trouvé, à tour de rôle", () => {
    expect(focusKeyword(["a b", "c d", "e f"], ["c d"], 0)).toBe("a b");
    expect(focusKeyword(["a b", "c d", "e f"], ["c d"], 1)).toBe("e f");
    expect(focusKeyword(["a b"], ["a b"], 5)).toBe("a b");
    expect(focusKeyword([], [], 3)).toBeNull();
  });
});

describe("score SEO local", () => {
  it("additionne fiche 40, mots-clés 20, activité 20, avis 20, en entiers", () => {
    const s = localScore({
      fiche: { earned: 15, total: 20 },
      keywords: { covered: 5, total: 10 },
      posts28: 2,
      reviews: { recent: 4, replied: 3 },
    });
    expect(s.parts.map((p) => [p.code, p.earned, p.total])).toEqual([
      ["fiche", 30, 40],
      ["mots_cles", 10, 20],
      ["activite", 10, 20],
      ["avis", 15, 20],
    ]);
    expect(s).toMatchObject({ earned: 65, total: 100 });
  });
  it("une partie sans donnée n'est pas comptée (jamais un zéro inventé)", () => {
    const s = localScore({
      fiche: { earned: 0, total: 20 },
      keywords: { covered: 0, total: 0 },
      posts28: 9,
      reviews: { recent: 0, replied: 0 },
    });
    expect(s.parts.map((p) => p.code)).toEqual(["fiche", "activite"]);
    expect(s).toMatchObject({ earned: 20, total: 60 });
  });
});
