import { describe, expect, it } from "vitest";
import { contractEndedBefore, leftOn, monthAfterContract } from "@/lib/team/hr";

const c = (startDate: string, endDate: string | null, endReason: string | null = null) => ({
  startDate,
  endDate,
  endReason,
});

describe("Fin de contrat vue par Mon espace (appli Planning, tours 74 et 75)", () => {
  const cdd = [c("2026-06-01", "2026-12-20")];
  it("dernier jour inclus, date de fin rendue ensuite", () => {
    expect(contractEndedBefore(cdd, "2026-12-20")).toBeNull();
    expect(contractEndedBefore(cdd, "2026-12-21")).toBe("2026-12-20");
    expect(contractEndedBefore([], "2026-12-21")).toBeNull();
    expect(contractEndedBefore([c("2027-01-04", null)], "2026-12-21")).toBeNull();
  });
  it("un contrat fermé par un avenant n'est pas une fin", () => {
    expect(contractEndedBefore([c("2026-06-01", "2026-12-20", "avenant")], "2026-12-21")).toBeNull();
  });
  it("parti seulement si rien ne commence plus tard", () => {
    expect(leftOn(cdd, "2026-12-28")).toBe("2026-12-20");
    expect(leftOn(cdd, "2026-12-10")).toBeNull();
    expect(leftOn([...cdd, c("2027-01-04", null)], "2026-12-28")).toBeNull();
  });
  it("acompte : le mois de la fin reste possible, le suivant seulement si un contrat y commence", () => {
    expect(monthAfterContract(cdd, "2026-12-01", "2026-12-31")).toBeNull();
    expect(monthAfterContract(cdd, "2027-01-01", "2027-01-31")).toBe("2026-12-20");
    expect(monthAfterContract([...cdd, c("2027-01-15", null)], "2027-01-01", "2027-01-31")).toBeNull();
  });
});
