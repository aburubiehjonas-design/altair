import { describe, expect, it } from "vitest";
import { resolvePunchDay, type ClockEventLite } from "@/lib/team/clock";

const paris = (iso: string) => new Date(`${iso}+01:00`);
const lastOf = (m: Record<string, ClockEventLite>) => (d: string) => m[d] ?? null;

describe("journée de service des services de nuit (v0.542, RH-05)", () => {
  it("arrivée 22 h le 24, départ 6 h le 25 : le départ va sur la journée du 24", () => {
    const l = lastOf({ "2026-11-24": { kind: "in", at: paris("2026-11-24T22:00:00") } });
    expect(resolvePunchDay(paris("2026-11-25T06:00:00"), "out", l)).toBe("2026-11-24");
    // État affiché par la borne à 6 h : la période ouverte de la veille.
    expect(resolvePunchDay(paris("2026-11-25T06:00:00"), null, l)).toBe("2026-11-24");
  });
  it("oubli de départ de plus de 16 h : la journée du jour", () => {
    const l = lastOf({ "2026-11-24": { kind: "in", at: paris("2026-11-24T10:00:00") } });
    expect(resolvePunchDay(paris("2026-11-25T09:00:00"), null, l)).toBe("2026-11-25");
  });
  it("ouverture à 4 h 30 après une journée terminée la veille : journée du calendrier, et sa pause aussi", () => {
    const veille = { "2026-11-24": { kind: "out" as const, at: paris("2026-11-24T15:00:00") } };
    expect(resolvePunchDay(paris("2026-11-25T04:30:00"), "in", lastOf(veille))).toBe("2026-11-25");
    const ouvert = lastOf({ ...veille, "2026-11-25": { kind: "in", at: paris("2026-11-25T04:30:00") } });
    expect(resolvePunchDay(paris("2026-11-25T04:50:00"), "break_start", ouvert)).toBe("2026-11-25");
  });
  it("sinon, la coupure de 5 h reste la règle", () => {
    expect(resolvePunchDay(paris("2026-11-25T02:00:00"), "in", lastOf({}))).toBe("2026-11-24");
    expect(resolvePunchDay(paris("2026-11-25T09:00:00"), "in", lastOf({}))).toBe("2026-11-25");
  });
});
