import { describe, expect, it } from "vitest";
import { apprenticeMinimum, apprenticeShare } from "@/lib/team/apprentice-pay";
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
