import { describe, expect, it } from "vitest";
import { MENU_QUADRANTS, Money, POPULARITY_FACTOR, classifyMenu } from "@/lib/finance";

// Données fictives uniquement.
const p = (key: string, group: string, quantity: string, revenueHt: string, cost: string | null) => ({
  key,
  label: key,
  group,
  quantity,
  revenueHt,
  unitCost: cost === null ? null : Money.of(cost),
});

describe("classifyMenu (FIN-MENU-001)", () => {
  it("exemple à quatre quadrants, seuils calculés à la main", () => {
    const { groups } = classifyMenu([
      p("A", "plat", "40", "800", "6"), // prix 20, marge 14, M 560
      p("B", "plat", "30", "450", "9"), // prix 15, marge 6, M 180
      p("C", "plat", "10", "250", "7"), // prix 25, marge 18, M 180
      p("D", "plat", "5", "60", "8"), // prix 12, marge 4, M 20
    ]);
    const g = groups[0]!;
    expect(g.n).toBe(4);
    expect(g.popularityThreshold!.toString()).toBe("0.175"); // 0,70 ÷ 4
    expect(g.marginThreshold!.amount.toDecimalPlaces(4).toString()).toBe("11.0588"); // 940 ÷ 85
    expect(Object.fromEntries(g.items.map((i) => [i.key, i.quadrant]))).toEqual({
      A: "star",
      B: "plowhorse",
      C: "puzzle",
      D: "dog",
    });
    const a = g.items.find((i) => i.key === "A")!;
    expect(a.unitPrice.toFixed()).toBe("20.00");
    expect(a.unitMargin!.toFixed()).toBe("14.00");
    expect(a.totalMargin!.toFixed()).toBe("560.00");
    expect(POPULARITY_FACTOR.toString()).toBe("0.7");
    expect(MENU_QUADRANTS.map((q) => q.label)).toEqual(["Étoile", "Cheval de labour", "Énigme", "Poids mort"]);
  });

  it("égalité avec les seuils = haute", () => {
    // P = 0,35 ; part de X = 7 ÷ 20 = 0,35 ; marges égales = moyenne
    const { groups } = classifyMenu([p("X", "dessert", "7", "70", "5"), p("Y", "dessert", "13", "130", "5")]);
    expect(groups[0]!.items.map((i) => [i.key, i.quadrant])).toEqual([
      ["Y", "star"],
      ["X", "star"],
    ]);
  });

  it("coût inconnu exclu des seuils ; groupe à un seul produit non classable ; quantité ≤ 0 exclue", () => {
    const r = classifyMenu([
      p("A", "plat", "10", "100", "4"),
      p("B", "plat", "10", "100", "6"),
      p("Sans coût", "plat", "50", "500", null),
      p("Seul", "entree", "8", "64", "2"),
      p("Retourné", "entree", "0", "0", "2"),
      p("Négatif", "plat", "-2", "-20", "3"),
    ]);
    const plat = r.groups.find((g) => g.group === "plat")!;
    expect(plat.n).toBe(2);
    expect(plat.popularityThreshold!.toString()).toBe("0.35");
    const noCost = plat.items.find((i) => i.key === "Sans coût")!;
    expect(noCost).toMatchObject({ quadrant: null, share: null, reason: "non classé : coût incomplet" });
    expect(plat.marginThreshold!.toFixed()).toBe("5.00");
    const entree = r.groups.find((g) => g.group === "entree")!;
    expect(entree).toMatchObject({ n: 1, popularityThreshold: null, marginThreshold: null });
    expect(entree.items[0]).toMatchObject({ quadrant: null, reason: expect.stringMatching(/moins de 2/) });
    expect(r.excluded.map((e) => e.key).sort()).toEqual(["Négatif", "Retourné"]);
  });
});
