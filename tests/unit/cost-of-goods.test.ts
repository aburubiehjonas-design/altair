import { describe, expect, it } from "vitest";
import {
  Money,
  computeOperatingResult,
  costOfGoodsInputs,
  inventoryChain,
  type CogsPurchaseInput,
  type ExpenseInput,
  type InventorySnapshot,
  type SaleInput,
} from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
const now = "2026-11-29T12:00:00.000Z";
const inv = (
  id: string,
  countDate: string,
  byCategory: Record<string, string>,
  establishmentId = "E1",
): InventorySnapshot => ({ id, establishmentId, countDate, byCategory });
const buy = (
  invoiceId: string,
  date: string,
  amountHt: string,
  category: CogsPurchaseInput["category"] = "food",
  establishmentId = "E1",
): CogsPurchaseInput => ({
  invoiceId,
  establishmentId,
  category,
  date,
  amountHt,
  supplier: "Grossiste",
  status: "real_unvalidated",
});
const sale = (date: string, ht: string): SaleInput => ({
  id: `s-${date}`,
  businessDate: date,
  amountHt: ht,
  amountTtc: ht,
  covers: null,
  status: "real_unvalidated",
  batchId: "b1",
});
const run = (
  inventories: InventorySnapshot[],
  purchases: CogsPurchaseInput[],
  establishmentIds = ["E1"],
  period = nov,
) => costOfGoodsInputs({ period, establishmentIds, inventories, purchases });
const result = (c: ReturnType<typeof run>, extra: ExpenseInput[] = [], period = nov) =>
  computeOperatingResult({
    period,
    now,
    isDemo: false,
    lastSyncAt: null,
    sales: [sale(period.from, "10000.00")],
    expenses: [...extra, ...c.expenses],
    cogs: c.detail,
    valuationLabel: "Dernier prix d'achat",
  });

describe("Chaîne d'inventaires (FIN-RESULT-001)", () => {
  it("I0 au plus tard la veille du début, In le dernier jour ou après, intermédiaires inclus", () => {
    const c = inventoryChain(
      [
        inv("c", "2026-11-30", {}),
        inv("a", "2026-10-31", {}),
        inv("old", "2026-09-30", {}),
        inv("b", "2026-11-15", {}),
        inv("after", "2026-12-31", {}),
      ],
      nov,
    );
    expect(c.chain?.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
  it("donne le motif quand la chaîne est incomplète", () => {
    expect(inventoryChain([inv("c", "2026-11-30", {})], nov)).toEqual({
      chain: null,
      reason: "aucun inventaire validé avant le 01/11/2026",
    });
    expect(inventoryChain([inv("a", "2026-10-31", {})], nov)).toEqual({
      chain: null,
      reason: "aucun inventaire validé le 30/11/2026 ou après",
    });
    expect(inventoryChain([], nov)).toEqual({
      chain: null,
      reason: "aucun inventaire validé avant le 01/11/2026, ni à partir du 30/11/2026",
    });
  });
});

describe("C19-244 : les mois s'additionnent au total, même quand un inventaire manque au début ou à la fin", () => {
  const Q = { from: "2026-10-01", to: "2026-12-31" };
  const inventories = [
    inv("A", "2026-10-10", { food: "1000.00", beverage: "300.00" }),
    inv("B", "2026-11-15", { food: "700.00" }),
    inv("C", "2026-12-20", { food: "900.00", beverage: "100.00" }),
  ];
  const purchases = [
    buy("F1", "2026-10-05", "500.00"),
    buy("F2", "2026-10-10", "80.00"),
    buy("F3", "2026-10-25", "3300.00"),
    buy("F4", "2026-12-01", "1950.00"),
    buy("F5", "2026-12-28", "640.00"),
    buy("W1", "2026-10-20", "210.00", "beverage"),
    { ...buy("transfert:T", "2026-11-20", "-90.00"), source: "transfer" as const },
  ];
  const food = (period: { from: string; to: string }) => {
    const r = result(run(inventories, purchases, ["E1"], period), [], period);
    return Money.of(r.chargesByCategory.find((x) => x.category === "food")?.amountHt ?? "0");
  };

  it("achats des jours sans inventaire de part et d'autre, consommation entre les deux", () => {
    // 580 (avant le 10/10) + (1000 + 3300 − 700) + (700 + 1950 − 90 − 900) + 640 (après le 20/12).
    expect(food(Q).toFixed()).toBe("6480.00");
    const months = [
      { from: "2026-10-01", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-31" },
    ];
    expect(Money.sum(months.map(food)).toFixed()).toBe("6480.00");
  });

  it("la méthode est dite, avec les jours comptés à la date de facture", () => {
    const d = run(inventories, purchases, ["E1"], Q).detail[0]!;
    expect(d).toMatchObject({ method: "stock_variation_prorata", reliability: "medium" });
    expect(d.reason).toBe(
      "Variation de stock (stock initial + achats − stock final), inventaires du 10/10/2026, du 15/11/2026, du 20/12/2026, et achats à la date de facture pour les autres jours.",
    );
    expect(d.warnings).toEqual([
      "Marchandises comptées à la date de facture du 01/10/2026 au 10/10/2026 et du 21/12/2026 au 31/12/2026 : pas d'inventaire validé de part et d'autre.",
    ]);
    // Boissons absentes de l'inventaire du milieu : aucune paire voisine, tout reste aux achats.
    expect(d.fallbackCategories.map((f) => f.category)).toEqual(["beverage"]);
  });

  it("mois entamé : un inventaire à la veille de la fin ne fait plus perdre celui du début", () => {
    const c = run(
      [inv("A", "2026-10-31", { food: "1000" }), inv("B", "2026-11-29", { food: "400" })],
      [buy("F1", "2026-11-10", "500"), buy("F2", "2026-11-30", "70")],
    );
    expect(result(c).costOfGoods.value).toBe("1170.00");
    expect(c.detail[0]!.warnings).toEqual([
      "Marchandises comptées à la date de facture le 30/11/2026 : pas d'inventaire validé après.",
    ]);
  });

  it("une catégorie absente d'un seul inventaire garde la consommation des autres intervalles", () => {
    const c = run(
      [
        inv("A", "2026-10-31", { food: "10", beverage: "100" }),
        inv("B", "2026-11-10", { food: "10", beverage: "60" }),
        inv("C", "2026-11-20", { food: "10" }),
        inv("D", "2026-11-30", { food: "10", beverage: "5" }),
      ],
      [buy("W1", "2026-11-05", "20", "beverage"), buy("W2", "2026-11-25", "33", "beverage")],
    );
    expect(result(c).chargesByCategory.find((x) => x.category === "beverage")?.amountHt).toBe("93.00"); // 100 + 20 − 60, puis 33
    expect(c.detail[0]!.warnings).toEqual([
      "Boissons : achats à la date de facture autour de l'inventaire du 20/11/2026 (catégorie absente).",
    ]);
  });
});

describe("Coût des marchandises par variation de stock", () => {
  it("31/10 → 30/11 : consommation = initial + achats − final, les achats datés ne sont pas comptés une seconde fois", () => {
    const c = run(
      [
        inv("I0", "2026-10-31", { food: "1000.00", beverage: "500.00" }),
        inv("I1", "2026-11-30", { food: "800.00", beverage: "600.00" }),
      ],
      [
        buy("F1", "2026-11-10", "2000.00"),
        buy("F2", "2026-11-20", "300.00", "beverage"),
        buy("F0", "2026-10-31", "999.00"),
        buy("X", "2026-11-12", "50.00", "cleaning_maintenance"),
      ],
    );
    expect(c.detail[0]).toMatchObject({ method: "stock_variation", reliability: "high", fallbackCategories: [] });
    expect(
      c.detail[0]!.segments.map((s) => [s.category, s.opening, s.purchases, s.closing, s.consumption, s.from, s.to]),
    ).toEqual([
      ["food", "1000.0000", "2000.0000", "800.0000", "2200.0000", "2026-11-01", "2026-11-30"],
      ["beverage", "500.0000", "300.0000", "600.0000", "200.0000", "2026-11-01", "2026-11-30"],
    ]);
    // Aucune facture food/beverage ne reste en charge datée ; l'achat hors marchandises reste à sa date.
    expect(c.expenses.filter((e) => e.source === "purchase").map((e) => e.id)).toEqual(["X"]);
    const r = result(c);
    expect(r.costOfGoods.value).toBe("2400.00");
    expect(r.chargesHt.value).toBe("2450.00");
    expect(r.grossMargin.value).toBe("7600.00");
    expect(r.grossMarginRate.value).toBe("76.00");
    expect(r.cogsMethod.method).toBe("stock_variation");
    expect(r.foodCostRatio.formula).toMatch(/consommation \(stock initial \+ achats − stock final\)/);
    expect(r.foodCostRatio.evidence).toEqual(expect.arrayContaining(["inventaire:I0", "inventaire:I1"]));
    expect(r.chargesHt.sources.join(" ")).toMatch(/Inventaires validés.*Dernier prix/);
    expect(r.costOfGoods.status).toBe("estimated");
  });

  it("chaîne de 3 inventaires : somme de 2 segments", () => {
    const c = run(
      [
        inv("A", "2026-10-31", { food: "100" }),
        inv("B", "2026-11-15", { food: "200" }),
        inv("C", "2026-11-30", { food: "50" }),
      ],
      [buy("F1", "2026-11-05", "400"), buy("F2", "2026-11-15", "10"), buy("F3", "2026-11-16", "30")],
    );
    const seg = c.detail[0]!.segments;
    expect(seg.map((s) => s.consumption)).toEqual(["310.0000", "180.0000"]); // 100 + 410 − 200 ; 200 + 30 − 50
    expect(result(c).chargesByCategory.find((x) => x.category === "food")?.amountHt).toBe("490.00");
  });

  it("inventaires plus larges (25/10 → 05/12) : prorata aux jours, méthode « proratisée », fiabilité moyenne", () => {
    const c = run(
      [inv("A", "2026-10-25", { food: "0" }), inv("B", "2026-12-05", { food: "0" })],
      [buy("F1", "2026-11-03", "4100.00")],
    );
    expect(c.detail[0]).toMatchObject({ method: "stock_variation_prorata", reliability: "medium" });
    const r = result(c);
    // 4 100 € sur 41 jours (26/10 → 05/12), 30 jours en novembre.
    expect(r.costOfGoods.value).toBe("3000.00");
    expect(r.cogsMethod.label).toMatch(/proratisée/);
    expect(r.costOfGoods.reliability).toBe("low"); // boissons absentes : marge surestimée
    expect(r.grossMargin.warnings.join(" ")).toMatch(/Boissons manquantes/);
  });

  it("aucun inventaire avant ou après : repli sur les achats à la date de facture, motif dans les alertes", () => {
    const c = run(
      [inv("B", "2026-11-30", { food: "10" })],
      [buy("F1", "2026-11-03", "100.00"), buy("F0", "2026-10-30", "999.00")],
    );
    expect(c.detail[0]).toMatchObject({
      method: "purchases",
      reason: expect.stringMatching(/aucun inventaire validé avant le 01\/11\/2026/),
    });
    expect(c.expenses.map((e) => [e.id, e.source])).toEqual([["F1", "purchase"]]);
    const r = result(c);
    expect(r.costOfGoods.value).toBe("100.00");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/aucun inventaire validé avant/);
    expect(r.foodCostRatio.formula).toMatch(/achats à la date de facture/);
  });

  it("catégorie absente d'un inventaire : repli pour cette catégorie seulement", () => {
    const c = run(
      [inv("A", "2026-10-31", { food: "100" }), inv("B", "2026-11-30", { food: "50", beverage: "20" })],
      [buy("F1", "2026-11-10", "200"), buy("W1", "2026-11-10", "80", "beverage")],
    );
    expect(c.detail[0]!.method).toBe("stock_variation");
    expect(c.detail[0]!.fallbackCategories).toEqual([
      {
        category: "beverage",
        reason: "Boissons : achats à la date de facture (catégorie absente de l'inventaire du 31/10/2026)",
      },
    ]);
    expect(c.expenses.map((e) => [e.category, e.source, e.amountHt])).toEqual([
      ["food", "consumption", "250.0000"],
      ["beverage", "purchase", "80"],
    ]);
    const r = result(c);
    expect(r.beverageCostRatio.formula).toMatch(/achats à la date de facture/);
    expect(r.foodCostRatio.formula).toMatch(/consommation/);
  });

  it("avoir déduit des achats (montant signé)", () => {
    const c = run(
      [inv("A", "2026-10-31", { food: "100" }), inv("B", "2026-11-30", { food: "100" })],
      [buy("F1", "2026-11-10", "200.00"), buy("AV1", "2026-11-12", "-30.00")],
    );
    expect(c.detail[0]!.segments[0]!.consumption).toBe("170.0000");
  });

  it("consommation négative : conservée, alerte et fiabilité faible", () => {
    const c = run(
      [
        inv("A", "2026-10-31", { food: "100", beverage: "10" }),
        inv("B", "2026-11-30", { food: "500", beverage: "10" }),
      ],
      [buy("F1", "2026-11-10", "50")],
    );
    expect(c.detail[0]!.segments[0]!.consumption).toBe("-350.0000");
    expect(c.detail[0]!.reliability).toBe("low");
    const r = result(c);
    expect(r.costOfGoods.reliability).toBe("low");
    expect(r.costOfGoods.warnings.join(" ")).toMatch(/Consommation négative.*vérifier les inventaires ou les avoirs/);
    expect(r.costOfGoods.value).toBe("-350.00");
    // Le résultat contient ce coût : sa fiabilité est plafonnée, et sa formule cite la méthode.
    expect(r.operatingResult.reliability).toBe("low");
    expect(r.operatingMargin.reliability).toBe("low");
    expect(r.operatingResult.formula).toMatch(/dont achats alimentaires et boissons : consommation = stock initial/);
  });

  it("deux établissements aux méthodes différentes : « mixed »", () => {
    const c = run(
      [inv("A", "2026-10-31", { food: "0" }), inv("B", "2026-11-30", { food: "0" })],
      [buy("F1", "2026-11-10", "100"), buy("G1", "2026-11-10", "70", "food", "E2")],
      ["E1", "E2"],
    );
    expect(c.detail.map((d) => d.method)).toEqual(["stock_variation", "purchases"]);
    const r = result(c);
    expect(r.cogsMethod.method).toBe("mixed");
    expect(r.costOfGoods.value).toBe("170.00");
    expect(r.foodCostRatio.formula).toMatch(/consommation ou achats selon l'établissement/);
  });

  it("deux restaurants sans inventaire : le même avertissement n'est écrit qu'une fois", () => {
    const c = run([], [buy("F1", "2026-11-10", "100"), buy("G1", "2026-11-10", "70", "food", "E2")], ["E1", "E2"]);
    expect(c.detail[0]!.reason).toBe(c.detail[1]!.reason);
    for (const f of Object.values(result(c)).filter((v) => Array.isArray((v as { warnings?: unknown })?.warnings))) {
      const { warnings } = f as { warnings: string[] };
      expect(new Set(warnings).size).toBe(warnings.length);
    }
    expect(result(c).operatingResult.warnings).toContain(c.detail[0]!.reason);
  });

  it("aucun flottant : montants en chaînes décimales, cohérents au centime avec Money", () => {
    const c = run(
      [inv("A", "2026-10-31", { food: "0.10" }), inv("B", "2026-11-30", { food: "0.20" })],
      [buy("F1", "2026-11-10", "0.30")],
    );
    const e = c.expenses[0]!;
    expect(typeof e.amountHt).toBe("string");
    expect(Money.of(e.amountHt).toFixed()).toBe("0.20");
    expect(() => Money.of(0.1 as never)).toThrow();
  });
});

describe("Marge brute (FIN-MARGIN-001)", () => {
  it("sans ventes ou sans coût des marchandises : Donnée manquante, jamais 0", () => {
    const noSales = computeOperatingResult({
      period: nov,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [],
      expenses: [
        {
          id: "e",
          category: "food",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          amountHt: "10",
          status: "real_unvalidated",
        },
      ],
    });
    expect(noSales.grossMargin).toMatchObject({ value: null, status: "missing" });
    const noCogs = computeOperatingResult({
      period: nov,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "100")],
      expenses: [],
    });
    expect(noCogs.grossMargin).toMatchObject({ value: null, status: "missing" });
    expect(noCogs.costOfGoods).toMatchObject({ value: null, status: "missing" });
    expect(noCogs.grossMarginRate.value).toBeNull();
  });
});

describe("Transferts entre établissements dans le coût des marchandises (FIN-STOCK-008)", () => {
  const tr = (est: string, amount: string): CogsPurchaseInput => ({
    invoiceId: "transfert:T1",
    establishmentId: est,
    category: "food",
    date: "2026-11-10",
    amountHt: amount,
    supplier: null,
    status: "estimated",
    source: "transfer",
  });
  const invs = [
    inv("A0", "2026-10-31", { food: "1000.00", beverage: "0" }, "A"),
    inv("A1", "2026-11-30", { food: "500.00", beverage: "0" }, "A"),
    inv("B0", "2026-10-31", { food: "200.00", beverage: "0" }, "B"),
    inv("B1", "2026-11-30", { food: "400.00", beverage: "0" }, "B"),
  ];
  const purchases = [buy("FA", "2026-11-05", "300.00", "food", "A"), buy("FB", "2026-11-06", "100.00", "food", "B")];
  const food = (c: ReturnType<typeof run>, est: string) =>
    Money.sum(
      c.expenses.filter((e) => e.establishmentId === est && e.category === "food").map((e) => Money.of(e.amountHt)),
    );
  const total = (c: ReturnType<typeof run>) =>
    Money.sum(c.expenses.filter((e) => e.category === "food").map((e) => Money.of(e.amountHt)));
  const cases: [string, InventorySnapshot[]][] = [
    ["chaque établissement a sa chaîne", invs],
    ["les deux en repli sur les achats", []],
    ["A en chaîne, B en repli", invs.filter((i) => i.establishmentId === "A")],
  ];
  for (const [name, inventories] of cases) {
    it(`${name} : A −V, B +V, somme de l'organisation inchangée`, () => {
      const without = run(inventories, purchases, ["A", "B"]);
      const withT = run(inventories, [...purchases, tr("A", "-80.00"), tr("B", "80.00")], ["A", "B"]);
      expect(food(withT, "A").sub(food(without, "A")).toFixed()).toBe("-80.00");
      expect(food(withT, "B").sub(food(without, "B")).toFixed()).toBe("80.00");
      expect(total(withT).equals(total(without))).toBe(true);
    });
  }
  it("repli : charge « stock_transfer » estimée, citée dans les sources et les pièces", () => {
    const c = run([], [...purchases, tr("A", "-80.00"), tr("B", "80.00")], ["A", "B"]);
    const t = c.expenses.filter((e) => e.source === "stock_transfer");
    expect(t.map((e) => [e.establishmentId, e.amountHt, e.status])).toEqual([
      ["A", "-80.00", "estimated"],
      ["B", "80.00", "estimated"],
    ]);
    const r = result(c);
    expect(r.chargesHt.sources.join(" ")).toMatch(/Transferts de stock entre établissements/);
    expect(r.costOfGoods.evidence).toContain("transfert:T1");
  });
  it("A proratisé (inventaires du 15/10, 15/11, 15/12), B en repli : le transfert du 05/11 s'annule sur novembre", () => {
    const prorated = [
      inv("P0", "2026-10-15", { food: "4000.00", beverage: "0" }, "A"),
      inv("P1", "2026-11-15", { food: "1000.00", beverage: "0" }, "A"),
      inv("P2", "2026-12-15", { food: "1000.00", beverage: "0" }, "A"),
    ];
    const buys = [buy("FA", "2026-10-20", "500.00", "food", "A"), buy("FB", "2026-11-06", "100.00", "food", "B")];
    const t = (est: string, amount: string): CogsPurchaseInput => ({ ...tr(est, amount), date: "2026-11-05" });
    const without = run(prorated, buys, ["A", "B"]);
    const withT = run(prorated, [...buys, t("A", "-3200.00"), t("B", "3200.00")], ["A", "B"]);
    expect(withT.detail.find((d) => d.establishmentId === "A")!.method).toBe("stock_variation_prorata");
    // Consommation du segment inchangée sur sa durée (transfert compris), mais le transfert est compté au jour du transfert.
    const seg = withT.detail
      .find((d) => d.establishmentId === "A")!
      .segments.find((x) => x.category === "food" && x.to === "2026-11-15")!;
    expect([seg.transfers, seg.consumption]).toEqual(["-3200.0000", "300.0000"]);
    expect(result(withT).costOfGoods.value).toBe(result(without).costOfGoods.value);
    const onlyA = (c: ReturnType<typeof run>) =>
      result({
        expenses: c.expenses.filter((e) => e.establishmentId === "A"),
        detail: c.detail.filter((d) => d.establishmentId === "A"),
      }).costOfGoods.value!;
    expect(
      Money.of(onlyA(withT))
        .sub(Money.of(onlyA(without)))
        .toFixed(),
    ).toBe("-3200.00");
  });
  it("chaîne : le transfert entre dans le segment (part « transfers ») et dans les pièces", () => {
    const c = run(invs, [...purchases, tr("A", "-80.00"), tr("B", "80.00")], ["A", "B"]);
    const segA = c.detail.find((d) => d.establishmentId === "A")!.segments.find((s) => s.category === "food")!;
    expect([segA.purchases, segA.transfers, segA.consumption]).toEqual(["220.0000", "-80.0000", "720.0000"]);
    expect(c.detail.find((d) => d.establishmentId === "B")!.transferIds).toEqual(["transfert:T1"]);
    expect(result(c).costOfGoods.sources.join(" ")).toMatch(/Transferts de stock/);
  });
});

describe("produit reclassé d'alimentaire en boissons (C19-390)", () => {
  const jus = (id: string, date: string, ht: string): CogsPurchaseInput => ({
    ...buy(id, date, ht),
    stockCategory: "beverage",
  });
  const stocks = [
    inv("I0", "2026-10-31", { food: "100", beverage: "50" }),
    inv("I1", "2026-11-20", { food: "80", beverage: "30" }),
  ];
  it("ses achats suivent les inventaires, puis la facture quand aucun inventaire ne suit", () => {
    const c = run(stocks, [buy("A", "2026-11-05", "40"), jus("B", "2026-11-06", "20"), jus("C", "2026-11-25", "7")]);
    expect(c.detail[0]!.segments.map((s) => [s.category, s.consumption])).toEqual([
      ["food", "60.0000"],
      ["beverage", "40.0000"],
    ]);
    expect(c.expenses.filter((e) => e.source === "purchase").map((e) => [e.id, e.category])).toEqual([["C", "food"]]);
  });
  it("deux moitiés de mois s'additionnent au mois", () => {
    const achats = [jus("B", "2026-11-06", "20"), jus("C", "2026-11-25", "7")];
    const total = (from: string, to: string) =>
      result(run(stocks, achats, ["E1"], { from, to }), [], { from, to }).chargesByCategory.map((x) => [
        x.category,
        x.amountHt,
      ]);
    const somme = (cat: string, ...xs: ReturnType<typeof total>[]) =>
      Money.sum(xs.flat().flatMap(([c, v]) => (c === cat && v ? [Money.of(v)] : []))).toFixed();
    const moitie = [total("2026-11-01", "2026-11-15"), total("2026-11-16", "2026-11-30")];
    for (const cat of ["food", "beverage"]) expect(somme(cat, ...moitie)).toBe(somme(cat, total(nov.from, nov.to)));
  });
});
