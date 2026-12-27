/** Audit 360° chantier 14 (C14-020) : calcul du coût d'ALTAIR, à la main d'un côté, par `Money` de l'autre. */
import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance/money";
import {
  activeInMonth,
  costCategoryLabel,
  costPerRestaurant,
  monthBalances,
  monthTotal,
  monthlyCost,
  monthlyRate,
  nextRenewal,
  restaurantsToCover,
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

describe("ce que les abonnements paient (C14-177)", () => {
  it("nombre de restaurants arrondi au-dessus, inconnu sans coût", () => {
    const price = Money.of("249");
    expect(restaurantsToCover(null, price)).toBeNull();
    expect(restaurantsToCover(Money.zero(), price)).toBe(0);
    expect(restaurantsToCover(Money.of("0.01"), price)).toBe(1);
    expect(restaurantsToCover(Money.of("249"), price)).toBe(1);
    expect(restaurantsToCover(Money.of("249.01"), price)).toBe(2);
    expect(restaurantsToCover(Money.of("10"), Money.zero())).toBeNull();
  });
  it("reste du mois : reçu moins coût, inconnu quand le coût l'est", () => {
    const rows = monthBalances(
      [
        { month: "2027-04", total: null },
        { month: "2027-05", total: Money.of("310.50") },
      ],
      [
        { month: "2027-04", receivedTtc: 29880 },
        { month: "2027-05", receivedTtc: 29880 },
      ],
    );
    expect(rows.map((r) => [r.received.toFixed(), r.left?.toFixed() ?? null])).toEqual([
      ["298.80", null],
      ["298.80", "-11.70"],
    ]);
  });
});

describe("prochaine échéance d'un coût annuel (C14-220)", () => {
  const c = (startedOn: string, endedOn: string | null = null, period = "an") => ({ startedOn, endedOn, period });
  it("anniversaire du début, le jour même compris ; 29 février ramené au 28", () => {
    expect(nextRenewal(c("2025-03-12"), "2026-12-27")).toBe("2027-03-12");
    expect(nextRenewal(c("2025-12-28"), "2026-12-27")).toBe("2026-12-28");
    expect(nextRenewal(c("2025-12-27"), "2026-12-27")).toBe("2026-12-27");
    expect(nextRenewal(c("2026-05-01"), "2026-12-27")).toBe("2027-05-01");
    expect(nextRenewal(c("2027-02-01"), "2026-12-27")).toBe("2027-02-01");
    expect(nextRenewal(c("2028-02-29"), "2028-03-01")).toBe("2029-02-28");
  });
  it("aucune pour un coût mensuel ou arrêté avant", () => {
    expect(nextRenewal(c("2025-03-12", null, "mois"), "2026-12-27")).toBeNull();
    expect(nextRenewal(c("2025-03-12", "2027-03-11"), "2026-12-27")).toBeNull();
  });
});
