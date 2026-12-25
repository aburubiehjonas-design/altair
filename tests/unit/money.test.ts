import { describe, expect, it } from "vitest";
import { Money, formatEUR, formatEURRond, FinancialInputError, toDecimal } from "@/lib/finance";

describe("Money — précision et arrondis", () => {
  it("évite l'erreur classique 0.1 + 0.2 des flottants", () => {
    expect(Money.of("0.1").add(Money.of("0.2")).toFixed()).toBe("0.30");
    expect(Money.of("0.1").add(Money.of("0.2")).equals(Money.of("0.3"))).toBe(true);
  });
  it("refuse les nombres flottants JavaScript", () => {
    expect(() => Money.of(0.1)).toThrow(FinancialInputError);
    expect(() => toDecimal(Number.NaN)).toThrow(FinancialInputError);
    expect(Money.of(12).toFixed()).toBe("12.00");
  });
  it("refuse les chaînes mal formées", () => {
    for (const bad of ["", "abc", "1,2", "1e5", "12.3.4", " "])
      expect(() => Money.of(bad)).toThrow(FinancialInputError);
  });
  it("arrondit demi vers le haut (arrondi commercial), y compris en négatif", () => {
    expect(Money.of("2.345").round().toFixed()).toBe("2.35");
    expect(Money.of("2.344999").round().toFixed()).toBe("2.34");
    expect(Money.of("-2.345").round().toFixed()).toBe("-2.35");
  });
  it("conserve la précision intermédiaire avant arrondi", () => {
    // 1/3 × 3 doit redonner exactement 1,00 après arrondi
    expect(Money.of("1").div(3).mul(3).round().toFixed()).toBe("1.00");
    // somme de 1 000 lignes à 0,333 = 333,00 et non 330 (arrondi prématuré)
    const sum = Money.sum(Array.from({ length: 1000 }, () => Money.of("0.333")));
    expect(sum.round().toFixed()).toBe("333.00");
  });
  it("convertit en unités mineures sans perte", () => {
    expect(Money.of("1234.565").toMinor()).toBe(123457n);
    expect(Money.fromMinor(123456n).toFixed()).toBe("1234.56");
  });
  it("C19-203 : un demi-centime exact né d'une division infinie monte au centime du dessus", () => {
    // 990,885 € exactement, calculé 990,88499… : 23 jours sur 92, puis la même part jour par jour.
    const share = Money.of("3963.54").mul(Money.of("23").div(92).amount);
    const third = Money.of("0.01").div(6);
    const sum = Money.sum([Money.of("2.00"), third, third, third]);
    expect([share, sum].map((m) => m.toFixed())).toEqual(["990.89", "2.01"]);
    expect([share, sum].map((m) => m.round().toFixed())).toEqual(["990.89", "2.01"]);
    expect(sum.toMinor()).toBe(201n);
    expect(sum.negate().toFixed()).toBe("-2.01");
    expect(Money.of("2.00499").toFixed()).toBe("2.00");
  });
  it("interdit la division par zéro", () => {
    expect(() => Money.of("10").div(0)).toThrow(/zéro/);
  });
  it("formate en français", () => {
    expect(formatEUR(Money.of("1234567.891"))).toBe("1 234 567,89 €");
    expect(formatEUR(Money.of("-5"))).toBe("−5,00 €");
  });
  it("à l'euro près : arrondi, jamais tronqué (C03-165)", () => {
    expect(formatEURRond(Money.of("12160.92"))).toBe(formatEUR(Money.of("12161")).replace(",00", ""));
    expect(formatEURRond(Money.of("4082.40"))).toBe(formatEUR(Money.of("4082")).replace(",00", ""));
    expect(formatEURRond(Money.of("0.50"))).toBe(formatEUR(Money.of("1")).replace(",00", ""));
  });
});
