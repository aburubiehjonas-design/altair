import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { extractRecipes } from "@/lib/imports/recipe-file";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";

const read = (head: string[], ...rows: string[][]) => extractRecipes([head, ...rows]).recipes[0]!;

describe("C03-374 : une colonne « par portion » n'est pas un nombre de portions", () => {
  it("prix et coût par portion", () => {
    const r = read(
      ["Plat", "Coût portion", "Prix de vente par portion", "Ingrédient", "Quantité", "Unité"],
      ["Tartare", "3,20", "18,50", "Bœuf", "180", "g"],
    );
    expect(r.portions).toBeNull();
    expect(r.sellingPriceTtc).toBe("18.50");
    expect(r.lines[0]).toMatchObject({ quantity: "180", unit: "g", problem: null });
  });
  it("quantité par portion, ramenée à la fiche", () => {
    const head = ["Plat", "Nb de portions", "Ingrédient", "Quantité par portion", "Unité"];
    const r = read(head, ["Purée", "10", "Pomme de terre", "0,2", "kg"], ["", "", "Beurre", "15", "g"]);
    expect(r.portions).toBe("10");
    expect(r.lines.map((l) => l.quantity)).toEqual(["2", "150"]);
    expect(read(head, ["Purée", "", "Beurre", "15", "g"]).lines[0]!.quantity).toBe("15");
  });
  it("quantité pour 10 personnes", () => {
    const r = read(["Recette", "Ingrédient", "Quantité pour 10 personnes", "Unité"], ["Purée", "Beurre", "150", "g"]);
    expect([r.portions, r.lines[0]!.quantity]).toEqual(["10", "150"]);
  });
  it("les titres habituels restent lus", () => {
    for (const h of ["Portions", "Nombre de couverts", "Nb portions", "Parts", "Nombre de personnes"])
      expect(read(["Fiche", h, "Ingrédient", "Quantité", "Unité"], ["A", "4", "B", "1", "kg"]).portions).toBe("4");
  });
});

it("C03-375 : les cuillères se lisent en millilitres", () => {
  const line = (q: string, u: string) => {
    const l = read(["Fiche", "Ingrédient", "Quantité", "Unité"], ["Sauce", "Huile", q, u]).lines[0]!;
    return `${l.quantity} ${l.unit} ${l.problem}`;
  };
  for (const u of ["c. à soupe", "càs", "cs", "cuillères à soupe", "cuillère à s."])
    expect(line("2", u)).toBe("30 ml null");
  for (const u of ["c. à café", "cc", "cuillère à café"]) expect(line("2", u)).toBe("10 ml null");
  expect(line("2 c. à soupe", "")).toBe("30 ml null");
  expect(line("3", "cl")).toBe("3 cl null");
  expect(line("1", "caisse")).toContain("inconnue");
  expect(kitchenQty(new D(1500), "ml")).toBe("1,5 L");
});
