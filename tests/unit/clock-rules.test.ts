import { describe, expect, it } from "vitest";
import {
  allowedNext,
  buildSessions,
  longBreakSince,
  compareWithPlan,
  fmtMinutes,
  parisHHMM,
  plannedMinutes,
  serviceDay,
  stateAfter,
  dueMinutes,
  stillWorking,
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

  it("fin de pause oubliée : signalée, au lieu de retirer le reste du service sans un mot (tour 130)", () => {
    const jour = (pause: string, reprise?: string) =>
      buildSessions([
        { kind: "in", at: at("2026-11-28T10:00:00+01:00") },
        { kind: "break_start", at: at(`2026-11-28T${pause}:00+01:00`) },
        ...(reprise ? [{ kind: "break_end" as const, at: at(`2026-11-28T${reprise}:00+01:00`) }] : []),
        { kind: "out", at: at("2026-11-28T18:00:00+01:00") },
      ]);
    const oubli = jour("14:00");
    expect(oubli.issues).toEqual(["Fin de pause non pointée (pause commencée à 14:00)"]);
    expect(oubli.sessions[0]).toMatchObject({ breakUnended: true, breakMinutes: 240, workedMinutes: 240 });
    // Parti pendant sa pause, ou longue coupure bien pointée : rien à signaler.
    expect(jour("17:20").issues).toEqual([]);
    expect(jour("14:00", "17:00").issues).toEqual([]);
    // « Reprendre » touché en partant : le même oubli, le reste du service compte aussi en pause.
    expect(jour("14:00", "17:57").issues).toEqual([
      "Fin de pause pointée juste avant le départ (pause commencée à 14:00)",
    ]);
    expect(jour("17:30", "17:57").issues).toEqual([]);
  });

  it("une pause qui dure est rappelée avant le départ (tour 131)", () => {
    const debut = { kind: "break_start" as const, at: at("2026-11-28T14:00:00+01:00") };
    expect(longBreakSince(debut, at("2026-11-28T14:59:00+01:00"))).toBeNull();
    expect(longBreakSince(debut, at("2026-11-28T18:00:00+01:00"))).toBe("14:00");
    expect(longBreakSince({ ...debut, kind: "break_end" }, at("2026-11-28T18:00:00+01:00"))).toBeNull();
    expect(longBreakSince(null, at("2026-11-28T18:00:00+01:00"))).toBeNull();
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

describe("pointeuse : service en cours ou départ oublié (stillWorking)", () => {
  const jour = "2026-11-28";
  const a = (h: string, d = jour) => new Date(`${d}T${h}:00+01:00`);
  const ouvert = (h: string) => buildSessions([{ kind: "in", at: a(h) }]).sessions;
  const midi = { startTime: "11:00", endTime: "15:00", breakMinutes: 0 };
  const soir = { startTime: "18:00", endTime: "01:00", breakMinutes: 0 };

  it("prévu jusqu'ici : entre midi et soir, le service du soir n'est pas encore dû (C11-093)", () => {
    expect(dueMinutes([midi, soir], jour, a("10:30"))).toBe(0);
    expect(dueMinutes([midi, soir], jour, a("16:30"))).toBe(4 * 60);
    expect(dueMinutes([midi, soir], jour, a("00:30", "2026-11-29"))).toBe(11 * 60);
    expect(dueMinutes([midi, soir], jour, a("12:00", "2026-11-30"))).toBe(11 * 60);
    expect(dueMinutes([midi, soir], jour, a("12:00", "2026-11-27"))).toBe(0);
  });

  it("pendant le service, rien à signaler ; une demi-heure après la fin prévue, c'est un oubli", () => {
    expect(stillWorking(ouvert("11:00"), [midi], jour, a("13:00"))).toBe(true);
    expect(stillWorking(ouvert("11:00"), [midi], jour, a("15:30"))).toBe(true);
    expect(stillWorking(ouvert("11:00"), [midi], jour, a("15:31"))).toBe(false);
  });
  it("coupure : le départ du midi oublié n'est pas caché par le service du soir", () => {
    expect(stillWorking(ouvert("11:05"), [midi, soir], jour, a("19:00"))).toBe(false);
    expect(stillWorking(ouvert("18:05"), [midi, soir], jour, a("23:00"))).toBe(true);
  });
  it("après minuit et après 5 h, le service de nuit de la veille est toujours suivi", () => {
    const nuit = { startTime: "22:00", endTime: "06:00", breakMinutes: 0 };
    expect(stillWorking(ouvert("18:00"), [soir], jour, a("00:45", "2026-11-29"))).toBe(true);
    expect(stillWorking(ouvert("22:00"), [nuit], jour, a("05:45", "2026-11-29"))).toBe(true);
    expect(stillWorking(ouvert("22:00"), [nuit], jour, a("07:00", "2026-11-29"))).toBe(false);
  });
  it("sans shift : en cours pendant 16 h au plus ; journée terminée ou départ plus ancien manquant : non", () => {
    expect(stillWorking(ouvert("09:00"), [], jour, a("20:00"))).toBe(true);
    expect(stillWorking(ouvert("09:00"), [], jour, a("09:00", "2026-11-29"))).toBe(false);
    expect(stillWorking([], [midi], jour, a("12:00"))).toBe(false);
    const deux = buildSessions([
      { kind: "in", at: a("09:00") },
      { kind: "in", at: a("18:00") },
    ]).sessions;
    expect(stillWorking(deux, [], jour, a("19:00"))).toBe(false);
  });
});
