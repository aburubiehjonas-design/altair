import { describe, expect, it } from "vitest";
import { apprenticeMinimum, apprenticeShare, professionalShare } from "@/lib/team/apprentice-pay";
import { belowMinimum } from "@/lib/team/minimum-wage";

describe("Salaire minimum d'un apprenti HCR (C02-237)", () => {
  it("suit l'année du contrat, changée au jour anniversaire", () => {
    const pct = (on: string) => apprenticeShare("2025-09-01", "2007-05-10", on)?.pct;
    expect([pct("2025-08-31"), pct("2026-08-31"), pct("2026-09-01"), pct("2027-09-01")]).toEqual([
      undefined,
      45,
      55,
      71,
    ]);
  });
  it("change de tranche d'âge au 1er du mois qui suit l'anniversaire", () => {
    const pct = (birth: string, on: string) => apprenticeShare("2026-01-05", birth, on)?.pct;
    expect([pct("2008-05-10", "2026-05-31"), pct("2008-05-10", "2026-06-01")]).toEqual([35, 45]);
    expect([pct("2005-06-01", "2026-06-30"), pct("2005-06-01", "2026-07-01")]).toEqual([45, 55]);
    expect(pct("2000-01-01", "2026-06-01")).toBe(100);
  });
  it("contrat commencé avant la grille : pas de contrôle", () => {
    expect(apprenticeShare("2025-07-31", "2007-05-10", "2026-12-01")).toBeNull();
  });
  it("compare le taux au pourcentage du SMIC, plus élevé que le niveau I", () => {
    expect(apprenticeMinimum("12.51", 55)).toBe("6.88");
    const c = { kind: "apprentissage", weeklyHours: "35", hourlyRateGross: "6.8700", monthlyGross: null };
    const check = (rate: string, birth: string | null, since: string | null) =>
      belowMinimum({ ...c, hourlyRateGross: rate }, birth, "2026-12-27", since);
    expect(check("6.8700", "2007-05-10", "2025-09-01")).toEqual({
      rate: "6.87",
      minimum: "6.88",
      source: "apprenti",
      level: "18 à 20 ans, 2e année, 55 %",
    });
    expect(check("6.8800", "2007-05-10", "2025-09-01")).toBeNull();
    expect(check("3.0000", null, "2025-09-01")).toBeNull();
    expect(check("3.0000", "2007-05-10", null)).toBeNull();
  });
});

describe("Salaire minimum en contrat de professionnalisation (C02-238)", () => {
  it("55 % avant 21 ans, 70 % au 1er du mois suivant, SMIC à 26 ans à la signature seulement", () => {
    const pct = (start: string, birth: string, on: string) => professionalShare(start, birth, on)?.pct;
    expect([
      pct("2026-01-05", "2005-03-03", "2026-03-31"),
      pct("2026-01-05", "2005-03-03", "2026-04-01"),
      pct("2026-01-05", "2000-03-03", "2026-12-01"),
      pct("2026-04-01", "2000-03-03", "2026-12-01"),
      pct("2026-04-01", "2000-03-03", "2026-03-31"),
    ]).toEqual([55, 70, 70, 100, undefined]);
  });
  it("compare au SMIC, et à 85 % du minimum HCR à partir de 26 ans", () => {
    const check = (rate: string, birth: string | null, level?: string, step?: string) =>
      belowMinimum(
        { kind: "professionnalisation", weeklyHours: "35", hourlyRateGross: rate, monthlyGross: null, level, step },
        birth,
        "2026-12-27",
        "2026-09-01",
      );
    expect(check("6.8700", "2007-05-10")).toMatchObject({ minimum: "6.88", source: "pro" });
    expect(check("6.8800", "2007-05-10")).toBeNull();
    expect(check("12.5000", "1995-01-01", "I", "1")).toMatchObject({
      minimum: "12.51",
      level: "26 ans et plus à la signature, SMIC",
    });
    const top = check("12.5100", "1995-01-01", "V", "3");
    expect(top?.level).toBe("26 ans et plus à la signature, 85 % du minimum HCR");
    expect(check(top!.minimum, "1995-01-01", "V", "3")).toBeNull();
    expect(check("3.0000", null)).toBeNull();
  });
});
