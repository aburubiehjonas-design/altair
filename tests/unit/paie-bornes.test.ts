import { describe, expect, it } from "vitest";
import {
  contractualWeekSplit,
  decimalHours,
  EMPTY_SPLIT,
  mondaysOfMonth,
  paidLeaveThresholdMinutes,
  splitWeek,
  splitWeekAcross,
  splitWithRest,
} from "@/lib/team/payroll";

/** Répartition des heures d'une semaine : chaque attendu est calculé à la main (audit 360°, chantier 12, tour 160). */
const H = 60;
const split = (o: Partial<typeof EMPTY_SPLIT>) => ({ ...EMPTY_SPLIT, ...o });

describe("semaine découpée par tranche de majoration", () => {
  it("50 h : 4 h à 10 %, 4 h à 20 %, 7 h à 50 % ; rien à 35 h ni sans heure", () => {
    expect(splitWeek(50 * H, 35 * H)).toEqual(split({ ot10: 240, ot20: 240, ot50: 420 }));
    expect(splitWeek(35 * H, 35 * H)).toEqual(EMPTY_SPLIT);
    expect(splitWeek(0, 0)).toEqual(EMPTY_SPLIT);
  });
  it("temps partiel de 24 h 05 : le dixième du contrat est arrondi à la minute du dessous", () => {
    // 1 445 min : dixième = 144,5, donc 144 min à 10 % et 56 min à 25 % sur 200 min en plus.
    expect(splitWeek(1645, 1445)).toEqual(split({ complementary: 200, comp10: 144, comp25: 56 }));
  });
  it("heures majorées du contrat : 1/7 de la semaine par jour sous contrat", () => {
    expect(contractualWeekSplit(Array(7).fill(48 * H))).toEqual(split({ ot10: 240, ot20: 240, ot50: 300 }));
    // Trois jours : 720/7 = 102,9 et 900/7 = 128,6.
    const partial = [null, null, null, null, 48 * H, 48 * H, 48 * H];
    expect(contractualWeekSplit(partial)).toEqual(split({ ot10: 103, ot20: 103, ot50: 129 }));
  });
});

describe("heures supplémentaires rendues en repos", () => {
  it.each([
    ["contrat 44 h, 50 h faites", 44 * H, 50 * H, [240, 240, 60], 360, 540],
    ["contrat 41 h, 50 h faites", 41 * H, 50 * H, [240, 120, 0], 540, 774],
    ["contrat 37 h, 40 h faites", 37 * H, 40 * H, [120, 0, 0], 180, 204],
    ["extra, 45 h faites", null, 45 * H, [0, 0, 0], 600, 732],
    ["contrat 35 h, 5 min de plus", 35 * H, 35 * H + 5, [0, 0, 0], 5, 6],
  ])("%s", (_, contract, worked, [ot10, ot20, ot50], restMin, restCreditMin) => {
    expect(splitWithRest(splitWeek(worked, contract), contract)).toEqual({
      paid: split({ ot10, ot20, ot50 }),
      restMin,
      restCreditMin,
    });
  });
});

describe("congés payés comptés dans le seuil des heures supplémentaires", () => {
  const D = (n: number) => `2026-09-${String(n).padStart(2, "0")}`; // le 7 est un lundi
  const off = (n: number, part = "journee") => ({ date: D(n), part });
  it.each([
    ["extra : rien", null, [off(7)], [], 0],
    ["temps partiel : rien", 24 * H, [off(7)], [], 0],
    ["aucun congé : rien", 39 * H, [], [], 0],
    ["35 h, un jour : 7 h", 35 * H, [off(7)], [], 420],
    ["39 h, 2 jours et 4 jours travaillés : un seul compte", 39 * H, [off(7), off(8)], [9, 10, 11, 12], 468],
    ["journée de congé et heures le même jour : les heures priment", 39 * H, [off(7)], [7], 0],
    ["demi-journée et 5 jours travaillés", 39 * H, [off(7, "matin")], [7, 8, 9, 10, 11], 234],
    ["une journée et demie", 39 * H, [off(7), off(8, "matin")], [8], 702],
    ["six jours de congé : jamais plus que la semaine", 39 * H, [7, 8, 9, 10, 11, 12].map((n) => off(n)), [], 2340],
    ["demi-journée et 6 jours travaillés : rien", 39 * H, [off(7, "matin")], [7, 8, 9, 10, 11, 12], 0],
  ])("%s", (_, contract, leave, worked, expected) => {
    expect(paidLeaveThresholdMinutes(contract, leave, worked.map(D))).toBe(expected);
  });
});

describe("semaine partagée entre établissements", () => {
  const day = (n: number, establishmentId: string, minutes: number) => ({
    date: `2026-09-${String(n).padStart(2, "0")}`,
    establishmentId,
    minutes,
  });
  it("un seul établissement : le total des jours est celui de la semaine", () => {
    const week = [600, 600, 600, 600, 600, 60].map((m, i) => day(7 + i, "a", m));
    expect(splitWeekAcross(week, 35 * H).get("a")).toEqual(split({ ot10: 240, ot20: 240, ot50: 480 }));
    // 24 h de contrat, 32 h faites : 8 h complémentaires dont 144 min à 10 %.
    const part = [1200, 600, 120].map((m, i) => day(7 + i, "a", m));
    expect(splitWeekAcross(part, 24 * H).get("a")).toEqual(split({ complementary: 480, comp10: 144, comp25: 336 }));
  });
  it("la minute qui reste va à celui qui a le plus d'heures ce jour-là, sinon au premier par ordre alphabétique", () => {
    // Seuil dépassé de 10 min sur 30 : 6,67 et 3,33.
    const most = splitWeekAcross([day(7, "a", 10), day(7, "b", 20)], 35 * H, splitWeek, 2080);
    expect([most.get("b")!.ot10, most.get("a")!.ot10]).toEqual([7, 3]);
    // Seuil dépassé de 15 min sur 20 : 7,5 chacun.
    const tie = splitWeekAcross([day(7, "b", 10), day(7, "a", 10)], 35 * H, splitWeek, 2095);
    expect([tie.get("a")!.ot10, tie.get("b")!.ot10]).toEqual([8, 7]);
  });
  it("jour sans minute, et semaine pile à 35 h : aucune heure majorée", () => {
    expect(splitWeekAcross([day(7, "a", 0)], 35 * H, splitWeek, 2100).get("a")).toEqual(EMPTY_SPLIT);
    expect(splitWeekAcross([day(7, "a", 2100)], 35 * H).get("a")).toEqual(EMPTY_SPLIT);
    expect([...splitWeekAcross([day(7, "b", 0), day(7, "a", 0)], 35 * H)]).toEqual([["a", EMPTY_SPLIT]]);
    expect(splitWeekAcross([day(7, "a", 60)], 35 * H, splitWeek, 2100).get("a")).toEqual(split({ ot10: 60 }));
  });
});

it("lundis d'un mois qui commence un lundi, et heures décimales du cabinet", () => {
  expect(mondaysOfMonth("2026-06")).toEqual(["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-22", "2026-06-29"]);
  expect(mondaysOfMonth("2026-02")).toEqual(["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"]);
  expect([450, 0, 1, 605].map(decimalHours)).toEqual(["7,50", "0,00", "0,02", "10,08"]);
});
