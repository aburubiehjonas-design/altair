/**
 * Tour 159 (C02-321) : le solde annoncé pour un mois à venir est celui que le compteur affichera ce jour-là, quels que soient les
 * contrats, les absences, les reprises et le passage du 31 mai. GRAINE=n rejoue un tirage.
 */
import { expect, it } from "vitest";
import { computeCp, type LeaveAbsence, type LeaveAdjustment, type LeaveContract } from "@/lib/team/leave";
import { addDays } from "@/lib/team/planning";
import { cpMonthRow, monthEndOf } from "@/lib/team/rh";

let seed = 1;
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const KINDS = ["conge_paye", "conge_paye", "maladie", "sans_solde"];

function tirage() {
  const today = addDays("2026-01-01", pick(500));
  const start = addDays("2024-06-01", pick(800));
  const contracts: LeaveContract[] = [{ kind: "cdi", startDate: start, endDate: null, weeklyHours: "39" }];
  if (pick(3) === 0) {
    const end = addDays(start, 40 + pick(700));
    contracts[0] = { ...contracts[0]!, kind: "cdd", endDate: end };
    if (pick(2))
      contracts.push({ ...contracts[0]!, kind: "cdi", startDate: addDays(end, 1 + pick(2) * pick(60)), endDate: null });
  }
  const absences = new Map<string, LeaveAbsence>();
  for (let k = pick(8); k > 0; k--) {
    const from = addDays(start, pick(1000)),
      kind = KINDS[pick(4)]!;
    for (let i = pick(15); i >= 0; i--)
      absences.set(addDays(from, i), { date: addDays(from, i), kind, part: "journee" });
  }
  const adjustments: LeaveAdjustment[] = pick(3)
    ? []
    : [
        {
          id: "reprise",
          date: addDays(today, -pick(200)),
          counter: pick(2) ? "cp_n" : "cp_n1",
          amount: String(1 + pick(12)),
          reason: "Reprise",
        },
      ];
  const unit = pick(2) ? ("ouvrables" as const) : ("ouvres" as const);
  return { today, contracts, absences: [...absences.values()], adjustments, unit };
}

it("six mois à venir : le solde annoncé est celui du jour venu", () => {
  const ecarts: string[] = [];
  const seule = Number(process.env.GRAINE ?? 0);
  for (let g = seule || 1; g <= (seule || 600); g++) {
    seed = g * 7919;
    const t = tirage();
    let month = t.today.slice(0, 7);
    for (let i = 0; i < 6; i++) {
      const last = monthEndOf(month),
        next = addDays(last, 1);
      const row = cpMonthRow({ ...t, month });
      const jourVenu = computeCp({ ...t, absences: t.absences.filter((a) => a.date <= last), today: next });
      if (row.total !== jourVenu.total)
        ecarts.push(`${g} ${month} : annoncé ${row.total}, jour venu ${jourVenu.total}`);
      if (last === row.periodEnd) expect(row.projectedPeriodEnd, `${g} ${month}`).toBe(row.total);
      month = next.slice(0, 7);
    }
  }
  expect(ecarts).toEqual([]);
});
