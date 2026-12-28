/**
 * Passé et semaines en cours mis bout à bout (vitesse, tour 93), sans perdre ce qui est déjà calculé sur le passé (tour 106,
 * C10-129) : un pointage ne change que les semaines en cours, les mois finis gardent leur estimation.
 */
import type { Period } from "@/lib/finance";
import { addDays } from "@/lib/team/planning";
import type { PayrollCostInputs } from "@/lib/services/team/payroll-cost";

/** Deux périodes qui se suivent, mises bout à bout. Les paramètres de la seconde contiennent ceux de la première. */
export function joinPayrollInputs(a: PayrollCostInputs, b: PayrollCostInputs): PayrollCostInputs {
  const notes = new Map(a.notes.map((n) => [n.establishmentId, n]));
  for (const n of b.notes) {
    const x = notes.get(n.establishmentId);
    notes.set(
      n.establishmentId,
      x
        ? {
            establishmentId: n.establishmentId,
            draftMinutes: x.draftMinutes + n.draftMinutes,
            pendingClock: x.pendingClock + n.pendingClock,
            supersededMinutes: (x.supersededMinutes ?? 0) + (n.supersededMinutes ?? 0),
            unvaluedMeals: (x.unvaluedMeals ?? 0) + (n.unvaluedMeals ?? 0),
          }
        : n,
    );
  }
  return {
    days: [...a.days, ...b.days],
    versions: b.versions,
    notes: [...notes.values()],
    employeeNames: { ...a.employeeNames, ...b.employeeNames },
    bonuses: [...a.bonuses, ...b.bonuses],
    contextDays: [...a.contextDays, ...b.contextDays],
    leaveDays: [...a.leaveDays, ...b.leaveDays],
    siblingDays: [...a.siblingDays, ...b.siblingDays],
    companyOf: { ...a.companyOf, ...b.companyOf },
  };
}

/** Dernier assemblage de chaque passé : les deux mêmes morceaux rendent le même objet, donc les calculs déjà faits dessus. */
const ASSEMBLAGES = new WeakMap<PayrollCostInputs, { suite: PayrollCostInputs; entier: PayrollCostInputs }>();
const PASSES = new WeakMap<object, { passe: PayrollCostInputs; jusquau: string }>();

/** Morceaux lus (`LectureGardee`, figés) mis bout à bout. `jusquau` : dernier jour du premier, un dimanche. */
export function assembler(passe: PayrollCostInputs, suite: PayrollCostInputs, jusquau: string): PayrollCostInputs {
  const vu = ASSEMBLAGES.get(passe);
  if (vu?.suite === suite) return vu.entier;
  const entier = joinPayrollInputs(passe, suite);
  if (!Object.isFrozen(passe) || !Object.isFrozen(suite)) return entier;
  for (const x of Object.values(entier) as object[]) Object.freeze(x);
  Object.freeze(entier);
  ASSEMBLAGES.set(passe, { suite, entier });
  PASSES.set(entier, { passe, jusquau });
  return entier;
}

/**
 * Le morceau passé quand il contient à lui seul toutes les heures dont dépend l'estimation de `period` : l'estimation lit les
 * jours jusqu'à six jours après la période (semaines entières, heures supplémentaires). Sinon null.
 */
export function passeSuffisant(entrees: object, period: Period): PayrollCostInputs | null {
  const p = PASSES.get(entrees);
  return p && addDays(period.to, 6) <= p.jusquau ? p.passe : null;
}
