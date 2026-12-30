import { expect, it } from "vitest";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";

const LUNDI = "2027-01-11";
const jours = Array.from({ length: 7 }, (_, i) => `2027-01-${11 + i}`);
const shift = (id: string, date: string, heures: number, startTime = "10:00") => ({
  id,
  employeeId: "e",
  date,
  startTime,
  minutes: heures * 60,
});
const bandeau = (shifts: ReturnType<typeof shift>[], elsewhere?: ReturnType<typeof shift>[]) =>
  computeShiftCostStrip({
    days: jours,
    establishmentId: "a",
    budgets: new Map(),
    minProductivity: null,
    maxCostPct: null,
    shifts,
    employees: [{ id: "e", rate: "10", weeklyMinutes: 35 * 60 }],
    versions: [],
    ...(elsewhere ? { elsewhere } : {}),
  }).week;

it("heures d'un autre restaurant : ni comptées ni chiffrées ici, mais elles avancent le seuil des heures majorées (tour 245)", () => {
  const ici = [1, 2, 3, 4].map((i) => shift(`s${i}`, jours[i]!, 8));
  const seul = bandeau(ici);
  expect(seul).toMatchObject({ plannedMinutes: 32 * 60, extraMinutes: 0, cost: "320.00" });
  // 7 h ailleurs le lundi : 39 h dans la semaine, les 4 dernières (faites ici) à +10 %.
  expect(bandeau(ici, [shift("x", LUNDI, 7)])).toMatchObject({
    plannedMinutes: 32 * 60,
    extraMinutes: 4 * 60,
    cost: "324.00",
  });
  // Ailleurs en fin de semaine : ce sont les heures de là-bas qui dépassent, rien ne change ici.
  expect(bandeau(ici, [shift("x", jours[6]!, 7)])).toEqual(seul);
  // Quelqu'un qui ne travaille pas ici cette semaine n'ajoute rien.
  expect(bandeau([], [shift("x", LUNDI, 7)]).plannedMinutes).toBe(0);
});
