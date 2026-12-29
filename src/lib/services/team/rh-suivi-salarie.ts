/** RH › À faire : ce qui est à surveiller pour un salarié. Aucune lecture en base. */
import type { schema } from "@/lib/db/pool";
import { workPermitPending } from "@/lib/team/work-permits";
import { declaredHire, employedSince, isEmployment } from "@/lib/team/embauches";
import { endAfterAmendments, isActiveOn } from "@/lib/team/hr";
import { addDays, ageOn } from "@/lib/team/planning";
import type { sickReturnsTold } from "@/lib/services/team/sick-return";
import { computeCp, sickReturnOf, type LeaveUnit } from "@/lib/team/leave";
import { longLeaveMissing, splitLeave } from "@/lib/team/leave-split";
import { addWorkingDays } from "@/lib/team/working-days";
import type { holidayRights } from "@/lib/services/team/holiday-rights";
import type { studentHours } from "@/lib/services/team/student-hours";
import { accidentToReport } from "@/lib/team/accident-report";
import { midCareerVisitDue, nextMedicalVisit } from "@/lib/team/medical-visit";
import { returnVisitDue } from "@/lib/team/return-visit";
import { extendTrial } from "@/lib/team/trial-extension";
import type { WatchEmployee } from "@/lib/team/rh";
import type { hourBankBalances } from "@/lib/services/team/hour-bank";
import type { renewedTrialEnds } from "@/lib/services/team/trial-renewals";

export type Contract = typeof schema.employeeContracts.$inferSelect;
export type Employee = typeof schema.employees.$inferSelect;
/** Embauches à venir suivies, comme pour la DPAE. */
export const HIRE_WATCH_DAYS = 30;

export const fullName = (e: Employee) => `${e.firstName} ${e.lastName || e.birthName}`.trim();

/** Contrat (ou avenant) en vigueur à `day` : le plus récent qui le couvre. */
export const currentOf = (own: Contract[], day: string) =>
  own.filter((c) => isActiveOn(c, day)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0] ?? null;
/**
 * Prochaine embauche des 30 jours sans DPAE. Un salarié encore sous contrat compte aussi s'il part puis revient (CDD fini, puis
 * nouveau contrat après une coupure, C02-077) ou s'il était en stage : l'alerte n'arrivait que le jour même, donc trop tard.
 */
const nextHireWithoutDpae = (own: Contract[], today: string) =>
  own
    .filter(
      (c) =>
        !c.amendsId &&
        !c.dpaeStatus &&
        isEmployment(c.kind) &&
        c.startDate > today &&
        c.startDate <= addDays(today, HIRE_WATCH_DAYS) &&
        declaredHire(own, c) === c,
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null;

/** Contrat d'origine (racine des avenants). */
function rootOf(own: Contract[], c: Contract) {
  let cur = c;
  for (let i = 0; i < 50 && cur.amendsId; i++) {
    const p = own.find((x) => x.id === cur.amendsId);
    if (!p) break;
    cur = p;
  }
  return cur;
}

/** Tout ce que « À faire » a lu pour l'équipe, avant de regarder chaque salarié. */
export interface WatchFacts {
  today: string;
  sensitive: boolean;
  unit: LeaveUnit;
  absences: { employeeId: string; date: string; kind: string; part: string }[];
  adjustments: (typeof schema.leaveAdjustments.$inferSelect)[];
  pendingSigs: { employeeId: string | null }[];
  bank: Awaited<ReturnType<typeof hourBankBalances>>;
  told: Awaited<ReturnType<typeof sickReturnsTold>> | null;
  renewals: Awaited<ReturnType<typeof renewedTrialEnds>>;
  /** Rupture d'essai envoyée, par contrat : seulement pour qui gère les contrats. */
  breaks: ReadonlyMap<string, string>;
  cdd: { recent: readonly Contract[]; handed: ReadonlySet<string> } | null;
  holidays: Awaited<ReturnType<typeof holidayRights>> | null;
  students: Awaited<ReturnType<typeof studentHours>> | null;
  /** Travailleurs de nuit dont la visite approche ; null sans droit de voir la santé. */
  nights: ReadonlySet<string> | null;
  /** Demi-journées de l'année des salariés au forfait en jours. */
  dayRates: ReadonlyMap<string, number>;
}

/** Titre de séjour et visites médicales : rien pour qui n'a pas le droit de les voir. */
function healthDates(
  e: Employee,
  cur: Contract,
  r: WatchFacts,
  ownAbs: Parameters<typeof returnVisitDue>[0],
  since: string,
) {
  if (!r.sensitive)
    return {
      workPermitExpiry: null,
      workPermitPending: false,
      medicalVisitDate: null,
      medicalVisitNextDue: null,
      birthDate: null,
      returnVisit: null,
      midCareer: false,
    };
  return {
    workPermitExpiry: e.workPermitExpiry,
    workPermitPending: workPermitPending(e.workPermits ?? [], r.today),
    medicalVisitDate: e.medicalVisitDate,
    medicalVisitNextDue:
      nextMedicalVisit({
        last: e.medicalVisitDate,
        next: e.medicalVisitNextDue,
        reinforced: e.reinforcedMedical,
        disability: e.disability,
        night: r.nights?.has(e.id),
      })?.on ?? null,
    birthDate: e.birthDate,
    returnVisit: isEmployment(cur.kind)
      ? returnVisitDue(ownAbs, {
          today: r.today,
          since,
          lastVisit: e.medicalVisitDate,
          nextVisit: e.medicalVisitNextDue,
        })
      : null,
    midCareer:
      isEmployment(cur.kind) &&
      cur.kind !== "extra" &&
      midCareerVisitDue({ birthDate: e.birthDate, last: e.medicalVisitDate, next: e.medicalVisitNextDue }, r.today),
  };
}

/** Congés payés : solde de l'an passé, jours de fractionnement et congé principal pas encore pris. */
function paidLeave(
  own: Contract[],
  ownAbs: Parameters<typeof computeCp>[0]["absences"],
  adj: Parameters<typeof computeCp>[0]["adjustments"],
  r: WatchFacts,
) {
  const cp = computeCp({
    contracts: own.map((c) => ({
      kind: c.kind,
      startDate: c.startDate,
      endDate: c.endDate,
      weeklyHours: c.weeklyHours,
    })),
    absences: ownAbs,
    adjustments: adj,
    unit: r.unit,
    today: r.today,
  });
  return {
    cp,
    cpPrevBalance: cp.eligible ? cp.balancePrev : null,
    cpToConfirm: cp.eligible && cp.toConfirm,
    splitDays: cp.eligible
      ? splitLeave({ absences: ownAbs, adjustments: adj, unit: r.unit, today: r.today })?.extra
      : undefined,
    longLeaveMissing:
      cp.eligible &&
      !cp.toConfirm &&
      longLeaveMissing({ absences: ownAbs, unit: r.unit, today: r.today, left: cp.balancePrev }),
  };
}

/** Échéances d'un salarié sous contrat aujourd'hui (`cur` : contrat ou avenant en vigueur). */
export function presentEmployee(e: Employee, own: Contract[], cur: Contract, r: WatchFacts): WatchEmployee {
  const root = rootOf(own, cur);
  const ownAbs = r.absences
    .filter((a) => a.employeeId === e.id)
    .map((a) => ({ date: a.date, kind: a.kind, part: a.part }));
  const adj = r.adjustments
    .filter((a) => a.employeeId === e.id)
    .map((a) => ({ id: a.id, date: a.effectiveDate, counter: a.counter, amount: a.amount, reason: a.reason }));
  const { cp, ...leave } = paidLeave(own, ownAbs, adj, r);
  const b = r.bank.find((x) => x.id === e.id);
  const back = cp.eligible && r.told ? sickReturnOf(ownAbs, r.today) : null;
  const hire = declaredHire(own, root),
    since = employedSince(own, root);
  // L'embauche déjà faite passe avant la prochaine : c'est elle qui est en retard.
  const undeclared =
    !hire.dpaeStatus && isEmployment(hire.kind) && hire.startDate >= addDays(r.today, -90)
      ? hire
      : nextHireWithoutDpae(own, r.today);
  const trialEnd = r.renewals.get(root.id) ?? root.trialEndDate ?? cur.trialEndDate;
  const trialLonger = trialEnd ? extendTrial(root.startDate, trialEnd, ownAbs) : null;
  const trialLast = trialLonger?.end ?? trialEnd;
  const broken = r.breaks.get(root.id);
  // Fin réelle, avenants compris : un CDD modifié avant son terme garde son alerte de fin (C02-191).
  const end = endAfterAmendments(own, cur).endDate;
  const followed = !!end && !!currentOf(own, addDays(end, 1));
  return {
    id: e.id,
    name: fullName(e),
    position: cur.position || null,
    contract: {
      kind: cur.kind,
      startDate: cur.startDate,
      // Contrat suivant dès le lendemain : rien à renouveler (C02-044).
      endDate: followed ? null : end,
      trialEndDate: trialEnd,
    },
    trialExtended: trialLonger,
    hiredOn: since,
    dpaeMissing: undeclared !== null,
    dpaeHireDate: undeclared?.startDate ?? null,
    unsignedCdd:
      r.cdd?.recent.includes(root) && !r.cdd.handed.has(root.id)
        ? { startedOn: root.startDate, before: addWorkingDays(root.startDate, 2) }
        : null,
    studentYear: r.students?.get(e.id) ?? null,
    dayRateHalves: r.dayRates.get(e.id),
    ...healthDates(e, cur, r, ownAbs, since),
    // `told` n'est lu que pour qui voit les motifs d'absence.
    accident: r.told && isEmployment(cur.kind) ? accidentToReport(ownAbs, r.today) : null,
    pendingSignatures: r.pendingSigs.filter((s) => s.employeeId === e.id).length,
    trialBrokenOn: broken && (!end || (trialLast && end > trialLast)) ? broken : null,
    ...leave,
    holidayDueHalves: r.holidays?.get(e.id)?.previous.dueHalves,
    bankYearEnd: b ? b.projected - (b.reportedOut ?? 0) : null,
    // Information déjà donnée pour ce retour : plus rien à faire.
    sickReturn: back && r.told?.get(e.id)?.returnOn !== back.returnOn ? back : null,
  };
}

/** Embauche à venir : DPAE, visite d'un mineur et titre de séjour, à régler avant le premier jour. */
export function comingEmployee(e: Employee, own: Contract[], today: string, sensitive: boolean): WatchEmployee | null {
  const undeclared = nextHireWithoutDpae(own, today);
  // Moins de 18 ans au premier jour : la visite médicale passe avant l'embauche (C02-150).
  const coming = own
    .filter((c) => !c.amendsId && c.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = coming.find((c) => isEmployment(c.kind));
  const minor =
    sensitive &&
    first &&
    e.birthDate &&
    ageOn(e.birthDate, first.startDate) < 18 &&
    !e.medicalVisitDate &&
    !e.medicalVisitNextDue
      ? first
      : null;
  // Titre de séjour d'une embauche des 30 jours : pas reçu, périmé ou à faire vérifier, il se règle avant l'arrivée (C02-228).
  // Un extra aussi : sans titre reçu ou en cours de validité, il ne peut pas venir travailler (C12-193).
  const arrival = coming[0];
  const soon = sensitive && arrival && arrival.startDate <= addDays(today, HIRE_WATCH_DAYS) ? arrival : null;
  const awaited = !!soon && workPermitPending(e.workPermits ?? [], soon.startDate);
  const expiry = soon && e.workPermitExpiry && e.workPermitExpiry <= addDays(today, 60) ? e.workPermitExpiry : null;
  const permit =
    soon && soon.kind !== "extra" && e.workPermitType && !awaited && !(expiry && expiry < soon.startDate) ? soon : null;
  const next = undeclared ?? minor ?? (awaited || expiry || permit ? soon : null);
  if (next)
    return {
      id: e.id,
      name: fullName(e),
      position: next.position || null,
      contract: null,
      hiredOn: null,
      dpaeMissing: undeclared !== null,
      dpaeHireDate: undeclared?.startDate ?? null,
      minorStartsOn: minor?.startDate ?? null,
      workPermitExpiry: expiry,
      workPermitPending: awaited,
      permitCheck: permit ? { startsOn: permit.startDate, before: addWorkingDays(permit.startDate, -2) } : null,
      medicalVisitDate: null,
      medicalVisitNextDue: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
    };
  return null;
}
