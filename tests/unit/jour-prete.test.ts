import { describe, expect, it } from "vitest";
import { chooseDayMinutes, dayMinutesAcross } from "@/lib/team/day-hours";

// Salarié prêté : midi validé dans son restaurant (4 h), soir pointé dans l'autre et pas encore validé (3 h).
const shift = (establishmentId: string, startTime: string, endTime: string, validated: boolean) => ({
  establishmentId,
  date: "2026-06-02",
  startTime,
  endTime,
  breakMinutes: 0,
  actualStart: validated ? startTime : null,
  actualEnd: validated ? endTime : null,
  actualBreakMinutes: validated ? 0 : null,
  noShow: false,
  validatedAt: validated ? new Date("2026-06-03T08:00:00Z") : null,
});
const shifts = [shift("a", "10:00", "14:00", true), shift("b", "18:00", "22:00", false)];
const events = [
  { establishmentId: "b", kind: "in", at: new Date("2026-06-02T18:00:00+02:00"), status: "ok" },
  { establishmentId: "b", kind: "out", at: new Date("2026-06-02T21:00:00+02:00"), status: "ok" },
];

describe("journée partagée entre deux restaurants", () => {
  it("additionne les deux restaurants au lieu de ne garder que les pointages", () => {
    expect(chooseDayMinutes(shifts, events, { plannedFallback: "any" }).minutes).toBe(180); // l'ancien calcul
    expect(dayMinutesAcross(shifts, events, { plannedFallback: "any" })).toBe(420);
    expect(dayMinutesAcross(shifts, events, { plannedFallback: "published", published: false })).toBe(420);
    expect(dayMinutesAcross([], [], { plannedFallback: "any" })).toBe(0);
  });
});
