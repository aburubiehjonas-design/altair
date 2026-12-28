import { describe, expect, it } from "vitest";
import { afterMonths, contractWarnings, suggestedDocTitle, type CheckedContract } from "@/lib/team/contract-checks";
import {
  absentButClocked,
  chooseDayMinutes,
  dayMeals,
  dayMinutesAcross,
  minutesAfterMidnight,
  nightMinutesBetween,
  startsNextDay,
  type DayHours,
  type DayShift,
} from "@/lib/team/day-hours";
import { averageOvers, mergeBounds, partTimeHabit, type DoneDay } from "@/lib/team/heures-legales";
import { employedSince, hcrHolidays, holidayGapText, holidayYears, nightYear } from "@/lib/team/holiday-rights";
import { addDays } from "@/lib/team/planning";

/** Jours fériés dus, nuit, moyennes et contrôles de contrat, à chaque limite. Données fictives, attendus calculés à la main. */
const cdi = (o = {}) => ({ kind: "cdi", startDate: "2020-01-01", endDate: null, weeklyHours: "35", ...o });

describe("contrôles d'un contrat", () => {
  const avis = (o: Partial<CheckedContract>) =>
    contractWarnings({
      kind: "cdi",
      category: "employe",
      startDate: "2026-01-01",
      endDate: null,
      trialEndDate: null,
      weeklyHours: "35",
      ...o,
    });
  const court = (o: Partial<CheckedContract>) => avis(o).map((x) => x.split(" : ")[0]);
  it("durée : 18 mois pour un CDD, 9 mois pour un saisonnier, au jour près", () => {
    expect(avis({ kind: "cdd", endDate: "2027-06-30" })).toEqual([]);
    expect(court({ kind: "cdd", endDate: "2027-07-01" })).toEqual([
      "CDD de plus de 18 mois (du 01/01/2026 au 01/07/2027)",
    ]);
    expect(avis({ kind: "saisonnier", endDate: "2026-09-30" })).toEqual([]);
    expect(avis({ kind: "saisonnier", endDate: "2026-10-01" })).toHaveLength(1);
    expect(avis({ kind: "cdi", endDate: "2030-01-01" })).toEqual([]);
  });
  it.each([
    ["employe", "2026-02-28", "2026-03-01"],
    ["agent_maitrise", "2026-03-31", "2026-04-01"],
    ["cadre", "2026-04-30", "2026-05-01"],
    ["inconnu", "2026-02-28", "2026-03-01"],
  ])("essai d'un CDI, %s : jusqu'au %s, pas au %s", (category, dernier, trop) => {
    expect(avis({ category, trialEndDate: dernier })).toEqual([]);
    expect(avis({ category, trialEndDate: trop })).toHaveLength(1);
  });
  it("essai d'un CDD : un jour par semaine, 14 jours, ou un mois au-delà de 6 mois", () => {
    const cdd = (endDate: string, trialEndDate: string) => avis({ kind: "cdd", endDate, trialEndDate });
    // Trois semaines pile : 3 jours. Un jour de plus : 4 jours.
    expect([cdd("2026-01-21", "2026-01-03").length, cdd("2026-01-21", "2026-01-04").length]).toEqual([0, 1]);
    expect([cdd("2026-01-22", "2026-01-04").length, cdd("2026-01-22", "2026-01-05").length]).toEqual([0, 1]);
    expect(cdd("2026-06-30", "2026-01-14")).toEqual([]);
    expect(cdd("2026-06-30", "2026-01-15")[0]).toContain("14 jours au plus");
    expect(cdd("2026-07-01", "2026-01-31")).toEqual([]);
    expect(cdd("2026-07-01", "2026-02-01")[0]).toContain("1 mois au plus");
    expect(cdd("2026-01-05", "2026-01-02")[0]).toContain("1 jour au plus");
    expect(avis({ kind: "cdd", trialEndDate: "2027-01-01" })).toEqual([]);
    expect(avis({ kind: "cdi", trialEndDate: "2025-12-31" })).toEqual([]);
  });
  it("temps partiel sous 24 h", () => {
    expect(avis({ weeklyHours: "24" })).toEqual([]);
    expect(avis({ weeklyHours: "23.5" })[0]).toContain("23,5 h par semaine");
    expect(avis({ weeklyHours: "23.5", kind: "extra" })).toEqual([]);
    expect([avis({ weeklyHours: "0" }), avis({ weeklyHours: null })]).toEqual([[], []]);
  });
  it("mois comptés sans quantième équivalent, nom proposé", () => {
    expect([afterMonths("2026-08-31", 6), afterMonths("2026-08-28", 6), afterMonths("2026-12-15", 1)]).toEqual([
      "2027-03-01",
      "2027-02-28",
      "2027-01-15",
    ]);
    const m = { label: "Lettre", detail: "retard", needsInput: false };
    expect(suggestedDocTitle(m)).toBe("Lettre · retard");
    expect(suggestedDocTitle({ ...m, needsInput: true })).toBe("Lettre");
    expect(suggestedDocTitle({ ...m, detail: "x".repeat(200) })).toHaveLength(120);
  });
});

describe("heures retenues pour un jour", () => {
  const at = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00+01:00`);
  const s = (o: Partial<DayShift> = {}): DayShift => ({
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 30,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: null,
    ...o,
  });
  const valide = { validatedAt: at("20:00"), actualStart: "10:00", actualEnd: "16:00", actualBreakMinutes: 0 };
  const e = (kind: string, hhmm: string, status = "ok") => ({ kind, at: at(hhmm), status });
  const tout = { plannedFallback: "any" as const };
  it("validé, puis pointé, puis prévu", () => {
    expect(chooseDayMinutes([s(valide)], [e("in", "9:00".padStart(5, "0"))], tout)).toMatchObject({
      minutes: 360,
      method: "validated",
      plannedMin: 270,
      partial: false,
    });
    expect(chooseDayMinutes([s()], [e("in", "10:00"), e("out", "12:00")], tout)).toMatchObject({
      minutes: 120,
      method: "clock",
    });
    expect(chooseDayMinutes([s()], [e("in", "10:00", "a_valider")], tout)).toMatchObject({
      minutes: 270,
      method: "planning",
      pendingClock: 1,
    });
    expect(chooseDayMinutes([s(valide), s()], [], tout)).toMatchObject({
      minutes: 630,
      method: "planning",
      partial: true,
    });
    expect(chooseDayMinutes([], [], tout)).toMatchObject({ minutes: 0, method: null });
  });
  it("semaine en brouillon : signalée, pas comptée", () => {
    const pub = { plannedFallback: "published" as const };
    expect(chooseDayMinutes([s()], [], pub)).toMatchObject({ minutes: 0, method: null, draftMinutes: 270 });
    expect(chooseDayMinutes([s()], [], { ...pub, published: true })).toMatchObject({ minutes: 270, draftMinutes: 0 });
  });
  it("absent alors qu'il a pointé", () => {
    const absent = { validatedAt: at("10:15"), noShow: true };
    const venu = [e("in", "10:40")];
    expect(absentButClocked([absent], venu)).toBe(true);
    expect(absentButClocked([], venu)).toBe(false);
    expect(absentButClocked([absent, { ...absent, noShow: false }], venu)).toBe(false);
    expect(absentButClocked([{ validatedAt: null, noShow: true }], venu)).toBe(false);
    expect(absentButClocked([absent], [e("in", "10:40", "a_valider")])).toBe(false);
    expect(absentButClocked([absent], [e("out", "10:40")])).toBe(false);
  });
  it("repas : le plus grand du prévu et du coché ; validés seuls sur une journée validée", () => {
    const h = (method: DayHours["method"], minutes: number) => ({ method, minutes }) as DayHours;
    const sorties = [1, 2].map(() => ({ ...e("out", "15:00"), mealTaken: true }));
    const un = [{ ...s(), meals: 1 }];
    expect(dayMeals(un, sorties, h("clock", 60))).toBe(2);
    expect(dayMeals(un, [], h("planning", 60))).toBe(1);
    expect(dayMeals(un, sorties, h("validated", 60))).toBe(1);
    expect([dayMeals(un, sorties, h("clock", 0)), dayMeals(un, sorties, h("clock", 1))]).toEqual([0, 2]);
    expect(dayMeals([{ ...s({ validatedAt: at("15:00"), noShow: true }), meals: 1 }], [], h("validated", 0))).toBe(0);
    const autres = [
      { ...e("in", "15:00"), mealTaken: true },
      { ...e("out", "15:00", "a_valider"), mealTaken: true },
      { ...e("out", "15:00"), mealTaken: false },
    ];
    expect(dayMeals([], autres, h("clock", 60))).toBe(0);
  });
  it("salarié prêté : restaurant par restaurant", () => {
    const a = { ...s(valide), establishmentId: "a" };
    const b = [
      { ...e("in", "18:00"), establishmentId: "b" },
      { ...e("out", "20:00"), establishmentId: "b" },
    ];
    expect(dayMinutesAcross([a], b, tout)).toBe(480);
  });
  it("nuit de 22 h à 7 h, minutes après minuit, arrivée le lendemain", () => {
    expect([
      nightMinutesBetween("18:00", "22:00"),
      nightMinutesBetween("18:00", "22:01"),
      nightMinutesBetween("06:00", "08:00"),
      nightMinutesBetween("22:00", "07:00"),
      nightMinutesBetween("07:00", "07:00"),
    ]).toEqual([0, 1, 60, 540, 540]);
    expect([minutesAfterMidnight("18:00", "01:30"), minutesAfterMidnight("10:00", "15:00")]).toEqual([90, 0]);
    expect([
      startsNextDay(s({ startTime: "18:00", actualStart: "00:15" })),
      startsNextDay(s({ startTime: "18:00", actualStart: "06:00" })),
      startsNextDay(s({ startTime: "18:00", actualStart: "05:59" })),
      startsNextDay(s()),
    ]).toEqual([true, false, true, false]);
  });
});

describe("moyennes sur 12 semaines", () => {
  const lundi = "2026-12-14";
  const jour = (date: string, minutes: number, nightMin = 0): DoneDay => ({
    date,
    minutes,
    nightMin,
    bounds: null,
    regime: "heures",
  });
  const passe = (minutes: number, semaines = 11) =>
    new Map(Array.from({ length: semaines }, (_, i) => [addDays(lundi, -7 * (i + 1)), minutes]));
  it("46 h pile acceptées, une minute de plus signalée ; la treizième semaine ne compte plus", () => {
    const moy = (minutes: number, nuit = 0, past = passe(2760), naissance: string | null = null) =>
      averageOvers(naissance, [jour(lundi, minutes - 100, nuit), jour(addDays(lundi, 1), 100, nuit)], past);
    expect(moy(2760)).toEqual([]);
    expect(moy(2761)).toEqual([{ kind: "moyenne", date: lundi, minutes: 2761, limit: 2760 }]);
    expect(moy(2760, 0, passe(2760, 20))).toEqual([]);
    // Deux nuits de 3 h : 44 h au plus.
    expect([moy(2640, 180, passe(2640)).length, moy(2641, 180, passe(2640))[0]?.limit]).toEqual([0, 2640]);
    expect(moy(2641, 179, passe(2640))).toEqual([]);
    expect([moy(2761, 0, passe(2760), "2008-12-14").length, moy(2761, 0, passe(2760), "2008-12-15").length]).toEqual([
      1, 0,
    ]);
  });
  it("temps partiel dépassé de 2 h pendant 12 semaines sur 15", () => {
    const contrats = [cdi({ weeklyHours: "24" })];
    const habitude = (minutes: number, extra: number[] = [], c = contrats) => {
      const sem = new Map([
        [lundi, minutes],
        ...extra.map((m, i) => [addDays(lundi, -7 * (i + 1)), m] as const),
        ...Array.from({ length: 11 }, (_, i) => [addDays(lundi, -7 * (extra.length + i + 1)), 1560] as const),
      ]);
      return partTimeHabit(c, sem, [lundi]);
    };
    expect(habitude(1560)).toEqual({ kind: "partiel_habituel", date: lundi, minutes: 1560, limit: 1440 });
    expect(habitude(1559)).toBeNull();
    expect(habitude(1560, [0, 0, 0])).not.toBeNull();
    expect(habitude(1560, [0, 0, 0, 0])).toBeNull();
    expect(habitude(2400, [], [cdi({ weeklyHours: "35" })])).toBeNull();
    expect(habitude(1560, [], [cdi({ weeklyHours: "24", kind: "extra" })])).toBeNull();
    expect(partTimeHabit(contrats, new Map(), [])).toBeNull();
  });
  it("première arrivée et dernier départ de plusieurs services", () => {
    const d = (n: number) => new Date(n);
    expect(
      mergeBounds([
        { start: d(5), end: d(9) },
        { start: d(2), end: d(4) },
      ]),
    ).toEqual({ start: d(2), end: d(9) });
    expect([mergeBounds([]), mergeBounds([{ start: d(1), end: null }])]).toEqual([null, null]);
  });
});

describe("jours fériés dus", () => {
  const feries = hcrHolidays(2025).map((x) => x.date);
  const calc = (o: Partial<Parameters<typeof holidayYears>[0]> = {}) =>
    holidayYears({
      contracts: [cdi()],
      absences: [],
      worked: new Set(),
      missed: new Set(),
      plannedWeeks: new Set(),
      today: "2026-05-08",
      ...o,
    });
  const recup = (...l: [string, string?][]) =>
    l.map(([date, part = "journee"]) => ({ date, kind: "recup_ferie", part }));
  it("les dix fériés de la convention, sans le 1er mai", () => {
    expect(feries).toEqual([
      "2025-01-01",
      "2025-04-21",
      "2025-05-08",
      "2025-05-29",
      "2025-06-09",
      "2025-07-14",
      "2025-08-15",
      "2025-11-01",
      "2025-11-11",
      "2025-12-25",
    ]);
  });
  it("sans planning : inconnu ; le férié du jour même n'est pas encore compté", () => {
    const r = calc();
    expect(r.previous).toMatchObject({ unknown: 10, worked: 0, topUp: null, dueHalves: 0 });
    expect(r.current.days.map((d) => d.date)).toEqual(["2026-01-01", "2026-04-06"]);
    expect([holidayGapText(0), holidayGapText(1), holidayGapText(2)]).toEqual([
      null,
      "1 férié à vérifier, aucun planning cette semaine-là",
      "2 fériés à vérifier, aucun planning ces semaines-là",
    ]);
  });
  it("six garantis : ce qui manque s'ajoute, au plus les fériés tombés un repos", () => {
    const conge = (dates: string[], kind = "repos_hebdo") => dates.map((date) => ({ date, kind, part: "journee" }));
    // 3 travaillés, 1 chômé, 6 au repos : 2 de plus pour arriver à 6 ; 5 jours dus.
    const absences = [...conge(feries.slice(3, 4), "ferie"), ...conge(feries.slice(4))];
    const base = { worked: new Set(feries.slice(0, 3)), absences };
    expect(calc(base).previous).toMatchObject({ worked: 3, topUp: 2, takenHalves: 0, dueHalves: 10 });
    // Un jour et demi pris en 2025, un jour en 2026 avant le 30 juin : 5 demi-journées, reste 5.
    const pris = recup(["2025-12-01"], ["2025-12-02", "matin"], ["2026-06-30"]);
    expect(calc({ ...base, absences: [...absences, ...pris] }).previous).toMatchObject({
      takenHalves: 5,
      dueHalves: 5,
    });
    // Prise le 1er juillet : elle solde l'année en cours, pas la précédente.
    const tard = calc({
      worked: new Set([...feries.slice(0, 3), "2026-01-01"]),
      absences: [...absences, ...recup(["2026-07-01"])],
    });
    expect([tard.previous.takenHalves, tard.current.takenHalves, tard.current.dueHalves]).toEqual([0, 2, 0]);
    // Absent ou non venu : compte dans les six. Tout au repos : six dus.
    expect(calc({ absences: conge(feries, "maladie") }).previous).toMatchObject({ topUp: 0, dueHalves: 0 });
    expect(calc({ missed: new Set(feries) }).previous).toMatchObject({ topUp: 0 });
    expect(calc({ absences: conge(feries, "conge_paye") }).previous).toMatchObject({ topUp: 6, dueHalves: 12 });
  });
  it("après un an d'ancienneté, contrats qui se suivent compris ; ni extra ni saisonnier", () => {
    const jours = (...contracts: ReturnType<typeof cdi>[]) => calc({ contracts }).previous.days.map((d) => d.date);
    expect(jours(cdi({ startDate: "2024-11-11" }))).toEqual(["2025-11-11", "2025-12-25"]);
    expect(jours(cdi({ startDate: "2024-11-12" }))).toEqual(["2025-12-25"]);
    const avant = cdi({ kind: "cdd", startDate: "2024-01-01", endDate: "2025-02-28" });
    expect(jours(avant, cdi({ startDate: "2025-03-01" }))).toHaveLength(10);
    expect(jours(avant, cdi({ startDate: "2025-03-02" }))).toEqual(["2025-01-01"]);
    for (const kind of ["extra", "saisonnier", "stage", "dirigeant"]) expect(jours(cdi({ kind }))).toEqual([]);
    expect(employedSince([avant, cdi({ startDate: "2025-03-01" })], "2025-06-01")).toBe("2024-01-01");
    expect(employedSince([avant], "2025-03-01")).toBeNull();
  });
});

describe("travail de nuit", () => {
  const nuit = (date: string, nightMin: number, minutes = 420) => ({ date, minutes, nightMin });
  const calc = (days: ReturnType<typeof nuit>[], o = {}) =>
    nightYear({ days, contracts: [cdi()], absences: [], today: "2026-12-28", ...o });
  it("horaire habituel : deux nuits de 3 h dans plus de la moitié des semaines", () => {
    // Semaine du 5 janvier : deux nuits de 3 h. Seule semaine travaillée : habituel, 360 minutes, 1 % = 4 minutes.
    const une = [nuit("2026-01-05", 180), nuit("2026-01-06", 180)];
    expect(calc(une)).toMatchObject({ nightWorker: true, restMin: 4, nightMin: 360, flat: true });
    expect(calc([nuit("2026-01-05", 180), nuit("2026-01-06", 179)])).toMatchObject({ nightWorker: false, restMin: 0 });
    // Une semaine sur deux : pas plus de la moitié.
    expect(calc([...une, nuit("2026-01-12", 0)])).toMatchObject({ nightWorker: false });
    expect(calc([...une, nuit("2026-04-01", 0)]).quarters.map((q) => [q.quarter, q.regular, q.restMin])).toEqual([
      [1, true, 4],
      [2, false, 0],
      [3, false, 0],
      [4, false, 0],
    ]);
  });
  it("280 h dans l'année : tous les trimestres comptent", () => {
    const h = (n: number) => calc([nuit("2026-03-31", 16000), nuit("2026-04-01", n)]);
    expect(h(799)).toMatchObject({ nightWorker: false, restMin: 0 });
    // 16 000 ÷ 100 = 160 et 800 ÷ 100 = 8.
    expect(h(800)).toMatchObject({ nightWorker: true, restMin: 168 });
    expect(calc([nuit("2025-12-31", 20000), nuit("2026-05-05", 20000, 0)]).nightMin).toBe(0);
  });
  it("forfait de deux jours : temps plein présent toute l'année", () => {
    const une = [nuit("2026-01-05", 180), nuit("2026-01-06", 180)];
    const forfait = (...contracts: ReturnType<typeof cdi>[]) => calc(une, { contracts }).flat;
    expect(forfait(cdi({ weeklyHours: "34.99" }))).toBe(false);
    expect(forfait(cdi({ startDate: "2026-01-02" }))).toBe(false);
    expect(forfait(cdi({ endDate: "2026-12-30" }))).toBe(false);
    expect(forfait(cdi({ endDate: "2026-12-31" }))).toBe(true);
    expect(forfait(cdi({ kind: "extra" }))).toBe(false);
    const absences = [
      { date: "2026-01-01", kind: "repos_comp_nuit", part: "journee" },
      { date: "2026-12-31", kind: "repos_comp_nuit", part: "matin" },
      { date: "2025-12-31", kind: "repos_comp_nuit", part: "journee" },
      { date: "2026-06-01", kind: "conge_paye", part: "journee" },
    ];
    expect(calc(une, { absences }).takenHalves).toBe(3);
  });
});
