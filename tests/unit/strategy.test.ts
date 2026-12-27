import { describe, expect, it } from "vitest";
import {
  baseGapsText,
  borrowableCapital,
  monthlyBase,
  monthlyPayment,
  simulateHire,
  simulateProfitGoal,
  simulateSecondSite,
  StrategyInputError,
  D,
  type StrategyBase,
} from "@/lib/finance";

/** 3 mois : 90 000 € HT, 3 000 couverts ; achats 27 000, commissions 900, salaires 30 000, loyer 9 000, autres 6 000. */
const base: StrategyBase = {
  period: { from: "2026-09-01", to: "2026-11-30" },
  months: 3,
  revenueHt: "90000",
  covers: 3000,
  revenueStatus: "real_unvalidated",
  chargesByCategory: [
    { category: "food", amountHt: "21000" },
    { category: "beverage", amountHt: "6000" },
    { category: "bank_fees", amountHt: "900" },
    { category: "payroll", amountHt: "30000" },
    { category: "rent", amountHt: "9000" },
    { category: "energy", amountHt: "6000" },
  ],
  employerChargePct: "42",
  lastSyncAt: null,
  isDemo: false,
  now: "2026-12-01T00:00:00Z",
};

describe("simulations stratégiques (FIN-STRATEGY-001 à 003)", () => {
  it("base mensuelle", () => {
    const b = monthlyBase(base)!;
    expect(b.revenue.toFixed(2)).toBe("30000.00");
    expect(b.result.toFixed(2)).toBe("5700.00");
    expect(b.marginRate.toFixed(2)).toBe("0.69");
    expect(b.avgTicket!.toFixed(2)).toBe("30.00");
    expect(monthlyBase({ ...base, revenueHt: null, revenueStatus: "missing" })).toBeNull();
  });

  it("commissions des plateformes et redevances : variables, comme pour le seuil de rentabilité (FIN-015)", () => {
    const b = monthlyBase({
      ...base,
      chargesByCategory: [
        ...base.chargesByCategory,
        { category: "platform_commissions", amountHt: "9000" },
        { category: "franchise_royalties", amountHt: "4500" },
      ],
    })!;
    // (27 000 + 900 + 9 000 + 4 500) ÷ 90 000 = 46 % de coûts variables.
    expect(b.marginRate.toFixed(2)).toBe("0.54");
    expect(b.otherFixed.toFixed(2)).toBe("5000.00");
  });

  it("embauche rentable dans un restaurant en perte : le verdict ne réclame pas un CA déjà saisi", () => {
    const loss = { ...base, chargesByCategory: [...base.chargesByCategory, { category: "other", amountHt: "30000" }] };
    expect(simulateHire(loss, { grossMonthly: "2000", extraRevenueHt: "5000" }).verdict).toMatch(
      /se paie avec le CA supplémentaire attendu, mais le résultat mensuel reste négatif/,
    );
    const underwater = { ...base, chargesByCategory: [{ category: "food", amountHt: "95000" }] };
    expect(simulateHire(underwater, { grossMonthly: "2000" }).verdict).toMatch(/^Non : /);
  });

  it("embauche : coût chargé, résultat après, CA et couverts à ajouter", () => {
    const r = simulateHire(base, { grossMonthly: "2000" });
    const f = Object.fromEntries(r.figures.map((x) => [x.key, x.value]));
    expect(f.hire_cost).toBe("2840.00");
    expect(f.hire_result_after).toBe("2860.00");
    expect(f.hire_revenue_needed).toBe("4115.94");
    expect(f.hire_covers_needed).toBe("138");
    expect(f.hire_payroll_pct_after).toBe("42.8");
    expect(r.verdict).toMatch(/^Oui, le résultat reste positif/);
    // Taux horaire × heures.
    const h = simulateHire(base, { hourlyGross: "12", weeklyHours: "35" });
    expect(h.figures[0]!.value).toBe("2584.40"); // 12 × 35 × 52 / 12 = 1 820 × 1,42
    // Sans taux de charges : Donnée manquante, jamais 0.
    const m = simulateHire({ ...base, employerChargePct: null }, { grossMonthly: "2000" });
    expect(m.figures[0]).toMatchObject({ value: null, status: "missing" });
    expect(() => simulateHire(base, { grossMonthly: "abc" })).toThrow(StrategyInputError);
    // C19-344 : « 2.000 » se lisait 2 € brut par mois.
    expect(() => simulateHire(base, { grossMonthly: "2.000" })).toThrow("écrivez 2 000 sans point");
    expect(() => simulateHire(base, { grossMonthly: "2 000,50", chargePct: "31.330" })).not.toThrow();
  });

  it("mensualités et capital empruntable (annuités constantes)", () => {
    expect(monthlyPayment(new D(100000), new D(0), 100).toFixed(2)).toBe("1000.00");
    const p = monthlyPayment(new D(100000), new D(4), 84);
    expect(p.toFixed(2)).toBe("1366.88");
    expect(borrowableCapital(p, new D(4), 84).toFixed(0)).toBe("100000");
  });

  it("deuxième restaurant : résultat du site, mensualité, retour et capacité", () => {
    const r = simulateSecondSite(base, {
      investmentHt: "300000",
      equity: "50000",
      loanRatePct: "4",
      loanYears: "7",
      rentHt: "2000",
    });
    const f = Object.fromEntries(r.figures.map((x) => [x.key, x.value]));
    expect(f.site2_revenue).toBe("30000.00");
    // Même ratios ; charges fixes 5 000 − 3 000 de loyer + 2 000 = 4 000 → résultat 30 000 − 9 300 − 10 000 − 4 000 = 6 700.
    expect(f.site2_result).toBe("6700.00");
    expect(f.site2_payment).toBe("3417.20");
    expect(f.site2_after_loan).toBe("3282.80");
    expect(f.site2_payback).toBe("45");
    expect(Number(f.site2_capacity)).toBeGreaterThan(300000);
    expect(r.verdict).toMatch(/tient dans votre capacité/);
    // FIN-017 : flux de trésorerie nommé comme tel ; hypothèses non saisies annoncées.
    const after = r.figures.find((x) => x.key === "site2_after_loan")!;
    expect(after.label).toBe("Trésorerie mensuelle disponible après échéance");
    expect(after.warnings.join(" ")).toMatch(/pas un résultat comptable/);
    expect(after.warnings.join(" ")).toMatch(
      /Hypothèses par défaut, à remplacer par les vôtres : 60 % du résultat consacré au remboursement, chiffre d'affaires égal/,
    );
    const all = simulateSecondSite(base, { investmentHt: "300000" }).figures[0]!.warnings.join(" ");
    expect(all).toMatch(/taux de l'emprunt 4 %, durée 7 ans/);
  });

  it("gagner 5 000 € de plus : effort levier par levier", () => {
    const r = simulateProfitGoal(base, null);
    const f = Object.fromEntries(r.figures.map((x) => [x.key, x.value]));
    expect(r.target).toBe("5000.00");
    expect(f.goal_food_cost).toBe("16.7");
    expect(f.goal_payroll).toBe("50.0");
    expect(r.figures.find((x) => x.key === "goal_payroll")!.warnings.join(" ")).toMatch(/irréaliste/);
    expect(f.goal_price).toBe("16.8");
  });
});

describe("charges absentes de la base (C19-121)", () => {
  it("nomme ce qui manque, rien quand la base est complète", () => {
    const full = { payroll: false, rent: false, goods: false, shortMonths: [] };
    const name = (m: string) => m;
    expect(baseGapsText(full, name)).toBeNull();
    expect(baseGapsText(undefined, name)).toBeNull();
    expect(baseGapsText({ ...full, payroll: true, rent: true }, name)).toBe(
      "aucun salaire, aucun loyer (si vous en payez un) sur la période",
    );
    expect(baseGapsText({ ...full, goods: true, shortMonths: ["2026-11"] }, name)).toBe(
      "aucun achat de marchandises sur la période ; factures d'achat sans doute incomplètes en 2026-11",
    );
  });
});
