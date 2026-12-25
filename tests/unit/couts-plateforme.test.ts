/** Audit 360° chantier 14 (C14-020) : calcul du coût d'ALTAIR, à la main d'un côté, par `Money` de l'autre. */
import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance/money";
import {
  activeInMonth,
  costCategoryLabel,
  costPerRestaurant,
  monthTotal,
  monthlyCost,
  monthlyRate,
  underOneCent,
} from "@/lib/platform/costs";

const cost = (amount: string, period: string, startedOn: string, endedOn: string | null = null) => ({
  amount,
  period,
  startedOn,
  endedOn,
  category: "serveur",
});

describe("coûts d'ALTAIR", () => {
  it("un coût annuel est réparti en douze, sans perte d'arrondi", () => {
    expect(monthlyCost(cost("99.0000", "an", "2026-01-01")).toFixed()).toBe("8.25");
    expect(
      monthlyCost(cost("100", "an", "2026-01-01"))
        .mul(12)
        .toFixed(),
    ).toBe("100.00");
    expect(
      monthlyCost(cost("0.1", "mois", "2026-01-01"))
        .add(Money.of("0.2"))
        .toFixed(),
    ).toBe("0.30");
  });
  it("un mois compte dès qu'un jour est payé", () => {
    const c = cost("10", "mois", "2026-11-28", "2027-01-02");
    expect(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02"].map((m) => activeInMonth(c, m))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });
  it("sans coût enregistré : manquant, jamais 0 € ; un coût gratuit vaut bien 0 €", () => {
    expect(monthTotal([], "2026-12")).toBeNull();
    expect(monthTotal([cost("10", "mois", "2027-01-01")], "2026-12")).toBeNull();
    expect(monthTotal([cost("0", "mois", "2026-01-01")], "2026-12")!.toFixed()).toBe("0.00");
    expect(
      monthTotal([cost("12.50", "mois", "2026-01-01"), cost("120", "an", "2026-12-31")], "2026-12")!.toFixed(),
    ).toBe("12.82");
  });
  it("un prix changé en cours de mois n'est pas compté deux fois (C14-062)", () => {
    const lines = [cost("10", "mois", "2026-01-01", "2026-12-14"), cost("20", "mois", "2026-12-15")];
    // 14 jours à 10 € et 17 jours à 20 €, sur 31.
    expect(monthTotal(lines, "2026-12")!.toFixed()).toBe("15.48");
    expect(
      monthTotal(
        [cost("10", "mois", "2026-01-01", "2026-12-14"), cost("10", "mois", "2026-12-15")],
        "2026-12",
      )!.toFixed(),
    ).toBe("10.00");
    expect(monthTotal([cost("28", "mois", "2027-02-10", "2027-02-10")], "2027-02")!.toFixed()).toBe("1.00");
    expect(monthlyRate(lines, "2026-12-14")!.toFixed()).toBe("10.00");
    expect(monthlyRate(lines, "2026-12-24")!.toFixed()).toBe("20.00");
    expect(monthlyRate(lines, "2025-12-24")).toBeNull();
  });
  it("total pile sur un demi-centime : arrondi au centime supérieur (CA14-01)", () => {
    // 32,80 + 34,72 + 24,10 € par an, sur douze mois : 7,635 € par mois.
    const lines = ["32.80", "34.72", "24.10"].map((a) => cost(a, "an", "2026-01-01"));
    expect(monthTotal(lines, "2026-12")!.toFixed()).toBe("7.64");
  });
  it("par restaurant ouvert, manquant sans restaurant", () => {
    expect(costPerRestaurant(Money.of("22.50"), 9)!.toFixed()).toBe("2.50");
    expect(costPerRestaurant(Money.of("22.50"), 0)).toBeNull();
    expect(costPerRestaurant(null, 9)).toBeNull();
    expect(costCategoryLabel("ia")).toBe("Intelligence artificielle");
  });
  it("un coût réel sous le centime n'est jamais montré comme nul (C14-147)", () => {
    expect(underOneCent(costPerRestaurant(Money.of("5.16"), 2120)!)).toBe(true);
    expect(underOneCent(Money.of("0"))).toBe(false);
    expect(underOneCent(Money.of("0.01"))).toBe(false);
  });
});
