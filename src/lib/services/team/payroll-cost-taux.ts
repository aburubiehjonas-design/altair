/** Coût de la paie estimé : taux et durée du contrat en vigueur chaque jour. */
import { D, type PayrollDayInput } from "@/lib/finance";
import { workRegime } from "@/lib/team/heures-legales";
import { internChargedRate } from "@/lib/team/internships";
import { isEmployment } from "@/lib/team/embauches";
import { isActiveOn } from "@/lib/team/hr";
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { hourlyRateWithMethod, mondayOf, weekDates } from "@/lib/team/planning";
import type { LignesCoutPaie } from "@/lib/services/team/payroll-cost-lectures";

/** Stagiaire ou dirigeant non salarié : aucun congé payé acquis, donc aucune provision (C02-315). */
export const withoutLeave = (c: { kind: string } | null) => !!c && !isEmployment(c.kind);

export function tauxParJour(contracts: LignesCoutPaie["contracts"]) {
  // Audit RH v0.631 (P1-6) : contrats rangés par salarié (dans l'ordre des dates de début) ; avant, chaque journée
  // reparcourait tous les contrats (22,9 s pour 3 000 salariés sur un mois, 63 000 journées).
  const contractsByEmp = new Map<string, typeof contracts>();
  for (const k of contracts) {
    const list = contractsByEmp.get(k.employeeId);
    if (list) list.push(k);
    else contractsByEmp.set(k.employeeId, [k]);
  }
  const contractOn = (emp: string, day: string) =>
    (contractsByEmp.get(emp) ?? []).filter((x) => isActiveOn(x, day)).at(-1) ?? null;
  // PERF (audit vitesse 23/12/2026) : taux et durée ne dépendent que du contrat ; calculés une fois par contrat, pas par jour.
  type Contract = (typeof contracts)[number];
  type Pay = Pick<
    PayrollDayInput,
    "rate" | "rateMethod" | "contractWeeklyMinutes" | "flatRate" | "internCharged" | "noLeave"
  >;
  const pays = new Map<Contract | null, Pay>();
  const payOf = (k: Contract | null): Pay => {
    const hit = pays.get(k);
    if (hit) return hit;
    const r = hourlyRateWithMethod(k);
    const pay: Pay = {
      rate: r ? r.rate.toFixed() : null,
      rateMethod: r?.method ?? null,
      contractWeeklyMinutes:
        k && k.kind !== "extra" && k.weeklyHours
          ? new D(k.weeklyHours).times(60).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber()
          : null,
      flatRate: workRegime(k) !== "heures",
      noLeave: withoutLeave(k),
    };
    pays.set(k, pay);
    return pay;
  };
  // Avenant en milieu de semaine : seuil des heures majorées selon le contrat de chaque jour, comme la paie (C02-182).
  const mixedWeeks = new Map<string, number | null>();
  const payOn = (emp: string, day: string): Pay => {
    const contract = contractOn(emp, day);
    const internCharged = internChargedRate(contract, payOf(contract).rate, day);
    const pay = internCharged === undefined ? payOf(contract) : { ...payOf(contract), internCharged };
    if ((contractsByEmp.get(emp)?.length ?? 0) < 2) return pay;
    const monday = mondayOf(day),
      key = `${emp}|${monday}`;
    if (!mixedWeeks.has(key))
      mixedWeeks.set(
        key,
        mixedWeekMinutes(weekDates(monday).map((d) => payOf(contractOn(emp, d)).contractWeeklyMinutes)),
      );
    const mixed = mixedWeeks.get(key);
    return mixed ? { ...pay, contractWeeklyMinutes: mixed } : pay;
  };
  return { payOn, noLeaveOn: (emp: string, day: string) => withoutLeave(contractOn(emp, day)) };
}
