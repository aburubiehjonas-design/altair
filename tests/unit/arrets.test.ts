import { describe, expect, it } from "vitest";
import { coveredBy, readSickDates, sickDatesText } from "@/lib/team/arrets";

describe("dates d'un arrêt envoyé depuis Mon espace (tour 201)", () => {
  const read = (from: string, to = "") => readSickDates(from, to, "2027-01-08");
  it("facultatives ; un seul jour quand la fin manque", () => {
    expect(read("")).toBeNull();
    expect(read("2027-01-08")).toEqual({ from: "2027-01-08", to: "2027-01-08" });
    expect(read(" 2027-01-08 ", "2027-01-12")).toEqual({ from: "2027-01-08", to: "2027-01-12" });
  });
  it("dates qui ne tiennent pas debout : dites, jamais corrigées", () => {
    expect(read("", "2027-01-12")).toMatch(/premier jour/);
    expect(read("2027-01-12", "2027-01-08")).toMatch(/précède/);
    expect(read("2026-01-08", "2027-01-12")).toMatch(/l'année/);
    expect(read("2027-02-30")).toMatch(/invalides/);
    expect(read("2027-01-08", "2029-01-08")).toMatch(/un an/);
  });
  it("texte et couverture", () => {
    const d = { from: "2027-01-08", to: "2027-01-10" };
    expect(sickDatesText(d)).toBe("Du 08/01/2027 au 10/01/2027");
    expect(sickDatesText({ from: d.from, to: d.from })).toBe("Le 08/01/2027");
    expect(coveredBy(d, new Set(["2027-01-08", "2027-01-10"]))).toBe(false);
    expect(coveredBy(d, new Set(["2027-01-08", "2027-01-09", "2027-01-10"]))).toBe(true);
  });
});
