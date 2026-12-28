import { describe, expect, it } from "vitest";
import {
  consumptionGap,
  coveragePct,
  daysOfCover,
  explodeRecipe,
  theoreticalConsumption,
  turnover,
  type ExplodableRecipe,
} from "@/lib/finance";
import { MAX_RECIPE_DEPTH } from "@/lib/finance/recipe-graph";
import { countedOnce, firstNames, inventoryPair } from "@/lib/purchasing/inventory-pair";
import { inPacks, stockQuantity, stockUnitPrice } from "@/lib/purchasing/reception-packs";

/** Petits calculs du stock et des achats, à chaque limite. Données fictives, attendus calculés à la main. */
describe("réception en colis", () => {
  const ligne = (o = {}) => ({
    quantity: "72",
    unitPriceHt: "0.833333",
    unit: "piece",
    packs: "3",
    packLabel: "Carton de 24",
    ...o,
  });
  it("3 cartons de 24 : prix du carton, puis retour exact à l'unité", () => {
    const l = inPacks(ligne());
    // 72 ÷ 3 = 24 ; 24 × 0,833333 = 19,999992, montré 20.
    expect(l).toMatchObject({ quantity: "3", unitPriceHt: "20" });
    expect(l.unit).toMatch(/carton/i);
    expect(stockQuantity(l, "2.5")).toBe("60.0000");
    expect(stockUnitPrice(l, "20.0")).toBe("0.833333");
    expect(stockUnitPrice(l, "25")).toBe("1.041667");
  });
  it("sans colis, colis nul ou colis d'une seule unité : la ligne reste à l'unité", () => {
    for (const o of [{ packs: null }, { packs: "0" }, { packs: "72" }]) {
      const l = inPacks(ligne(o));
      expect(l).toMatchObject({ quantity: "72", unit: "piece", unitPriceHt: "0.8333", size: null });
      expect(stockQuantity(l, "7")).toBe("7");
      expect([stockUnitPrice(l, "0.8333"), stockUnitPrice(l, "0.9")]).toEqual(["0.833333", "0.9"]);
    }
    expect(inPacks(ligne({ packLabel: null })).unit).toBe("colis");
  });
});

describe("deux inventaires à comparer", () => {
  const inv = (id: string, establishmentId: string, countDate: string) => ({ id, establishmentId, countDate });
  // Du plus récent au plus ancien.
  const liste = [
    inv("b2", "b", "2026-12-20"),
    inv("a3", "a", "2026-12-15"),
    inv("a2", "a", "2026-12-10"),
    inv("a2bis", "a", "2026-12-10"),
    inv("a1", "a", "2026-12-01"),
  ];
  it("le dernier qui a un précédent dans le même restaurant", () => {
    expect(inventoryPair(liste)).toEqual({ closing: "a3", opening: "a2" });
    expect(inventoryPair(liste.slice(0, 1))).toEqual({ closing: undefined, opening: undefined });
    // Deux inventaires du même jour ne se comparent pas.
    expect(inventoryPair(liste.slice(2, 4))).toEqual({ closing: undefined, opening: undefined });
  });
  it("un choix de la personne est gardé, l'autre est complété", () => {
    expect(inventoryPair(liste, { closing: "a2" })).toEqual({ closing: "a2", opening: "a1" });
    expect(inventoryPair(liste, { closing: "a3", opening: "a1" })).toEqual({ closing: "a3", opening: "a1" });
    expect(inventoryPair(liste, { opening: "a1" })).toEqual({ opening: "a1", closing: "a3" });
    expect(inventoryPair(liste, { opening: "a3" })).toEqual({ opening: "a3", closing: undefined });
    expect(inventoryPair(liste, { closing: "x" })).toEqual({ closing: "x", opening: undefined });
    expect(inventoryPair(liste, { opening: "x" })).toEqual({ opening: "x", closing: undefined });
  });
  it("comptés une seule fois : ceux à zéro ne faussent rien", () => {
    const l = (name: string, quantity: string) => ({ name, line: { itemId: name, quantity } });
    expect(
      countedOnce(
        [l("Beurre", "2.000"), l("Riz", "0.000"), l("Lait", "1")],
        [l("Lait", "3"), l("Sel", "0.5"), l("Ail", "0")],
      ),
    ).toEqual({ onlyOpening: ["Beurre"], onlyClosing: ["Sel"] });
  });
  it("trois noms et le reste compté, jamais « 1 autres »", () => {
    expect([
      firstNames([]),
      firstNames(["A"]),
      firstNames(["A", "B"]),
      firstNames(["A", "B", "C"]),
      firstNames(["A", "B", "C", "D"]),
      firstNames(["A", "B", "C", "D", "E"]),
    ]).toEqual(["", "A", "A et B", "A, B et C", "A, B, C et D", "A, B, C et 2 autres"]);
  });
});

describe("stock théorique", () => {
  const fiche = (
    id: string,
    portions: string,
    lines: { itemId?: string; subRecipeId?: string; quantity: string; unit: string }[],
    rendement: [string, string] | null = null,
  ) =>
    ({
      id,
      portions,
      yieldQuantity: rendement?.[0] ?? null,
      yieldUnit: rendement?.[1] ?? null,
      lines: lines.map((l) => ({ itemId: null, subRecipeId: null, wastePct: null, ...l })),
    }) as unknown as ExplodableRecipe;
  const produits = new Map([["farine", { unit: "kg" }]]);
  const graphe = (...f: ExplodableRecipe[]) => new Map(f.map((x) => [x.id, x]));
  const kilos = (g: ReturnType<typeof graphe>, id: string, n: string) => {
    const r = explodeRecipe(g, produits, id, n);
    return r.ok ? r.byItem.get("farine")!.toString() : r.reason;
  };

  it("préparation au rendement, préparation à la portion, et le même produit deux fois", () => {
    const pate = fiche("pate", "10", [{ itemId: "farine", quantity: "500", unit: "g" }], ["2", "kg"]);
    const g = graphe(
      pate,
      fiche("tarte", "4", [
        { subRecipeId: "pate", quantity: "400", unit: "g" },
        { itemId: "farine", quantity: "0.1", unit: "kg" },
      ]),
      fiche("part", "1", [{ subRecipeId: "pate", quantity: "2", unit: "portion" }]),
    );
    // Tarte (4 parts) : 400 g de pâte sur 2 kg = 0,2 × 0,5 kg = 0,1 ; plus 0,1 = 0,2 kg ; pour 8 parts : 0,4.
    expect(kilos(g, "tarte", "8")).toBe("0.4");
    // 2 portions de pâte sur 10 = 0,2 × 0,5 kg = 0,1 ; pour 3 : 0,3.
    expect(kilos(g, "part", "3")).toBe("0.3");
  });

  it("chaque raison d'échec est dite", () => {
    const l = (o: object) => [{ quantity: "1", unit: "kg", ...o }];
    expect(kilos(graphe(), "x", "1")).toBe("unknown");
    expect(kilos(graphe(fiche("x", "0", [])), "x", "1")).toBe("unit");
    expect(kilos(graphe(fiche("x", "1", l({ itemId: "inconnu" }))), "x", "1")).toBe("unknown");
    expect(kilos(graphe(fiche("x", "1", l({}))), "x", "1")).toBe("unknown");
    expect(kilos(graphe(fiche("x", "1", l({ subRecipeId: "y" }))), "x", "1")).toBe("unknown");
    expect(kilos(graphe(fiche("x", "1", l({ itemId: "farine", unit: "L" }))), "x", "1")).toBe("unit");
    expect(kilos(graphe(fiche("x", "1", l({ subRecipeId: "x" }))), "x", "1")).toBe("cycle");
    const sansRendement = fiche("y", "1", l({ itemId: "farine" }));
    expect(kilos(graphe(fiche("x", "1", l({ subRecipeId: "y" })), sansRendement), "x", "1")).toBe("unit");
    const enLitres = fiche("y", "1", l({ itemId: "farine" }), ["2", "L"]);
    expect(kilos(graphe(fiche("x", "1", l({ subRecipeId: "y" })), enLitres), "x", "1")).toBe("unit");
  });

  it("préparations imbriquées : la limite comprise, pas une de plus", () => {
    const chaine = (n: number) =>
      graphe(
        ...Array.from({ length: n }, (_, i) =>
          fiche(
            `f${i + 1}`,
            "1",
            i + 1 === n
              ? [{ itemId: "farine", quantity: "1", unit: "kg" }]
              : [{ subRecipeId: `f${i + 2}`, quantity: "1", unit: "portion" }],
          ),
        ),
      );
    expect(kilos(chaine(MAX_RECIPE_DEPTH), "f1", "1")).toBe("1");
    expect(kilos(chaine(MAX_RECIPE_DEPTH + 1), "f1", "1")).toBe("too_deep");
  });

  it("ventes d'une période : reliées, ignorées, sans lien ou en échec, et la part couverte", () => {
    const vendu = (label: string, quantity: string, amountHt: string) => ({ label, quantity, amountHt });
    const g = graphe(
      fiche("pizza", "1", [{ itemId: "farine", quantity: "0.2", unit: "kg" }]),
      fiche("casse", "1", [{ quantity: "1", unit: "kg" }]),
    );
    const base = {
      sold: [
        vendu("Pizza", "3", "30"),
        vendu(" pizza ", "-1", "-10"),
        vendu("Café", "5", "10"),
        vendu("Zeste", "1", "5"),
        vendu("Ananas", "1", "15"),
        vendu("Casse", "1", "50"),
        vendu("  ", "9", "999"),
      ],
      totalHt: "100",
      lineCount: 6,
      mappings: new Map([
        ["pizza", { recipeId: "pizza", portionsPerSale: "2" }],
        ["cafe", { recipeId: null, portionsPerSale: null }],
        ["casse", { recipeId: "casse", portionsPerSale: null }],
      ]),
      graph: g,
      items: produits,
    };
    const r = theoreticalConsumption(base);
    // 3 − 1 = 2 pizzas × 2 portions × 0,2 kg = 0,8 kg ; couvert : 20 + 10 = 30 sur 100.
    expect(r.byItem!.get("farine")!.toString()).toBe("0.8");
    expect(r.mapped).toMatchObject([{ label: "Pizza", recipeId: "pizza" }]);
    expect(r.mapped[0]!.portions.toString()).toBe("4");
    expect(r.ignored.map((x) => x.label)).toEqual(["Café"]);
    expect(r.unmapped.map((x) => x.label)).toEqual(["Ananas", "Zeste"]);
    expect(r.failed).toEqual([{ key: "casse", label: "Casse", reason: "unknown" }]);
    expect(coveragePct(r.coverage)).toBe("30.0");
    expect([...r.coveredItems]).toEqual(["farine"]);
    const vide = theoreticalConsumption({ ...base, sold: [], totalHt: "0", lineCount: 0 });
    expect(vide.byItem).toBeNull();
    expect(vide.coverage).toMatchObject({ ratio: null, reliability: "none" });
    expect(theoreticalConsumption({ ...base, lineCount: 0 }).coverage.ratio).toBeNull();
    expect(theoreticalConsumption({ ...base, totalHt: "0" }).coverage).toMatchObject({
      ratio: null,
      reliability: "low",
    });
  });

  it("écart entre deux inventaires : 10 + 5 − 4 = 11 consommés, 1 perdu, 8 prévus, 2 inexpliqués", () => {
    const e = { opening: "10", purchased: "5", closing: "4", lost: "1", theoretical: "8", unitCost: "2.505" };
    const r = consumptionGap(e);
    expect([r.actual, r.lost, r.theoretical, r.unexplained].map(String)).toEqual(["11", "1", "8", "2"]);
    expect(Object.values(r.values).map((m) => m!.toFixed())).toEqual(["27.56", "2.51", "20.04", "5.01"]);
    const inconnu = consumptionGap({ ...e, theoretical: null, unitCost: null });
    expect(inconnu.unexplained).toBeNull();
    expect(Object.values(inconnu.values)).toEqual([null, null, null, null]);
  });

  it("jours de couverture et rotation, jamais « infini »", () => {
    const j = (stock: string | null, conso: string | null, jours = 7) => {
      const r = daysOfCover(stock, conso, jours);
      return [r.days?.toString() ?? null, r.state, r.daily?.toDecimalPlaces(3).toString() ?? null];
    };
    expect(j("10", "3")).toEqual(["23.3", "ok", "0.429"]);
    expect(j("0", "7")).toEqual(["0", "ok", "1"]);
    expect(j("-2", "7")).toEqual(["0", "ok", "1"]);
    expect(j("5", "0")).toEqual([null, "dormant", "0"]);
    for (const x of [j(null, "1"), j("1", null), j("1", "1", 0), j("1", "1", 1.5)])
      expect(x).toEqual([null, "missing", null]);
    expect(j("1", "1", 1)).toEqual(["1", "ok", "1"]);
    const t = (c: string, o: string, f: string, n: number) => {
      const r = turnover(c, o, f, n);
      return [r.rotation?.toString() ?? null, r.daysOfStock?.toString() ?? null];
    };
    // Stock moyen (10 + 20) ÷ 2 = 15 ; 40 ÷ 15 = 2,67 ; 30 ÷ 2,666… = 11,25, soit 11,3 (arrondi au-dessus).
    expect(t("40", "10", "20", 30)).toEqual(["2.67", "11.3"]);
    for (const x of [t("0", "1", "1", 30), t("1", "0", "0", 30), t("1", "1", "1", 0), t("1", "1", "1", 1.5)])
      expect(x).toEqual([null, null]);
  });
});
