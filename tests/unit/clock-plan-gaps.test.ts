import { describe, expect, it } from "vitest";
import { buildSessions, compareWithPlan, lateLabel, planGaps } from "@/lib/team/clock";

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

describe("coupure et service de nuit (audit RH 23/12)", () => {
  const t = (s: string) => new Date(`2026-11-28T${s}:00+01:00`);
  const midi = { startTime: "10:00", endTime: "15:00", breakMinutes: 0 };
  const soir = { startTime: "18:00", endTime: "23:00", breakMinutes: 0 };
  const day = "2026-11-28";
  const made = (...l: [string, string | null][]) =>
    buildSessions(
      l.flatMap(([a, b]) => [{ kind: "in" as const, at: t(a) }, ...(b ? [{ kind: "out" as const, at: t(b) }] : [])]),
    ).sessions;

  it("départ normal entre deux services : aucun écart, ni avant ni pendant la coupure", () => {
    const s = made(["10:00", "15:00"]);
    expect(compareWithPlan([midi, soir], s, t("16:00"), day)).toEqual([]);
    expect(compareWithPlan([soir, midi], s, t("16:00"), day)).toEqual([]);
    expect(planGaps([midi, soir], s, t("16:00"), day).earlyMinutes).toBe(0);
  });
  it("chaque service a son retard, son départ anticipé ou son oubli", () => {
    expect(compareWithPlan([midi, soir], made(["10:00", "14:00"]), t("19:00"), day)).toEqual([
      "Départ 60 min avant la fin prévue (service de 10:00)",
      "Service de 18:00 sans pointage",
    ]);
    const g = planGaps([midi, soir], made(["10:00", "15:00"], ["18:30", null]), t("19:00"), day);
    expect([g.lateMinutes, g.lateStart]).toEqual([30, "18:00"]);
    // Midi manqué, soir à l'heure : plus de « Retard de 480 min ».
    expect(compareWithPlan([midi, soir], made(["18:00", "23:00"]), t("23:30"), day)).toEqual([
      "Service de 10:00 sans pointage",
    ]);
  });
  it("une période sans interruption couvre les deux services", () => {
    expect(compareWithPlan([midi, soir], made(["10:00", "23:00"]), t("23:30"), day)).toEqual([]);
  });
  it("service de nuit fini après 5 h : pas de départ anticipé", () => {
    const night = { startTime: "22:00", endTime: "06:00", breakMinutes: 0 };
    const s = buildSessions([
      { kind: "in", at: t("22:00") },
      { kind: "out", at: new Date("2026-11-29T06:00:00+01:00") },
    ]).sessions;
    expect(compareWithPlan([night], s, new Date("2026-11-29T10:00:00+01:00"), day)).toEqual([]);
  });

  it("page Pointeuse : en retard pendant le service, pas pointé après, rien avant (C02-162, C02-172)", () => {
    const D = "2026-11-28";
    const midi = { startTime: "11:00", endTime: "15:00", breakMinutes: 0 };
    const soir = { startTime: "19:00", endTime: "00:30", breakMinutes: 0 };
    const label = (shifts: (typeof midi)[], hour: string, s: ReturnType<typeof buildSessions>["sessions"] = []) =>
      lateLabel(planGaps(shifts, s, at(`${hour}:00+01:00`), D));
    expect(label([midi], `${D}T11:04`)).toBeNull();
    expect(label([midi], `${D}T11:30`)).toBe("En retard");
    expect(label([midi], `${D}T18:00`)).toBe("Pas pointé");
    expect(label([soir], "2026-11-29T00:10")).toBe("En retard");
    expect(label([soir], "2026-11-29T00:40")).toBe("Pas pointé");
    expect(label([], `${D}T18:00`)).toBeNull();
    const { sessions } = buildSessions([{ kind: "in", at: at(`${D}T11:20:00+01:00`) }]);
    expect(label([midi], `${D}T11:30`, sessions)).toBeNull();
  });
});
