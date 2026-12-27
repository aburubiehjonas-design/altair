/** Semaine du planning : la ligne d'un salarié (heures, contrat du jour, écart, coût brut estimé). Aucune lecture en base. */
import { D } from "@/lib/finance";
import { isActiveOn, contractChains, dueWeeklyHours } from "@/lib/team/hr";
import { workedMinutes, realWorkedMinutes, hourlyRate, grossCost } from "@/lib/team/planning";
import { weekDue } from "@/lib/services/team/planning-commun";
import type { LecturesSemaine } from "@/lib/services/team/planning-semaine-lectures";

export function ligneSalarie(
  e: LecturesSemaine["emps"][number],
  days: string[],
  lu: LecturesSemaine,
  absences: LecturesSemaine["allAbsences"],
) {
  const { contracts, shiftRows, idleShifts, allAbsences } = lu;
  const own = contracts.filter((c) => c.employeeId === e.id);
  const byDay = Object.fromEntries(days.map((d) => [d, own.find((c) => isActiveOn(c, d)) ?? null]));
  const contract = days.map((d) => byDay[d]).find(Boolean) ?? null;
  const empShifts = shiftRows.filter((s) => s.employeeId === e.id);
  const minutes = empShifts.reduce((n, s) => n + (idleShifts.has(s.id) ? 0 : workedMinutes(s)), 0);
  const realMinutes = empShifts.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
  const meals = empShifts.reduce((n, s) => n + (s.validatedAt ? s.meals : 0), 0);
  const rate = hourlyRate(contract);
  // Salaire changé en cours de semaine (avenant, SMIC du 1er janvier) : chaque service au taux de son jour, comme la masse
  // salariale (C12-166). Minutes additionnées par taux avant l'arrondi.
  const parTaux = new Map<string | null, number>(minutes ? [] : [[rate?.toFixed() ?? null, 0]]);
  for (const s of empShifts) {
    const worked = idleShifts.has(s.id) ? 0 : workedMinutes(s);
    if (!worked) continue;
    const taux = hourlyRate(byDay[s.date] ?? contract)?.toFixed() ?? null;
    parTaux.set(taux, (parTaux.get(taux) ?? 0) + worked);
  }
  const cost = [...parTaux].reduce<D | null>(
    (t, [taux, m]) => (t && taux !== null ? t.plus(grossCost(m, new D(taux))) : null),
    new D(0),
  );
  const weekly = dueWeeklyHours(contract);
  const contractMinutes = weekly ? Math.round(Number(new D(weekly).times(60).toFixed(0))) : null;
  // Heures attendues cette semaine : contrat au prorata des jours, moins les congés et arrêts, comme le cumul (C02-049).
  const due = weekDue(
    days,
    (d) => byDay[d] ?? undefined,
    allAbsences.filter((a) => a.employeeId === e.id),
  );
  const dueMinutes = contractMinutes === null || due === "inconnu" ? null : due;
  return {
    employee: e,
    contract,
    contractByDay: byDay,
    shifts: empShifts,
    absences: absences.filter((a) => a.employeeId === e.id),
    minutes,
    contractMinutes,
    dueMinutes,
    diffMinutes: dueMinutes === null ? null : minutes - dueMinutes,
    rate,
    realMinutes,
    meals,
    validated: empShifts.filter((x) => x.validatedAt).length,
    cost,
    hiredOn: contract
      ? (contractChains(own).find((ch) => ch.versions.some((v) => v.id === contract.id))?.root.startDate ?? null)
      : null,
  };
}
export type LigneSalarie = ReturnType<typeof ligneSalarie>;
