/** Semaines d'avant le mois de paie : même durée et même régime que la journée complète, sans la nuit ni les horaires (C10-141). */
import { describe, expect, it } from "vitest";
import { doneDay, doneMinutes } from "@/lib/services/team/payroll-legal";

let graine = 11;
const hasard = () => (graine = (graine * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const entre = (a: number, b: number) => a + Math.floor(hasard() * (b - a + 1));
const un = <T>(l: readonly T[]): T => l[entre(0, l.length - 1)]!;
const HORAIRES = [
  ["10:00", "15:00"],
  ["18:00", "02:00"],
  ["22:00", "06:00"],
  ["09:00", "17:30"],
] as const;
// Deux nuits de changement d'heure, un jour ordinaire et un jour après la fin du contrat.
const JOURS = ["2026-03-28", "2026-10-24", "2026-11-10", "2026-12-20"];

const service = (date: string) => {
  const [startTime, endTime] = un(HORAIRES);
  const [actualStart, actualEnd] = un([
    [null, null],
    ["10:07", "15:20"],
    ["00:15", "04:00"],
  ] as const);
  return {
    date,
    startTime,
    endTime,
    breakMinutes: un([0, 30]),
    actualStart,
    actualEnd,
    actualBreakMinutes: un([null, 20]),
    noShow: hasard() < 0.15,
    validatedAt: hasard() < 0.6 ? new Date("2026-12-28T10:00:00Z") : null,
  };
};
const pointages = (date: string) => {
  let t = Date.parse(`${date}T${un(["08:00", "17:00", "21:30"])}:00Z`);
  return un([
    ["in", "out"],
    ["in", "break_start", "break_end", "out"],
    ["in"],
    ["out"],
    ["in", "out", "in", "out"],
  ]).map((kind) => ({
    kind,
    at: new Date((t += entre(5, 260) * 60_000)),
    status: un(["ok", "ok", "ok", "a_valider"]),
  }));
};
const contrats = [
  { kind: "cdi", weeklyHours: "35", startDate: "2020-01-01", endDate: "2026-06-30" },
  { kind: "stage", weeklyHours: "35", startDate: "2026-07-01", endDate: "2026-12-15" },
];

describe("journées des semaines d'avant", () => {
  it("même durée et même régime que la journée complète, un ou deux restaurants", () => {
    let faites = 0;
    for (let i = 0; i < 2000; i++) {
      const date = un(JOURS);
      const restaurants = Array.from({ length: entre(1, 2) }, () => ({
        shifts: Array.from({ length: entre(0, 2) }, () => service(date)),
        events: hasard() < 0.6 ? pointages(date) : [],
      }));
      const complete = doneDay(date, contrats, restaurants);
      if (complete) faites++;
      expect(doneMinutes(date, contrats, restaurants)).toEqual(
        complete && { date, minutes: complete.minutes, regime: complete.regime },
      );
    }
    expect(faites).toBeGreaterThan(500);
  });
});
