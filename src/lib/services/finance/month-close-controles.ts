/** Fin de mois : contrôles avant l'envoi, d'après les lignes et les données lues. */

import { declaredHire, isEmployment } from "@/lib/team/embauches";
import { addDays, mondayOf } from "@/lib/team/planning";
import { exitLeftText } from "@/lib/team/exit-left";
import { balancesOnExit } from "@/lib/services/team/leave";
import { groupBy } from "@/lib/cache/memo";
import { and, asc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { shiftAfterLeaving } from "@/lib/services/team/expected-shifts";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { SICKNESS_KINDS } from "@/lib/team/rh";
import { monthChecks, type MonthCheck } from "@/lib/team/month-close";
import { listAdvances, pendingAdvanceCount } from "@/lib/services/team/payroll-deductions";
import { todayParis } from "@/lib/web/scope";
import { type MonthData } from "@/lib/services/finance/month-close-lectures";
import { fullName } from "@/lib/services/finance/month-close-commun";
import { type EmployeeMonth } from "@/lib/services/finance/month-close-ligne";
import { longFamilyLeaves, yearCounters } from "@/lib/services/finance/month-close-annee";

type Person = { id: string; name: string };

/** Embauche du mois à déclarer : même règle que la fiche et RH › À faire, donc chaque mission d'un extra (C12-227). */
const hiredWithin = (own: EmployeeMonth["own"], c: EmployeeMonth["own"][number], first: string, last: string) =>
  !c.amendsId &&
  isEmployment(c.kind) &&
  c.startDate >= first &&
  c.startDate <= last &&
  declaredHire(own, c).id === c.id;

/** Deux montants du même dispositif en même temps : l'ancien n'a pas été arrêté, les deux partent en paie (C02-334). */
const paidTwice = (l: EmployeeMonth["myTransport"]) =>
  l.some((a, i) =>
    l
      .slice(i + 1)
      .some(
        (b) =>
          a.kind === b.kind &&
          a.label === b.label &&
          (!a.endDate || a.endDate >= b.startDate) &&
          (!b.endDate || b.endDate >= a.startDate),
      ),
  );

/** Oublis à signaler, salarié par salarié. */
function oversights(people: readonly EmployeeMonth[], first: string, last: string) {
  const transportMissing: Person[] = [],
    transportPending: Person[] = [],
    transportTwice: Person[] = [];

  const entriesWithoutDpae: Person[] = [],
    exits: { id: string; name: string; date: string; earlier: string[] }[] = [];
  const withoutContract: Person[] = [],
    withoutHours: Person[] = [],
    idle: Person[] = [];
  for (const m of people) {
    const { id, name, r, own, mv, myTransport, myPass } = m;
    if (m.idle) idle.push({ id, name });
    if (myPass && (myPass.status === "manquant" || myPass.status === "expire")) transportMissing.push({ id, name });
    if (myPass?.status === "a_verifier") transportPending.push({ id, name });
    if (paidTwice(myTransport) || (myPass?.text && myTransport.some((t) => t.kind === "transports_publics")))
      transportTwice.push({ id, name });
    if (own.some((c) => hiredWithin(own, c, first, last) && !c.dpaeStatus)) entriesWithoutDpae.push({ id, name });
    // Fin d'un stage ou d'un mandat : ni solde de tout compte ni attestation France Travail (C02-261).
    const left = mv.exits.filter((d) => own.some((c) => c.endDate === d && isEmployment(c.kind)));
    const date = left.at(-1);
    if (date) exits.push({ id, name, date, earlier: left.slice(0, -1) });
    if (r && r.workedMin > 0 && !r.contract) withoutContract.push({ id, name });
    else if (
      r &&
      r.workedMin > 0 &&
      r.contract &&
      !r.contract.weeklyHours &&
      !["extra", "stage", "dirigeant"].includes(r.contract.kind)
    )
      withoutHours.push({ id, name });
  }
  return {
    idle,
    entriesWithoutDpae,
    exits,
    withoutContract,
    withoutHours,
    transportMissing,
    transportPending,
    transportTwice,
  };
}

/** Une semaine vide s'explique dès qu'une absence (congé, arrêt, repos) y est posée : elle n'est alors plus signalée. */
async function sansAbsence(ctx: AccessContext, people: { id: string; name: string; days: string[] }[], dbx: DB) {
  const vides = people.filter((x) => x.days.length);
  const lundis = vides.flatMap((x) => x.days).sort();
  if (!lundis.length) return [];
  const A = schema.planningAbsences;
  const rows = await dbx
    .select({ id: A.employeeId, date: A.date })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        inArray(
          A.employeeId,
          vides.map((x) => x.id),
        ),
        gte(A.date, lundis[0]!),
        lte(A.date, addDays(lundis.at(-1)!, 6)),
      ),
    );
  const posees = new Set(rows.map((a) => `${a.id}|${mondayOf(a.date)}`));
  return vides.map((x) => ({ name: x.name, days: x.days.filter((d) => !posees.has(`${x.id}|${d}`)) }));
}

export async function closeChecks(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  sensitive: boolean,
  data: MonthData,
  people: readonly EmployeeMonth[],
  dbx: DB,
): Promise<MonthCheck[]> {
  const { first, last, p, staff, moved, ids, contracts } = data;
  const E = schema.employees;
  const seen = oversights(people, first, last);
  const { extrasDays, overtimeYear } = await yearCounters(
    ctx,
    ids,
    // Salariés prêtés compris : ils s'affichaient « Salarié » dans les alertes de l'année.
    [
      ...p.rows.map((r) => ({ id: r.employee.id, firstName: r.employee.name, lastName: null, birthName: null })),
      ...staff,
      ...moved,
    ],
    contracts,
    last,
    dbx,
  );
  // Services passés, écartés de la paie parce que le contrat est terminé : la personne a peut-être continué (C02-181).
  const S = schema.shifts;
  const afterEnd = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, birthName: E.birthName, date: S.date })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, first),
        lte(S.date, last),
        lt(S.date, todayParis()),
        shiftAfterLeaving(),
      ),
    )
    .orderBy(asc(S.date));
  // Ce qui reste au départ se paie avec le solde de tout compte. Un accès sans la fiche des salariés ne le lit pas.
  const exitLeft = hasPermission(ctx, "team.view") ? await balancesOnExit(ctx, seen.exits, dbx) : null;
  // Le motif d'une absence familiale reste réservé à la direction et aux RH.
  const leaveOverCaps = seesAbsenceReason(ctx)
    ? await longFamilyLeaves(
        ctx,
        p.rows.map((r) => ({ id: r.employee.id, name: r.employee.name })),
        first,
        last,
        dbx,
      )
    : [];
  return monthChecks({
    ...seen,
    leaveOverCaps,
    afterEnd: [...groupBy(afterEnd, (x) => x.id)].map(([id, l]) => ({
      id,
      name: fullName(l[0]!),
      days: [...new Set(l.map((x) => x.date))],
    })),
    extrasDays,
    overtimeYear,
    establishmentId,
    month,
    plannedOnly: p.rows.map((r) => ({
      name: r.employee.name,
      days: r.days.plannedPast,
      first: r.days.firstPlannedPast,
    })),
    pendingClock: p.rows.reduce((t, r) => t + r.pendingClock, 0),
    firstPending: p.rows.flatMap((r) => r.firstPending ?? []).sort()[0],
    incompleteClock: p.rows.map((r) => ({ name: r.employee.name, days: r.incompleteDays })),
    absentClocked: p.rows.map((r) => ({ name: r.employee.name, days: r.absentClocked })),
    pendingAcross: p.rows.map((r) => ({ name: r.employee.name, days: r.pendingAcrossWeeks })),
    emptyWeeks: await sansAbsence(
      ctx,
      p.rows.map((r) => ({ id: r.employee.id, name: r.employee.name, days: r.emptyWeeks })),
      dbx,
    ),
    mixedWeeks: p.rows.map((r) => ({ name: r.employee.name, days: r.mixedWeeks })),
    doubled: p.rows.map((r) => ({ name: r.employee.name, days: r.doubledDays })),
    legalOvers: p.rows.map((r) => ({
      id: r.employee.id,
      name: r.employee.name,
      overs: r.legalOvers,
      across: r.legalAcross,
    })),
    withoutBreak: p.rows.map((r) => ({ name: r.employee.name, days: r.withoutBreak })),
    noShows: p.rows.map((r) => ({ name: r.employee.name, count: r.noShows, first: r.firstNoShow })),
    pendingAdvances: sensitive ? await pendingAdvanceCount(ctx, establishmentId, dbx) : 0,
    unpaidAdvances: sensitive
      ? {
          month,
          people: (await listAdvances(ctx, establishmentId, { filter: "acceptes", month }, dbx)).rows.map((r) => ({
            name: `${r.firstName} ${r.lastName}`.trim(),
          })),
        }
      : undefined,
    sickness: p.rows.map((r) => ({
      name: r.employee.name,
      days: Object.entries(r.absences)
        .filter(([k]) => SICKNESS_KINDS.has(k))
        .reduce((t, [, n]) => t + n, 0),
    })),
    exits: seen.exits.map((x) => {
      const left = exitLeft?.get(x.id);
      return { ...x, left: left && exitLeftText(left) };
    }),
  });
}
