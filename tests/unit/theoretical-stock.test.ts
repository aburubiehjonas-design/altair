import { describe, expect, it } from "vitest";
import {
  D,
  consumptionGap,
  coveragePct,
  daysOfCover,
  explodeRecipe,
  theoreticalConsumption,
  toDecimal,
  turnover,
  type ExplodableRecipe,
} from "@/lib/finance";

// Données fictives uniquement.
type L = { itemId?: string; sub?: string; quantity: string; unit: string };
const recipe = (
  id: string,
  portions: string,
  lines: L[],
  yieldQ: string | null = null,
  yieldU: string | null = null,
): ExplodableRecipe => ({
  id,
  portions,
  yieldQuantity: yieldQ,
  yieldUnit: yieldU,
  lines: lines.map((l) => ({
    itemId: l.itemId ?? null,
    subRecipeId: l.sub ?? null,
    quantity: l.quantity,
    unit: l.unit,
  })),
});
const graphOf = (...rs: ExplodableRecipe[]) => new Map(rs.map((r) => [r.id, r]));
const items = new Map([
  ["farine", { unit: "kg" }],
  ["os", { unit: "kg" }],
  ["creme", { unit: "L" }],
  ["oeuf", { unit: "pièce" }],
  ["beurre", { unit: "kg" }],
]);
const ok = (r: ReturnType<typeof explodeRecipe>) => {
  if (!r.ok) throw new Error(r.reason);
  return Object.fromEntries([...r.byItem].map(([k, v]) => [k, v.toString()]));
};

describe("explodeRecipe (FIN-STOCK-004)", () => {
  it("fiche simple avec conversion g → kg : 4 portions d'une fiche de 2 portions à 500 g = 1 kg", () => {
    const g = graphOf(
      recipe("pain", "2", [
        { itemId: "farine", quantity: "500", unit: "g" },
        { itemId: "oeuf", quantity: "3", unit: "pièce" },
      ]),
    );
    expect(ok(explodeRecipe(g, items, "pain", "4"))).toEqual({ farine: "1", oeuf: "6" });
  });

  it("sous-recette en portions : tarte (1 portion) = 1 portion de pâte (4 portions pour 1 kg de farine)", () => {
    const g = graphOf(
      recipe("pate", "4", [{ itemId: "farine", quantity: "1", unit: "kg" }]),
      recipe("tarte", "1", [{ sub: "pate", quantity: "1", unit: "portion" }]),
    );
    expect(ok(explodeRecipe(g, items, "tarte", "1"))).toEqual({ farine: "0.25" });
  });

  it("sous-recette au rendement : fond brun 2 L (3 kg d'os) utilisé à 25 cl", () => {
    const g = graphOf(
      recipe("fond", "1", [{ itemId: "os", quantity: "3", unit: "kg" }], "2", "L"),
      recipe("sauce", "4", [{ sub: "fond", quantity: "25", unit: "cl" }]),
    );
    // 4 portions = 1 fiche ; 0,25 L ÷ 2 L = 0,125 fond ; × 3 kg = 0,375 kg
    expect(ok(explodeRecipe(g, items, "sauce", "4"))).toEqual({ os: "0.375" });
  });

  it("trois niveaux d'imbrication, quantités additionnées", () => {
    const g = graphOf(
      recipe("c", "2", [{ itemId: "creme", quantity: "1", unit: "L" }]),
      recipe("b", "1", [
        { sub: "c", quantity: "1", unit: "portion" },
        { itemId: "creme", quantity: "10", unit: "cl" },
      ]),
      recipe("a", "1", [{ sub: "b", quantity: "2", unit: "portion" }]),
    );
    // a = 2 b ; b = 0,5 c (0,5 L) + 0,1 L → a = 1,2 L
    expect(ok(explodeRecipe(g, items, "a", "1"))).toEqual({ creme: "1.2" });
  });

  it("boucle et plus de 5 niveaux : non calculable ; 5 niveaux : calculable", () => {
    const loop = graphOf(
      recipe("x", "1", [{ sub: "y", quantity: "1", unit: "portion" }]),
      recipe("y", "1", [{ sub: "x", quantity: "1", unit: "portion" }]),
    );
    expect(explodeRecipe(loop, items, "x", "1")).toEqual({ ok: false, reason: "cycle" });
    const chain = (n: number) =>
      graphOf(
        ...Array.from({ length: n }, (_, i) =>
          recipe(
            `r${i}`,
            "1",
            i === n - 1
              ? [{ itemId: "beurre", quantity: "1", unit: "kg" }]
              : [{ sub: `r${i + 1}`, quantity: "1", unit: "portion" }],
          ),
        ),
      );
    expect(ok(explodeRecipe(chain(5), items, "r0", "1"))).toEqual({ beurre: "1" });
    expect(explodeRecipe(chain(6), items, "r0", "1")).toEqual({ ok: false, reason: "too_deep" });
  });

  it("unité devenue incompatible et fiche introuvable : non calculable", () => {
    expect(
      explodeRecipe(graphOf(recipe("z", "1", [{ itemId: "farine", quantity: "1", unit: "L" }])), items, "z", "1"),
    ).toEqual({ ok: false, reason: "unit" });
    expect(
      explodeRecipe(graphOf(recipe("z", "1", [{ sub: "absente", quantity: "1", unit: "portion" }])), items, "z", "1"),
    ).toEqual({ ok: false, reason: "unknown" });
    expect(explodeRecipe(graphOf(), items, "z", "1")).toEqual({ ok: false, reason: "unknown" });
    // Sous-recette utilisée au poids alors qu'elle n'a plus de rendement.
    const g = graphOf(
      recipe("f", "1", [{ itemId: "os", quantity: "1", unit: "kg" }]),
      recipe("s", "1", [{ sub: "f", quantity: "1", unit: "L" }]),
    );
    expect(explodeRecipe(g, items, "s", "1")).toEqual({ ok: false, reason: "unit" });
  });

  it("quantités exactes, sans flottant : 3 × 100 g = 0,3 kg exactement ; un flottant est refusé", () => {
    const g = graphOf(recipe("p", "1", [{ itemId: "farine", quantity: "100", unit: "g" }]));
    expect(ok(explodeRecipe(g, items, "p", "3")).farine).toBe("0.3");
    expect(() => toDecimal(0.1)).toThrow(/flottants/);
    expect(() => explodeRecipe(g, items, "p", 0.5 as unknown as string)).toThrow(/flottants/);
  });
});

describe("theoreticalConsumption (FIN-STOCK-004)", () => {
  const g = graphOf(
    recipe("burger", "1", [
      { itemId: "beurre", quantity: "20", unit: "g" },
      { itemId: "farine", quantity: "150", unit: "g" },
    ]),
  );
  const mappings = new Map([
    ["burger", { recipeId: "burger", portionsPerSale: "1" }],
    ["demi burger", { recipeId: "burger", portionsPerSale: "0.5" }],
    ["supplement", { recipeId: null, portionsPerSale: null }],
  ]);

  it("portions par vente 0,5, retour négatif, produit hors stock, produit sans correspondance", () => {
    const r = theoreticalConsumption({
      sold: [
        { label: "Burger", quantity: "10.000", amountHt: "100.00" },
        { label: "BURGER ", quantity: "-1.000", amountHt: "-10.00" },
        { label: "Demi-burger", quantity: "4.000", amountHt: "24.00" },
        { label: "Supplément", quantity: "3.000", amountHt: "3.00" },
        { label: "Café", quantity: "5.000", amountHt: "8.00" },
      ],
      totalHt: "125.00",
      lineCount: 6,
      mappings,
      graph: g,
      items,
    });
    // (10 − 1) + 4 × 0,5 = 11 portions → 220 g de beurre, 1,65 kg de farine
    expect(Object.fromEntries([...r.byItem!].map(([k, v]) => [k, v.toString()]))).toEqual({
      beurre: "0.22",
      farine: "1.65",
    });
    expect(r.unmapped.map((u) => [u.label, u.quantity.toString(), u.amountHt.toFixed()])).toEqual([
      ["Café", "5", "8.00"],
    ]);
    expect(r.ignored.map((u) => u.label)).toEqual(["Supplément"]);
    expect([...r.coveredItems].sort()).toEqual(["beurre", "farine"]);
    // Couvert : 90 + 24 + 3 = 117 sur 125 → 93,6 % → moyenne
    expect(r.coverage.coveredHt.toFixed()).toBe("117.00");
    expect(coveragePct(r.coverage)).toBe("93.6");
    expect(r.coverage.reliability).toBe("medium");
  });

  it("couverture : aucune ligne → null (jamais 0) ; 100 % élevée ; 85 % moyenne ; 50 % faible", () => {
    const base = { mappings, graph: g, items };
    const none = theoreticalConsumption({ ...base, sold: [], totalHt: "0", lineCount: 0 });
    expect(none.byItem).toBeNull();
    expect(none.coverage).toMatchObject({ ratio: null, reliability: "none" });
    expect(coveragePct(none.coverage)).toBeNull();
    const sold = [{ label: "Burger", quantity: "1", amountHt: "85.00" }];
    expect(theoreticalConsumption({ ...base, sold, totalHt: "85.00", lineCount: 1 }).coverage.reliability).toBe("high");
    expect(theoreticalConsumption({ ...base, sold, totalHt: "100.00", lineCount: 2 }).coverage.reliability).toBe(
      "medium",
    );
    expect(theoreticalConsumption({ ...base, sold, totalHt: "170.00", lineCount: 2 }).coverage.reliability).toBe("low");
  });

  it("fiche non calculable : produit non couvert, avec motif", () => {
    const loop = graphOf(recipe("x", "1", [{ sub: "x", quantity: "1", unit: "portion" }]));
    const r = theoreticalConsumption({
      sold: [{ label: "Plat X", quantity: "2", amountHt: "20" }],
      totalHt: "20",
      lineCount: 1,
      mappings: new Map([["plat x", { recipeId: "x", portionsPerSale: "1" }]]),
      graph: loop,
      items,
    });
    expect(r.failed).toEqual([{ key: "plat x", label: "Plat X", reason: "cycle" }]);
    expect(r.coverage.coveredHt.toFixed()).toBe("0.00");
    expect(r.byItem!.size).toBe(0);
  });
});

describe("Écart, jours de couverture et rotation (FIN-STOCK-006 et 007)", () => {
  it("écart inexpliqué = réel − pertes − théorique, valorisé au centime", () => {
    const g = consumptionGap({
      opening: "10",
      purchased: "5",
      closing: "4",
      lost: "1",
      theoretical: "8",
      unitCost: "2.345",
    });
    expect(g.actual.toString()).toBe("11");
    expect(g.unexplained!.toString()).toBe("2");
    expect(g.values.unexplained!.toFixed()).toBe("4.69");
    expect(g.values.actual!.toFixed()).toBe("25.80"); // 25,795 → 25,80
    const unknown = consumptionGap({
      opening: "1",
      purchased: "0",
      closing: "0",
      lost: "0",
      theoretical: null,
      unitCost: null,
    });
    expect(unknown.unexplained).toBeNull();
    expect(unknown.values.actual).toBeNull();
  });

  it("jours de couverture : arrondi à 0,1, dormant, manquant, stock nul", () => {
    expect(daysOfCover("10", "3", 7).days!.toString()).toBe("23.3");
    expect(daysOfCover("4.67", "1", 5).days!.toString()).toBe("23.4"); // 23,35 → 23,4
    expect(daysOfCover("5", "0", 28)).toMatchObject({ days: null, state: "dormant" });
    expect(daysOfCover(null, "1", 28)).toMatchObject({ days: null, state: "missing" });
    expect(daysOfCover("2", null, 28).state).toBe("missing");
    expect(daysOfCover("-1", "2", 28)).toMatchObject({ state: "ok" });
    expect(daysOfCover("-1", "2", 28).days!.eq(0)).toBe(true);
    expect(daysOfCover("28", "28", 28).daily!.eq(new D(1))).toBe(true);
  });

  it("rotation = consommation ÷ stock moyen ; jours de stock = jours ÷ rotation", () => {
    expect(turnover("30", "10", "20", 30)).toEqual({ rotation: new D(2), daysOfStock: new D(15) });
    expect(turnover("10", "0", "0", 30)).toEqual({ rotation: null, daysOfStock: null });
    expect(turnover("0", "5", "5", 30)).toEqual({ rotation: null, daysOfStock: null });
    expect(turnover("10", "3", "3", 31).daysOfStock!.toString()).toBe("9.3");
  });
});
