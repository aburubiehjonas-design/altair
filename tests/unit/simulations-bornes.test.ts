import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance/decimal";
import {
  baseGapsText,
  borrowableCapital,
  monthlyBase,
  monthlyPayment,
  simulateHire,
  simulateProfitGoal,
  simulateSecondSite,
  type StrategyBase,
} from "@/lib/finance/strategy";

/** Simulations « embaucher », « 2e restaurant » et « gagner plus » : attendus calculés à la main (chantier 12, tour 160). */
const charges = (o: Record<string, string> = {}) =>
  Object.entries({
    food: "60000",
    beverage: "15000",
    bank_fees: "15000",
    payroll: "90000",
    rent: "30000",
    energy: "30000",
    ...o,
  }).map(([category, amountHt]) => ({ category, amountHt }));
/** Par mois : 100 000 € de CA, 30 000 € variables, 30 000 € de paie, 10 000 € de loyer, 10 000 € d'énergie, 20 000 € de résultat. */
const base = (o: Partial<StrategyBase> = {}): StrategyBase => ({
  period: { from: "2026-09-01", to: "2026-11-30" } as StrategyBase["period"],
  months: 3,
  revenueHt: "300000",
  covers: 12000,
  revenueStatus: "real_validated",
  chargesByCategory: charges(),
  employerChargePct: "40",
  lastSyncAt: null,
  isDemo: false,
  now: "2026-12-01T00:00:00Z",
  ...o,
});
const values = (figures: { key: string; value: string | null }[]) =>
  Object.fromEntries(figures.map((f) => [f.key.replace(/^(hire|site2|goal)_/, ""), f.value]));

it("base mensuelle, et rien sans chiffre d'affaires", () => {
  const m = monthlyBase(base())!;
  expect(
    [m.revenue, m.cogs, m.variable, m.payroll, m.rent, m.otherFixed, m.result, m.marginRate, m.avgTicket!].map(Number),
  ).toEqual([100000, 25000, 30000, 30000, 10000, 20000, 20000, 0.7, 25]);
  expect(monthlyBase(base({ covers: null }))!.avgTicket).toBeNull();
  expect(monthlyBase(base({ covers: 0 }))!.avgTicket).toBeNull();
  for (const o of [{ revenueHt: null }, { revenueHt: "0" }, { revenueStatus: "missing" as const }])
    expect(monthlyBase(base(o))).toBeNull();
});

it("charges qui manquent à la base, en une phrase", () => {
  const none = { payroll: false, rent: false, goods: false, shortMonths: [] };
  expect(baseGapsText(undefined, String)).toBeNull();
  expect(baseGapsText(none, String)).toBeNull();
  expect(baseGapsText({ ...none, payroll: true, goods: true }, String)).toBe(
    "aucun achat de marchandises, aucun salaire sur la période",
  );
  expect(baseGapsText({ ...none, rent: true, shortMonths: ["10", "11"] }, (m) => `mois ${m}`)).toBe(
    "aucun loyer (si vous en payez un) sur la période ; factures d'achat sans doute incomplètes en mois 10, mois 11",
  );
});

describe("embaucher", () => {
  it("2 000 € brut à 40 % de charges", () => {
    const r = simulateHire(base(), { grossMonthly: "2000" });
    expect(values(r.figures)).toEqual({
      cost: "2800.00",
      result_before: "20000.00",
      result_after: "17200.00",
      revenue_needed: "4000.00",
      covers_needed: "160",
      payroll_pct_before: "30.0",
      payroll_pct_after: "32.8",
    });
    expect(r.base).toEqual({ revenue: "100000.00", result: "20000.00", marginRate: "70.0" });
    expect(values(simulateHire(base(), { grossMonthly: "2001" }).figures).covers_needed).toBe("161");
    expect(
      values(simulateHire(base(), { grossMonthly: "2000", extraRevenueHt: "4000" }).figures).payroll_pct_after,
    ).toBe("31.5");
  });
  it("taux horaire : heures × 52 ÷ 12", () => {
    const cost = (o: Parameters<typeof simulateHire>[1]) => values(simulateHire(base(), o).figures).cost;
    expect(cost({ hourlyGross: "12", weeklyHours: "35", chargePct: "0" })).toBe("1820.00");
    expect([cost({ hourlyGross: "12" }), cost({ weeklyHours: "35" }), cost({})]).toEqual([null, null, null]);
    expect(values(simulateHire(base({ employerChargePct: null }), { grossMonthly: "2000" }).figures).cost).toBeNull();
  });
  it("saisies aux limites", () => {
    const hire = (o: Parameters<typeof simulateHire>[1]) => () => simulateHire(base(), o);
    expect(hire({ hourlyGross: "12", weeklyHours: "48", chargePct: "100" })).not.toThrow();
    expect(hire({ hourlyGross: "12", weeklyHours: "49" })).toThrow("au plus 48");
    expect(hire({ grossMonthly: "1", chargePct: "101" })).toThrow("au plus 100");
    expect(hire({ grossMonthly: "-1" })).toThrow("au moins 0");
    expect(hire({ grossMonthly: "abc" })).toThrow("nombre attendu");
    expect(hire({ grossMonthly: "2.500" })).toThrow("sans point");
  });
  it("réponse en une phrase, selon le résultat avant et après", () => {
    const say = (o: Parameters<typeof simulateHire>[1], b: Record<string, string> = {}) =>
      simulateHire(base({ chargesByCategory: charges(b) }), o).verdict;
    expect(say({ grossMonthly: "2000", extraRevenueHt: "4000" })).toContain("se paie seule");
    expect(say({ grossMonthly: "2000", extraRevenueHt: "3999" })).toContain("mais il baisse");
    expect(say({ grossMonthly: "20000", chargePct: "0" })).toContain("mais il baisse");
    expect(say({ grossMonthly: "20001", chargePct: "0" })).toContain("environ 28 573 € HT");
    const loss = { payroll: "180000" };
    expect(say({ grossMonthly: "2000", extraRevenueHt: "4000" }, loss)).toContain("reste négatif");
    expect(say({ grossMonthly: "2000" }, loss)).toContain("environ 4 000 € HT");
    expect(say({ grossMonthly: "2000" }, { food: "270000" })).toContain("aucune vente en plus");
    expect(say({})).toBeNull();
  });
});

describe("deuxième restaurant", () => {
  const input = {
    revenueRatioPct: "50",
    rentHt: "5000",
    investmentHt: "120000",
    equity: "20000",
    loanRatePct: "0",
    loanYears: "10",
    repaymentSharePct: "50",
  };
  it("moitié du chiffre d'affaires, emprunt sans intérêt", () => {
    const r = simulateSecondSite(base(), input);
    expect(values(r.figures)).toEqual({
      revenue: "50000.00",
      result: "5000.00",
      payment: "833.33",
      after_loan: "4166.67",
      payback: "24",
      capacity: "320000.00",
    });
    expect(r.figures[0]!.warnings).toEqual([]);
    expect(r.verdict).toContain("tient dans votre capacité (environ 320 000 €)");
  });
  it("projet pile à la capacité, un euro de plus, ou payé par l'apport", () => {
    const site = (o: object) => simulateSecondSite(base(), { ...input, ...o });
    expect(site({ investmentHt: "320000" }).verdict).toContain("tient");
    expect(site({ investmentHt: "320001" }).verdict).toContain("dépasse");
    expect(values(site({ investmentHt: "20000" }).figures)).toMatchObject({ payment: "0.00", after_loan: "5000.00" });
    expect(values(site({ investmentHt: "120001" }).figures).payback).toBe("25");
  });
  it("sans saisie : hypothèses par défaut dites, loyer actuel repris", () => {
    const r = simulateSecondSite(base(), {});
    // 60 % de 20 000 € sur 84 mois à 4 % l'an.
    expect(values(r.figures)).toMatchObject({
      revenue: "100000.00",
      result: "20000.00",
      payment: null,
      capacity: "877911.33",
    });
    expect(r.verdict).toContain("jusqu'à environ 877 911 €");
    expect(r.figures[0]!.warnings).toHaveLength(2);
    expect(r.figures[0]!.warnings[0]).toContain(
      "4 %, durée 7 ans, 60 % du résultat consacré au remboursement, chiffre",
    );
  });
  it("aucun résultat : aucun emprunt possible", () => {
    const r = simulateSecondSite(base(), { ...input, revenueRatioPct: "100", rentHt: "30000" });
    expect(values(r.figures)).toMatchObject({ result: "0.00", payback: null, capacity: "0.00" });
    expect(r.figures[0]!.warnings).toHaveLength(1);
    expect(simulateSecondSite(base({ revenueHt: null }), input).verdict).toBeNull();
  });
  it("saisies aux limites", () => {
    const site = (o: object) => () => simulateSecondSite(base(), o);
    for (const o of [
      { revenueRatioPct: "300", loanRatePct: "20", loanYears: "25", repaymentSharePct: "100" },
      { revenueRatioPct: "1", loanYears: "1", repaymentSharePct: "10" },
    ])
      expect(site(o)).not.toThrow();
    for (const o of [
      { revenueRatioPct: "301" },
      { revenueRatioPct: "0" },
      { loanRatePct: "21" },
      { loanYears: "26" },
      { loanYears: "0" },
      { repaymentSharePct: "9" },
      { repaymentSharePct: "101" },
    ])
      expect(site(o), JSON.stringify(o)).toThrow(/au (plus|moins)/);
  });
});

it("mensualité et capital empruntable se répondent", () => {
  const n = (v: number) => new D(v);
  expect(monthlyPayment(n(100000), n(12), 12).toFixed(2)).toBe("8884.88");
  expect(
    borrowableCapital(
      n(100000)
        .times("0.01")
        .div(new D(1).minus(new D("1.01").pow(-12))),
      n(12),
      12,
    ).toFixed(2),
  ).toBe("100000.00");
  expect([monthlyPayment(n(12000), n(0), 12), borrowableCapital(n(1000), n(0), 12)].map(Number)).toEqual([1000, 12000]);
  expect(
    [
      monthlyPayment(n(0), n(4), 12),
      monthlyPayment(n(1000), n(4), 0),
      borrowableCapital(n(0), n(4), 12),
      borrowableCapital(n(1000), n(4), 0),
    ].map(Number),
  ).toEqual([0, 0, 0, 0]);
});

describe("gagner plus par mois", () => {
  it("5 000 € : l'effort demandé à chaque levier", () => {
    const r = simulateProfitGoal(base(), null);
    expect(r.target).toBe("5000.00");
    expect(values(r.figures)).toEqual({
      price: "5.3",
      covers: "7.1",
      food_cost: "5.0",
      payroll: "16.7",
      fixed: "25.0",
    });
  });
  it.each([
    ["goal_price", 14250],
    ["goal_covers", 21000],
    ["goal_food_cost", 8000],
    ["goal_payroll", 7500],
    ["goal_fixed", 8000],
  ])("%s : irréaliste seulement au-delà de %i €", (key, limit) => {
    const warned = (target: number) =>
      simulateProfitGoal(base(), String(target)).figures.find((f) => f.key === key)!.warnings.length;
    expect([warned(limit), warned(limit + 1)]).toEqual([0, 1]);
  });
  it("levier absent : pas de pourcentage inventé", () => {
    const none = simulateProfitGoal(
      base({ chargesByCategory: charges({ payroll: "0", rent: "0", energy: "0" }) }),
      "1",
    );
    expect(values(none.figures)).toMatchObject({ payroll: null, fixed: null });
    expect(
      values(simulateProfitGoal(base({ chargesByCategory: charges({ food: "270000" }) }), "1").figures).covers,
    ).toBeNull();
    expect(
      values(simulateProfitGoal(base({ chargesByCategory: charges({ bank_fees: "300000" }) }), "1").figures).price,
    ).toBeNull();
    expect(simulateProfitGoal(base({ revenueHt: null }), "1").base).toBeNull();
    expect(() => simulateProfitGoal(base(), "0")).toThrow("au moins 1");
  });
});
