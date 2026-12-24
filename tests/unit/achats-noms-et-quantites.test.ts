import { describe, expect, it } from "vitest";
import { contentFromName, costRecipeGraph, type GraphRecipe } from "@/lib/finance";
import { matchDocument } from "@/lib/finance/document-match";
import { costCenterForFamily } from "@/lib/purchasing/cost-centers";
import { resolveFamily } from "@/lib/purchasing/families";
import { namePackSize, packCountFromName } from "@/lib/purchasing/pack-count";
import { searchRank } from "@/lib/purchasing/product-search";
import { productionList } from "@/lib/recipes/production";
import { photoMatchesSearch } from "@/lib/services/purchasing/product-photo-lot-rules";

// Audit 360° Achats, tour 11 : quantités et noms de produits. Données fictives.
describe("colis lu dans le nom (C03-116)", () => {
  it.each([
    "Couteau inox 18 cm",
    "Bac inox 12",
    "Serviette 40x40 blanche",
    "Film étirable 45x300 m",
    "Boîte pizza 33x33",
    "Sac 30x40x10",
    "Jambon de 18 mois",
    "Whisky de 12 ans",
    "Marmite de 50 cm",
    "Jus de 3 agrumes",
    "Frites 10x10 2,5 kg",
  ])("« %s » se commande à l'unité", (name) => {
    expect(packCountFromName(name)).toBeNull();
    expect(namePackSize({ name, unit: "pièce", packSize: null })).toBeNull();
  });
  it.each([
    ["Serviette 40x40 x100", 100],
    ["Huile 3 x 5 litres", 3],
    ["Eau 6 x 1,5 litre", 6],
    ["Gobelet 25cl x 50", 50],
    ["Croissant 70 gr x 60", 60],
    ["Gants boîte de 100", 100],
    ["Eau 1.5L pack de 6", 6],
    ["Carton par 12", 12],
    ["Papier toilette x 12 rouleaux", 12],
  ])("« %s » : colis de %i", (name, n) => expect(packCountFromName(name)).toBe(n));
});

describe("contenance lue dans le nom (C03-117)", () => {
  const read = (name: string, unit = "pièce") => {
    const c = contentFromName(name, unit);
    return c && `${c.quantity} ${c.unit}`;
  };
  it("une fraction n'est pas un entier, un calibre n'est pas une contenance", () => {
    expect(read("Crème 1/2 L")).toBe("0.5 L");
    expect(read("Beurre 1/4 kg")).toBe("0.25 kg");
    expect(read("Saumon 1-2 kg")).toBeNull();
    expect(read("Poulet 1,2/1,4 kg")).toBeNull();
    expect(read("Crevettes 20/30 1 kg")).toBe("1 kg");
  });
  it("lit « gr » et « lt »", () => {
    expect(read("Croissant 70gr")).toBe("70 g");
    expect(read("Coca 1,5 LT x6", "pack")).toBe("9 L");
    expect(read("Graines 5 grains")).toBeNull();
  });
});

it("la viande de veau n'est pas une boisson (C03-118)", () => {
  for (const f of ["Veau", "Agneau", "Vinaigres et condiments", "Gâteaux", "Chocolat de couverture"])
    expect(costCenterForFamily(f)).toBe("cuisine");
  for (const f of ["Eaux", "Vins", "Café et thé", "Bières"]) expect(costCenterForFamily(f)).toBe("bar");
  expect(costCenterForFamily("Nappes et serviettes")).toBe("salle");
  expect(costCenterForFamily("Produits d'entretien")).toBe("entretien");
});

it("« Vins rosés » n'est pas rangé dans « Vins rouges » (C03-119)", () => {
  expect(resolveFamily("Vins rosés", ["Vins rouges"])).toBe("Vins rosés");
  expect(resolveFamily("Epicerie salee", ["Épicerie sucrée", "Épicerie salée"])).toBe("Épicerie salée");
});

it("« oeuf » trouve « Œufs » (C03-122)", () => {
  expect(searchRank("Œufs plein air", null, "oeuf")).toBe(0);
  expect(searchRank("Cœur de laitue", null, "coeur")).toBe(0);
  expect(photoMatchesSearch({ name: "Bœuf haché", aliases: [] }, "boeuf")).toBe(true);
});

it("une préparation au bout d'une longue chaîne garde son coût (C03-120)", () => {
  const r = (n: number): GraphRecipe => ({
    id: `n${n}`,
    portions: "1",
    yieldQuantity: null,
    yieldUnit: null,
    sellingPriceTtc: null,
    vatRate: "0.10",
    lines: [
      n < 5
        ? { itemId: null, subRecipeId: `n${n + 1}`, quantity: "1", unit: "portion" }
        : { itemId: "sel", subRecipeId: null, quantity: "2", unit: "kg" },
    ],
  });
  const c = costRecipeGraph([0, 1, 2, 3, 4, 5].map(r), new Map([["sel", { unit: "kg", price: "3" }]]));
  expect(c.get("n0")!.tooDeep).toBe(true);
  for (const id of ["n1", "n5"]) expect(c.get(id)!.totalCost!.toFixed()).toBe("6.00");
});

it("la mise en place compte les préparations en portions et additionne g et kg (C03-123)", () => {
  const base = { portions: "4", yieldQuantity: null, yieldUnit: null };
  const r = productionList(
    [
      { id: "plat", name: "Plat", ...base, portions: "1" },
      { id: "puree", name: "Purée", ...base },
      { id: "fond", name: "Fond", ...base, yieldQuantity: "2", yieldUnit: "L" },
    ],
    [
      { recipeId: "plat", itemId: null, subRecipeId: "puree", quantity: "1", unit: "portion" },
      { recipeId: "plat", itemId: null, subRecipeId: "fond", quantity: "20", unit: "cl" },
      { recipeId: "plat", itemId: "beurre", subRecipeId: null, quantity: "50", unit: "g" },
      { recipeId: "puree", itemId: "beurre", subRecipeId: null, quantity: "0.4", unit: "kg" },
      { recipeId: "fond", itemId: "os", subRecipeId: null, quantity: "3", unit: "kg" },
    ],
    [
      { id: "beurre", name: "Beurre" },
      { id: "os", name: "Os" },
    ],
    [{ recipeId: "plat", servings: 10 }],
  );
  expect(r.unknownYield).toEqual([]);
  expect(r.products).toEqual([
    { itemId: "beurre", name: "Beurre", quantity: "1.5", unit: "kg" },
    { itemId: "os", name: "Os", quantity: "3", unit: "kg" },
  ]);
});

describe("même produit sur deux lignes du bon (C03-121)", () => {
  const e = (lineId: string, name: string) => ({
    lineId,
    itemId: lineId,
    name,
    unit: "kg",
    quantity: "10",
    unitPriceHt: "12",
  });
  const d = (quantity: string, unitPriceHt = "12") => ({ label: "Filet de saumon", quantity, unit: "kg", unitPriceHt });
  it("additionne les deux caisses", () => {
    const m = matchDocument([e("a", "Filet de saumon")], [d("6"), d("4")]);
    expect(m.status).toBe("ok");
    expect(m.lines).toHaveLength(1);
  });
  it("garde les lignes séparées si le prix diffère ou si la quantité est illisible", () => {
    expect(matchDocument([e("a", "Filet de saumon")], [d("6"), d("4", "13")]).lines).toHaveLength(2);
    expect(matchDocument([e("a", "Filet de saumon")], [d("6"), { ...d("4"), quantity: null }]).lines).toHaveLength(2);
  });
  it("ne réunit rien quand deux lignes commandées peuvent correspondre", () => {
    const m = matchDocument([e("a", "Filet de saumon"), e("b", "Filet de saumon")], [d("10"), d("10")]);
    expect(m.status).toBe("ok");
    expect(m.lines).toHaveLength(2);
  });
});
