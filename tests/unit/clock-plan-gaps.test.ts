import { describe, expect, it } from "vitest";
import { buildSessions, compareWithPlan, planGaps } from "@/lib/team/clock";

const at = (iso: string) => new Date(iso);
const shift = { startTime: "11:00", endTime: "15:00", breakMinutes: 0 };

describe("pointeuse : écarts structurés avec le planning (planGaps)", () => {
  it("retard, départ anticipé, heures prévues et travaillées", () => {
    const s = buildSessions([
      { kind: "in", at: at("2026-11-28T11:12:00+01:00") },
      { kind: "out", at: at("2026-11-28T14:40:00+01:00") },
    ]).sessions;
    const g = planGaps([shift], s, at("2026-11-28T16:00:00+01:00"), "2026-11-28");
    expect(g).toMatchObject({
      noShift: false,
      noClock: false,
      firstStart: "11:00",
      lateMinutes: 12,
      earlyMinutes: 20,
      openSession: false,
      workedMinutes: 208,
      plannedMinutes: 240,
      overtimeMinutes: -32,
    });
  });

  it("période ouverte : départ non pointé, pas d'heures supplémentaires calculées", () => {
    const s = buildSessions([{ kind: "in", at: at("2026-11-28T10:55:00+01:00") }]).sessions;
    const g = planGaps([shift], s, at("2026-11-28T17:00:00+01:00"), "2026-11-28");
    expect(g.openSession).toBe(true);
    expect(g.workedMinutes).toBeNull();
    expect(g.overtimeMinutes).toBeNull();
    expect(g.lateMinutes).toBe(-5);
    expect(g.nowMinutes).toBe(17 * 60);
    expect(g.plannedEndMinutes).toBe(15 * 60);
  });

  it("heures au-delà du planning et fin après minuit", () => {
    const night = { startTime: "19:00", endTime: "01:00", breakMinutes: 30 };
    const s = buildSessions([
      { kind: "in", at: at("2026-11-28T19:00:00+01:00") },
      { kind: "out", at: at("2026-11-29T02:00:00+01:00") },
    ]).sessions;
    const g = planGaps([night], s, at("2026-11-29T10:00:00+01:00"), "2026-11-28");
    expect(g.plannedMinutes).toBe(330);
    expect(g.workedMinutes).toBe(420);
    expect(g.overtimeMinutes).toBe(90);
    expect(g.plannedEndMinutes).toBe(25 * 60);
    expect(g.nowMinutes).toBe(Infinity); // journée passée
  });

  it("sans shift : rien de prévu, pas d'heures supplémentaires (K-141)", () => {
    const s = buildSessions([
      { kind: "in", at: at("2026-11-28T09:00:00+01:00") },
      { kind: "out", at: at("2026-11-28T12:00:00+01:00") },
    ]).sessions;
    const g = planGaps([], s, at("2026-11-28T16:00:00+01:00"), "2026-11-28");
    expect(g).toMatchObject({
      noShift: true,
      plannedMinutes: 0,
      overtimeMinutes: null,
      lateMinutes: null,
      plannedEndMinutes: null,
      workedMinutes: 180,
    });
  });

  it("aucun pointage : absence signalée seulement après le début + tolérance", () => {
    expect(planGaps([shift], [], at("2026-11-28T11:30:00+01:00"), "2026-11-28").noClock).toBe(true);
    expect(planGaps([shift], [], at("2026-11-28T11:04:00+01:00"), "2026-11-28").noClock).toBe(false);
  });

  it("compareWithPlan garde exactement les mêmes textes (non-régression)", () => {
    const late = buildSessions([
      { kind: "in", at: at("2026-11-28T11:12:00+01:00") },
      { kind: "out", at: at("2026-11-28T14:40:00+01:00") },
    ]).sessions;
    expect(compareWithPlan([shift], late, at("2026-11-28T16:00:00+01:00"), "2026-11-28")).toEqual([
      "Retard de 12 min",
      "Départ 20 min avant la fin prévue",
    ]);
    expect(compareWithPlan([shift], [], at("2026-11-28T11:30:00+01:00"), "2026-11-28")).toEqual([
      "Pas de pointage (prévu à 11:00)",
    ]);
    expect(compareWithPlan([shift], [], at("2026-11-28T10:30:00+01:00"), "2026-11-28")).toEqual([]);
    expect(compareWithPlan([], late, at("2026-11-28T16:00:00+01:00"), "2026-11-28")).toEqual([
      "Pointé sans shift prévu",
    ]);
    expect(compareWithPlan([], [], at("2026-11-28T16:00:00+01:00"), "2026-11-28")).toEqual([]);
    const onTime = buildSessions([{ kind: "in", at: at("2026-11-28T11:03:00+01:00") }]).sessions;
    expect(compareWithPlan([shift], onTime, at("2026-11-28T12:00:00+01:00"), "2026-11-28")).toEqual([]);
  });
});
