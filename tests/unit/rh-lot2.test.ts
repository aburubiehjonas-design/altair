import { describe, expect, it } from "vitest";
import { clockGap, matchesPlan, missedClockDue } from "@/lib/team/emargement";

describe("RH lot 2 : pointage qui colle au planning (R-17)", () => {
  it("mesure l'écart en minutes, y compris autour de minuit", () => {
    expect(clockGap("09:00", "09:14")).toBe(14);
    expect(clockGap("23:55", "00:05")).toBe(10);
  });
  it("colle à un quart d'heure près à l'arrivée et au départ", () => {
    expect(matchesPlan({ start: "09:00", end: "15:00" }, { start: "08:52", end: "15:15" })).toBe(true);
    expect(matchesPlan({ start: "09:00", end: "15:00" }, { start: "09:16", end: "15:00" })).toBe(false);
    expect(matchesPlan({ start: "18:30", end: "23:30" }, { start: "18:30", end: "00:10" })).toBe(false);
  });
  it("une journée sans pointage ne colle jamais", () => {
    expect(matchesPlan({ start: "09:00", end: "15:00" }, null)).toBe(false);
  });
});

describe("RH lot 2 : oubli de pointage (R-18)", () => {
  it("rappel entre un quart d'heure et deux heures après le début", () => {
    expect(missedClockDue("09:00", "09:14")).toBe(false);
    expect(missedClockDue("09:00", "09:15")).toBe(true);
    expect(missedClockDue("09:00", "11:00")).toBe(true);
    expect(missedClockDue("09:00", "11:01")).toBe(false);
  });
  it("shift du soir : l'heure après minuit compte dans la même journée de service", () => {
    expect(missedClockDue("23:30", "00:10")).toBe(true);
    expect(missedClockDue("23:30", "23:00")).toBe(false);
  });
});
