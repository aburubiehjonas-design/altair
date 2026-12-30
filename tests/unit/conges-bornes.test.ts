import { describe, expect, it } from "vitest";
import {
  computeCp,
  computeRc,
  cpCounted,
  cpDaysBetween,
  employedSince,
  fmtDays,
  fmtRestHours,
  isNegative,
  maxPerPeriod,
  overtimeRestMinutes,
  payslipBalanceGap,
  settledThrough,
  sickReturnOf,
  type LeaveContract,
} from "@/lib/team/leave";
import { addDays } from "@/lib/team/planning";

/** Compteurs de congés et de repos aux dates limites : attendus calculés à la main (audit 360°, chantier 12, tour 160). */
const contract = (startDate: string, endDate: string | null = null, o: Partial<LeaveContract> = {}): LeaveContract => ({
  kind: "cdi",
  startDate,
  endDate,
  weeklyHours: "35",
  ...o,
});
const off = (date: string, kind = "conge_paye", part = "journee") => ({ date, kind, part });
const run = (from: string, n: number, kind = "conge_paye") =>
  Array.from({ length: n }, (_, i) => off(addDays(from, i), kind));
const adj = (date: string, counter: string, amount: string) => ({ date, counter, amount });

describe("emploi continu ou repris", () => {
  const today = "2026-09-15";
  it("le lendemain continue l'emploi, un seul jour sans contrat le coupe", () => {
    const first = contract("2025-01-01", "2025-03-31");
    expect(settledThrough([first, contract("2025-04-01")], today)).toBeNull();
    expect(employedSince([first, contract("2025-04-01")], today)).toBe("2025-01-01");
    expect(settledThrough([first, contract("2025-04-02")], today)).toBe("2025-03-31");
    expect(employedSince([first, contract("2025-04-02")], today)).toBe("2025-04-02");
  });
  it("un avenant plus court ou sans fin ne coupe pas l'emploi", () => {
    const long = contract("2025-01-01", "2025-06-30");
    expect(settledThrough([long, contract("2025-02-01", "2025-03-31"), contract("2025-07-01")], today)).toBeNull();
    expect(
      settledThrough([contract("2025-01-01", "2025-03-31"), contract("2025-02-01"), contract("2026-01-01")], today),
    ).toBeNull();
  });
  it("extra et contrat à venir ne comptent pas ; un contrat qui commence aujourd'hui compte", () => {
    const extra = contract("2024-01-01", "2024-01-05", { kind: "extra" });
    expect(employedSince([extra, contract(today)], today)).toBe(today);
    expect(employedSince([contract("2026-09-16")], today)).toBeNull();
  });
});

describe("jours décomptés et droits à venir", () => {
  it("une semaine entière décompte 6 jours ouvrables ou 5 jours ouvrés", () => {
    const week = run("2026-09-07", 7);
    expect([cpCounted(week, "ouvrables").toFixed(1), cpCounted(week, "ouvres").toFixed(1)]).toEqual(["6.0", "5.0"]);
    const span = { startDate: "2026-09-07", endDate: "2026-09-13", part: "journee" };
    expect([cpDaysBetween(span, "ouvrables"), cpDaysBetween(span, "ouvres")]).toEqual(["6.00", "5.00"]);
    expect(cpDaysBetween({ startDate: "2026-09-07", endDate: "2026-09-07", part: "matin" }, "ouvrables")).toBe("0.50");
    expect([maxPerPeriod("ouvrables").toFixed(), maxPerPeriod("ouvres").toFixed()]).toEqual(["30", "25"]);
  });
  it("embauche le 16 juin : la moitié du mois ; trois jours sans solde en septembre rattrapés, onze retirés en partie", () => {
    const mois = (o: { unit?: "ouvrables" | "ouvres"; absences?: ReturnType<typeof run> } = {}) =>
      computeCp({
        contracts: [contract("2026-06-16")],
        absences: [],
        adjustments: [],
        unit: "ouvrables",
        today: "2026-10-01",
        ...o,
      })
        .periods.at(-1)!
        .months.map((m) => m.acquired);
    expect(mois()).toEqual(["1.25", "2.50", "2.50", "2.50"]);
    expect(mois({ absences: run("2026-09-01", 3, "sans_solde") })[3]).toBe("2.50");
    // 107 jours moins 11 : 3,43 mois de quatre semaines au lieu de 3,5.
    expect(mois({ absences: run("2026-09-01", 11, "sans_solde") })[3]).toBe("2.32");
    expect(mois({ unit: "ouvres" })[1]).toBe("2.08");
  });
});

describe("compteurs de congés aux dates limites", () => {
  const cp = (o: Partial<Parameters<typeof computeCp>[0]>) =>
    computeCp({ contracts: [], absences: [], adjustments: [], unit: "ouvrables", today: "2026-09-01", ...o });

  it("réembauche : la reprise du dernier jour de l'ancien contrat ne revient pas", () => {
    const contracts = [contract("2025-01-01", "2026-03-31"), contract("2026-07-01")];
    const out = cp({ contracts, adjustments: [adj("2026-03-31", "cp_n", "5")], absences: [off("2026-03-31")] });
    expect(out).toMatchObject({ settledOn: "2026-03-31", total: "5.00", acquiredCur: "5.00", takenCur: "0.00" });
  });
  it("reprise et congé du jour même comptent aujourd'hui, le lendemain est à venir", () => {
    const out = cp({
      contracts: [contract("2026-07-01")],
      adjustments: [adj("2026-09-01", "cp_n", "3")],
      absences: [off("2026-09-01"), off("2026-09-02")],
    });
    expect(out).toMatchObject({ acquiredCur: "8.00", takenCur: "1.00", upcoming: "1.00", projected: "6.00" });
  });
  it("le 31 mai, la période n'est pas encore close ni arrondie", () => {
    const out = cp({ contracts: [contract("2026-02-01")], today: "2026-05-31" });
    expect(out.periods.at(-1)).toMatchObject({ closed: false, rounded: false, acquired: "7.50" });
    const next = cp({ contracts: [contract("2026-02-01")], today: "2026-06-01" });
    expect(next.periods[0]).toMatchObject({ closed: true, rounded: false, acquired: "10.00" });
  });
  it("embauche le dernier jour du mois : un trentième du mois", () => {
    const out = cp({ contracts: [contract("2026-06-30")], today: "2026-07-15" });
    expect(out.periods[0]!.months).toEqual([
      { month: "2026-06", acquired: "0.08", eligibleDays: "1.00", days: 30, reducedDays: "0.00" },
    ]);
  });
  it("une année complète : 30 jours, ni plafonnés ni arrondis, et rien à confirmer", () => {
    const out = cp({ contracts: [contract("2025-06-01")], today: "2026-06-15" });
    expect(out.periods[0]).toMatchObject({ acquired: "30.00", capped: false, rounded: false });
    expect(out).toMatchObject({ balancePrev: "30.00", toConfirm: false });
    expect(cp({ contracts: [contract("2025-05-01")], today: "2026-06-15" }).toConfirm).toBe(true);
  });
  it("une année d'arrêt maladie en jours ouvrés : 20 jours, pas 21", () => {
    const out = cp({
      contracts: [contract("2025-06-01")],
      absences: run("2025-06-01", 365, "maladie"),
      unit: "ouvres",
      today: "2026-06-15",
    });
    expect(out.periods[0]).toMatchObject({ acquired: "20.00", rounded: false });
    expect(out.periods[0]!.months[0]).toMatchObject({ eligibleDays: "24.00", reducedDays: "6.00" });
  });
  it("report d'une période à l'autre : congés pris sur N-1, puis sur N", () => {
    const old = cp({ contracts: [contract("2024-06-01")], absences: run("2025-09-01", 5) });
    expect(old.periods[1]).toMatchObject({ takenFromPrev: "5.00", takenFromCur: "0.00", carriedOut: "55.00" });
    const recent = cp({ contracts: [contract("2025-06-01")], absences: run("2026-04-01", 3) });
    expect(recent.periods[0]).toMatchObject({ takenFromPrev: "0.00", takenFromCur: "3.00", carriedOut: "27.00" });
  });
  it("reprise saisie sans contrat ouvrant droit : le compteur est montré", () => {
    expect(cp({ adjustments: [adj("2026-08-01", "cp_n", "1")] })).toMatchObject({ eligible: true, total: "1.00" });
    expect(cp({ adjustments: [adj("2026-08-01", "rc", "1")] }).eligible).toBe(false);
  });
});

describe("reprise du solde d'un bulletin", () => {
  const gap = (o: Partial<Parameters<typeof payslipBalanceGap>[0]>) =>
    payslipBalanceGap({
      contracts: [],
      absences: [],
      adjustments: [],
      unit: "ouvrables",
      today: "2026-09-01",
      month: "2026-07",
      balancePrev: "0",
      balanceCur: "0",
      ...o,
    });
  it("embauche et congé du dernier jour du mois compris", () => {
    expect(gap({ contracts: [contract("2026-06-30")], month: "2026-06", balanceCur: "2.5" })).toEqual({
      date: "2026-06-30",
      prev: "0.00",
      cur: "2.42",
    });
    expect(
      gap({ contracts: [contract("2026-06-01")], absences: [off("2026-06-30")], month: "2026-06", balanceCur: "4" }),
    ).toMatchObject({ prev: "0.00", cur: "2.50" });
  });
  it("solde N-1 restant : tous les congés du mois ont été pris dessus", () => {
    const base = { contracts: [contract("2025-06-01")], absences: run("2026-07-01", 2), balanceCur: "5" };
    expect(gap({ ...base, balancePrev: "10" })).toMatchObject({ prev: "-18.00", cur: "0.00" });
    expect(gap({ ...base, balancePrev: "0.5" })).toMatchObject({ prev: "-27.50", cur: "0.00" });
  });
  it("N-1 épuisé : le bulletin déjà exact ne demande aucun écart", () => {
    // Avril et mai : 5 jours en N-1. Huit jours pris en juillet : 5 sur N-1, 3 sur N, où il en reste 2.
    const absences = [...run("2026-07-01", 4), ...run("2026-07-06", 4)];
    expect(gap({ contracts: [contract("2026-04-01")], absences, balanceCur: "2" })).toMatchObject({
      prev: "0.00",
      cur: "0.00",
    });
  });
});

describe("heures supplémentaires rendues en repos", () => {
  it.each([
    ["50 h pour 35 h", 3000, 2100, 0, 900, 1182],
    ["35 h faites et un jour de congé", 2100, 2100, 420, 420, 480],
    ["une minute de plus", 2101, 2100, 0, 1, 1],
    ["semaine de congé sans heure", 0, 2100, 2100, 0, 0],
    ["congé au-delà de 35 h : il ne donne rien lui-même", 60, null, 2500, 60, 72],
  ])("%s", (_, worked, week, leave, overtimeMin, creditMin) => {
    expect(overtimeRestMinutes(worked, week, leave)).toEqual({ overtimeMin, creditMin });
  });
});

describe("compteur de repos compensateur", () => {
  const monday = "2026-09-07"; // semaine du 7 au 13 septembre
  const rc = (o: Partial<Parameters<typeof computeRc>[0]>) =>
    computeRc({
      contracts: [contract("2026-01-01")],
      weeks: [],
      absences: [],
      adjustments: [],
      overtimeAsRest: true,
      today: "2026-09-14",
      ...o,
    });
  const week = (workedMin: number, workedDates: string[] = []) => ({ monday, workedMin, workedDates });
  const credit = (contracts: LeaveContract[], workedMin = 2400) =>
    rc({ contracts, weeks: [week(workedMin)] }).acquiredMin;

  it("la semaine compte dès le lundi suivant, pas le dimanche même", () => {
    expect(rc({ weeks: [week(2400)] }).acquiredMin).toBe(336);
    expect(rc({ weeks: [week(2400)], today: "2026-09-13" }).acquiredMin).toBe(0);
  });
  it("durée changée dans la semaine : chaque jour compte avec son contrat", () => {
    const h39 = { weeklyHours: "39" };
    // Trois jours à 35 h et quatre à 39 h : 37 h 17, puis 103 min à 10 % et 60 min à 20 %.
    expect(credit([contract("2026-01-01", "2026-09-09"), contract("2026-09-10", null, h39)])).toBe(185);
    // Un seul jour à 39 h, le dimanche ou le lundi : 35 h 34, puis 206 min à 10 % et 60 min à 20 %.
    expect(credit([contract("2026-01-01"), contract("2026-09-13", null, h39)])).toBe(299);
    expect(credit([contract("2026-01-01"), contract("2026-08-01", monday, h39)])).toBe(299);
  });
  it("extra, stage et forfait en jours : jamais de repos, même quand le contrat finit dans la semaine", () => {
    expect(credit([contract("2026-01-01", null, { kind: "extra" })])).toBe(0);
    expect(credit([contract("2026-01-01", null, { kind: "stage" })])).toBe(0);
    expect(credit([contract("2026-01-01", "2026-09-09", { timeMeasure: "jours" })])).toBe(0);
    expect(credit([contract("2026-01-01", "2026-09-09")])).toBe(336);
  });
  it("seul un congé payé de cette semaine-là entre dans le seuil", () => {
    // 32 h sur quatre jours et 7 h de congé le lundi : 39 h, donc 4 h à 10 %.
    const weeks = [week(1920, ["2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11"])];
    expect(rc({ weeks, absences: [off(monday)] }).acquiredMin).toBe(264);
    for (const a of [off(monday, "maladie"), off("2026-09-14"), off("2026-09-05")])
      expect(rc({ weeks, absences: [a] }).acquiredMin).toBe(0);
  });
  it("repos du jour pris, repos du lendemain à venir, repos hors contrat signalé", () => {
    const rest = (date: string, part?: string) => off(date, "recuperation", part);
    const absences = [rest("2026-09-14"), rest("2026-09-15", "matin"), rest("2025-12-31")];
    expect(rc({ absences })).toMatchObject({
      takenMin: 420,
      upcomingMin: 210,
      missingContractDays: 1,
      balanceMin: -420,
    });
  });
  it("réglage éteint : le compteur reste montré tant qu'il porte des heures", () => {
    const shown = (o: Partial<Parameters<typeof computeRc>[0]>) => rc({ overtimeAsRest: false, ...o }).shown;
    expect(shown({})).toBe(false);
    expect(shown({ weeks: [week(2400)] })).toBe(true);
    expect(shown({ absences: [off(monday, "recuperation")] })).toBe(true);
    expect(shown({ adjustments: [adj("2026-09-14", "rc", "2.5")] })).toBe(true);
    expect(shown({ adjustments: [adj("2026-09-14", "cp_n", "2.5"), adj("2026-09-15", "rc", "1")] })).toBe(false);
    expect(rc({ adjustments: [adj("2026-09-14", "rc", "2.5")] }).balanceMin).toBe(150);
  });
});

it("jours et heures écrits à la française", () => {
  expect(["2.0833", "0", "-0.06"].map(fmtDays)).toEqual(["2,08 j", "0 j", "-0,06 j"]);
  expect([0, 59, 60, 450, -125].map(fmtRestHours)).toEqual(["0 h", "0 h 59", "1 h", "7 h 30", "-2 h 05"]);
  expect(["-1", "0", "-0", "1"].map(isNegative)).toEqual([true, false, false, false]);
});

describe("retour d'arrêt", () => {
  const sick = (...dates: string[]) => dates.map((d) => off(d, "maladie"));
  it("coupure de trois jours au plus : un seul arrêt ; à partir de quatre jours d'écart, un nouveau", () => {
    expect(sickReturnOf(sick("2026-09-07", "2026-09-08", "2026-09-11"), "2026-09-20")).toEqual({
      from: "2026-09-07",
      to: "2026-09-11",
      returnOn: "2026-09-12",
      informBy: "2026-10-12",
      carryAtLeastUntil: "2027-12-12",
    });
    expect(sickReturnOf(sick("2026-09-07", "2026-09-08", "2026-09-12"), "2026-09-20")!.from).toBe("2026-09-12");
  });
  it("de la reprise au dernier jour du mois qui suit, jamais pendant l'arrêt", () => {
    const at = (today: string) => sickReturnOf(sick("2026-09-07", "2026-09-08"), today)?.returnOn ?? null;
    expect(["2026-09-08", "2026-09-09", "2026-10-09", "2026-10-10"].map(at)).toEqual([
      null,
      "2026-09-09",
      "2026-09-09",
      null,
    ]);
    expect(sickReturnOf([], "2026-09-20")).toBeNull();
    expect(sickReturnOf([off("2026-09-07")], "2026-09-20")).toBeNull();
  });
  it("un nouvel arrêt posé aujourd'hui ne cache pas la reprise du précédent", () => {
    expect(sickReturnOf(sick("2026-09-08", "2026-09-20"), "2026-09-20")!.to).toBe("2026-09-08");
  });
});
