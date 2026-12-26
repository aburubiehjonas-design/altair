import { describe, expect, it } from "vitest";
import { proposePlanning } from "@/lib/team/auto-planning";
import { doneBounds, legalOvers, mergeBounds, workRegime, type DoneDay } from "@/lib/team/heures-legales";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";
import { weekDue } from "@/lib/services/team/planning-commun";
import { dueWeeklyHours } from "@/lib/team/hr";
import { computeRc } from "@/lib/team/leave";
import { monthChecks } from "@/lib/team/month-close";
import { addDays, checkEmployeeWeek, type PlannedShift } from "@/lib/team/planning";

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
    expect(as("heures").map((o) => o.kind)).toEqual(["jour", "repos"]);
    expect(as("jours").map((o) => o.kind)).toEqual(["repos"]);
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
        { name: "Léa Fictive", overs: [{ kind: "semaine", date: MON, minutes: 3000, limit: 2880 }] },
        { name: "Tom Fictif", overs: [{ kind: "repos", date: addDays(MON, 2), minutes: 540, limit: 660 }] },
        { name: "Zoé Fictive", overs: [] },
      ],
    });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ severity: "orange", href: `/pointeuse/emargement?e=e1&d=${MON}` });
    expect(c[0]!.detail).toContain("Léa Fictive : 50h la semaine du 02/11 (48h au plus)");
    expect(c[0]!.detail).toContain("Tom Fictif : 9h de repos avant le 04/11 (11h au moins)");
    expect(c[0]!.detail).not.toContain("Zoé");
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
