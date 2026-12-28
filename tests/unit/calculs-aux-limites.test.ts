import { describe, expect, it } from "vitest";
import { Money, formatDeducted, formatEcart, formatEUR, formatEURRond, nombreSigne } from "@/lib/finance/money";
import { averageOvers, partTimeHabit, shiftsWithoutBreak, type DoneDay } from "@/lib/team/heures-legales";
import { employedSince, holidayGapText, holidayYears, isNightWorker, nightYear } from "@/lib/team/holiday-rights";
import { computeCp, computeRc, isNegative, sickReturnOf } from "@/lib/team/leave";
import { bestShift, dueMinutes, phoneNext, sessionRange } from "@/lib/team/clock";
import {
  HCR_GRID_HISTORY,
  ageAt,
  belowMinimum,
  belowSmic,
  compareWithInsee,
  hcrReferenceOn,
  tauxSaisi,
} from "@/lib/team/minimum-wage";
import { contractualWeekSplit, splitBeyondContract, splitWeekAcross } from "@/lib/team/payroll";
import { addDays } from "@/lib/team/planning";

/**
 * Tour 154 de l'audit 360° (chantier 12) : 1 700 erreurs glissées une par une dans les calculs. Chaque essai ci-dessous voit au
 * moins une erreur que toute la suite laissait passer : le cas juste à la limite d'une règle manquait.
 */
const h = (n: number) => n * 60;
const lisible = (s: string) => s.replace(/\s/g, " ");

describe("montants", () => {
  it("arrondit au centime et à quatre décimales, sans double arrondi", () => {
    expect(Money.of("12.3445").toMinor()).toBe(1234n);
    expect(Money.of("12.345").toMinor()).toBe(1235n);
    expect(Money.of("1.23456").toStorage()).toBe("1.2346");
  });
  it("refuse une division par zéro, en français", () => {
    expect(() => Money.of("10").div("0")).toThrow("Division par zéro");
  });
  it("écrit le signe une seule fois, et jamais sur zéro", () => {
    expect(lisible(formatEUR(Money.of("-1234.5")))).toBe("−1 234,50 €");
    expect(lisible(formatEURRond(Money.of("12160.92")))).toBe("12 161 €");
    expect(["12", "-12", "0.001", "-0.001"].map((v) => lisible(formatEcart(Money.of(v))))).toEqual([
      "+12,00 €",
      "−12,00 €",
      "0,00 €",
      "0,00 €",
    ]);
    expect(["5", "-5", "0.001"].map((v) => lisible(formatDeducted(Money.of(v))))).toEqual([
      "−5,00 €",
      "+5,00 €",
      "0,00 €",
    ]);
    expect(["1.5", "-2", "0.0", "-0.0"].map(nombreSigne)).toEqual(["+1,5", "−2", "0,0", "0,0"]);
  });
});

describe("heures majorées", () => {
  it("45 h faites : chaque tranche commence à la durée du contrat", () => {
    expect(splitBeyondContract(h(45), null)).toMatchObject({ ot10: h(4), ot20: h(4), ot50: h(2) });
    expect(splitBeyondContract(h(45), h(39))).toMatchObject({ ot10: 0, ot20: h(4), ot50: h(2) });
    expect(splitBeyondContract(h(37), null)).toMatchObject({ ot10: h(2), ot20: 0, ot50: 0 });
  });
  it("contrat commencé le jeudi : quatre septièmes des heures majorées de la semaine", () => {
    const depuisJeudi = (heures: number) => [null, null, null, h(heures), h(heures), h(heures), h(heures)];
    expect(contractualWeekSplit(depuisJeudi(39))).toMatchObject({ ot10: 137, ot20: 0, ot50: 0 });
    expect(contractualWeekSplit(depuisJeudi(45))).toMatchObject({ ot10: 137, ot20: 137, ot50: 69 });
  });
  it("temps partiel de 20 h : les heures en plus vont au restaurant qui les a eues, jamais deux fois", () => {
    const parts = splitWeekAcross(
      [
        { date: "2026-11-02", establishmentId: "a", minutes: h(10) },
        { date: "2026-11-03", establishmentId: "a", minutes: h(10) },
        { date: "2026-11-04", establishmentId: "b", minutes: h(1) },
        { date: "2026-11-05", establishmentId: "b", minutes: h(2) },
      ],
      h(20),
    );
    expect(parts.get("a")).toMatchObject({ complementary: 0, comp10: 0, comp25: 0 });
    expect(parts.get("b")).toMatchObject({ complementary: h(3), comp10: h(2), comp25: h(1) });
  });
});

describe("salaire minimum", () => {
  const taux = (kind: string, hourlyRateGross: string) => ({
    kind,
    weeklyHours: "35",
    hourlyRateGross,
    monthlyGross: null,
  });
  it("l'âge change le jour de l'anniversaire, pas le même jour d'un autre mois", () => {
    expect(["2026-03-14", "2026-03-15", "2026-04-01", "2026-02-28"].map((d) => ageAt("2008-03-15", d))).toEqual([
      17, 18, 18, 17,
    ]);
  });
  it("donne la dernière grille parue, et écrit le taux comme on le saisit", () => {
    expect(hcrReferenceOn("2099-01-01")).toBe(HCR_GRID_HISTORY.at(-1)!.reference);
    expect(["12.5100", "12.5000", "12.3456", "12.34"].map(tauxSaisi)).toEqual(["12,51", "12,5", "12,3456", "12,34"]);
  });
  it("un taux dérisoire est signalé, pas pris pour un taux absent", () => {
    expect(belowSmic(taux("cdi", "0.50"), null, "2026-11-02")?.rate).toBe("0.50");
  });
  it("professionnalisation à 26 ans : 85 % du minimum de la branche quand il dépasse le SMIC", () => {
    const pro = { ...taux("professionnalisation", "20.00"), level: "V", step: "3" };
    const r = belowMinimum(pro, "1990-01-01", "2026-11-02", "2026-09-01");
    const branche = Number(HCR_GRID_HISTORY.filter((g) => g.from <= "2026-11-02").at(-1)!.grid.V!["3"]);
    expect(Math.abs(Number(r!.minimum) - branche * 0.85)).toBeLessThan(0.0051);
    expect(belowMinimum({ ...pro, hourlyRateGross: null }, "1990-01-01", "2026-11-02", "2026-09-01")).toBeNull();
  });
  it("apprenti sans salaire saisi : rien n'est signalé", () => {
    const apprenti = { ...taux("apprentissage", "2.00"), level: "I", step: "1" };
    expect(belowMinimum(apprenti, "2008-01-01", "2026-11-02", "2026-09-01")).toMatchObject({ source: "apprenti" });
    expect(belowMinimum({ ...apprenti, hourlyRateGross: null }, "2008-01-01", "2026-11-02", "2026-09-01")).toBeNull();
  });
  it("le minimum de la branche s'applique dès le jour des 18 ans", () => {
    const c = { ...taux("cdi", "15.00"), level: "V", step: "1" };
    expect(belowMinimum(c, "2008-11-02", "2026-11-02")?.source).toBe("hcr");
    expect(belowMinimum(c, "2008-11-03", "2026-11-02")).toBeNull();
  });
  it("comparaison avec l'INSEE : ni mois sans valeur, ni mois d'avant la première valeur connue", () => {
    const r = compareWithInsee(
      [
        { period: "2025-12-01", value: "1.00" },
        { period: "2026-01-01", value: "12.02" },
        { period: "2026-02-01", value: null },
      ],
      () => "12.02",
      "2026-01-01",
    );
    expect(r).toMatchObject({ ok: true, mismatches: [], latest: { period: "2026-01-01" } });
  });
});

describe("durées légales", () => {
  const journee = (over: object = {}) => ({
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: null,
    ...over,
  });
  it("la pause des mineurs s'arrête le jour des 18 ans", () => {
    const sansPause = (naissance: string) => shiftsWithoutBreak(naissance, "2026-11-02", [journee()], [], "validated");
    expect(sansPause("2008-11-03")).toBe(1);
    expect(sansPause("2008-11-02")).toBe(0);
  });
  it("une journée seulement prévue ne dit rien de la pause, même avec un pointage", () => {
    const pointages = [
      { kind: "in", at: new Date("2026-11-02T09:00:00Z"), status: "ok" },
      { kind: "out", at: new Date("2026-11-02T17:00:00Z"), status: "ok" },
    ];
    expect(shiftsWithoutBreak(null, "2026-11-02", [], pointages, "clock")).toBe(1);
    expect(shiftsWithoutBreak(null, "2026-11-02", [], pointages, "planning")).toBe(0);
  });

  const lundi = "2026-11-02";
  const jour = (date: string, minutes: number, nightMin = 0): DoneDay => ({
    date,
    minutes,
    bounds: null,
    regime: "heures",
    nightMin,
  });
  const semaines = (n: number, minutes: number) =>
    new Map(Array.from({ length: n }, (_, i) => [addDays(lundi, -7 * (i + 1)), minutes] as const));
  it("la moyenne porte sur douze semaines, la treizième ne compte plus", () => {
    // 11 semaines à 46 h et une à 46 h : pile la limite.
    const pile = [jour(lundi, h(46))];
    expect(averageOvers(null, pile, semaines(12, h(46)))).toEqual([]);
    expect(averageOvers(null, [jour(lundi, h(46) + 12)], semaines(11, h(46)))).toMatchObject([{ limit: h(46) }]);
  });
  it("44 h de moyenne dès deux nuits de trois heures dans la semaine", () => {
    const avec = (nuits: number) => [0, 1, 2, 3, 4].map((i) => jour(addDays(lundi, i), h(9), i < nuits ? 180 : 0));
    expect(averageOvers(null, avec(1), semaines(11, h(45)))).toEqual([]);
    expect(averageOvers(null, avec(2), semaines(11, h(45)))).toMatchObject([{ limit: h(44) }]);
  });
  it("les jours d'un dirigeant n'entrent pas dans la moyenne", () => {
    const patron = [{ ...jour(lundi, h(60)), regime: "dirigeant" as const }];
    expect(averageOvers(null, patron, semaines(11, h(48)))).toEqual([]);
  });
  it("temps partiel : un contrat fini en milieu de semaine ne propose pas de nouvelle durée", () => {
    const faites = new Map([[lundi, h(20)], ...semaines(14, h(20))]);
    const contrat = (endDate: string | null) => [{ kind: "cdi", weeklyHours: "15", startDate: "2025-01-06", endDate }];
    expect(partTimeHabit(contrat(null), faites, [lundi])).toMatchObject({ kind: "partiel_habituel", minutes: h(20) });
    expect(partTimeHabit(contrat("2026-11-04"), faites, [lundi])).toBeNull();
  });
});

describe("jours fériés et travail de nuit", () => {
  const contrat = (startDate: string, endDate: string | null = null, weeklyHours = "35") => ({
    kind: "cdi",
    startDate,
    endDate,
    weeklyHours,
  });
  it("phrase au singulier et au pluriel, et personne hors contrat", () => {
    expect(holidayGapText(0)).toBeNull();
    expect(holidayGapText(1)).toContain("cette semaine-là");
    expect(holidayGapText(2)).toContain("ces semaines-là");
    expect(employedSince([contrat("2024-01-01", "2024-12-31")], "2026-11-02")).toBeNull();
  });
  const feries = (recuperations: string[]) =>
    holidayYears({
      contracts: [contrat("2020-01-01")],
      absences: recuperations.map((date) => ({ date, kind: "recup_ferie", part: "journee" })),
      worked: new Set(["2025-07-14", "2025-08-15", "2026-07-14"]),
      missed: new Set(),
      plannedWeeks: new Set(),
      today: "2026-11-02",
    });
  it("une récupération d'il y a deux ans ne solde pas l'an dernier", () => {
    expect(feries(["2024-10-10", "2025-10-10"]).previous).toMatchObject({ takenHalves: 2, dueHalves: 2 });
  });
  it("l'an dernier soldé : la récupération du printemps va en entier à cette année", () => {
    const r = feries(["2025-10-10", "2025-10-13", "2026-03-10"]);
    expect(r.previous).toMatchObject({ takenHalves: 4, dueHalves: 0 });
    expect(r.current).toMatchObject({ takenHalves: 2, dueHalves: 0 });
  });

  const nuits = (
    contracts: ReturnType<typeof contrat>[],
    absences: { date: string; kind: string; part: string }[] = [],
  ) =>
    nightYear({
      days: [...Array(140)].map((_, i) => ({ date: addDays("2026-01-05", i), minutes: h(8), nightMin: h(2) })),
      contracts,
      absences,
      today: "2026-11-02",
    });
  it("deux jours forfaitaires à 35 h toute l'année, même avec deux contrats qui se suivent", () => {
    expect(nuits([contrat("2024-01-01")])).toMatchObject({ nightWorker: true, nightMin: h(280), flat: true });
    expect(nuits([contrat("2024-01-01", "2026-06-30"), contrat("2026-07-01")]).flat).toBe(true);
    expect(nuits([contrat("2024-01-01", null, "34")]).flat).toBe(false);
    expect(nuits([contrat("2024-01-01", "2026-06-30")]).flat).toBe(false);
  });
  it("les minutes de nuit de chaque trimestre sont exactes", () => {
    expect(nuits([contrat("2024-01-01")]).quarters.map((q) => q.nightMin)).toEqual([h(172), h(108), 0, 0]);
  });
  it("repos de nuit pris : ceux de l'année, une demi-journée pour moitié", () => {
    const abs = (date: string, part: string, kind = "repos_comp_nuit") => ({ date, part, kind });
    const pris = [
      abs("2026-02-02", "journee"),
      abs("2026-02-03", "matin"),
      abs("2026-02-05", "matin"),
      abs("2025-12-31", "journee"),
      abs("2026-02-04", "journee", "conge_paye"),
    ];
    expect(nuits([contrat("2024-01-01")], pris).takenHalves).toBe(4);
  });
  it("la nuit en cours ne compte pas encore pour le suivi médical", () => {
    const passe = (today: string) =>
      isNightWorker(
        [...Array(35)].map((_, i) => ({ date: addDays("2026-01-05", i * 7), minutes: h(8), nightMin: h(8) })),
        today,
      );
    expect(passe("2026-08-31")).toBe(false);
    expect(passe("2026-09-01")).toBe(true);
  });
});

describe("repos et retour d'arrêt", () => {
  const contracts = [{ kind: "cdi", startDate: "2025-01-06", endDate: null, weeklyHours: "35" }];
  const repos = (over: Partial<Parameters<typeof computeRc>[0]>) =>
    computeRc({
      contracts,
      weeks: [],
      absences: [],
      adjustments: [],
      overtimeAsRest: false,
      today: "2026-11-30",
      ...over,
    });
  it("un congé payé posé le lundi compte dans le seuil de la semaine", () => {
    const r = repos({
      weeks: [
        {
          monday: "2026-11-02",
          workedMin: h(32),
          workedDates: ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"],
        },
      ],
      absences: [{ date: "2026-11-02", kind: "conge_paye", part: "journee" }],
    });
    expect(r.weeks).toMatchObject([{ overtimeMin: h(4), creditMin: 264 }]);
  });
  it("le compteur éteint reste caché, sauf si du repos a déjà été pris", () => {
    expect(repos({}).shown).toBe(false);
    expect(repos({ overtimeAsRest: true }).shown).toBe(true);
    expect(repos({ absences: [{ date: "2026-11-03", kind: "recuperation", part: "journee" }] }).shown).toBe(true);
  });
  it("sans contrat ni reprise de solde, aucun droit à congés n'est montré", () => {
    const droits = (contrats: typeof contracts) =>
      computeCp({ contracts: contrats, absences: [], adjustments: [], unit: "ouvrables", today: "2026-11-30" })
        .eligible;
    expect([droits([]), droits(contracts)]).toEqual([false, true]);
  });
  it("solde négatif : ni zéro ni un solde positif", () => {
    expect(["-0.5", "-0.00", "0", "1"].map(isNegative)).toEqual([true, false, false, false]);
  });
  it("retour d'arrêt : l'information reste affichée le dernier jour du mois laissé par la loi", () => {
    const arret = [{ date: "2026-10-01", kind: "maladie", part: "journee" }];
    expect(sickReturnOf(arret, "2026-11-02")?.informBy).toBe("2026-11-02");
    expect(sickReturnOf(arret, "2026-11-03")).toBeNull();
  });
});

describe("pointages", () => {
  const a = (iso: string) => new Date(iso);
  it("arrivée restée ouverte la veille : une nouvelle arrivée est proposée, pas après un départ", () => {
    const matin = a("2026-11-03T09:00:00Z");
    expect(phoneNext("in", "2026-11-02", matin)).toEqual({ next: ["break_start", "out", "in"], eve: true });
    expect(phoneNext("out", "2026-11-02", matin)).toEqual({ next: ["in"], eve: false });
    expect(phoneNext("in", "2026-11-03", matin).eve).toBe(false);
  });
  it("service de nuit fini le matin : le départ est le lendemain ; heure d'hiver : non", () => {
    const nuit = sessionRange({ start: a("2026-11-02T19:00:00Z"), end: a("2026-11-03T05:00:00Z") }, 0);
    expect(nuit).toEqual({ start: h(20), end: h(30) });
    // 25 octobre 2026 : de 2 h 50 (heure d'été) à 2 h 20 (heure d'hiver), trente minutes de travail.
    const passage = sessionRange({ start: a("2026-10-25T00:50:00Z"), end: a("2026-10-25T01:20:00Z") }, 0);
    expect(passage.end).toBe(passage.start);
  });
  it("période hors de tout service : rattachée au début le plus proche", () => {
    const services = [
      { start: h(10), end: h(14) },
      { start: h(18), end: h(22) },
    ];
    expect([
      bestShift({ start: h(15), end: h(16) }, services),
      bestShift({ start: h(9), end: h(10) }, services),
    ]).toEqual([1, 0]);
  });
  it("heures dues : les services commencés, et tous le lendemain", () => {
    const services = [
      { startTime: "10:00", endTime: "14:00", breakMinutes: 0 },
      { startTime: "18:00", endTime: "22:00", breakMinutes: 0 },
    ];
    const dues = (quand: string) => dueMinutes(services, "2026-11-02", a(quand));
    expect(["2026-11-02T14:00:00Z", "2026-11-02T17:00:00Z", "2026-11-03T08:00:00Z"].map(dues)).toEqual([
      h(4),
      h(8),
      h(8),
    ]);
  });
});
