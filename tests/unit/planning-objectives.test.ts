import { describe, expect, it } from "vitest";
import {
  averageHourlyRate,
  objectifEnVigueur,
  objectivesFromTarget,
  parseObjectiveInput,
} from "@/lib/finance/planning-objectives";

describe("objectifs du planning remplis depuis le CA visé et le % (v0.408)", () => {
  it("semaine 15 000 € à 25 % : coût, heures (arrondi bas) et productivité", () => {
    expect(objectivesFromTarget("15000", "25", "18")).toEqual({ cost: "3750.00", hours: "208", productivity: "72.12" });
  });
  it("mois 100 000 € à 25 %", () => {
    expect(objectivesFromTarget("100000", "25", "18")).toEqual({
      cost: "25000.00",
      hours: "1388",
      productivity: "72.05",
    });
  });
  it("sans coût horaire chargé : seul le coût est calculé ; CA ou % manquant : rien", () => {
    expect(objectivesFromTarget("15000", "25", null)).toEqual({ cost: "3750.00", hours: null, productivity: null });
    expect(objectivesFromTarget(null, "25", "18")).toBeNull();
    expect(objectivesFromTarget("15000", null, "18")).toBeNull();
    expect(objectivesFromTarget("15000", "120", "18")).toBeNull();
  });
  it("saisie française", () => {
    expect(parseObjectiveInput("15 000")).toBe("15000");
    expect(parseObjectiveInput("25,5 %")).toBe("25.5");
    expect(parseObjectiveInput("abc")).toBeNull();
    expect(parseObjectiveInput("")).toBeNull();
  });
  it("coût horaire moyen pondéré par la durée du contrat, charges comprises ; extras seulement à défaut", () => {
    // (12 × 35 + 15 × 39) ÷ 74 = 13,58 ; × 1,40 = 19,01
    expect(
      averageHourlyRate(
        [
          { rate: "12", weeklyHours: "35" },
          { rate: "15", weeklyHours: "39" },
          { rate: "30", weeklyHours: null },
        ],
        "40",
      ),
    ).toEqual({ gross: "13.58", loaded: "19.01", contracts: 2 });
    expect(
      averageHourlyRate(
        [
          { rate: "12", weeklyHours: null },
          { rate: "14", weeklyHours: null },
        ],
        null,
      ),
    ).toEqual({ gross: "13.00", loaded: null, contracts: 2 });
    expect(averageHourlyRate([], "40")).toBeNull();
  });
});

it("objectifEnVigueur : la dernière version qui fixe ou retire l'objectif décide (C02-202)", () => {
  const v = (maxWeeklyHours: string | null, ...clearedObjectives: string[]) => ({ maxWeeklyHours, clearedObjectives });
  expect(objectifEnVigueur([v(null), v("200.00")], "maxWeeklyHours")).toBe("200.00");
  expect(objectifEnVigueur([v(null), v(null, "maxWeeklyHours"), v("200.00")], "maxWeeklyHours")).toBeNull();
  expect(objectifEnVigueur([v("180.00"), v(null, "maxWeeklyHours"), v("200.00")], "maxWeeklyHours")).toBe("180.00");
  expect(objectifEnVigueur([v(null, "maxWeeklyCost"), v("200.00")], "maxWeeklyHours")).toBe("200.00");
  expect(objectifEnVigueur([], "maxWeeklyHours")).toBeNull();
});
