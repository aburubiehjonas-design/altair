import { describe, expect, it } from "vitest";
import { proposePlanning } from "@/lib/team/auto-planning";
import {
  averageOvers,
  doneRanges,
  doubledMinutes,
  legalOvers,
  mergeBounds,
  overText,
  partTimeHabit,
  shiftsWithoutBreak,
  weekContract,
  workRegime,
  type DoneDay,
} from "@/lib/team/heures-legales";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";
import { weekDue } from "@/lib/services/team/planning-commun";
import { dueWeeklyHours } from "@/lib/team/hr";
import { computeRc } from "@/lib/team/leave";
import { monthChecks } from "@/lib/team/month-close";
import { addDays, checkEmployeeWeek, type PlannedShift } from "@/lib/team/planning";

const doneBounds = (...a: Parameters<typeof doneRanges>) => mergeBounds(doneRanges(...a));
const MON = "2026-11-02";
const shift = (date: string, startTime: string, endTime: string, over: object = {}) => ({
  startTime,
  endTime,
  breakMinutes: 0,
  actualStart: null,
  actualEnd: null,
  actualBreakMinutes: null,
  noShow: false,
  validatedAt: new Date(`${date}T23:00:00Z`),
  ...over,
});
const done = (date: string, start: string, end: string, minutes: number, over: Partial<DoneDay> = {}): DoneDay => ({
  date,
  minutes,
  bounds: doneBounds(date, [shift(date, start, end)], [], "validated"),
  regime: "heures",
  ...over,
});

describe("durée du contrat d'une semaine au planning (C02-268)", () => {
  const k = (weeklyHours: string | null, kind = "cdi", timeMeasure = "heures") => ({ weeklyHours, kind, timeMeasure });
  const all = (c: ReturnType<typeof k> | null) => Array.from({ length: 7 }, () => c);
  it("temps partiel : ni extra, ni stage, ni forfait en jours", () => {
    expect(weekContract(all(k("24")))).toEqual({ partTime: true, contractMinutes: 1440 });
    expect(weekContract(all(k("35")))).toEqual({ partTime: false, contractMinutes: 2100 });
    expect(weekContract(all(k("20", "extra")))).toEqual({ partTime: false, contractMinutes: null });
    expect(weekContract(all(k("28", "stage")))).toEqual({ partTime: false, contractMinutes: 1680 });
    expect(weekContract(all(k("30", "cdi", "jours")))).toEqual({ partTime: false, contractMinutes: null });
    expect(weekContract(all(null))).toEqual({ partTime: false, contractMinutes: null });
  });
  it("durée changée en milieu de semaine : moyenne des sept jours ; embauche en cours de semaine : la durée du contrat", () => {
    const from = (n: number, a: ReturnType<typeof k> | null, b: ReturnType<typeof k>) =>
      Array.from({ length: 7 }, (_, i) => (i < n ? a : b));
    // 20 h puis 35 h dès le mercredi : 30 h 43, encore un temps partiel cette semaine-là, mais plus de 20 h.
    expect(weekContract(from(2, k("20"), k("35")))).toEqual({ partTime: true, contractMinutes: 1843 });
    expect(weekContract(from(2, null, k("24")))).toEqual({ partTime: true, contractMinutes: 1440 });
  });
});

describe("durées maximales et repos sur les heures faites (C02-210)", () => {
  it("48 h passent, 48 h 15 non ; un jour de trop et un repos trop court sont dits", () => {
    const week = (last: number) =>
      [0, 1, 2, 3, 4].map((i) => done(addDays(MON, i), "10:00", "20:00", i === 4 ? last : 600));
    expect(legalOvers("Salle", null, week(480))).toEqual([]);
    expect(legalOvers("Salle", null, week(495))).toEqual([{ kind: "semaine", date: MON, minutes: 2895, limit: 2880 }]);
    expect(legalOvers("Cuisine", null, [done(MON, "10:00", "21:15", 675)])).toEqual([
      { kind: "jour", date: MON, minutes: 675, limit: 660 },
    ]);
    expect(legalOvers("Salle", null, [done(MON, "10:00", "21:15", 675)])).toEqual([]);
    // Fermeture à 1 h, retour à 9 h : 8 h de repos.
    expect(
      legalOvers("Salle", null, [done(MON, "18:00", "01:00", 420), done(addDays(MON, 1), "09:00", "15:00", 360)]),
    ).toEqual([{ kind: "repos", date: addDays(MON, 1), minutes: 480, limit: 660 }]);
  });

  it("amplitude : 13 h au plus, 12 h de 16 à 17 ans, 10 h avant ; prévue et faite (C02-267)", () => {
    const made = (birth: string | null, start: string, end: string) =>
      legalOvers("Salle", birth, [done(MON, start, end, 360)]).filter((o) => o.kind === "amplitude");
    expect(made(null, "09:00", "22:00")).toEqual([]);
    expect(overText(made(null, "09:00", "22:30")[0]!)).toBe(
      "13h30 du début à la fin de la journée du 02/11 (13h au plus)",
    );
    expect(made("2009-06-01", "09:00", "21:00")).toEqual([]);
    expect(made("2009-06-01", "09:00", "21:30")).toMatchObject([{ minutes: 750, limit: 720 }]);
    expect(made("2011-06-01", "09:00", "19:30")).toMatchObject([{ minutes: 630, limit: 600 }]);
    const planned = (birthDate: string | null, endTime: string) =>
      checkEmployeeWeek(
        "a",
        "Salle",
        MON,
        [
          { startTime: "09:00", endTime: "12:00" },
          { startTime: "18:00", endTime },
        ].map((s, i) => ({ id: `s${i}`, employeeId: "a", date: MON, breakMinutes: 0, ...s }) as PlannedShift),
        [],
        { birthDate },
      )
        .map((a) => a.message)
        .filter((m) => m.startsWith("Amplitude"));
    expect(planned(null, "21:30")).toEqual([]);
    expect(planned(null, "22:30")).toEqual(["Amplitude de 13h30 le 02/11 : 13 h au plus pour garder 11 h de repos"]);
    expect(planned("2009-06-01", "21:30")).toEqual([
      "Amplitude de 12h30 le 02/11 : 12 h au plus pour garder 12 h de repos (mineur, C. trav. L3164-1)",
    ]);
  });

  it("moins de 18 ans : nuit faite et deux jours de repos de suite, même si le planning était en règle (C02-266)", () => {
    const at = (birth: string | null, start: string, end: string) =>
      legalOvers("Salle", birth, [done(MON, start, end, 300)]).filter((o) => o.kind === "nuit_mineur");
    const young = "2009-06-01",
      child = "2011-06-01";
    expect(at(young, "17:00", "22:00")).toEqual([]);
    const late = at(young, "17:00", "23:15");
    expect(late).toEqual([{ kind: "nuit_mineur", date: MON, minutes: 75, limit: 1320 }]);
    expect(overText(late[0]!)).toBe(
      "1h15 de travail entre 22h et 6h le 02/11 (mineur : seulement sur dérogation, et jusqu'à 23h30)",
    );
    expect(at(young, "05:00", "10:00")[0]!.minutes).toBe(60);
    expect(at(young, "18:00", "01:00")[0]!.minutes).toBe(180);
    expect(at(null, "17:00", "23:15")).toEqual([]);
    expect(at("2008-11-02", "17:00", "23:15")).toEqual([]); // 18 ans ce jour-là
    expect(overText(at(child, "16:00", "20:30")[0]!)).toBe(
      "0h30 de travail entre 20h et 6h le 02/11 (interdit avant 16 ans)",
    );

    const week = (birth: string | null, days: number[]) =>
      legalOvers(
        "Salle",
        birth,
        days.map((d) => done(addDays(MON, d), "10:00", "15:00", 300)),
      ).filter((o) => o.kind === "repos_mineur");
    expect(week(young, [0, 1, 2, 3, 4])).toEqual([]);
    expect(week(young, [0, 2, 4, 5, 6])).toHaveLength(1); // mardi et jeudi seulement
    expect(overText(week(young, [0, 2, 4, 6])[0]!)).toBe(
      "4 jours travaillés sans 2 jours de repos de suite la semaine du 02/11 (mineur)",
    );
    expect(week(young, [1, 2, 3, 4, 5])).toEqual([]); // dimanche et lundi libres (CA02-95)
    expect(week(null, [0, 2, 4, 5, 6])).toEqual([]);
  });

  it("moins de 18 ans, forfait en jours et dirigeant ont leurs propres limites", () => {
    const day = done(MON, "10:00", "19:00", 540);
    expect(legalOvers("Salle", "2009-06-01", [day]).map((o) => [o.kind, o.limit])).toEqual([["jour", 480]]);
    const long = [done(MON, "09:00", "23:00", 800), done(addDays(MON, 1), "08:00", "12:00", 240)];
    const as = (regime: DoneDay["regime"]) =>
      legalOvers(
        "Salle",
        null,
        long.map((d) => ({ ...d, regime })),
      );
    // De 9 h à 23 h : 14 h d'amplitude (C02-267).
    expect(as("heures").map((o) => o.kind)).toEqual(["amplitude", "jour", "repos"]);
    expect(as("jours").map((o) => o.kind)).toEqual(["amplitude", "repos"]);
    expect(as("dirigeant")).toEqual([]);
    expect([
      workRegime({ kind: "dirigeant" }),
      workRegime({ kind: "cdi", timeMeasure: "jours" }),
      workRegime(null),
    ]).toEqual(["dirigeant", "jours", "heures"]);
  });

  it("le repos se vérifie aussi entre deux mois de paie, sans recompter la veille (C02-216)", () => {
    const eve = done(addDays(MON, -1), "18:00", "01:00", 420);
    const first = done(MON, "09:00", "15:00", 360);
    expect(legalOvers("Salle", null, [first])).toEqual([]);
    expect(legalOvers("Salle", null, [first], eve)).toEqual([{ kind: "repos", date: MON, minutes: 480, limit: 660 }]);
    expect(legalOvers("Salle", null, [first], { ...eve, minutes: 0 })).toEqual([]);
    expect(legalOvers("Salle", null, [], { ...eve, minutes: 900 })).toEqual([]);
  });

  it("temps partiel : au-delà du tiers en plus, ou 35 h atteintes (C02-217)", () => {
    const week = (total: number) => [0, 1, 2, 3].map((i) => done(addDays(MON, i), "10:00", "18:00", total / 4));
    const of = (total: number, contract = 24 * 60) =>
      legalOvers("Salle", null, week(total), null, new Map([[MON, contract]]));
    expect(of(32 * 60)).toEqual([]);
    expect(of(33 * 60)).toEqual([{ kind: "partiel", date: MON, minutes: 1980, limit: 1920 }]);
    expect(of(35 * 60, 30 * 60)).toEqual([{ kind: "partiel", date: MON, minutes: 2100, limit: 2100 }]);
    expect(of(34 * 60, 30 * 60)).toEqual([]);
    expect(legalOvers("Salle", null, week(33 * 60))).toEqual([]);
    expect(overText(of(33 * 60)[0]!)).toBe("33h la semaine du 02/11 (32h au plus pour ce temps partiel)");
    expect(overText(of(35 * 60, 30 * 60)[0]!)).toBe("35h la semaine du 02/11 (un temps partiel reste sous 35h)");
  });

  it("repos de la semaine : 35 h d'affilée sur les horaires faits, jamais affirmé sans tout savoir (C02-218)", () => {
    const at = (i: number, start = "10:00", end = "18:00") => done(addDays(MON, i), start, end, 300);
    const rest = (days: DoneDay[], eve: DoneDay | null = null) =>
      legalOvers("Salle", null, days, eve).filter((o) => o.kind === "repos_hebdo");
    // Sept jours de suite : 16 h au plus entre deux services, même avec un lundi suivant libre.
    expect(rest([0, 1, 2, 3, 4, 5, 6].map((i) => at(i)))).toEqual([
      { kind: "repos_hebdo", date: MON, minutes: 960, limit: 2100 },
    ]);
    // Mercredi libre, fermeture à 1 h le mardi, reprise jeudi à 10 h : 33 h.
    const midweek = [at(0), at(1, "18:00", "01:00"), at(3), at(4), at(5), at(6)];
    expect(rest(midweek)).toEqual([{ kind: "repos_hebdo", date: MON, minutes: 1980, limit: 2100 }]);
    expect(rest([at(0), at(1), at(3), at(4), at(5), at(6)])).toEqual([]);
    // Dimanche libre : la reprise du lundi suivant décide ; sans elle, rien n'est affirmé.
    const six = [0, 1, 2, 3, 4].map((i) => at(i)).concat(at(5, "18:00", "01:00"));
    expect(rest(six)).toEqual([]);
    expect(rest([...six, at(7)])).toEqual([{ kind: "repos_hebdo", date: MON, minutes: 1980, limit: 2100 }]);
    expect(rest([...six, at(7, "14:00", "20:00")])).toEqual([]);
    // Lundi libre : le repos part de la veille, connue ou non.
    const fromTuesday = [1, 2, 3, 4, 5, 6].map((i) => at(i));
    expect(rest(fromTuesday)).toEqual([]);
    expect(rest(fromTuesday, at(-1, "18:00", "01:00"))).toHaveLength(1);
    expect(overText(rest(midweek)[0]!)).toBe("plus long repos de 33h la semaine du 02/11 (35h d'affilée au moins)");
    // Départ inconnu un jour : le repos ne se mesure pas.
    expect(rest([0, 1, 2, 3, 4, 5, 6].map((i) => ({ ...at(i), bounds: i === 3 ? null : at(i).bounds })))).toEqual([]);
  });

  it("moyenne de 12 semaines : 46 h, 44 h pour un travailleur de nuit (C02-219)", () => {
    const past = (minutes: number) =>
      new Map(Array.from({ length: 11 }, (_, i) => [addDays(MON, -7 * (i + 1)), minutes]));
    const week = (minutes: number, nightMin = 0) =>
      [0, 1, 2, 3, 4].map((i) => done(addDays(MON, i), "10:00", "20:00", minutes / 5, { nightMin }));
    const h = 60;
    expect(averageOvers(null, week(46 * h), past(46 * h))).toEqual([]);
    expect(averageOvers(null, week(48 * h), past(46 * h))).toEqual([
      { kind: "moyenne", date: MON, minutes: 2770, limit: 2760 },
    ]);
    expect(averageOvers(null, week(45 * h), past(45 * h))).toEqual([]);
    expect(averageOvers(null, week(45 * h, 180), past(45 * h)).map((o) => [o.minutes, o.limit])).toEqual([
      [2700, 2640],
    ]);
    // Embauche récente : les semaines d'avant comptent zéro.
    expect(averageOvers(null, week(48 * h), new Map())).toEqual([]);
    expect(averageOvers("2009-06-01", week(48 * h), past(46 * h))).toEqual([]);
    expect(overText({ kind: "moyenne", date: MON, minutes: 2770, limit: 2760 })).toBe(
      "46h10 en moyenne sur 12 semaines jusqu'à celle du 02/11 (46h au plus)",
    );
  });

  it("pause légale : 20 min dès 6 h, 30 min au-delà de 4 h 30 avant 18 ans (C02-221)", () => {
    const one = (end: string, over: object = {}, birth: string | null = null) =>
      shiftsWithoutBreak(birth, MON, [shift(MON, "10:00", end, over)], [], "validated");
    expect([one("15:59"), one("16:00"), one("16:00", { breakMinutes: 20 })]).toEqual([0, 1, 0]);
    // La pause faite passe avant la pause prévue ; un absent n'a pas de service.
    expect(one("18:00", { breakMinutes: 30, actualBreakMinutes: 10 })).toBe(1);
    expect(one("18:00", { noShow: true })).toBe(0);
    expect([one("14:30", {}, "2009-06-01"), one("15:00", { breakMinutes: 20 }, "2009-06-01")]).toEqual([0, 1]);
    const at = (h: string) => new Date(`${MON}T${h}:00Z`);
    const ev = (...l: [string, string][]) => l.map(([kind, h]) => ({ kind, at: at(h), status: "ok" }));
    const clock = (e: ReturnType<typeof ev>) => shiftsWithoutBreak(null, MON, [], e, "clock");
    expect(clock(ev(["in", "09:00"], ["out", "16:00"]))).toBe(1);
    expect(clock(ev(["in", "09:00"], ["break_start", "12:00"], ["break_end", "12:25"], ["out", "16:00"]))).toBe(0);
    // Coupure : deux services de moins de 6 h. Départ inconnu : rien n'est affirmé.
    expect(clock(ev(["in", "09:00"], ["out", "14:00"], ["in", "17:00"], ["out", "22:00"]))).toBe(0);
    expect(clock(ev(["in", "09:00"]))).toBe(0);
  });

  it("deux services qui se suivent sans arrêt comptent comme un seul pour la pause (C02-290)", () => {
    const two = (birth: string | null, next: string, over = {}) =>
      shiftsWithoutBreak(birth, MON, [shift(MON, next, "18:00", over), shift(MON, "10:00", "14:00")], [], "validated");
    expect([two(null, "14:00"), two(null, "14:00", { breakMinutes: 20 }), two(null, "15:00")]).toEqual([1, 0, 0]);
    expect(two("2009-06-01", "14:00", { breakMinutes: 20 })).toBe(1);
  });

  it("nuit du changement d'heure, arrivée après minuit et départ inconnu", () => {
    // Nuit du 24 au 25 octobre 2026 : 01:00 → 11:00 affichées (10 h), 11 h réelles.
    expect(
      legalOvers("Salle", null, [done("2026-10-24", "18:00", "01:00", 420), done("2026-10-25", "11:00", "15:00", 240)]),
    ).toEqual([]);
    const late = doneBounds(
      MON,
      [shift(MON, "18:00", "02:00", { actualStart: "00:15", actualEnd: "03:00" })],
      [],
      "validated",
    )!;
    expect([late.start.toISOString(), late.end.toISOString()]).toEqual([
      "2026-11-02T23:15:00.000Z",
      "2026-11-03T02:00:00.000Z",
    ]);
    const at = (h: string) => new Date(`${MON}T${h}:00Z`);
    const ev = [
      { kind: "in", at: at("09:00"), status: "ok" },
      { kind: "out", at: at("13:00"), status: "ok" },
      { kind: "in", at: at("17:00"), status: "ok" },
    ];
    expect(doneBounds(MON, [], ev, "clock")).toBeNull();
    expect(doneBounds(MON, [], ev.slice(0, 2), "clock")).toEqual({ start: at("09:00"), end: at("13:00") });
    expect(mergeBounds([])).toBeNull();
  });

  it("le contrôle de fin de mois le dit sans bloquer", () => {
    const base = {
      establishmentId: "e1",
      month: "2026-12",
      plannedOnly: [],
      pendingClock: 0,
      noShows: [],
      withoutContract: [],
      withoutHours: [],
      pendingAdvances: 0,
      sickness: [],
      entriesWithoutDpae: [],
      exits: [],
    };
    const c = monthChecks({
      ...base,
      legalOvers: [
        { id: "a", name: "Léa Fictive", overs: [{ kind: "semaine", date: MON, minutes: 3000, limit: 2880 }] },
        { id: "b", name: "Tom Fictif", overs: [{ kind: "repos", date: addDays(MON, 2), minutes: 540, limit: 660 }] },
        { id: "c", name: "Zoé Fictive", overs: [] },
        { id: "d", name: "Max Fictif", overs: [{ kind: "partiel_habituel", date: MON, minutes: 1560, limit: 1440 }] },
      ],
    });
    // La même limite dépassée trois jours se dit une fois, et ne cache pas l'autre (C02-266).
    const night = (d: number) => ({ kind: "nuit_mineur" as const, date: addDays(MON, d), minutes: 75, limit: 1320 });
    const often = monthChecks({
      ...base,
      legalOvers: [
        {
          id: "a",
          name: "Léa Fictive",
          overs: [night(0), night(1), night(2), { kind: "repos_mineur", date: MON, minutes: 5, limit: 5 }],
        },
      ],
    })[0]!.detail;
    expect(often).toContain("jusqu'à 23h30) et 2 autres fois, 5 jours travaillés sans 2 jours de repos de suite");
    expect(c).toHaveLength(2);
    const habit = c.find((x) => x.key === "temps-partiel-habituel");
    expect(habit).toMatchObject({ severity: "orange", href: "/equipe/d?onglet=contrats" });
    expect(habit!.detail).toContain("Max Fictif : 26h par semaine en moyenne pour 24h au contrat");
    c.splice(c.indexOf(habit!), 1);
    expect(c[0]).toMatchObject({ severity: "orange", href: `/pointeuse/emargement?e=e1&d=${MON}` });
    expect(c[0]!.detail).toContain("Léa Fictive : 50h la semaine du 02/11 (48h au plus)");
    expect(c[0]!.detail).toContain("Tom Fictif : 9h de repos avant le 04/11 (11h au moins)");
    expect(c[0]!.detail).not.toContain("Zoé");
  });
});

describe("stagiaire : pas d'heures supplémentaires (C02-258)", () => {
  const five = (minutes: number): DoneDay[] =>
    [0, 1, 2, 3, 4].map((i) => done(addDays(MON, i), "09:00", "18:00", minutes, { regime: "stage" }));
  it("35 h au plus, ou la durée de la convention ; au-delà de 48 h, la limite de tous", () => {
    expect(workRegime({ kind: "stage" })).toBe("stage");
    expect(legalOvers("Salle", null, five(420))).toEqual([]);
    expect(legalOvers("Salle", null, five(480))).toEqual([{ kind: "stage", date: MON, minutes: 2400, limit: 2100 }]);
    expect(legalOvers("Salle", null, five(300), null, new Map([[MON, 1200]]))).toEqual([
      { kind: "stage", date: MON, minutes: 1500, limit: 1200 },
    ]);
    expect(legalOvers("Salle", null, five(600)).map((o) => o.kind)).toEqual(["semaine"]);
    expect(overText({ kind: "stage", date: MON, minutes: 2400, limit: 2100 })).toBe(
      "40h la semaine du 02/11 (35h au plus pour ce stage, sans heures supplémentaires)",
    );
  });
  it("planning : une alerte de stage, jamais d'heures complémentaires ; aucun repos gagné", () => {
    const week = [0, 1, 2, 3, 4].map((i): PlannedShift => ({
      id: `s${i}`,
      team: "Salle",
      employeeId: "e",
      date: addDays(MON, i),
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: 30,
    }));
    const says = (o: object) => checkEmployeeWeek("e", "Salle", MON, week, [], o).map((a) => a.message);
    expect(says({ regime: "stage", contractMinutes: 1200, partTime: true })).toEqual([
      "27h30 planifiées pour un stage de 20h : un stagiaire ne fait pas d'heures supplémentaires",
    ]);
    expect(says({ regime: "stage", contractMinutes: null })).toEqual([]);
    expect(says({ contractMinutes: 1200, partTime: true })[0]).toMatch(/complémentaires/);
    const rc = (kind: string) =>
      computeRc({
        contracts: [{ kind, startDate: "2026-01-05", endDate: null, weeklyHours: "35" }],
        weeks: [{ monday: MON, workedMin: 2400 }],
        absences: [],
        adjustments: [],
        overtimeAsRest: true,
        today: "2026-12-01",
      }).weeks.length;
    expect([rc("cdi"), rc("stage")]).toEqual([1, 0]);
  });
});

describe("dirigeant et forfait en jours", () => {
  const plan: PlannedShift[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    id: String(i),
    employeeId: "e",
    team: "Salle",
    date: addDays(MON, i),
    startTime: i === 1 ? "08:00" : "10:00",
    endTime: "23:00",
    breakMinutes: 30,
  }));
  const msgs = (regime?: "heures" | "jours" | "dirigeant") =>
    checkEmployeeWeek("e", "Salle", MON, plan, [], {
      regime,
      previousWeeksMinutes: Array<number>(11).fill(3000),
    }).map((a) => a.message);
  it("alertes du planning : limites d'heures pour les salariés aux heures, repos pour tous sauf le dirigeant (C02-211)", () => {
    expect(msgs()).toEqual(msgs("heures"));
    for (const part of ["48 h maximum", "maximum par jour", "Repos de 9h", "2 prévus", "sur 12 semaines"])
      expect(msgs().some((m) => m.includes(part))).toBe(true);
    const jours = msgs("jours");
    expect(jours.some((m) => /48 h maximum|maximum par jour|en moyenne/.test(m))).toBe(false);
    expect(jours.some((m) => m.includes("Repos de 9h")) && jours.some((m) => m.includes("2 prévus"))).toBe(true);
    expect(msgs("dirigeant")).toEqual([]);
  });

  it("un forfait en jours ne gagne pas de repos compensateur (C02-213)", () => {
    const rc = (timeMeasure: string) =>
      computeRc({
        contracts: [{ kind: "cdi", startDate: "2026-01-05", endDate: null, weeklyHours: "39", timeMeasure }],
        weeks: [{ monday: MON, workedMin: 50 * 60 }],
        absences: [],
        adjustments: [],
        overtimeAsRest: true,
        today: "2026-11-20",
      }).acquiredMin;
    expect(rc("heures")).toBeGreaterThan(0);
    expect(rc("jours")).toBe(0);
  });
});

describe("forfait en jours : ni heures dues, ni majorations (C02-214, C02-215)", () => {
  const contract = { weeklyHours: "39.00", timeMeasure: "jours" };
  it("aucune heure attendue dans la semaine", () => {
    expect(dueWeeklyHours(contract)).toBeNull();
    expect(dueWeeklyHours({ ...contract, timeMeasure: "heures" })).toBe("39.00");
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(MON, i));
    expect(weekDue(days, () => contract, [])).toBe("inconnu");
    expect(weekDue(days, () => ({ weeklyHours: "39.00" }), [])).toBe(39 * 60);
  });

  it("bandeau du planning : 50 h au taux normal", () => {
    const cost = (flatRate: boolean) =>
      computeShiftCostStrip({
        days: [0, 1, 2, 3, 4].map((i) => addDays(MON, i)),
        establishmentId: "e1",
        budgets: new Map(),
        minProductivity: null,
        maxCostPct: null,
        maxWeekCost: null,
        maxWeekMinutes: null,
        shifts: [0, 1, 2, 3, 4].map((i) => ({
          id: String(i),
          employeeId: "e",
          date: addDays(MON, i),
          startTime: "10:00",
          minutes: 600,
        })),
        employees: [{ id: "e", rate: "20", weeklyMinutes: 39 * 60, flatRate }],
        versions: [{ establishmentId: "e1", effectiveFrom: "2026-01-01", employerChargePct: "0", sourceNote: null }],
      }).week;
    expect(cost(true)).toMatchObject({ plannedMinutes: 3000, extraMinutes: 0 });
    expect(Number(cost(true).cost)).toBe(1000);
    expect(Number(cost(false).cost)).toBeGreaterThan(1000);
  });
});

describe("planning proposé : 35 h de repos d'affilée (C02-212)", () => {
  it("deux repos séparés entre fermeture tardive et ouverture : le service reste à pourvoir", async () => {
    // Fermetures le lundi et le jeudi, ouvertures le mercredi et le samedi : mardi et vendredi libres, mais jamais 35 h.
    const forms: [number, string, string][] = [
      [0, "18:00", "02:00"],
      [2, "10:00", "16:00"],
      [3, "18:00", "02:00"],
      [5, "10:00", "16:00"],
      [6, "18:00", "02:00"],
    ];
    const history = [1, 2, 3, 4].flatMap((w) =>
      forms.map(([d, startTime, endTime]) => ({
        employeeId: "s1",
        team: "Salle",
        date: addDays(MON, d - 7 * w),
        startTime,
        endTime,
        breakMinutes: 0,
        tag: null,
      })),
    );
    const r = await proposePlanning({
      monday: MON,
      days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ date: addDays(MON, i), forecastHt: null, closed: false, labels: [] })),
      targetProductivityHt: null,
      historyRevenueHt: null,
      history,
      historyWeeks: 4,
      employees: [
        {
          id: "s1",
          name: "Sam Fictif",
          team: "Salle",
          contractMinutes: 39 * 60,
          activeDays: [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(MON, i)),
          checks: {},
        },
      ],
      existing: [],
      previousDay: [],
      absences: [],
    });
    expect(r.shifts).toHaveLength(5);
    const own = r.shifts.filter((s) => s.employeeId).map((s) => ({ ...s, id: s.key }));
    expect(own.length).toBe(4);
    const alerts = checkEmployeeWeek("s1", "Salle", MON, own, []).map((a) => a.message);
    expect(alerts.filter((m) => m.startsWith("Plus long repos"))).toEqual([]);
  });
});

describe("temps partiel dépassé depuis 12 semaines (C02-233, L3123-13)", () => {
  const LAST = "2026-11-23";
  const contract = (weeklyHours: string, startDate = "2026-01-05", endDate: string | null = null, over = {}) => ({
    kind: "cdi",
    weeklyHours,
    startDate,
    endDate,
    ...over,
  });
  /** Heures de chaque semaine, la plus récente d'abord. */
  const weeks = (...hours: number[]) => new Map(hours.map((h, i) => [addDays(LAST, -7 * i), h * 60]));
  const twelve = (h: number) => Array.from({ length: 12 }, () => h);
  const part = [contract("24")];

  it("2 h de plus par semaine en moyenne sur 12 semaines, pas en dessous, pas sur 11", () => {
    expect(partTimeHabit(part, weeks(...twelve(26)), [LAST])).toEqual({
      kind: "partiel_habituel",
      date: LAST,
      minutes: 26 * 60,
      limit: 24 * 60,
    });
    expect(partTimeHabit(part, weeks(...twelve(25.75)), [LAST])).toBeNull();
    expect(partTimeHabit(part, weeks(...twelve(26).slice(1)), [LAST])).toBeNull();
    // Moyenne : des semaines à 24 h et à 28 h comptent aussi.
    expect(partTimeHabit(part, weeks(...twelve(0).map((_, i) => (i % 2 ? 24 : 28))), [LAST])?.minutes).toBe(1560);
  });

  it("trois semaines de congé dans les 15 n'effacent pas l'habitude, quatre oui", () => {
    const six = twelve(26).slice(6);
    expect(partTimeHabit(part, weeks(...six, 0, 0, 0, ...six), [LAST])?.minutes).toBe(1560);
    expect(partTimeHabit(part, weeks(...six, 0, 0, 0, 0, ...six), [LAST])).toBeNull();
  });

  it("une semaine en cours, à peine commencée, ne cache pas les 12 d'avant", () => {
    expect(partTimeHabit(part, weeks(5, ...twelve(26)), [LAST, addDays(LAST, -7)])?.minutes).toBe(1560);
  });

  it("contrat déjà augmenté, temps plein, extra et forfait en jours : rien", () => {
    const raised = [contract("24", "2026-01-05", "2026-11-22"), contract("26", LAST)];
    expect(partTimeHabit(raised, weeks(...twelve(26)), [LAST, addDays(LAST, -7)])).toBeNull();
    expect(partTimeHabit([contract("35")], weeks(...twelve(39)), [LAST])).toBeNull();
    expect(
      partTimeHabit([contract("24", undefined, null, { kind: "extra" })], weeks(...twelve(30)), [LAST]),
    ).toBeNull();
    expect(
      partTimeHabit([contract("24", undefined, null, { timeMeasure: "jours" })], weeks(...twelve(30)), [LAST]),
    ).toBeNull();
    // Avenant depuis 5 semaines : les 12 semaines ne sont pas toutes au même contrat.
    const recent = [contract("20", "2026-01-05", "2026-10-25"), contract("24", "2026-10-26")];
    expect(partTimeHabit(recent, weeks(...twelve(26)), [LAST])).toBeNull();
  });

  it("services qui se chevauchent : les minutes comptées deux fois (C02-299)", () => {
    const at = (h: string) => new Date(`${MON}T${h}:00Z`);
    const r = (a: string, b: string) => ({ start: at(a), end: at(b) });
    expect(doubledMinutes([r("18:00", "23:00"), r("10:00", "18:30")])).toBe(30);
    // Le second tient tout entier dans le premier, puis un troisième en recouvre la fin.
    expect(doubledMinutes([r("10:00", "18:00"), r("12:00", "13:00"), r("17:00", "20:00")])).toBe(120);
    expect(doubledMinutes([r("10:00", "18:00"), r("18:00", "20:00"), { start: at("17:00"), end: null }])).toBe(0);
  });
});
