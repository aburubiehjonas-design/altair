import { describe, expect, it } from "vitest";
import {
  allowedNext,
  buildSessions,
  compareWithPlan,
  fmtMinutes,
  parisHHMM,
  plannedMinutes,
  serviceDay,
  stateAfter,
  workedMinutes,
} from "@/lib/team/clock";

const at = (iso: string) => new Date(iso);

describe("Pointeuse : règles", () => {
  it("journée de service : avant 5 h, c'est la veille (heure de Paris)", () => {
    expect(serviceDay(at("2026-11-28T10:00:00+01:00"))).toBe("2026-11-28");
    expect(serviceDay(at("2026-11-29T01:30:00+01:00"))).toBe("2026-11-28");
    expect(serviceDay(at("2026-11-29T05:00:00+01:00"))).toBe("2026-11-29");
    expect(serviceDay(at("2026-03-01T00:10:00+01:00"))).toBe("2026-02-28");
    expect(parisHHMM(at("2026-07-14T08:05:00Z"))).toBe("10:05"); // heure d'été
  });

  it("enchaînement des pointages", () => {
    expect(allowedNext(null)).toEqual(["in"]);
    expect(allowedNext("in")).toEqual(["break_start", "out"]);
    expect(allowedNext("break_start")).toEqual(["break_end", "out"]);
    expect(allowedNext("out")).toEqual(["in"]);
    expect(stateAfter("break_start")).toBe("pause");
    expect(stateAfter(null)).toBe("absent");
  });

  it("périodes, pauses déduites, coupure", () => {
    const { sessions, issues } = buildSessions([
      { kind: "in", at: at("2026-11-28T10:00:00+01:00") },
      { kind: "break_start", at: at("2026-11-28T12:00:00+01:00") },
      { kind: "break_end", at: at("2026-11-28T12:30:00+01:00") },
      { kind: "out", at: at("2026-11-28T15:00:00+01:00") },
      { kind: "in", at: at("2026-11-28T18:30:00+01:00") },
      { kind: "out", at: at("2026-11-29T00:15:00+01:00") },
    ]);
    expect(issues).toEqual([]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.breakMinutes).toBe(30);
    expect(workedMinutes(sessions)).toBe(270 + 345);
  });

  it("départ manquant et pointage sans arrivée : signalés, jamais inventés", () => {
    const r = buildSessions([
      { kind: "break_end", at: at("2026-11-28T09:00:00+01:00") },
      { kind: "in", at: at("2026-11-28T10:00:00+01:00") },
    ]);
    expect(r.issues).toContain("Fin de pause à 09:00 sans arrivée");
    expect(r.issues).toContain("Départ non pointé");
    expect(workedMinutes(r.sessions)).toBeNull();
    expect(fmtMinutes(null)).toBe("Donnée manquante");
    expect(fmtMinutes(425)).toBe("7 h 05");
    expect(fmtMinutes(-20)).toBe("−0 h 20");
  });

  it("écarts avec le planning : retard, départ anticipé, absence, hors planning", () => {
    const shift = { startTime: "11:00", endTime: "15:00", breakMinutes: 0 };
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
  });

  it("service de nuit : fin après minuit", () => {
    const night = { startTime: "19:00", endTime: "01:00", breakMinutes: 30 };
    expect(plannedMinutes(night)).toBe(330);
    const s = buildSessions([
      { kind: "in", at: at("2026-11-28T19:00:00+01:00") },
      { kind: "out", at: at("2026-11-29T00:40:00+01:00") },
    ]).sessions;
    expect(compareWithPlan([night], s, at("2026-11-29T02:00:00+01:00"), "2026-11-28")).toEqual([
      "Départ 20 min avant la fin prévue",
    ]);
  });
});

describe("changement d'heure à la saisie manuelle (RHP-23)", () => {
  it("nuit d'octobre : 02:30 existe deux fois ; nuit de mars : 02:30 n'existe pas ; sinon une seule", async () => {
    const { parisCandidates, hasRepeatedHour } = await import("@/lib/team/clock");
    // 2026 : heure d'hiver le dimanche 25 octobre, heure d'été le dimanche 29 mars.
    expect(parisCandidates("2026-10-24", "02:30").map((d) => d.toISOString())).toEqual([
      "2026-10-25T00:30:00.000Z",
      "2026-10-25T01:30:00.000Z",
    ]);
    expect(parisCandidates("2026-03-28", "02:30")).toEqual([]);
    expect(parisCandidates("2026-11-23", "02:30")).toHaveLength(1);
    expect(parisCandidates("2026-11-23", "11:00")[0]!.toISOString()).toBe("2026-11-23T10:00:00.000Z");
    expect(hasRepeatedHour("2026-10-24")).toBe(true);
    expect(hasRepeatedHour("2026-10-25")).toBe(false);
  });
});
