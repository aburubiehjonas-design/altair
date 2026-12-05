/**
 * Préparation de la paie du mois, par établissement : pour chaque salarié, heures travaillées (shift validé,
 * sinon pointage, sinon planning à défaut, signalé), heures complémentaires et supplémentaires par tranche HCR,
 * repas pris sur place, absences par motif, pointages à valider. Export CSV pour le cabinet de paie.
 * Ce n'est pas un bulletin : les montants ne sont pas calculés ici.
 */
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { buildSessions, serviceDay, type ClockKind } from "@/lib/team/clock";
import { assignSessions, shiftGap, suggestReal } from "@/lib/team/emargement";
import { ABSENCE_KINDS, addDays } from "@/lib/team/planning";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { EMPTY_SPLIT, addSplits, mondaysOfMonth, splitWeekAcross, type WeekSplit } from "@/lib/team/payroll";
import { requireEstablishment } from "./scope";

export class PayrollError extends Error {}
const fullName = (e: { firstName: string; lastName: string; birthName: string }) => `${e.firstName} ${e.lastName || e.birthName}`.trim();

export type PayrollRow = {
  employee: { id: string; name: string; team: string };
  contract: { kind: string; weeklyHours: string | null } | null;
  workedMin: number;
  plannedMin: number;
  /** Jours comptés : shift validé, pointage, planning (à défaut, non confirmé). */
  days: { validated: number; clock: number; planned: number };
  split: WeekSplit;
  /** Minutes faites les mêmes semaines dans d'autres établissements de la même société (comptées pour les majorations, FIN-012). */
  elsewhereMin: number;
  /** Heures planifiées mais ni validées ni pointées dans un autre établissement de la même société : non comptées dans le seuil, signalées. */
  elsewherePendingMin: number;
  /**
   * true : un autre établissement de la société est hors du périmètre de l'utilisateur ; ses heures comptent pour le seuil
   * des heures supplémentaires mais ne sont pas affichées (elsewhereMin et elsewherePendingMin valent alors 0).
   */
  elsewhereHidden: boolean;
  meals: number;
  noShows: number;
  absences: Record<string, number>;
  pendingClock: number;
  /** Heures contractuelles des semaines du mois (somme des horaires hebdomadaires), minutes ; null sans horaire au contrat. */
  contractMin: number | null;
  /** Base mensualisée du contrat (horaire hebdo × 52 ÷ 12, en heures décimales « 151.67 ») ; null sans horaire. */
  contractMonthly: string | null;
  /** Retards (arrivée après l'heure prévue), dépassements (départ après l'heure prévue), pauses retenues : shifts validés ou pointés. */
  late: { count: number; minutes: number };
  overrunMin: number;
  breakMin: number;
  /** Corrections d'heures du mois (journal V2 §5). */
  corrections: number;
  /** Primes saisies (éléments variables, montants bruts) : visibles avec « team.sensitive », sinon null. */
  bonuses: { label: string; amountGross: string }[] | null;
  /** Anomalies non résolues à traiter avant l'envoi au cabinet. */
  anomalies: string[];
};

/** Tableau de préparation de paie d'un mois (« AAAA-MM ») pour un établissement. */
export async function payrollMonth(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new PayrollError("Mois invalide.");
  const mondays = mondaysOfMonth(month);
  // Semaines entières rattachées au mois (lundi dans le mois) : du premier lundi au dimanche suivant le dernier.
  const from = mondays[0]!, to = addDays(mondays[mondays.length - 1]!, 6);
  const org = eq(schema.shifts.organizationId, ctx.organizationId);
  const [shifts, events, absences, employees] = await Promise.all([
    dbx.select().from(schema.shifts).where(and(org, eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, from), lte(schema.shifts.date, to))),
    dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId),
      gte(schema.clockEvents.day, from), lte(schema.clockEvents.day, to))).orderBy(asc(schema.clockEvents.at)),
    dbx.select({ a: schema.planningAbsences }).from(schema.planningAbsences).innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
      .where(and(eq(schema.planningAbsences.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId), gte(schema.planningAbsences.date, from), lte(schema.planningAbsences.date, to))),
    dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId))),
  ]);
  const canMoney = hasPermission(ctx, "team.sensitive");
  const [bonuses, corrections] = await Promise.all([
    canMoney ? dbx.select().from(schema.payrollBonuses).where(and(eq(schema.payrollBonuses.organizationId, ctx.organizationId), eq(schema.payrollBonuses.establishmentId, establishmentId),
      gte(schema.payrollBonuses.date, from), lte(schema.payrollBonuses.date, to))) : Promise.resolve(null),
    dbx.select({ employeeId: schema.shiftTimeAdjustments.employeeId, shiftId: schema.shiftTimeAdjustments.shiftId }).from(schema.shiftTimeAdjustments)
      .innerJoin(schema.shifts, eq(schema.shifts.id, schema.shiftTimeAdjustments.shiftId))
      .where(and(eq(schema.shiftTimeAdjustments.organizationId, ctx.organizationId), eq(schema.shiftTimeAdjustments.establishmentId, establishmentId), gte(schema.shifts.date, from), lte(schema.shifts.date, to))),
  ]);
  const today = serviceDay(new Date());
  const ids = new Set<string>([...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])), ...events.map((e) => e.employeeId), ...absences.map((x) => x.a.employeeId)]);
  // Un salarié muté vers un autre établissement en cours de mois garde ses heures ici : on charge aussi les salariés
  // présents dans les shifts / pointages de cet établissement, quel que soit leur rattachement actuel.
  const known = new Set(employees.map((e) => e.id));
  const moved = [...ids].filter((id) => !known.has(id));
  const others = moved.length ? await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, moved))) : [];
  const people = [...employees.filter((e) => ids.has(e.id) || !e.archivedAt), ...others];
  const contracts = people.length ? await dbx.select().from(schema.employeeContracts).where(and(eq(schema.employeeContracts.organizationId, ctx.organizationId),
    inArray(schema.employeeContracts.employeeId, people.map((p) => p.id)), lte(schema.employeeContracts.startDate, to))).orderBy(asc(schema.employeeContracts.startDate)) : [];

  // FIN-012 : la durée du travail s'apprécie par salarié et par employeur. Les heures des mêmes semaines dans les autres
  // établissements de la même société comptent pour savoir où commencent les heures supplémentaires.
  const [own0] = await dbx.select({ companyId: schema.establishments.companyId }).from(schema.establishments)
    .where(and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)));
  const siblings = own0 ? (await dbx.select({ id: schema.establishments.id }).from(schema.establishments).where(and(eq(schema.establishments.organizationId, ctx.organizationId),
    eq(schema.establishments.companyId, own0.companyId), ne(schema.establishments.id, establishmentId)))).map((x) => x.id) : [];
  const peopleIds = people.map((p) => p.id);
  const [otherShifts, otherEvents] = siblings.length && peopleIds.length ? await Promise.all([
    dbx.select().from(schema.shifts).where(and(org, inArray(schema.shifts.establishmentId, siblings), inArray(schema.shifts.employeeId, peopleIds), gte(schema.shifts.date, from), lte(schema.shifts.date, to))),
    dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), inArray(schema.clockEvents.establishmentId, siblings),
      inArray(schema.clockEvents.employeeId, peopleIds), gte(schema.clockEvents.day, from), lte(schema.clockEvents.day, to))).orderBy(asc(schema.clockEvents.at)),
  ]) : [[], []];

  const rows: PayrollRow[] = people.map((p) => {
    const own = contracts.filter((x) => x.employeeId === p.id);
    // Contrat affiché : le dernier en cours sur la période. Le seuil des heures complémentaires est, lui, pris semaine par semaine (avenant en cours de mois).
    const c = own.filter((x) => !x.endDate || x.endDate >= from).at(-1) ?? null;
    const row: PayrollRow = { employee: { id: p.id, name: fullName(p), team: p.team }, contract: c ? { kind: c.kind, weeklyHours: c.weeklyHours } : null,
      workedMin: 0, plannedMin: 0, days: { validated: 0, clock: 0, planned: 0 }, split: EMPTY_SPLIT, elsewhereMin: 0, elsewherePendingMin: 0, elsewhereHidden: false, meals: 0, noShows: 0, absences: {}, pendingClock: 0,
      contractMin: null, contractMonthly: c?.weeklyHours ? new D(c.weeklyHours).times(52).div(12).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
      late: { count: 0, minutes: 0 }, overrunMin: 0, breakMin: 0,
      corrections: new Set(corrections.filter((x) => x.employeeId === p.id).map((x) => x.shiftId)).size,
      bonuses: bonuses ? bonuses.filter((b) => b.employeeId === p.id).map((b) => ({ label: b.label, amountGross: b.amountGross })) : null, anomalies: [] };
    const issues = { unvalidated: 0, openSession: 0, withoutShift: 0 };
    for (const monday of mondays) {
      const sunday = addDays(monday, 6);
      const wc = own.filter((x) => x.startDate <= sunday && (!x.endDate || x.endDate >= monday)).at(-1) ?? null;
      const contractMin = wc?.weeklyHours ? Math.round(Number(wc.weeklyHours) * 60) : null;
      if (contractMin !== null && wc?.kind !== "extra") row.contractMin = (row.contractMin ?? 0) + contractMin;
      let week = 0;
      const parts: { date: string; establishmentId: string; minutes: number }[] = [];
      for (let i = 0; i < 7; i++) {
        const day = addDays(monday, i);
        const mine = shifts.filter((s) => s.employeeId === p.id && s.date === day);
        row.meals += mine.reduce((t, s) => t + (s.validatedAt ? s.meals : 0), 0);
        row.noShows += mine.filter((s) => s.validatedAt && s.noShow).length;
        const ev = events.filter((e) => e.employeeId === p.id && e.day === day);
        // Rapprochement prévu / réel (V2 §5) : retard, dépassement et pauses, d'après le shift validé, sinon les pointages.
        const ok = ev.filter((e) => e.status === "ok");
        const { sessions } = buildSessions(ok.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
        const planned = mine.map((x) => ({ id: x.id, startTime: x.startTime, endTime: x.endTime, breakMinutes: x.breakMinutes }));
        const assigned = assignSessions(planned, sessions, new Date(`${day}T23:59:00Z`));
        if (sessions.some((x) => !x.end) && day < today) issues.openSession++;
        if (!mine.length && ok.length) issues.withoutShift++;
        for (const x of mine) {
          let real: { start: string; end: string; breakMinutes: number } | null = null;
          if (x.validatedAt) { if (!x.noShow && x.actualStart && x.actualEnd) real = { start: x.actualStart, end: x.actualEnd, breakMinutes: x.actualBreakMinutes ?? x.breakMinutes }; }
          else {
            if (day < today) issues.unvalidated++;
            const sug = suggestReal({ id: x.id, startTime: x.startTime, endTime: x.endTime, breakMinutes: x.breakMinutes }, mine.length === 1 ? sessions : assigned.byShift.get(x.id) ?? []);
            if (sug) real = sug;
          }
          if (!real) continue;
          const g = shiftGap({ start: x.startTime, end: x.endTime, breakMinutes: x.breakMinutes }, real);
          if (g.lateMin > 0) { row.late.count++; row.late.minutes += g.lateMin; }
          row.overrunMin += g.overrunMin;
          row.breakMin += g.breakMin;
        }
        // Même choix que la masse salariale estimée (FIN-PAYROLL-001), planning pris même non publié ici (préparation, signalé).
        const h = chooseDayMinutes(mine, ev, { plannedFallback: "any" });
        row.plannedMin += h.plannedMin;
        row.pendingClock += h.pendingClock;
        const worked = h.minutes;
        if (worked > 0 && h.method === "validated") row.days.validated++;
        else if (worked > 0 && h.method === "clock") row.days.clock++;
        else if (worked > 0 && h.method === "planning") row.days.planned++;
        week += worked;
        if (worked > 0) parts.push({ date: day, establishmentId, minutes: worked });
        // Heures des autres établissements : validées ou pointées seulement (un planning non validé ailleurs, par exemple un
        // shift resté après une mutation, ne déplace pas le seuil des heures supplémentaires ; il est signalé).
        for (const est of siblings) {
          const o = chooseDayMinutes(otherShifts.filter((s) => s.establishmentId === est && s.employeeId === p.id && s.date === day),
            otherEvents.filter((e) => e.establishmentId === est && e.employeeId === p.id && e.day === day), { plannedFallback: "any" });
          if (o.minutes <= 0) continue;
          if (o.method === "validated" || o.method === "clock") { parts.push({ date: day, establishmentId: est, minutes: o.minutes }); row.elsewhereMin += o.minutes; }
          else row.elsewherePendingMin += o.minutes;
        }
      }
      row.workedMin += week;
      row.split = addSplits(row.split, splitWeekAcross(parts, wc?.kind === "extra" ? null : contractMin).get(establishmentId) ?? EMPTY_SPLIT);
    }
    if (siblings.some((x) => !canAccessEstablishment(ctx, x)) && (row.elsewhereMin > 0 || row.elsewherePendingMin > 0)) {
      row.elsewhereMin = 0; row.elsewherePendingMin = 0; row.elsewhereHidden = true;
    }
    for (const { a } of absences.filter((x) => x.a.employeeId === p.id)) {
      row.absences[a.kind] = (row.absences[a.kind] ?? 0) + (a.part === "journee" ? 1 : 0.5);
    }
    if (issues.unvalidated) row.anomalies.push(`${issues.unvalidated} shift(s) passé(s) non validé(s)`);
    if (row.pendingClock) row.anomalies.push(`${row.pendingClock} pointage(s) hors ligne à valider`);
    if (issues.openSession) row.anomalies.push(`${issues.openSession} journée(s) sans pointage de départ`);
    if (issues.withoutShift) row.anomalies.push(`${issues.withoutShift} journée(s) pointée(s) sans shift prévu`);
    if (row.days.planned) row.anomalies.push(`${row.days.planned} journée(s) comptée(s) d'après le planning seul`);
    if (!row.contract) row.anomalies.push("Aucun contrat en cours");
    if (row.elsewherePendingMin) row.anomalies.push("Heures planifiées dans un autre établissement, non validées");
    return row;
  }).filter((r) => r.workedMin > 0 || r.plannedMin > 0 || Object.keys(r.absences).length > 0 || r.pendingClock > 0)
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));

  return { month, from, to, weeks: mondays.length, rows, absenceKinds: ABSENCE_KINDS.filter((k) => rows.some((r) => r.absences[k.code])) };
}
