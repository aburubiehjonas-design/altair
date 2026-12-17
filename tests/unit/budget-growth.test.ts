import { describe, expect, it } from "vitest";
import { dayTarget, parseGrowthPct, targetsFromBase } from "@/lib/finance";

describe("objectifs depuis l'historique (FIN-BUDGET-002)", () => {
  it("lit le pourcentage d'évolution, borné de −90 à +500", () => {
    expect(parseGrowthPct("5")).toBe("5.00");
    expect(parseGrowthPct("+7,5 %")).toBe("7.50");
    expect(parseGrowthPct("-3")).toBe("-3.00");
    expect(parseGrowthPct("-95")).toBeNull();
    expect(parseGrowthPct("600")).toBeNull();
    expect(parseGrowthPct("abc")).toBeNull();
    expect(parseGrowthPct("")).toBeNull();
  });

  it("CA et couverts × (1 + g), charges variables au même ratio, charges fixes inchangées", () => {
    const t = targetsFromBase(
      {
        revenueHt: "10000",
        covers: "400",
        chargesHt: "8000",
        food: "2800",
        beverage: "700",
        payroll: "3500",
        days: 31,
      },
      31,
      "10",
    );
    expect(t).toMatchObject({
      revenueHt: "11000.00",
      covers: 440,
      foodCostPct: "28.00",
      beverageCostPct: "7.00",
      laborCostPct: "35.00",
      dayFactor: "1.0000",
      missing: [],
    });
    // fixes 1 000 + variables 7 000 × 1,1 = 8 700
    expect(t).toMatchObject({ chargesHt: "8700.00", fixedChargesHt: "1000.00", variableChargesHt: "7700.00" });
  });

  it("ajuste au nombre de jours (février 28 j contre janvier 31 j)", () => {
    const t = targetsFromBase(
      { revenueHt: "3100", covers: "310", chargesHt: "1000", food: null, beverage: null, payroll: null, days: 31 },
      28,
      "0",
    );
    expect(t).toMatchObject({
      revenueHt: "2800.00",
      covers: 280,
      chargesHt: "903.23",
      foodCostPct: null,
      dayFactor: "0.9032",
    });
    expect(t.missing).toEqual(["foodCostPct", "beverageCostPct", "laborCostPct"]);
  });

  it("donnée de base absente : Donnée manquante, jamais 0", () => {
    const t = targetsFromBase(
      { revenueHt: null, covers: null, chargesHt: null, food: "100", beverage: null, payroll: null, days: 30 },
      30,
      "5",
    );
    expect(t).toMatchObject({ revenueHt: null, covers: null, chargesHt: null, foodCostPct: null });
    expect(dayTarget(null, "5")).toBeNull();
    expect(dayTarget("1234.56", "-10")).toBe("1111.10");
  });
});
