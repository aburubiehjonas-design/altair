/** Cartes de « Mon argent » et nombre de tickets : chiffres calculés à la main. Données fictives (tour 161). */
import { describe, expect, it } from "vitest";
import type { Figure, OperatingResult } from "@/lib/finance";
import { costOnSide, moneyCards, salesSide, yearLabel, type LossTotal } from "@/lib/finance/my-money";
import { ticketFiguresFromTotals, type TicketTotals } from "@/lib/finance/sales-metrics";

const chiffre = (label: string, value: string | null, over: Partial<Figure> = {}): Figure =>
  ({
    key: "x",
    label,
    value,
    unit: "EUR",
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : "medium",
    warnings: [],
    ...over,
  }) as Figure;
const resultat = (over: Record<string, unknown> = {}) =>
  ({
    revenueHt: chiffre("CA HT", "1000"),
    grossMargin: chiffre("Marge", "700"),
    costOfGoods: chiffre("Coût", "300"),
    operatingResult: chiffre("Résultat", "123.456", {
      warnings: ["Estimation de gestion : ancienne phrase", "Loyer manquant"],
    }),
    laborCostRatio: chiffre("Labor cost", "30"),
    foodCostRatio: chiffre("Food cost", "20", { warnings: ["Inventaire ancien"] }),
    beverageCostRatio: chiffre("Coût boissons", null),
    chargesByCategory: [
      { category: "payroll", amountHt: "300.005" },
      { category: "food", amountHt: "200" },
      { category: "beverage", amountHt: "50" },
    ],
    ...over,
  }) as unknown as OperatingResult;
const PERTES: LossTotal = { amountHt: "12.345", count: 3, unvalued: 0, lastAt: "2026-12-01T10:00:00Z" };
const cartes = (...a: Parameters<typeof moneyCards>) => {
  const l = moneyCards(...a);
  return Object.fromEntries(l.map((c) => [c.key, c])) as Record<(typeof l)[number]["key"], (typeof l)[number]>;
};

describe("les huit cartes", () => {
  it("montants au centime, parts à un dixième, dans l'ordre, une baisse des coûts est bonne", () => {
    const l = moneyCards(resultat(), PERTES);
    expect(l.map((c) => [c.key, c.amount.label, c.amount.value, c.share?.value ?? null, c.lowerIsBetter])).toEqual([
      ["revenue", "Chiffre d'affaires HT", "1000", null, false],
      ["profit", "Bénéfice avant impôt", "123.46", "12.3", false],
      ["gross_margin", "Marge brute", "700", "70.0", false],
      ["payroll", "Masse salariale", "300.01", "30.0", true],
      ["purchases", "Coût d'achat", "300", "30.0", true],
      ["food", "Coût nourriture", "200.00", "20.0", true],
      ["drinks", "Boissons (coût)", "50.00", "5.0", true],
      ["losses", "Pertes", "12.35", "1.2", true],
    ]);
  });

  it("chaque côté sur ses propres ventes quand la caisse les distingue, sinon sur tout le CA", () => {
    const c = cartes(resultat(), PERTES, { foodHt: "800", drinksHt: "200" });
    expect([c.food.share?.value, c.food.shareBase, c.food.share?.label]).toEqual([
      "25.0",
      "CA nourriture",
      "Coût nourriture (part du CA nourriture)",
    ]);
    expect([c.drinks.share?.value, c.drinks.shareBase]).toEqual(["25.0", "CA boissons"]);
    expect(c.food.share?.formula).toBe("Coût nourriture ÷ CA nourriture HT × 100, arrondi à 0,1");
    const moitie = cartes(resultat(), PERTES, { foodHt: "800", drinksHt: null });
    expect([moitie.food.share?.value, moitie.food.shareBase]).toEqual(["20.0", undefined]);
  });

  it("donnée absente : « Donnée manquante », jamais zéro ; pas de part sans ventes", () => {
    const c = cartes(resultat({ chargesByCategory: [], operatingResult: chiffre("Résultat", null) }), {
      amountHt: null,
      count: 0,
      unvalued: 0,
      lastAt: null,
    });
    for (const k of ["food", "drinks", "payroll", "losses", "profit"] as const) {
      expect(c[k].amount.value, k).toBeNull();
      expect(c[k].share, k).toMatchObject({ value: null, status: "missing", reliability: "none" });
    }
    expect(c.food.amount).toMatchObject({ status: "missing", reliability: "none" });
    expect(c.food.amount.warnings).toEqual(["Coût nourriture : Donnée manquante sur la période.", "Inventaire ancien"]);
    expect(c.losses.amount).toMatchObject({ status: "missing", reliability: "none" });
    expect(c.losses.amount.warnings[0]).toBe("Aucune perte déclarée sur la période.");
    for (const ca of ["0", "-10", null])
      expect(cartes(resultat({ revenueHt: chiffre("CA HT", ca) }), PERTES).payroll.share?.value).toBeNull();
  });

  it("montant connu dont le ratio manque : estimé et peu fiable, jamais « manquant »", () => {
    const c = cartes(resultat(), PERTES);
    expect(c.drinks.amount).toMatchObject({ value: "50.00", status: "estimated", reliability: "low" });
    expect(c.food.amount).toMatchObject({
      status: "estimated",
      reliability: "medium",
      warnings: ["Inventaire ancien"],
    });
  });

  it("pertes sans prix dites et moins fiables ; phrase de gestion écrite une seule fois", () => {
    const c = (unvalued: number) => cartes(resultat(), { ...PERTES, unvalued }).losses.amount;
    expect([c(0).reliability, c(0).warnings.length]).toEqual(["high", 1]);
    expect(c(1).warnings[0]).toBe("1 perte sans prix d'achat connu, non comptée dans le montant.");
    expect(c(2).warnings[0]).toBe("2 pertes sans prix d'achat connu, non comptées dans le montant.");
    expect(c(1).reliability).toBe("low");
    expect(cartes(resultat(), PERTES).profit.amount.warnings).toEqual([
      "Loyer manquant",
      "Estimation de gestion : ne remplace pas le résultat comptable établi dans Pennylane.",
    ]);
  });
});

describe("nourriture ou boissons", () => {
  it("coût d'un côté sur ses ventes à deux décimales ; ratio d'origine sinon", () => {
    const r = resultat();
    expect(costOnSide(r, { foodHt: "600", drinksHt: "400" }, "food")).toMatchObject({
      value: "33.33",
      formula: "Food cost HT ÷ CA nourriture HT × 100",
    });
    for (const s of [
      null,
      { foodHt: null, drinksHt: "1" },
      { foodHt: "0", drinksHt: "1" },
      { foodHt: "-5", drinksHt: "1" },
    ])
      expect(costOnSide(r, s, "food").value).toBe("20");
    // Ratio inconnu : il le reste, même si les ventes de boissons sont connues.
    expect(costOnSide(r, { foodHt: "600", drinksHt: "400" }, "beverage").value).toBeNull();
    const connu = resultat({ beverageCostRatio: chiffre("Coût boissons", "5") });
    expect(costOnSide(connu, { foodHt: "600", drinksHt: "400" }, "beverage").value).toBe("12.50");
    expect(costOnSide(resultat({ chargesByCategory: [] }), { foodHt: "600", drinksHt: "1" }, "food").value).toBe("20");
  });

  it("catégories de caisse", () => {
    const cotes = (l: string[]) => l.map((c) => salesSide(c));
    expect(cotes(["Bières pression", "THÉS", "Bar", "Les cafés", "Jus d'orange", "Boissons chaudes"])).toEqual(
      Array(6).fill("drinks"),
    );
    expect(cotes(["Gâteau", "Plat chaud", "Jus de viande", "Café gourmand", "Bar à huîtres", "Fruits"])).toEqual(
      Array(6).fill("food"),
    );
    expect([salesSide(""), salesSide("  "), salesSide(null)]).toEqual([null, null, null]);
  });

  it("libellé d'année", () => {
    expect(yearLabel({ from: "2025-01-01", to: "2025-12-31" })).toBe("2025");
    expect(yearLabel({ from: "2025-07-01", to: "2026-06-30" })).toBe("2025-26");
  });
});

describe("tickets depuis les totaux de la base", () => {
  const de = (over: Partial<TicketTotals>) =>
    ticketFiguresFromTotals({
      period: { from: "2026-12-01", to: "2026-12-31" },
      totals: {
        tickets: 3,
        ttc: "100",
        ht: "90.005",
        lines: 6,
        v1Lines: 0,
        statuses: ["real_validated"],
        batchIds: ["b1"],
        ...over,
      },
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-28T10:00:00.000Z",
    });
  it("ticket moyen au centime ; fiabilité et réserve selon le format du fichier", () => {
    const v2 = de({});
    expect([v2.tickets.value, v2.averageTicketTtc.value, v2.averageTicketHt.value]).toEqual(["3", "33.33", "30.00"]);
    for (const f of Object.values(v2)) expect(f).toMatchObject({ reliability: "high", warnings: [] });
    expect(v2.tickets.formula).toMatch(/ — numéros de ticket réels \(format v2\)$/);
    expect(v2.tickets.evidence).toEqual(["import:b1"]);
    const v1 = de({ v1Lines: 6 });
    expect(v1.tickets.reliability).toBe("medium");
    expect(v1.tickets.warnings).toHaveLength(1);
    expect(v1.tickets.warnings[0]).toMatch(/^Suppose que la colonne/);
    expect(v1.tickets.formula).toMatch(/distincts$/);
    const mele = de({ v1Lines: 1 });
    expect(mele.tickets.warnings[0]).toMatch(/^1 ligne au format v1 sur 6 : pour elles, suppose que la colonne/);
    expect(mele.averageTicketTtc.formula).toMatch(/ — numéros de ticket réels pour les lignes au format v2$/);
    expect(mele.averageTicketHt.reliability).toBe("medium");
  });
  it("aucune vente : manquant avec sa raison ; ventes sans ticket : pas de moyenne", () => {
    for (const f of Object.values(de({ tickets: 0, lines: 0, ttc: "0", ht: "0", statuses: [], batchIds: [] })))
      expect(f).toMatchObject({
        value: null,
        status: "missing",
        reliability: "none",
        warnings: ["Aucune vente importée sur la période."],
      });
    const sans = de({ tickets: 0 });
    expect([sans.tickets.value, sans.averageTicketTtc.value, sans.averageTicketHt.value]).toEqual(["0", null, null]);
    expect(sans.averageTicketTtc.status).toBe("missing");
  });
});
