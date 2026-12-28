import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance/money";
import {
  costRecipeGraph,
  costShares,
  createsCycle,
  grossQuantity,
  recipeDepth,
  recipesAround,
  subRecipeUnits,
  suggestedPrice,
  type GraphLine,
  type GraphRecipe,
} from "@/lib/finance/recipe-graph";

/** Coût des fiches et de leurs préparations : attendus calculés à la main (audit 360°, chantier 12, tour 160). */
const buy = (itemId: string, quantity: string, unit = "kg", wastePct: string | null = null): GraphLine => ({
  itemId,
  subRecipeId: null,
  quantity,
  unit,
  wastePct,
});
const use = (subRecipeId: string, quantity = "1", unit = "portion", wastePct: string | null = null): GraphLine => ({
  itemId: null,
  subRecipeId,
  quantity,
  unit,
  wastePct,
});
const recipe = (id: string, lines: GraphLine[], o: Partial<GraphRecipe> = {}): GraphRecipe => ({
  id,
  portions: "1",
  yieldQuantity: null,
  yieldUnit: null,
  sellingPriceTtc: null,
  vatRate: "0.1",
  lines,
  ...o,
});
const items = new Map([
  ["beurre", { unit: "kg", price: "10" }],
  ["sel", { unit: "kg", price: "1" }],
  ["truffe", { unit: "kg", price: null }],
]);
/** Fond : 2 kg de beurre, soit 20 € pour 4 portions ou 5 L. */
const base = recipe("fond", [buy("beurre", "2")], { portions: "4", yieldQuantity: "5", yieldUnit: "L" });
const total = (recipes: GraphRecipe[], id: string) =>
  costRecipeGraph(recipes, items).get(id)?.totalCost?.toFixed() ?? null;

it("quantité brute : nette ÷ (1 − perte), refusée hors de 0 à 100", () => {
  expect([
    grossQuantity("90", "10"),
    grossQuantity("1", "50"),
    grossQuantity("1", "0"),
    grossQuantity("1", null),
  ]).toEqual(["100", "2", "1", "1"]);
  expect(grossQuantity("1", "99.5")).toBe("200");
  expect(() => grossQuantity("1", "100")).toThrow("Perte");
  expect(() => grossQuantity("1", "-1")).toThrow("Perte");
});

describe("coût avec préparations", () => {
  it("à la portion, au litre, avec perte", () => {
    expect(total([base, recipe("plat", [use("fond")])], "plat")).toBe("5.00");
    expect(total([base, recipe("plat", [use("fond", "250", "cl")])], "plat")).toBe("10.00");
    expect(total([base, recipe("plat", [use("fond", "1", "portion", "50")])], "plat")).toBe("10.00");
    expect(total([recipe("plat", [buy("beurre", "0.9", "kg", "10")])], "plat")).toBe("10.00");
    const plat = costRecipeGraph([base, recipe("plat", [use("fond"), buy("sel", "1")], { portions: "2" })], items).get(
      "plat",
    )!;
    expect([plat.totalCost!.toFixed(), plat.costPerPortion!.toFixed()]).toEqual(["6.00", "3.00"]);
  });
  it("prix, rendement, produit ou préparation inconnus : pas de coût, et ce n'est pas une boucle", () => {
    const dry = { ...base, yieldQuantity: null };
    const noUnit = { ...base, yieldUnit: null };
    expect(total([recipe("plat", [buy("truffe", "1")])], "plat")).toBeNull();
    expect(total([recipe("plat", [buy("inconnu", "1")])], "plat")).toBeNull();
    expect(total([dry, recipe("plat", [use("fond", "1", "L")])], "plat")).toBeNull();
    expect(total([noUnit, recipe("plat", [use("fond", "1", "L")])], "plat")).toBeNull();
    expect(costRecipeGraph([recipe("plat", [use("absente")])], items).get("plat")).toMatchObject({
      totalCost: null,
      cycle: false,
      tooDeep: false,
    });
    expect([subRecipeUnits(dry), subRecipeUnits(noUnit)]).toEqual([["portion"], ["portion"]]);
    expect(subRecipeUnits(base)).toContain("cl");
  });
  it("boucle directe ou par une autre fiche : signalée sur chacune", () => {
    const loop = [recipe("a", [use("b"), buy("sel", "1")]), recipe("b", [use("a")]), recipe("c", [use("c")])];
    const costs = costRecipeGraph([...loop, recipe("d", [use("a")]), recipe("e", [buy("sel", "1")])], items);
    expect(["a", "b", "c", "d", "e"].map((id) => costs.get(id)!.cycle)).toEqual([true, true, true, true, false]);
    expect(costs.get("d")!.costPerPortion).toBeNull();
    expect(costs.get("e")!.totalCost!.toFixed()).toBe("1.00");
  });
  it("cinq niveaux passent, le sixième non, et les préparations gardent leur coût", () => {
    const chain = [recipe("n1", [buy("sel", "1")])];
    for (let i = 2; i <= 6; i++) chain.push(recipe(`n${i}`, [use(`n${i - 1}`)]));
    const costs = costRecipeGraph([...chain].reverse(), items);
    expect(chain.map((r) => costs.get(r.id)!.tooDeep)).toEqual([false, false, false, false, false, true]);
    expect([costs.get("n1"), costs.get("n5"), costs.get("n6")].map((c) => c!.totalCost?.toFixed() ?? null)).toEqual([
      "1.00",
      "1.00",
      null,
    ]);
    expect(chain.map((r) => recipeDepth(chain, r.id))).toEqual([1, 2, 3, 4, 5, 6]);
    expect([recipeDepth(chain, "absente"), recipeDepth([recipe("c", [use("c")])], "c")]).toEqual([0, Infinity]);
  });
  it("seulement les fiches demandées et leurs préparations", () => {
    const all = [base, recipe("plat", [use("fond")]), recipe("autre", [buy("sel", "1")])];
    expect([...costRecipeGraph(all, items, ["plat"]).keys()].sort()).toEqual(["fond", "plat"]);
  });
});

it("fiches touchées par un produit, avec ce qu'il faut pour les calculer", () => {
  const all = [
    recipe("autre", [buy("truffe", "1")]),
    base,
    recipe("sauce", [buy("sel", "1")]),
    recipe("plat", [use("fond"), use("sauce")]),
    recipe("menu", [use("plat")]),
  ];
  const around = recipesAround(all);
  expect(around("beurre").map((r) => r.id)).toEqual(["fond", "sauce", "plat", "menu"]);
  expect(around("truffe").map((r) => r.id)).toEqual(["autre"]);
  expect(around("inconnu")).toEqual([]);
});

it("une préparation qui utilise déjà la fiche créerait une boucle", () => {
  const all = [
    base,
    recipe("plat", [use("fond"), buy("sel", "1")]),
    recipe("menu", [use("plat")]),
    recipe("c", [use("c")]),
  ];
  expect([
    createsCycle(all, "fond", "menu"),
    createsCycle(all, "fond", "fond"),
    createsCycle(all, "menu", "fond"),
    createsCycle(all, "plat", "c"),
  ]).toEqual([true, true, false, false]);
});

it("prix conseillé : marge de 70 %, TVA de 10 %, arrondi aux 10 centimes du dessus", () => {
  const price = (cost: string, margin: string) => {
    const p = suggestedPrice(Money.of(cost), margin, "0.1");
    return p && [p.ht.round().toFixed(), p.ttc.round().toFixed(), p.ttcRounded.toFixed()];
  };
  expect(price("3", "70")).toEqual(["10.00", "11.00", "11.00"]);
  expect(price("3.01", "70")).toEqual(["10.03", "11.04", "11.10"]);
  expect(price("3", "0")).toEqual(["3.00", "3.30", "3.30"]);
  expect([price("3", "100"), price("3", "-1")]).toEqual([null, null]);
});

it("part de chaque ligne dans le coût", () => {
  const shares = (...c: (string | null)[]) =>
    costShares(c.map((v) => (v === null ? null : Money.of(v)))).map((s) => s?.toFixed());
  expect(shares("1", "2")).toEqual(["33.3", "66.7"]);
  expect(shares("1", null)).toEqual([undefined, undefined]);
  expect(shares("0", "0")).toEqual([undefined, undefined]);
});
