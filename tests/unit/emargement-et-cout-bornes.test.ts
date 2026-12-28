import { describe, expect, it } from "vitest";
import { computeShiftCostStrip, type StripInput } from "@/lib/finance";
import { premiumSegments } from "@/lib/finance/shift-cost";
import type { ClockSession } from "@/lib/team/clock";
import {
  emargementStatus,
  initials,
  instantMinutes,
  kioskNobodyMissing,
  kioskStatus,
  minutesApart,
  missedShift,
  offPlan,
  realDuration,
  shiftRange,
  suggestReal,
  type PlannedShift,
} from "@/lib/team/emargement";

/** Émargement et coût des services, à la minute et au centime près. Données fictives, attendus calculés à la main. */
/** Heure de Paris le 15 décembre 2026 (UTC + 1). */
const h = (hhmm: string, day = "2026-12-15") => new Date(`${day}T${hhmm}:00+01:00`);
const service = (startTime: string, endTime: string, breakMinutes = 0): PlannedShift => ({
  id: startTime,
  startTime,
  endTime,
  breakMinutes,
});
const pointe = (from: string, to: string | null, workedMinutes: number | null = null, o = {}): ClockSession => ({
  start: h(from),
  end: to ? h(to) : null,
  breakMinutes: 0,
  breaks: [],
  workedMinutes,
  openBreak: false,
  ...o,
});
const midi = service("10:00", "15:00"),
  soir = service("18:00", "23:00");

describe("statut côté responsable", () => {
  const statut = (now: string, o: Partial<Parameters<typeof emargementStatus>[0]> = {}) =>
    emargementStatus({
      shift: midi,
      validated: false,
      noShow: false,
      sessions: [],
      day: "2026-12-15",
      today: "2026-12-15",
      now: h(now),
      ...o,
    });
  it("5 minutes de tolérance comprises, et à traiter dès la fin du service", () => {
    expect([statut("10:05"), statut("10:06"), statut("14:59"), statut("15:00")]).toEqual([
      "a_venir",
      "en_retard",
      "en_retard",
      "a_traiter",
    ]);
  });
  it("jour suivant à venir, jour passé à traiter, déjà validé ou sans service", () => {
    expect(statut("12:00", { day: "2026-12-16" })).toBe("a_venir");
    expect(statut("12:00", { day: "2026-12-14" })).toBe("a_traiter");
    expect(statut("12:00", { validated: true })).toBe("valide");
    expect(statut("12:00", { validated: true, noShow: true })).toBe("absent_valide");
    expect(statut("12:00", { shift: null, validated: true })).toBe("sans_shift");
    expect(statut("12:00", { pending: true })).toBe("pointage_a_valider");
  });
  it("arrivée sans départ : en cours, ou oubli 16 heures après sur un jour passé", () => {
    const ouvert = [pointe("06:00", null)];
    expect(statut("23:59", { sessions: ouvert })).toBe("en_cours");
    expect(statut("21:59", { sessions: ouvert, day: "2026-12-14" })).toBe("en_cours");
    expect(statut("22:00", { sessions: ouvert, day: "2026-12-14" })).toBe("a_traiter");
    expect(statut("12:00", { sessions: [pointe("10:00", "11:00", 60)] })).toBe("a_traiter");
  });
});

describe("statut sur la borne", () => {
  const borne = (
    now: string,
    shifts: PlannedShift[],
    last: [string, "in" | "out" | "break_start" | "break_end"] | null = null,
  ) => kioskStatus({ shifts, last: last && { at: h(last[0]), kind: last[1] }, now: h(now) });
  it("à venir, en retard, pas venu", () => {
    expect([borne("10:05", [midi]), borne("10:06", [midi]), borne("15:00", [midi])]).toEqual([
      "a_venir",
      "en_retard",
      "absent",
    ]);
    // Midi manqué, soir pas commencé : « pas venu » jusqu'au retard du soir.
    expect([borne("16:00", [soir, midi]), borne("18:06", [soir, midi])]).toEqual(["absent", "en_retard"]);
  });
  it("dernier pointage", () => {
    expect(borne("12:00", [midi], ["10:00", "in"])).toBe("en_cours");
    expect(borne("12:00", [midi], ["11:00", "break_end"])).toBe("en_cours");
    expect(borne("12:00", [midi], ["11:00", "break_start"])).toBe("en_pause");
    expect(borne("15:30", [midi], ["15:00", "out"])).toBe("termine");
    expect(borne("15:30", [midi, soir], ["15:00", "out"])).toBe("a_venir");
    expect(borne("18:06", [midi, soir], ["15:00", "out"])).toBe("en_retard");
    expect([borne("12:00", []), borne("12:00", [], ["11:00", "out"])]).toEqual(["sans_shift", "termine"]);
  });
  it("premier service manqué : dès sa fin, et seulement sans aucun pointage", () => {
    const manque = (now: string, last = false) =>
      missedShift({ shifts: [soir, midi], last: last ? { kind: "in", at: h("10:00") } : null, now: h(now) });
    expect([manque("14:59"), manque("15:00"), manque("23:30"), manque("15:00", true)]).toEqual([
      null,
      "10:00",
      "10:00",
      null,
    ]);
    expect(kioskNobodyMissing([])).toContain("Personne n'est prévu");
    expect(kioskNobodyMissing(["a_venir", "a_venir"])).toContain("pour l'instant");
    expect(kioskNobodyMissing(["a_venir", "en_cours"])).toContain("est arrivé");
  });
});

describe("heures réelles", () => {
  it("la journée de service change à 5 h", () => {
    expect([instantMinutes(h("04:59")), instantMinutes(h("05:00"))]).toEqual([1739, 300]);
    expect(shiftRange({ startTime: "18:00", endTime: "02:00" })).toEqual({ start: 1080, end: 1560 });
    expect(shiftRange({ startTime: "10:00", endTime: "10:00" })).toEqual({ start: 600, end: 2040 });
    expect([realDuration("18:00", "02:00", 30), realDuration("10:00", "10:20", 30)]).toEqual([450, 0]);
  });
  it("écart entre deux heures, de part et d'autre de 5 h", () => {
    expect(minutesApart("05:30", "04:55")).toBe(-35);
    expect(minutesApart("04:55", "05:30")).toBe(35);
    expect(minutesApart("10:00", "10:12")).toBe(12);
    // 20 heures d'écart exactement : gardées ; une minute de plus : l'autre côté de 5 h.
    expect([minutesApart("05:00", "01:00"), minutesApart("05:00", "01:01")]).toEqual([1200, -239]);
    expect([minutesApart("01:00", "05:00"), minutesApart("01:01", "05:00")]).toEqual([-1200, 239]);
    expect([offPlan("10:00", h("10:05")), offPlan("10:00", h("10:06")), offPlan("10:00", h("09:54"))]).toEqual([
      false,
      true,
      true,
    ]);
  });
  it("pause pointée reprise en entier, sinon pause prévue", () => {
    const s = service("10:00", "23:00", 30);
    const lu = (l: ClockSession[]) => suggestReal(s, l);
    // 10 h à 15 h puis 18 h à 23 h : 13 h de présence, 10 h travaillées, 3 h de pause.
    expect(lu([pointe("18:00", "23:00", 300), pointe("10:00", "15:00", 300)])).toEqual({
      start: "10:00",
      end: "23:00",
      breakMinutes: 180,
      breakClocked: true,
    });
    expect(lu([pointe("10:00", "15:00", 300)])).toMatchObject({ breakMinutes: 30, breakClocked: false });
    expect(lu([pointe("10:00", "10:20", 20)])).toMatchObject({ breakMinutes: 19, breakClocked: false });
    expect(lu([pointe("10:00", "10:20", 20, { breakUnended: true })])).toMatchObject({ breakUnended: true });
    expect([lu([]), lu([pointe("10:00", "15:00", 300), pointe("18:00", null)])]).toEqual([null, null]);
    expect([initials(" Léa", "martin "), initials("", " ")]).toEqual(["LM", "?"]);
  });
});

describe("coût des services de la semaine", () => {
  const jours = ["2026-12-14", "2026-12-15"];
  const calc = (o: Partial<StripInput> = {}) =>
    computeShiftCostStrip({
      days: jours,
      shifts: [{ id: "1", employeeId: "a", date: jours[0]!, startTime: "10:00", minutes: 600 }],
      establishmentId: "e",
      versions: [{ establishmentId: "e", effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null }],
      employees: [{ id: "a", rate: "12", weeklyMinutes: 2100 }],
      budgets: new Map(jours.map((d) => [d, { value: "600", source: "jour" as const }])),
      minProductivity: "60",
      maxCostPct: "28",
      ...o,
    });
  it("pile à chaque limite : rien à signaler ; juste au-dessus : signalé", () => {
    // 10 h à 12 € × 1,4 = 168 € ; 600 € de ventes : 28 %, 60 €/h, 10 h au plus.
    const jour = calc().days[0]!;
    expect(jour).toMatchObject({
      cost: "168.00",
      costPct: "28.00",
      productivity: "60.00",
      maxMinutes: 600,
      overHours: false,
      underProductivity: false,
      overCostPct: false,
      extraCost: null,
    });
    const plus = calc({
      shifts: [{ id: "1", employeeId: "a", date: jours[0]!, startTime: "10:00", minutes: 601 }],
    }).days[0]!;
    expect(plus).toMatchObject({ productivity: "59.90", overHours: true, underProductivity: true, overCostPct: true });
    expect(calc({ maxWeekCost: "168" }).week.overCost).toBe(false);
    expect(calc({ maxWeekCost: "167.99" }).week.overCost).toBe(true);
    expect(calc().week.overCost).toBe(false);
  });
  it("jour sans service : aucun coût, aucune productivité ; objectif d'heures le plus petit des deux", () => {
    expect(calc().days[1]).toMatchObject({ cost: null, productivity: null, plannedMinutes: 0, overHours: false });
    expect([calc({ maxWeekMinutes: 599 }).week.maxMinutes, calc({ maxWeekMinutes: 5000 }).week.maxMinutes]).toEqual([
      599, 1200,
    ]);
    expect(calc({ minProductivity: null, maxWeekMinutes: 599 }).week).toMatchObject({
      maxMinutes: 599,
      overHours: true,
    });
  });
  it("budget de la semaine : d'une même source, mélangé, tout fermé ou incomplet", () => {
    const b = (...l: ([string, "jour" | "mois" | "ferme"] | null)[]) =>
      calc({ budgets: new Map(l.flatMap((x, i) => (x ? [[jours[i]!, { value: x[0], source: x[1] }]] : []))) }).week
        .budget;
    expect(b(["600", "mois"], ["100", "mois"])).toMatchObject({ source: "mois" });
    expect(b(["600", "mois"], ["100", "jour"])).toMatchObject({ source: "jour" });
    expect(b(["600", "mois"], ["0", "ferme"])).toMatchObject({ source: "mois" });
    expect(b(["0", "ferme"], ["0", "ferme"])).toMatchObject({ source: "ferme" });
    expect(b(["600", "mois"], null)).toBeNull();
  });
  it("taux d'un jour, taux absent, coefficient absent", () => {
    const e = { id: "a", rate: "12", weeklyMinutes: 2100 };
    expect(calc({ employees: [{ ...e, rateByDay: { [jours[0]!]: "15" } }] }).week.cost).toBe("210.00");
    expect(calc({ employees: [{ ...e, rateByDay: { [jours[0]!]: null } }] }).week).toMatchObject({
      cost: null,
      missingRateMinutes: 600,
      plannedMinutes: 600,
    });
    expect(calc({ versions: [] }).week).toMatchObject({ cost: "120.00", loaded: false });
  });
  it("majorations coupées à la minute", () => {
    const seg = (from: number, to: number, c: number | null) =>
      premiumSegments(from, to, c).map((s) => `${s.minutes} à ${s.pct}${s.extra ? " en plus" : ""}`);
    expect(seg(2099, 2640, null)).toEqual(["1 à 0", "240 à 10 en plus", "240 à 20 en plus", "60 à 50 en plus"]);
    // 24 h : 144 minutes à 10 %, puis 25 % jusqu'à 35 h (516 minutes), puis 10 %.
    expect(seg(1439, 2101, 1440)).toEqual(["1 à 0", "144 à 10 en plus", "516 à 25 en plus", "1 à 10 en plus"]);
    // 39 h au contrat : les heures de 35 à 39 sont majorées sans être « en plus ».
    expect(seg(2100, 2341, 2340)).toEqual(["240 à 10", "1 à 20 en plus"]);
  });
});
