import { describe, expect, it } from "vitest";
import { startsOn } from "@/lib/services/team/my-employee";

describe("salarié invité avant son arrivée (tour 153)", () => {
  const today = "2026-12-28";
  const c = (startDate: string, endDate: string | null = null) => ({ startDate, endDate });
  it("annonce le premier contrat à venir, réembauche comprise", () => {
    expect(startsOn([c("2027-02-01"), c("2027-01-07")], today)).toBe("2027-01-07");
    expect(startsOn([c("2026-05-01", "2026-09-30"), c("2027-01-07")], today)).toBe("2027-01-07");
  });
  it("se tait quand un contrat court déjà, ou sans contrat à venir", () => {
    expect(startsOn([c("2026-12-28")], today)).toBeNull();
    expect(startsOn([c("2026-01-01", "2026-12-28"), c("2026-12-29")], today)).toBeNull();
    expect(startsOn([c("2026-01-01", "2026-12-01")], today)).toBeNull();
    expect(startsOn([], today)).toBeNull();
  });
});
