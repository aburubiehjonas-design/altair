import { describe, expect, it } from "vitest";
import { daysBetween, weeksOfMonth } from "@/lib/administratif/objectives";
import { contextSummary } from "@/lib/context/parsers";

// Signalé par le chantier RH (23/12) : une adresse « ?mois=9999-12 » faisait tourner ces boucles sans fin.
describe("dates extrêmes dans l'adresse", () => {
  it("le dernier mois de l'an 9999 se découpe et s'arrête", () => {
    expect(daysBetween("9999-12-30", "9999-12-31")).toEqual(["9999-12-30", "9999-12-31"]);
    expect(daysBetween("9999-12-31", "10000-01-05")).toEqual([]);
    expect(weeksOfMonth("2026-12")).toHaveLength(5);
    expect(daysBetween("2026-01-01", "2099-12-31").length).toBe(4_000);
  });
  it("le résumé de contexte compte les mois sans boucle sans fin", () => {
    const r = contextSummary(new Map(), new Map(), { from: "9999-11-01", to: "10000-02-01" });
    expect(r.months.length).toBeLessThanOrEqual(120);
    expect(r.months[0]?.month).toBe("9999-11");
    expect(
      contextSummary(new Map(), new Map(), { from: "2026-11-01", to: "2027-01-31" }).months.map((m) => m.month),
    ).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});
