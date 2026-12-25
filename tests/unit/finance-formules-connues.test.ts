import { describe, expect, it } from "vitest";
import {
  DEFAULT_CORPORATE_TAX,
  Money,
  computeBreakEven,
  computeOperatingResult,
  computeSig,
  corporateTaxOnAnnual,
  costOfGoodsInputs,
  effectiveTaxRate,
  fromHT,
  fromTTC,
  moneyCards,
  targetsFromBase,
  vatByRate,
  type ExpenseInput,
  type SaleInput,
} from "@/lib/finance";
import { depreciationExpenses } from "@/lib/finance/depreciation";
import { estimateFees } from "@/lib/finance/fee-estimates";

/**
 * Audit 360° Finance (23/12/2026) : chaque formule vérifiée seule, sur un jeu dont le résultat est calculé à la main
 * (le calcul est écrit en commentaire). Un seul restaurant fictif, novembre 2026 (30 jours) :
 * CA 60 000 € HT (45 000 € de nourriture, 15 000 € de boissons), nourriture 13 500 €, boissons 3 300 €, personnel 21 000 €,
 * loyer 6 000 €, énergie 1 200 €, commissions bancaires 600 €.
 */
const NOV = { from: "2026-11-01", to: "2026-11-30" };
const NOW = "2026-12-01T08:00:00.000Z";
const sale = (date: string, amountHt: string, amountTtc: string, covers: number): SaleInput => ({
  id: `s-${date}-${amountHt}`,
  businessDate: date,
  amountHt,
  amountTtc,
  covers,
  status: "real_unvalidated",
  batchId: "b1",
});
const charge = (category: ExpenseInput["category"], amountHt: string, p = NOV): ExpenseInput => ({
  id: `c-${category}`,
  category,
  periodStart: p.from,
  periodEnd: p.to,
  amountHt,
  status: "real_unvalidated",
});
const CHARGES = [
  charge("food", "13500"),
  charge("beverage", "3300"),
  charge("payroll", "21000"),
  charge("rent", "6000"),
  charge("energy", "1200"),
  charge("bank_fees", "600"),
];
const result = (expenses = CHARGES) =>
  computeOperatingResult({
    period: NOV,
    now: NOW,
    isDemo: false,
    lastSyncAt: null,
    // 45 000 € à 10 % = 49 500 € TTC ; 15 000 € à 20 % = 18 000 € TTC ; 2 250 couverts.
    sales: [sale("2026-11-10", "45000", "49500", 1500), sale("2026-11-20", "15000", "18000", 750)],
    expenses,
  });

describe("Chiffre d'affaires et TVA", () => {
  it("CA HT, CA TTC, couverts et ticket moyen TTC", () => {
    const r = result();
    expect([r.revenueHt.value, r.revenueTtc.value, r.covers.value]).toEqual(["60000.00", "67500.00", "2250"]);
    expect(r.averageTicketTtc.value).toBe("30.00"); // 67 500 ÷ 2 250
  });

  it("TVA par taux : 2,1 %, 5,5 %, 10 % et 20 %, dans les deux sens", () => {
    const by = vatByRate([
      fromTTC(Money.of("110"), "0.10"), // 100 + 10
      fromTTC(Money.of("12.50"), "0.10"), // 11,36 + 1,14
      fromTTC(Money.of("7"), "0.20"), // 5,83 + 1,17
      fromHT(Money.of("100"), "0.055"), // 105,50
      fromHT(Money.of("10"), "0.021"), // 10,21
    ]);
    const row = (k: string) => [by.get(k)!.ht.toFixed(), by.get(k)!.vat.toFixed(), by.get(k)!.ttc.toFixed()];
    expect(row("0.1")).toEqual(["111.36", "11.14", "122.50"]);
    expect(row("0.2")).toEqual(["5.83", "1.17", "7.00"]);
    expect(row("0.055")).toEqual(["100.00", "5.50", "105.50"]);
    expect(row("0.021")).toEqual(["10.00", "0.21", "10.21"]);
  });

  it("arrondi au centime, demi vers le haut, sans dérive : 0,1 + 0,2 et 1 000 × 0,005", () => {
    expect(Money.of("0.1").add(Money.of("0.2")).toFixed()).toBe("0.30");
    expect(Money.of("1.005").round().toFixed()).toBe("1.01");
    expect(Money.of("-1.005").round().toFixed()).toBe("-1.01");
    expect(Money.sum(Array.from({ length: 1000 }, () => Money.of("0.005"))).toFixed()).toBe("5.00");
  });
});

describe("Ratios du restaurant", () => {
  it("food cost, beverage cost, coût du personnel et prime cost, en % du CA total", () => {
    const r = result();
    expect(r.foodCostRatio.value).toBe("22.50"); // 13 500 ÷ 60 000
    expect(r.beverageCostRatio.value).toBe("5.50"); // 3 300 ÷ 60 000
    expect(r.laborCostRatio.value).toBe("35.00"); // 21 000 ÷ 60 000
    expect(r.primeCostRatio.value).toBe("63.00"); // (13 500 + 3 300 + 21 000) ÷ 60 000
  });

  it("food cost et beverage cost du métier : chacun sur son propre CA", () => {
    const cards = moneyCards(
      result(),
      { amountHt: "120", unvalued: 0, lastAt: null } as Parameters<typeof moneyCards>[1],
      { foodHt: "45000.00", drinksHt: "15000.00" } as Parameters<typeof moneyCards>[2],
    );
    const share = (k: string) => cards.find((c) => c.key === k)!.share?.value;
    expect(share("food")).toMatch(/^30(\.0+)?$/); // 13 500 ÷ 45 000
    expect(share("drinks")).toMatch(/^22(\.0+)?$/); // 3 300 ÷ 15 000
    expect(share("losses")).toMatch(/^0\.20?$/); // 120 ÷ 60 000
  });

  it("coût matière, marge brute, charges, résultat et marge opérationnelle", () => {
    const r = result();
    expect(r.costOfGoods.value).toBe("16800.00");
    expect([r.grossMargin.value, r.grossMarginRate.value]).toEqual(["43200.00", "72.00"]);
    expect(r.chargesHt.value).toBe("45600.00");
    expect([r.operatingResult.value, r.operatingMargin.value]).toEqual(["14400.00", "24.00"]);
  });

  it("prorata : une charge trimestrielle compte pour ses jours (30 ÷ 92)", () => {
    const r = result([charge("rent", "9200", { from: "2026-10-01", to: "2026-12-31" })]);
    expect(r.chargesHt.value).toBe("3000.00");
  });

  it("coût matière entre deux inventaires = stock initial + achats − stock final", () => {
    const inv = (id: string, countDate: string, food: string, beverage: string) => ({
      id,
      establishmentId: "e1",
      countDate,
      byCategory: { food, beverage },
    });
    const buy = (invoiceId: string, category: "food" | "beverage", amountHt: string) => ({
      invoiceId,
      establishmentId: "e1",
      category,
      date: "2026-11-12",
      amountHt,
      status: "real_unvalidated" as const,
    });
    const { expenses } = costOfGoodsInputs({
      period: NOV,
      establishmentIds: ["e1"],
      inventories: [inv("i0", "2026-10-31", "2000", "900"), inv("i1", "2026-11-30", "2500", "600")] as never,
      purchases: [buy("f1", "food", "14000"), buy("f2", "beverage", "3000")] as never,
    });
    const r = result(expenses);
    // Nourriture 2 000 + 14 000 − 2 500 = 13 500 ; boissons 900 + 3 000 − 600 = 3 300.
    expect([r.foodCostRatio.value, r.beverageCostRatio.value, r.costOfGoods.value]).toEqual([
      "22.50",
      "5.50",
      "16800.00",
    ]);
  });
});

describe("Seuil de rentabilité", () => {
  it("charges fixes ÷ taux de marge sur coûts variables, point mort et marge de sécurité", () => {
    const r = result();
    const b = computeBreakEven({
      period: NOV,
      revenueHt: r.revenueHt.value,
      revenueStatus: "real_unvalidated",
      chargesByCategory: r.chargesByCategory,
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(b.fixedCharges.value).toBe("28200.00"); // 21 000 + 6 000 + 1 200
    expect(b.variableCharges.value).toBe("17400.00"); // 13 500 + 3 300 + 600
    expect(b.contributionMarginRate.value).toBe("71.00"); // 42 600 ÷ 60 000
    expect(b.breakEvenRevenue.value).toBe("39718.31"); // 28 200 ÷ 0,71
    expect([b.breakEvenDay, b.breakEvenDate, b.reached]).toEqual([20, "2026-11-20", true]); // 39 718,31 ÷ 2 000 par jour
    expect(b.safetyMargin.value).toBe("33.80"); // (60 000 − 39 718,31) ÷ 60 000
  });
});

describe("Impôt sur les sociétés, amortissement, commissions, budget", () => {
  it("IS : 15 % jusqu'à 42 500 €, 25 % au-delà ; rien sur une perte", () => {
    const tax = (v: string, s = DEFAULT_CORPORATE_TAX) => corporateTaxOnAnnual(Money.of(v), s).toFixed();
    expect([tax("40000"), tax("42500"), tax("100000"), tax("-5000")]).toEqual([
      "6000.00",
      "6375.00",
      "20750.00", // 6 375 + 57 500 × 25 %
      "0.00",
    ]);
    expect(tax("100000", { ...DEFAULT_CORPORATE_TAX, reducedRateEligible: false })).toBe("25000.00");
    // 50 000 € sur 182,5 jours = 100 000 € par an, soit 20,75 %.
    const e = effectiveTaxRate(Money.of("20000"), 73, DEFAULT_CORPORATE_TAX);
    expect([e.annualisedProfit, e.annualTax, Money.of(e.ratePct!).toFixed()]).toEqual([
      "100000.00",
      "20750.00",
      "20.75",
    ]);
  });

  it("dotation : 7 304 € sur 4 ans (1 461 jours) = 150 € environ pour 30 jours", () => {
    const [d] = depreciationExpenses(
      [
        {
          id: "four",
          establishmentId: "e1",
          acquiredOn: "2025-01-01",
          amountHt: "7305",
          usefulLifeMonths: 48,
          disposedOn: null,
        },
      ],
      NOV,
    );
    expect([d!.periodStart, d!.periodEnd]).toEqual(["2025-01-01", "2028-12-31"]);
    expect(result([d!]).chargesHt.value).toBe("150.00"); // 7 305 ÷ 1 461 × 30
  });

  it("commission de plateforme : 30 % du TTC des ventes concernées + forfait mensuel au prorata", () => {
    const f = estimateFees({
      period: { from: "2026-11-01", to: "2026-11-15" },
      real: [],
      rules: [
        {
          id: "r1",
          establishmentId: "e1",
          kind: "plateforme",
          label: "Livraison",
          ratePct: "30",
          basis: "ttc",
          matchChannel: null,
          matchPayment: "uber",
          fixedMonthlyHt: "60",
          validFrom: "2026-01-01",
          validTo: null,
        },
      ],
      sales: [
        { m: "Uber Eats", ttc: "110" },
        { m: "CB", ttc: "999" },
      ].map((x) => ({
        establishmentId: "e1",
        businessDate: "2026-11-05",
        amountHt: "100",
        amountTtc: x.ttc,
        channel: null,
        paymentMethod: x.m,
      })),
    });
    expect(Money.of(f.detail[0]!.amountHt).toFixed()).toBe("63.00"); // 110 × 30 % + 60 ÷ 30 × 15
  });

  it("budget : base de 30 jours, mois visé de 31 jours, +10 %", () => {
    const t = targetsFromBase(
      {
        revenueHt: "60000",
        covers: "2250",
        chargesHt: "45600",
        food: "13500",
        beverage: "3300",
        payroll: "21000",
        days: 30,
      },
      31,
      "10",
    );
    expect(t.revenueHt).toBe("68200.00"); // 60 000 × 31/30 × 1,1
    expect(t.covers).toBe(2558); // 2 250 × 31/30 × 1,1 = 2 557,5
    // Fixes 7 800 × 31/30 = 8 060 ; variables 37 800 × 31/30 × 1,1 = 42 966.
    expect([t.fixedChargesHt, t.variableChargesHt, t.chargesHt]).toEqual(["8060.00", "42966.00", "51026.00"]);
    expect([t.foodCostPct, t.beverageCostPct, t.laborCostPct]).toEqual(["22.50", "5.50", "35.00"]);
  });
});

describe("Soldes intermédiaires de gestion", () => {
  const line = (number: string, debits: string, credits: string) => ({ number, label: "", debits, credits });

  it("EBE = valeur ajoutée − impôts − personnel ; intérêts d'emprunt sous l'EBE ; capital hors résultat", () => {
    const s = computeSig([
      line("706000", "0", "60000"),
      line("601000", "16800", "0"),
      line("613000", "6000", "0"),
      line("606100", "1200", "0"),
      line("627000", "600", "0"),
      line("633000", "400", "0"),
      line("641000", "15000", "0"),
      line("645000", "6000", "0"),
      line("681100", "1500", "0"),
      line("661100", "250", "0"),
      line("164000", "2000", "80000"),
    ]);
    expect(s.valeurAjoutee).toBe("35400.00"); // 60 000 − 16 800 − 6 000 − 1 200 − 600
    expect(s.ebe).toBe("14000.00"); // 35 400 − 400 − 21 000
    expect(s.resultatExploitation).toBe("12500.00"); // − 1 500 de dotation
    expect(s.resultatNet).toBe("12250.00"); // − 250 d'intérêts, jamais les 2 000 € de capital
  });

  it("aucun compte de charge ou de produit n'est oublié : chacun pèse exactement une fois sur le résultat net (C19-010)", () => {
    const lost: string[] = [];
    for (let n = 600; n < 800; n++)
      for (const suffix of ["000", "100", "700", "900"]) {
        const isCharge = n < 700;
        const s = computeSig([line(`${n}${suffix}`, isCharge ? "1" : "0", isCharge ? "0" : "1")]);
        if (s.resultatNet !== (isCharge ? "-1.00" : "1.00")) lost.push(`${n}${suffix}`);
      }
    expect(lost).toEqual([]);
  });
});
