import { describe, expect, it } from "vitest";
import { computeRc, overtimeRestMinutes, settledThrough, type LeaveContract } from "@/lib/team/leave";

const day = (n: number) => new Date(Date.UTC(2026, 0, 5) + n * 864e5).toISOString().slice(0, 10);
const contract = (from: number, to: number | null, weeklyHours: string | null, kind = "cdi"): LeaveContract => ({
  kind,
  startDate: day(from),
  endDate: to === null ? null : day(to),
  weeklyHours,
});
const minutesOn = (contracts: LeaveContract[], d: string) => {
  const c = contracts.filter((x) => x.startDate <= d && (!x.endDate || x.endDate >= d) && x.kind !== "extra").at(-1);
  return c?.weeklyHours ? Math.round(Number(c.weeklyHours) * 60) : null;
};
/** La règle, écrite sans raccourci : moyenne des sept jours si la durée change, sinon le contrat du dimanche ou du lundi. */
function expected(contracts: LeaveContract[], week: number, workedMin: number) {
  const all = [0, 1, 2, 3, 4, 5, 6].map((i) => minutesOn(contracts, day(week * 7 + i)));
  const mixed = all.every((m) => m !== null) && new Set(all).size > 1;
  const min = mixed ? Math.round(all.reduce<number>((t, m) => t + m!, 0) / 7) : (all[6] ?? all[0]);
  return min === null || min === undefined ? 0 : overtimeRestMinutes(workedMin, min).creditMin;
}
const acquired = (contracts: LeaveContract[], week: number, workedMin: number) =>
  computeRc({
    contracts,
    weeks: [{ monday: day(week * 7), workedMin }],
    absences: [],
    adjustments: [],
    overtimeAsRest: true,
    today: day(400),
  }).acquiredMin;

describe("repos compensateur : contrat de la semaine cherché seulement quand il change (C10-061)", () => {
  it("avenant le jeudi, le lundi, le dimanche, départ et trou en milieu de semaine", () => {
    const cases: LeaveContract[][] = [
      [contract(-30, 9, "39"), contract(10, null, "35")],
      [contract(-30, 6, "39"), contract(7, null, "35")],
      [contract(-30, 12, "39"), contract(13, null, "35")],
      [contract(-30, 13, "39"), contract(14, null, "35")],
      [contract(9, null, "39")],
      [contract(-30, null, "39"), contract(10, 10, "35")],
      [contract(-30, null, "39"), contract(9, 11, "20", "extra")],
      [contract(-30, null, null)],
    ];
    const credits = cases.map((c) => [0, 1, 2].map((w) => acquired(c, w, 45 * 60)));
    expect(credits).toEqual(cases.map((c) => [0, 1, 2].map((w) => expected(c, w, 45 * 60))));
    // Avenant du jeudi : la semaine du changement n'a ni le seuil de 39 h ni celui de 35 h.
    expect(new Set(credits[0]).size).toBe(3);
  });

  it("contrats tirés au hasard : même solde qu'en cherchant chaque jour", () => {
    let seed = 7,
      compared = 0;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 1500; k++) {
      const contracts = Array.from({ length: pick(4) }, () => {
        const from = pick(40) - 10;
        return contract(
          from,
          pick(2) ? null : from + pick(25),
          [null, "24", "35", "39", "42", "35.5"][pick(6)]!,
          ["cdi", "cdd", "extra"][pick(3)],
        );
      }).sort((a, b) => a.startDate.localeCompare(b.startDate));
      const week = pick(5),
        worked = pick(3600);
      // Après un départ, le solde repart de zéro : autre règle, vérifiée ailleurs.
      if (settledThrough(contracts, day(400)) !== null) continue;
      compared++;
      expect(acquired(contracts, week, worked)).toBe(expected(contracts, week, worked));
    }
    expect(compared).toBeGreaterThan(500);
  });
});
