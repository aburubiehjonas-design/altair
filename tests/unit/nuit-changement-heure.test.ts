import { describe, expect, it } from "vitest";
import { plannedMinutes } from "@/lib/team/clock";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { workedMinutes } from "@/lib/team/planning";

const night = (date?: string) => ({
  date,
  startTime: "18:00",
  endTime: "04:00",
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: null,
});

/** Un service prévu la nuit du changement d'heure dure le temps écoulé, au planning comme en paie (tour 151). */
describe("service prévu la nuit du changement d'heure", () => {
  it.each([
    ["2026-03-28", 540],
    ["2026-10-24", 660],
    ["2027-03-27", 540],
    ["2027-10-30", 660],
    ["2027-01-16", 600],
  ])("%s : %i minutes partout", (date, minutes) => {
    expect(workedMinutes(night(date))).toBe(minutes);
    expect(plannedMinutes(night(date))).toBe(minutes);
    expect(chooseDayMinutes([night(date)], [], { plannedFallback: "any" }).minutes).toBe(minutes);
  });

  it("sans date connue, les heures affichées", () => {
    expect(plannedMinutes(night())).toBe(600);
  });
});
