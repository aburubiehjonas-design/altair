import { describe, expect, it } from "vitest";
import {
  allowedNext,
  bestShift,
  buildSessions,
  compareWithPlan,
  dueMinutes,
  fmtMinutes,
  hasRepeatedHour,
  lateLabel,
  MISSING_OUT,
  parisCandidates,
  parisDate,
  parisHHMM,
  phoneNext,
  planGaps,
  plannedMinutes,
  punchDayCandidates,
  resolvePunchDay,
  serviceDay,
  serviceMinutes,
  sessionRange,
  stateAfter,
  stillWorking,
  workedMinutes,
  type ClockEventLite,
  type ClockKind,
} from "@/lib/team/clock";

/** Tour 160 : pointage à la minute près, le mardi 8 décembre 2026 (Paris : UTC+1). */
const JOUR = "2026-12-08";
const le = (jour: string, hhmm: string) => new Date(`2026-12-${jour}T${hhmm}:00+01:00`);
const a = (hhmm: string) => le("08", hhmm);
const ev = (kind: ClockKind, at: Date): ClockEventLite => ({ kind, at });
const shift = (startTime: string, endTime: string, breakMinutes = 0) => ({ startTime, endTime, breakMinutes });
/** Périodes terminées, écrites « 10:00-15:00 » ; « 10:00- » reste ouverte. */
const periodes = (...x: string[]) =>
  buildSessions(
    x.flatMap((p) => {
      const [debut, fin] = p.split("-") as [string, string];
      return [ev("in", a(debut)), ...(fin ? [ev("out", fin < debut ? le("09", fin) : a(fin))] : [])];
    }),
  ).sessions;

describe("heure et journée de Paris", () => {
  it("été, hiver, minute du changement, mois et jour à deux chiffres", () => {
    const lu = (iso: string) => `${parisDate(new Date(iso))} ${parisHHMM(new Date(iso))}`;
    expect(lu("2026-01-05T08:07:59Z")).toBe("2026-01-05 09:07");
    expect(lu("2026-07-31T22:00:00Z")).toBe("2026-08-01 00:00");
    expect(lu("2026-03-29T00:59:59Z")).toBe("2026-03-29 01:59");
    expect(lu("2026-03-29T01:00:00Z")).toBe("2026-03-29 03:00");
    expect(lu("2026-03-28T12:00:00Z")).toBe("2026-03-28 13:00");
    expect(lu("2026-03-30T12:00:00Z")).toBe("2026-03-30 14:00");
    expect(lu("2026-10-25T00:59:00Z")).toBe("2026-10-25 02:59");
    expect(lu("2026-10-25T01:00:00Z")).toBe("2026-10-25 02:00");
    // Avant 1912, Paris avait 9 min 21 s d'avance.
    expect(lu("1911-01-01T12:00:00Z")).toBe("1911-01-01 12:09");
  });
  it("avant 5 h, la veille ; à 5 h, le jour même", () => {
    expect(serviceDay(a("04:59"))).toBe("2026-12-07");
    expect(serviceDay(a("05:00"))).toBe(JOUR);
    expect(serviceDay(a("04:00"), 4)).toBe(JOUR);
    expect(serviceDay(new Date("2027-01-01T01:00:00+01:00"))).toBe("2026-12-31");
    expect(serviceDay(new Date("2026-02-28T23:30:00Z"))).toBe("2026-02-28");
    expect([serviceMinutes("05:00"), serviceMinutes("04:59"), serviceMinutes("23:07")]).toEqual([300, 1739, 1387]);
  });
  it("heures doublées ou absentes la nuit du changement, seulement cette nuit-là", () => {
    expect(["2026-10-24", "2026-03-28", JOUR].map(hasRepeatedHour)).toEqual([true, false, false]);
    expect(parisCandidates(JOUR, "04:59").map(parisDate)).toEqual(["2026-12-09"]);
    expect(parisCandidates(JOUR, "05:00").map(parisDate)).toEqual([JOUR]);
  });
});

describe("pointages possibles", () => {
  it("après chaque geste", () => {
    const tous = [null, "in", "break_start", "break_end", "out"] as const;
    expect(tous.map(stateAfter)).toEqual(["absent", "present", "pause", "present", "parti"]);
    expect(tous.map((k) => allowedNext(k)[0])).toEqual(["in", "break_start", "break_end", "break_start", "in"]);
  });
  it("départ oublié la veille : l'arrivée du jour est proposée en plus", () => {
    expect(phoneNext("in", "2026-12-07", a("10:00"))).toEqual({ next: ["break_start", "out", "in"], eve: true });
    expect(phoneNext("in", JOUR, a("10:00")).eve).toBe(false);
    expect(phoneNext("out", "2026-12-07", a("10:00"))).toEqual({ next: ["in"], eve: false });
    expect(phoneNext(null, "2026-12-07", a("10:00"))).toEqual({ next: ["in"], eve: false });
  });
  it("journée d'un pointage : nuit encore ouverte depuis moins de 16 h, ouverture avant 5 h", () => {
    const jour = (at: Date, kind: ClockKind | null, derniers: Record<string, ClockEventLite>) =>
      resolvePunchDay(at, kind, (d) => derniers[d] ?? null);
    const veille = (kind: ClockKind, heure: string) => ({ "2026-12-07": ev(kind, le("07", heure)) });
    expect(jour(a("06:00"), "out", veille("in", "14:01"))).toBe("2026-12-07");
    expect(jour(a("06:00"), "out", veille("in", "14:00"))).toBe(JOUR);
    expect(jour(a("06:00"), "out", veille("break_end", "23:00"))).toBe("2026-12-07");
    expect(jour(a("06:00"), "out", veille("out", "23:00"))).toBe(JOUR);
    expect(jour(a("06:00"), null, veille("in", "23:00"))).toBe("2026-12-07");
    expect(jour(a("06:00"), "out", { ...veille("in", "23:00"), [JOUR]: ev("in", a("05:30")) })).toBe(JOUR);
    // Arrivée : à 4 h 30 après une journée finie, c'est le jour du calendrier ; sinon encore la veille.
    expect(jour(a("04:30"), "in", veille("out", "23:00"))).toBe(JOUR);
    expect(jour(a("04:30"), "in", veille("in", "23:00"))).toBe("2026-12-07");
    expect(jour(a("04:30"), "in", {})).toBe("2026-12-07");
    expect(jour(a("06:00"), "in", veille("out", "23:00"))).toBe(JOUR);
    expect(jour(a("04:45"), "out", { [JOUR]: ev("in", a("04:30")) })).toBe(JOUR);
    expect(jour(a("04:45"), "out", { [JOUR]: ev("out", a("04:30")) })).toBe("2026-12-07");
    expect(punchDayCandidates(a("04:30"))).toEqual(["2026-12-07", JOUR]);
  });
});

describe("périodes de travail", () => {
  it("pauses déduites, départ pendant une pause, pointages mélangés", () => {
    const { sessions, issues } = buildSessions([
      ev("out", a("16:00")),
      ev("in", a("10:00")),
      ev("break_start", a("12:00")),
      ev("break_end", a("12:20")),
      ev("break_start", a("15:30")),
    ]);
    expect(issues).toEqual([]);
    // 6 h moins 20 min et 30 min de pause.
    expect(sessions).toMatchObject([{ breakMinutes: 50, workedMinutes: 310, openBreak: false }]);
    expect(sessions[0]!.breaks).toHaveLength(2);
    expect(workedMinutes(sessions)).toBe(310);
    expect(workedMinutes([...sessions, ...periodes("18:00-20:00")])).toBe(430);
    expect(workedMinutes([])).toBe(0);
  });
  it("incohérences signalées, jamais devinées", () => {
    const lire = (...x: ClockEventLite[]) => buildSessions(x).issues;
    expect(lire(ev("out", a("10:00")), ev("break_start", a("11:00")))).toEqual([
      "Départ à 10:00 sans arrivée",
      "Début de pause à 11:00 sans arrivée",
    ]);
    expect(lire(ev("in", a("10:00")), ev("in", a("12:00")), ev("out", a("13:00")))).toEqual([
      "Arrivée à 12:00 sans départ avant",
      MISSING_OUT,
    ]);
    expect(
      lire(
        ev("in", a("10:00")),
        ev("break_end", a("11:00")),
        ev("break_start", a("12:00")),
        ev("break_start", a("12:10")),
        ev("out", a("12:59")),
      ),
    ).toEqual(["Fin de pause à 11:00 sans début", "Deux débuts de pause (12:10)"]);
    const ouverte = buildSessions([ev("in", a("10:00")), ev("break_start", a("12:00"))]);
    expect(ouverte.sessions).toMatchObject([{ end: null, workedMinutes: null, openBreak: true }]);
    expect(ouverte.issues).toEqual([MISSING_OUT]);
    expect(workedMinutes([...ouverte.sessions, ...periodes("18:00-20:00")])).toBeNull();
  });
  it("fin de pause oubliée : signalée à partir d'une heure, ou si elle est pointée dans les 5 minutes avant le départ", () => {
    const journee = (finPause: string | null, depart: string) => {
      const { sessions, issues } = buildSessions([
        ev("in", a("10:00")),
        ev("break_start", a("12:00")),
        ...(finPause ? [ev("break_end", a(finPause))] : []),
        ev("out", a(depart)),
      ]);
      return [issues, sessions[0]!.breakUnended ?? false, sessions[0]!.workedMinutes];
    };
    expect(journee(null, "12:59")).toEqual([[], false, 120]);
    expect(journee(null, "13:00")).toEqual([["Fin de pause non pointée (pause commencée à 12:00)"], true, 120]);
    const tardive = ["Fin de pause pointée juste avant le départ (pause commencée à 12:00)"];
    expect(journee("13:00", "13:05")).toEqual([tardive, true, 125]);
    expect(journee("13:00", "13:06")).toEqual([[], false, 126]);
    expect(journee("12:59", "13:00")).toEqual([[], false, 121]);
  });
  it("de nuit, en cours, ou la nuit où l'heure recule", () => {
    const plage = (start: Date, end: Date | null, ouvert = 0) => Object.values(sessionRange({ start, end }, ouvert));
    expect(plage(a("20:00"), le("09", "06:00"))).toEqual([1200, 1800]);
    expect(plage(a("20:00"), le("09", "02:00"))).toEqual([1200, 1560]);
    expect(plage(a("20:00"), null, 1300)).toEqual([1200, 1300]);
    expect(plage(a("20:00"), null, 1100)).toEqual([1200, 1200]);
    // 2 h 50 (été) à 2 h 10 (hiver) : 20 minutes vécues, pas un lendemain.
    expect(plage(new Date("2026-10-25T00:50:00Z"), new Date("2026-10-25T01:10:00Z"))).toEqual([1610, 1610]);
  });
});

describe("prévu et pointé", () => {
  it("service le plus recouvert, sinon le début le plus proche, sinon le premier", () => {
    const deux = [
      { start: 600, end: 900 },
      { start: 1080, end: 1380 },
    ];
    expect(bestShift({ start: 890, end: 1100 }, deux)).toBe(1);
    expect(bestShift({ start: 880, end: 1100 }, deux)).toBe(1);
    expect(bestShift({ start: 920, end: 980 }, deux)).toBe(1);
    expect(bestShift({ start: 780, end: 1200 }, deux)).toBe(0);
    expect(bestShift({ start: 840, end: 900 }, [deux[0]!, deux[0]!])).toBe(0);
  });
  it("retard et départ anticipé de plus de 5 minutes, service par service", () => {
    const coupure = [shift("18:00", "23:00"), shift("10:00", "15:00")];
    const ecarts = (...x: string[]) => compareWithPlan(coupure, periodes(...x), le("09", "10:00"), JOUR);
    expect(ecarts("10:05-14:55", "18:05-22:55")).toEqual([]);
    expect(ecarts("10:06-15:00", "18:00-22:54")).toEqual([
      "Retard de 6 min (service de 10:00)",
      "Départ 6 min avant la fin prévue (service de 18:00)",
    ]);
    expect(ecarts("10:00-15:00")).toEqual(["Service de 18:00 sans pointage"]);
    expect(ecarts("10:00-15:00", "18:10-")).toEqual(["Retard de 10 min (service de 18:00)"]);
    expect(compareWithPlan([shift("10:00", "15:00")], periodes("10:06-15:00"), a("16:00"), JOUR)).toEqual([
      "Retard de 6 min",
    ]);
    expect(compareWithPlan([], periodes("10:00-12:00"), a("16:00"), JOUR)).toEqual(["Pointé sans shift prévu"]);
    expect(compareWithPlan([], [], a("16:00"), JOUR)).toEqual([]);
  });
  it("chiffres de la journée : la plus grande avance, le plus grand retard, les heures en plus", () => {
    const g = planGaps(
      [shift("10:00", "15:00", 30), shift("18:00", "23:00")],
      periodes("10:10-14:50", "18:20-23:30"),
      le("09", "10:00"),
      JOUR,
    );
    expect(g).toMatchObject({
      noShift: false,
      firstStart: "10:00",
      plannedEndMinutes: 1380,
      lateMinutes: 20,
      lateStart: "18:00",
      earlyMinutes: 10,
      openSession: false,
      workedMinutes: 280 + 310,
      plannedMinutes: 270 + 300,
      overtimeMinutes: 20,
      nowMinutes: Infinity,
    });
    const ouvert = planGaps([shift("10:00", "15:00")], periodes("10:10-"), a("12:00"), JOUR);
    expect(ouvert).toMatchObject({ openSession: true, earlyMinutes: null, overtimeMinutes: null, nowMinutes: 720 });
    expect(planGaps([], periodes("10:00-12:00"), le("07", "10:00"), JOUR)).toMatchObject({
      noShift: true,
      workedMinutes: 120,
      nowMinutes: -Infinity,
    });
  });
  it("un service en deux périodes, une période sur deux services", () => {
    const lu = (prevus: ReturnType<typeof shift>[], x: ReturnType<typeof periodes>) => {
      const g = planGaps(prevus, x, le("09", "10:00"), JOUR);
      return g.services.map((s) => (s.unclocked ? null : [s.lateMinutes, s.earlyMinutes]));
    };
    const midi = [shift("10:00", "15:00")],
      coupure = [...midi, shift("18:00", "23:00")];
    expect(lu(midi, periodes("10:00-12:00", "13:00-15:00").reverse())).toEqual([[0, 0]]);
    expect(lu(midi, periodes("10:00-12:00", "13:00-"))).toEqual([[0, null]]);
    expect(planGaps(midi, periodes("10:00-12:00", "13:00-"), a("14:00"), JOUR).openSession).toBe(true);
    expect(lu(coupure, periodes("10:00-23:00"))).toEqual([
      [0, -480],
      [-480, 0],
    ]);
    expect(lu(coupure, periodes("10:00-18:00"))[1]).toBeNull();
    expect(lu(coupure, periodes("15:00-23:00"))[0]).toBeNull();
    // Même retard aux deux services : le premier est cité. Un service court dans un long : le long commence la journée.
    expect(planGaps(coupure, periodes("10:10-15:00", "18:10-23:00"), a("23:59"), JOUR).lateStart).toBe("10:00");
    expect(planGaps([shift("11:00", "15:00"), shift("10:00", "23:00")], [], a("12:00"), JOUR).firstStart).toBe("10:00");
    expect(plannedMinutes(shift("10:00", "10:00"))).toBe(1440);
  });
  it("personne : attendu 5 minutes, en retard, puis pas pointé à la fin prévue", () => {
    const vu = (now: string) => {
      const g = planGaps([shift("10:00", "15:00")], [], a(now), JOUR);
      return [g.noClock, lateLabel(g)];
    };
    expect(vu("10:05")).toEqual([false, null]);
    expect(vu("10:06")).toEqual([true, "En retard"]);
    expect(vu("14:59")).toEqual([true, "En retard"]);
    expect(vu("15:00")).toEqual([true, "Pas pointé"]);
    expect(compareWithPlan([shift("10:00", "15:00")], [], a("10:06"), JOUR)).toEqual([
      "Pas de pointage (prévu à 10:00)",
    ]);
    expect(compareWithPlan([shift("10:00", "15:00")], [], a("10:05"), JOUR)).toEqual([]);
    // Coupure : le soir n'est signalé qu'à 18 h 06.
    const soir = (now: string) =>
      compareWithPlan([shift("10:00", "15:00"), shift("18:00", "23:00")], periodes("10:00-15:00"), a(now), JOUR);
    expect(soir("18:05")).toEqual([]);
    expect(soir("18:06")).toEqual(["Service de 18:00 sans pointage"]);
  });
  it("durée prévue, déjà due, écrite", () => {
    expect(plannedMinutes(shift("22:00", "05:00", 20))).toBe(400);
    expect(plannedMinutes(shift("10:00", "11:00", 90))).toBe(0);
    const deux = [shift("10:00", "15:00", 30), shift("18:00", "23:00")];
    expect(["09:59", "10:00", "17:59", "18:00"].map((h) => dueMinutes(deux, JOUR, a(h)))).toEqual([0, 270, 270, 570]);
    expect(dueMinutes(deux, JOUR, le("09", "06:00"))).toBe(570);
    expect(dueMinutes(deux, "2026-12-09", a("20:00"))).toBe(0);
    expect([425, 0, -65, null, undefined].map(fmtMinutes)).toEqual([
      "7 h 05",
      "0 h 00",
      "−1 h 05",
      "Donnée manquante",
      "Donnée manquante",
    ]);
  });
  it("encore au travail : moins de 16 h, une demi-heure au plus après la fin prévue", () => {
    const deux = [shift("10:00", "15:00"), shift("18:00", "23:00")];
    const encore = (now: Date, prevus = deux, x = periodes("18:00-")) => stillWorking(x, prevus, JOUR, now);
    expect(encore(a("23:30"))).toBe(true);
    expect(encore(a("23:31"))).toBe(false);
    expect(encore(le("09", "05:30"))).toBe(false);
    expect(encore(le("09", "00:30"), [shift("18:00", "00:00")])).toBe(true);
    expect(encore(le("09", "09:59"), [])).toBe(true);
    expect(encore(le("09", "10:00"), [])).toBe(false);
    expect(encore(a("23:00"), deux, periodes("18:00-22:00"))).toBe(false);
    expect(encore(a("20:00"), deux, periodes("10:00-", "18:00-"))).toBe(false);
    expect(encore(a("20:00"), deux, periodes("10:00-15:00", "18:00-"))).toBe(true);
    expect(encore(a("15:31"), deux, periodes("10:20-"))).toBe(false);
    expect(encore(a("20:00"), deux, [])).toBe(false);
  });
});
