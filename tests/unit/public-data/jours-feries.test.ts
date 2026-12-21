import { describe, expect, it } from "vitest";
import api from "../../fixtures/jours-feries-api-2026-12-21.json";
import { departmentOf, publicHolidayOn, publicHolidays } from "@/lib/forecast/calendar";

describe("jours fériés recoupés avec l'API officielle calendrier.api.gouv.fr (réponse du 21/12/2026)", () => {
  it("métropole 2024 à 2031 : mêmes dates", () => {
    for (let y = 2024; y <= 2031; y++) {
      const ours = publicHolidays(y).map((h) => h.date);
      const theirs = Object.keys(api.m)
        .filter((d) => d.startsWith(`${y}-`))
        .sort();
      expect(ours).toEqual(theirs);
    }
  });

  it("Alsace-Moselle : Vendredi saint et 26 décembre en plus", () => {
    for (let y = 2024; y <= 2031; y++) {
      const extra = publicHolidays(y, "67")
        .map((h) => h.date)
        .filter((d) => !(d in api.m));
      expect(extra).toEqual(
        Object.keys(api.a)
          .filter((d) => d.startsWith(`${y}-`))
          .sort(),
      );
    }
    expect(publicHolidayOn("2027-03-26", "57")).toBe("Vendredi saint");
    expect(publicHolidayOn("2027-03-26", "75")).toBeNull();
    expect(publicHolidayOn("2027-12-26", "68")).toBe("Saint-Étienne");
    expect(publicHolidayOn("2027-12-26")).toBeNull();
  });

  it("département d'un code postal", () => {
    expect(departmentOf("75011")).toBe("75");
    expect(departmentOf("67000")).toBe("67");
    expect(departmentOf("20000")).toBe("2A");
    expect(departmentOf("20200")).toBe("2B");
    expect(departmentOf("97400")).toBe("974");
    expect(departmentOf("abc")).toBeNull();
  });
});
