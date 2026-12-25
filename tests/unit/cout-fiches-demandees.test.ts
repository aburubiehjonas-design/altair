import { describe, expect, it } from "vitest";
import { PORTION_UNIT, costRecipeGraph, type GraphItem, type GraphRecipe } from "@/lib/finance/recipe-graph";

/** Audit 360°, chantier 10, tour 34 : chiffrer seulement les fiches demandées donne le même coût que chiffrer toute la carte. */
const fiche = (id: string, ...lignes: string[]) =>
  ({
    id,
    portions: "4",
    yieldQuantity: null,
    yieldUnit: null,
    sellingPriceTtc: "15.00",
    vatRate: "0.10",
    lines: lignes.map((l) => ({
      itemId: l.startsWith("p") ? l : null,
      subRecipeId: l.startsWith("p") ? null : l,
      quantity: "2",
      unit: l.startsWith("p") ? "kg" : PORTION_UNIT,
      wastePct: "0",
    })),
  }) as unknown as GraphRecipe;
const produits = new Map(
  ["p1", "p2"].map((id, i) => [id, { unit: "kg", content: null, price: `${i + 3}.10` } as unknown as GraphItem]),
);

describe("coût des seules fiches demandées", () => {
  // plat → sauce → fond ; boucle a ↔ b, vue depuis « c » ; « seul » n'est demandé par personne.
  const carte = [
    fiche("plat", "p1", "sauce"),
    fiche("sauce", "p2", "fond"),
    fiche("fond", "p1"),
    fiche("a", "p1", "b"),
    fiche("b", "a"),
    fiche("c", "p2", "b"),
    fiche("seul", "p1"),
  ];
  const tout = costRecipeGraph(carte, produits);

  it.each(carte.map((r) => r.id))("%s : même résultat que la carte entière", (id) => {
    expect(costRecipeGraph(carte, produits, [id]).get(id)).toEqual(tout.get(id));
  });
  it("préparations comprises, les autres fiches ne sont pas calculées", () => {
    expect([...costRecipeGraph(carte, produits, ["plat"]).keys()].sort()).toEqual(["fond", "plat", "sauce"]);
    expect(tout.get("plat")!.totalCost).not.toBeNull();
    expect(tout.get("c")).toMatchObject({ cycle: true, totalCost: null });
  });
  it("une fiche demandée mais supprimée est ignorée", () => {
    expect(costRecipeGraph(carte, produits, ["disparue"]).size).toBe(0);
  });
});
