import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  budgetGauge,
  costCenterForFamily,
  guessCostCenter,
  needsApproval,
  weekBounds,
} from "@/lib/purchasing/cost-centers";

describe("Postes d'achat (v0.401)", () => {
  it("devine le poste d'après la famille", () => {
    expect(costCenterForFamily("Boissons")).toBe("bar");
    expect(costCenterForFamily("Vins et spiritueux")).toBe("bar");
    expect(costCenterForFamily("Hygiène et entretien")).toBe("entretien");
    expect(costCenterForFamily("Art de la table")).toBe("salle");
    expect(costCenterForFamily("Viandes et volailles")).toBe("cuisine");
    expect(costCenterForFamily("Fruits et légumes")).toBe("cuisine");
    expect(costCenterForFamily(null)).toBe("cuisine");
  });
  it("le poste du panier est celui qui pèse le plus en euros", () => {
    expect(
      guessCostCenter([
        { family: "Boissons", amountHt: Money.of("80") },
        { family: "Crèmerie", amountHt: Money.of("20") },
        { family: "Épicerie", amountHt: Money.of("30") },
      ]),
    ).toBe("bar");
    expect(guessCostCenter([])).toBe("cuisine");
  });
  it("semaine du lundi au dimanche", () => {
    expect(weekBounds("2026-12-13")).toEqual({ monday: "2026-12-07", sunday: "2026-12-13" });
    expect(weekBounds("2026-12-14")).toEqual({ monday: "2026-12-14", sunday: "2026-12-20" });
    expect(weekBounds("2027-01-01")).toEqual({ monday: "2026-12-28", sunday: "2027-01-03" });
  });
  it("jauge : ok, attention à 80 %, dépassé au-delà du budget, au centime", () => {
    expect(budgetGauge(null, Money.of("50"), Money.zero()).state).toBe("sans_budget");
    const ok = budgetGauge(Money.of("1000"), Money.of("500"), Money.zero(), Money.of("100"));
    expect([ok.state, ok.pct, ok.left!.toFixed()]).toEqual(["ok", 60, "400.00"]);
    expect(budgetGauge(Money.of("1000"), Money.of("700"), Money.zero(), Money.of("100")).state).toBe("attention");
    expect(budgetGauge(Money.of("1000"), Money.of("1000"), Money.zero()).state).toBe("attention");
    const over = budgetGauge(Money.of("1000"), Money.of("1000"), Money.zero(), Money.of("0.01"));
    expect([over.state, over.left!.toFixed()]).toEqual(["depasse", "-0.01"]);
  });
  it("validation seulement si budget et dépassement", () => {
    expect(needsApproval(null, Money.of("999"), Money.of("999"))).toBe(false);
    expect(needsApproval(Money.of("100"), Money.of("60"), Money.of("40"))).toBe(false);
    expect(needsApproval(Money.of("100"), Money.of("60"), Money.of("40.01"))).toBe(true);
  });
});
