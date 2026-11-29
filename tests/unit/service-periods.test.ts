import { describe, expect, it } from "vitest";
import { clockMinutes, isClock, periodsOverlap, serviceAt } from "@/lib/finance";

describe("Horaires de service (FIN-SALES-003)", () => {
  const midi = { name: "Midi", start: "11:00", end: "15:00" };
  const soir = { name: "Soir", start: "18:30", end: "23:00" };
  const nuit = { name: "Nuit", start: "22:00", end: "02:00" };

  it("format HH:MM", () => {
    expect(isClock("09:05")).toBe(true);
    for (const bad of ["9:05", "24:00", "12:60", "12h30"]) expect(isClock(bad)).toBe(false);
    expect(clockMinutes("12:31:40")).toBe(751);
  });

  it("chevauchement, y compris d'une plage qui passe minuit ; plages contiguës acceptées", () => {
    expect(periodsOverlap(midi, soir)).toBe(false);
    expect(periodsOverlap(soir, nuit)).toBe(true);
    expect(periodsOverlap(nuit, { start: "01:00", end: "03:00" })).toBe(true);
    expect(periodsOverlap(nuit, { start: "02:00", end: "05:00" })).toBe(false);
    expect(periodsOverlap(midi, { start: "15:00", end: "18:00" })).toBe(false);
  });

  it("attribution d'une heure : début inclus, fin exclue, passage de minuit", () => {
    const periods = [midi, soir, { name: "Après", start: "23:00", end: "02:00" }];
    expect(serviceAt(periods, "11:00:00")).toBe("Midi");
    expect(serviceAt(periods, "15:00:00")).toBeNull();
    expect(serviceAt(periods, "23:30:00")).toBe("Après");
    expect(serviceAt(periods, "01:59:59")).toBe("Après");
    expect(serviceAt(periods, "02:00:00")).toBeNull();
  });
});
