import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { amortization, monthlyPayment, simulate, type ScenarioInput } from "@/lib/investments/rules";

const base: ScenarioInput = {
  price: "300000",
  fees: "25000",
  works: "40000",
  workingCapital: "15000",
  equity: "80000",
  loanRatePct: "4.5",
  loanYears: 7,
  revenueHt: "650000",
  ebe: "120000",
  adjustments: "10000",
  ownerPay: "40000",
  maintenanceCapex: "5000",
};

describe("investissements : règles", () => {
  it("mensualité d'un prêt amortissable, taux nul, prêt nul", () => {
    expect(monthlyPayment(Money.of("200000"), "4", 7).toFixed()).toBe("2733.76");
    expect(monthlyPayment(Money.of("100000"), "5", 5).toFixed()).toBe("1887.12");
    expect(monthlyPayment(Money.of("12000"), "0", 1).toFixed()).toBe("1000.00");
    expect(monthlyPayment(Money.zero(), "4", 7).toFixed()).toBe("0.00");
  });

  it("tableau d'amortissement : capital remboursé en entier, au centime", () => {
    const rows = amortization(Money.of("300000"), "4.5", 7);
    expect(rows).toHaveLength(7);
    expect(rows.at(-1)!.remaining).toBe("0.00");
    const capital = rows.reduce((t, r) => t.add(Money.of(r.principal)), Money.zero());
    expect(capital.toFixed()).toBe("300000.00");
    expect(rows[0]!.payments).toBe("50040.60");
  });

  it("simulation : besoin, emprunt, DSCR, multiple, capacité d'emprunt", () => {
    const s = simulate(base);
    expect(s).toMatchObject({
      needs: "380000.00",
      loan: "300000.00",
      monthly: "4170.05",
      annualDebt: "50040.60",
      adjustedEbe: "130000.00",
      available: "85000.00",
      dscr: "1.70",
      verdict: "confortable",
      multiple: "2.31",
      ebeMarginPct: "20.0",
      equityPct: "21.1",
    });
    expect(s.afterDebt).toBe("34959.40");
    expect(Number(s.maxLoanComfort)).toBeGreaterThan(407600);
    expect(Number(s.maxLoanComfort)).toBeLessThan(407700);
    expect(s.sensitivity.ebeMinus20).toBe("1.18");
  });

  it("EBE manquant : ratios inconnus, jamais zéro ; sans emprunt", () => {
    const s = simulate({ ...base, ebe: null });
    expect(s).toMatchObject({ dscr: null, verdict: "inconnu", multiple: null, available: null });
    expect(simulate({ ...base, equity: "400000" })).toMatchObject({
      loan: "0.00",
      verdict: "sans_emprunt",
      dscr: null,
    });
    expect(simulate({ ...base, ebe: "30000", adjustments: "0" }).verdict).toBe("insuffisant");
  });
});
