import { LectureParPortee } from "@/lib/cache/empreinte";
import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { pluriel } from "@/lib/format/pluriel";
import { allFor } from "@/lib/db/concurrency";
import { asc, sql, and, eq, gte, lte, inArray, not, or, ne, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, canReadPayroll, assertPermission } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { isActiveOn, contractChains, dueWeeklyHours } from "@/lib/team/hr";
import {
  mondayOf,
  addDays,
  weekDates,
  workedMinutes,
  realWorkedMinutes,
  hourlyRate,
  grossCost,
  dstWeekendDays,
  type ComplianceAlert,
  checkEmployeeWeek,
  shortNoticeDays,
  publishedForTeam,
} from "@/lib/team/planning";
import { workRegime } from "@/lib/team/heures-legales";
import { requireEstablishment } from "@/lib/services/core/scope";
import { employeeForOthers, contractForOthers } from "@/lib/services/team/team-commun";
import { employeeWorkPermits, currentWorkPermit } from "@/lib/team/work-permits";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { isoDate, weekDue } from "@/lib/services/team/planning-commun";

/**
 * Audit RH v0.631 (P1-2) : date à contrôler pour le titre de travail. null = rien à contrôler (aucun titre saisi, ou titre
 * sans fin comme la carte de résident) ; "" = titre attendu mais pas encore reçu ; sinon la fin de validité.
 */
export function permitCheck(e: Parameters<typeof employeeWorkPermits>[0]): string | null {
  const cur = currentWorkPermit(employeeWorkPermits(e));
  if (!cur) return null;
  if (cur.pending) return "";
  return cur.expiry ?? null;
}

/** Semaine complète d'un établissement : salariés présents, shifts, absences, alertes HCR, compteurs et coût brut estimé. */
export async function getWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  return forViewer(ctx, await fullWeek(ctx, establishmentId, anyDate, dbx));
}

/**
 * Paie d'une personne (chantier 13, C13-008) : coût ÷ heures donnait le taux horaire de chacun à qui voit seulement
 * l'équipe. Sans lecture de la paie, ni taux, ni coût par salarié, ni montants du contrat ; les totaux restent. L'état civil
 * et les titres suivent les mêmes droits que la fiche de la personne (C13-026).
 */
export function forViewer<W extends Awaited<ReturnType<typeof fullWeek>>>(ctx: AccessContext, w: W) {
  const paySeen = canReadPayroll(ctx);
  const rows = w.rows.map((r) => ({
    ...r,
    employee: employeeForOthers(ctx, r.employee),
    contract: contractForOthers(ctx, r.contract),
    contractByDay: Object.fromEntries(
      Object.entries(r.contractByDay).map(([d, c]) => [d, contractForOthers(ctx, c)]),
    ) as typeof r.contractByDay,
  }));
  if (paySeen) return { ...w, rows, paySeen };
  return {
    ...w,
    paySeen,
    rows: rows.map((r) => ({
      ...r,
      rate: null,
      cost: null,
    })),
  };
}

/** Minutes planifiées des 11 semaines avant `monday`, gardées par salarié tant que rien n'y a changé (vitesse, tour 29). */
const WEEKS_BEFORE = new LectureParPortee<readonly number[]>(
  ["shifts", "clock_events", "planning_absences"],
  6000,
  true,
);

async function weeksBefore(ctx: AccessContext, ids: string[], monday: string, dbx: DB) {
  // Minutes par salarié et par semaine, calculées en un seul passage (et non 11 parcours de l'historique par salarié).
  const weeklyMinutes = new Map(ids.map((id) => [id, Array<number>(11).fill(0)]));
  if (!ids.length) return weeklyMinutes;
  // Shifts de même horaire d'une même semaine regroupés par la base (lot 10) : une ligne avec leur nombre au lieu d'une par
  // shift. Les jours de changement d'heure restent seuls : leur durée réelle dépend de la date.
  const H = schema.shifts,
    histFrom = addDays(monday, -77),
    histTo = addDays(monday, -1);
  const dst = dstWeekendDays(histFrom, histTo);
  const histWeek = sql`date_trunc('week', ${H.date})`,
    dstDay = dst.length ? sql`case when ${inArray(H.date, dst)} then ${H.date} end` : sql`null::date`;
  const history = await dbx
    .select({
      employeeId: H.employeeId,
      date: sql<string>`min(${H.date})::text`,
      startTime: H.startTime,
      endTime: H.endTime,
      breakMinutes: H.breakMinutes,
      count: sql<number>`count(*)::int`,
    })
    .from(H)
    .where(
      and(
        eq(H.organizationId, ctx.organizationId),
        inArray(H.employeeId, ids),
        expectedShift(),
        gte(H.date, histFrom),
        lte(H.date, histTo),
      ),
    )
    .groupBy(H.employeeId, histWeek, H.startTime, H.endTime, H.breakMinutes, dstDay);
  const weekStarts = Array.from({ length: 11 }, (_, i) => addDays(monday, -77 + i * 7));
  for (const h of history) {
    const i = weekStarts.findLastIndex((w) => h.date >= w);
    if (h.employeeId && i >= 0) weeklyMinutes.get(h.employeeId)![i]! += workedMinutes(h) * h.count;
  }
  return weeklyMinutes;
}

export async function fullWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const empOrder = [
    asc(schema.employees.team),
    asc(sql`lower(${schema.employees.lastName})`),
    asc(sql`lower(${schema.employees.firstName})`),
  ];
  const [localEmps, shiftRows, edgeShifts, [week], idleRows] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            eq(schema.employees.establishmentId, establishmentId),
          ),
        )
        .orderBy(...empOrder),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            eq(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
        .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        // Veille et lendemain de la semaine : repos de 11 h de chaque côté (C02-026).
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.date, [addDays(monday, -1), addDays(monday, 7)]),
          ),
        ),
    () =>
      dbx
        .select({
          ...sansFichiers(schema.planningWeeks),
          hasPdf: sql<boolean>`${schema.planningWeeks.publishedPdf} is not null`,
        })
        .from(schema.planningWeeks)
        .where(
          and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
        ),
    // Services d'un salarié absent : affichés avec leur alerte, mais pas comptés (C02-048). Veille, lendemain et autres
    // restaurants compris : les alertes de durée et de repos les lisent aussi (C02-057).
    () =>
      dbx
        .select({ id: schema.shifts.id })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            gte(schema.shifts.date, addDays(monday, -1)),
            lte(schema.shifts.date, addDays(monday, 7)),
            not(expectedShift()),
          ),
        ),
  ]);
  const idleShifts = new Set(idleRows.map((x) => x.id));
  const noteRows = await dbx
    .select()
    .from(schema.planningDayNotes)
    .where(
      and(
        eq(schema.planningDayNotes.organizationId, ctx.organizationId),
        eq(schema.planningDayNotes.establishmentId, establishmentId),
        gte(schema.planningDayNotes.date, monday),
        lte(schema.planningDayNotes.date, sunday),
      ),
    );
  // Un salarié muté depuis garde ici ses shifts de cet établissement : on le recharge par ses shifts.
  const localIds = new Set(localEmps.map((e) => e.id));
  const movedIds = [
    ...new Set(shiftRows.flatMap((s) => (s.employeeId && !localIds.has(s.employeeId) ? [s.employeeId] : []))),
  ];
  const emps = movedIds.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            or(eq(schema.employees.establishmentId, establishmentId), inArray(schema.employees.id, movedIds)),
          ),
        )
        .orderBy(...empOrder)
    : localEmps;
  const empIds = emps.map((e) => e.id);
  const [contracts, allAbsences] = empIds.length
    ? await allFor(dbx, [
        () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, empIds)),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                inArray(schema.planningAbsences.employeeId, empIds),
                gte(schema.planningAbsences.date, monday),
                lte(schema.planningAbsences.date, sunday),
              ),
            ),
      ])
    : [[], []];
  const absences = withVisibleKinds(ctx, allAbsences);
  // Présents : sous contrat au moins un jour de la semaine, ou déjà planifiés.
  const all = emps.map((e) => {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const byDay = Object.fromEntries(days.map((d) => [d, own.find((c) => isActiveOn(c, d)) ?? null]));
    const contract = days.map((d) => byDay[d]).find(Boolean) ?? null;
    const empShifts = shiftRows.filter((s) => s.employeeId === e.id);
    const minutes = empShifts.reduce((n, s) => n + (idleShifts.has(s.id) ? 0 : workedMinutes(s)), 0);
    const realMinutes = empShifts.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
    const meals = empShifts.reduce((n, s) => n + (s.validatedAt ? s.meals : 0), 0);
    const rate = hourlyRate(contract);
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
      cost: rate ? grossCost(minutes, rate) : null,
      hiredOn: contract
        ? (contractChains(own).find((ch) => ch.versions.some((v) => v.id === contract.id))?.root.startDate ?? null)
        : null,
    };
  });
  // Masqués du planning (ou sortis) : affichés seulement s'ils ont un shift ou une absence cette semaine.
  const hidden = all
    .filter(
      (r) =>
        !r.shifts.length && !r.absences.length && !r.employee.archivedAt && r.contract && r.employee.planningHidden,
    )
    .map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }));
  const rows = all.filter(
    (r) => r.shifts.length || r.absences.length || (!r.employee.archivedAt && r.contract && !r.employee.planningHidden),
  );
  // Moyenne sur 12 semaines (RH-001) : heures planifiées des 11 semaines précédentes, tous établissements de l'organisation.
  const rowIds = rows.map((r) => r.employee.id);
  const weeklyMinutes = await WEEKS_BEFORE.lire(dbx, ctx.organizationId, monday, rowIds, (ids) =>
    weeksBefore(ctx, ids, monday, dbx),
  );
  const previousWeeks = (id: string) => weeklyMinutes.get(id) ?? Array<number>(11).fill(0);
  // RH-13 (v0.542) : un salarié prêté à un autre restaurant de l'organisation : ses shifts de la semaine là-bas comptent
  // aussi pour les alertes (48 h, 11 h 30 par jour, chevauchement), comme pour la paie.
  const elsewhere = rowIds.length
    ? await dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, rowIds),
            ne(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
    : [];
  const weekShifts = [...edgeShifts, ...shiftRows, ...elsewhere];
  // A-15 (v0.559) : disponibilités déclarées, rappelées quand un shift tombe dessus.
  const AV = schema.employeeAvailabilities;
  const availabilityRows = rowIds.length
    ? await dbx
        .select({
          employeeId: AV.employeeId,
          weekday: AV.weekday,
          status: AV.status,
          fromTime: AV.fromTime,
          toTime: AV.toTime,
          note: AV.note,
        })
        .from(AV)
        .where(
          and(eq(AV.organizationId, ctx.organizationId), inArray(AV.employeeId, rowIds), ne(AV.status, "disponible")),
        )
    : [];
  const alerts: ComplianceAlert[] = [];
  for (const r of rows) {
    alerts.push(
      ...checkEmployeeWeek(r.employee.id, r.employee.team, monday, weekShifts, absences, {
        idle: idleShifts,
        regime: workRegime(r.contract),
        birthDate: r.employee.birthDate,
        previousWeeksMinutes: [...previousWeeks(r.employee.id)],
        partTime: r.contractMinutes !== null && r.contractMinutes < 35 * 60,
        contractMinutes: r.contractMinutes,
        workPermitExpiry: permitCheck(r.employee),
        availability: availabilityRows.filter((a) => a.employeeId === r.employee.id),
      }),
    );
    // RHP-24 (v0.598) : une seule convention avec la pointeuse (journée de service jusqu'à 5 h) ; un shift qui commence
    // avant 5 h appartient à la nuit de la veille.
    for (const s of r.shifts)
      if (s.startTime < "05:00")
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Shift du ${s.date.split("-").reverse().slice(0, 2).join("/")} qui commence à ${s.startTime.slice(0, 5)} : la pointeuse le compte dans la nuit de la veille. Saisissez-le la veille (ex. 23:00 – 03:00)`,
        });
    // RHP-10 (v0.597) : temps partiel, horaire changé après publication moins de 7 jours avant.
    if (r.contractMinutes !== null && r.contractMinutes < 35 * 60)
      for (const s of r.shifts) {
        // Shift émargé : sa dernière modification est la validation des heures réelles, pas un changement d'horaire.
        if (s.validatedAt) continue;
        const left = shortNoticeDays(
          s.date,
          s.updatedAt ?? s.createdAt,
          publishedForTeam(week, s.team) ? week!.publishedAt : null,
        );
        if (left !== null)
          alerts.push({
            employeeId: r.employee.id,
            date: s.date,
            level: "warning",
            message: `Temps partiel : horaire du ${s.date.split("-").reverse().slice(0, 2).join("/")} changé ${left === 0 ? "le jour même" : `${pluriel(left, "jour")} avant`}, délai de prévenance de 7 jours (3 avec son accord écrit)`,
          });
      }
    for (const s of r.shifts)
      if (!r.contractByDay[s.date])
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Aucun contrat en cours le ${s.date.split("-").reverse().slice(0, 2).join("/")}`,
        });
  }
  const unassigned = shiftRows.filter((s) => !s.employeeId);
  // Audit RH v0.631 (P1-3) : salariés des autres établissements de la même société, qu'on peut prêter à celui-ci.
  const E = schema.establishments;
  const [here] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, establishmentId));
  const rowSet = new Set(rows.map((r) => r.employee.id));
  const loanable = here
    ? (
        await dbx
          .select({
            id: schema.employees.id,
            firstName: schema.employees.firstName,
            lastName: schema.employees.lastName,
            team: schema.employees.team,
            establishmentName: E.name,
          })
          .from(schema.employees)
          .innerJoin(E, eq(E.id, schema.employees.establishmentId))
          .where(
            and(
              eq(schema.employees.organizationId, ctx.organizationId),
              eq(E.companyId, here.companyId),
              ne(schema.employees.establishmentId, establishmentId),
              isNull(schema.employees.archivedAt),
            ),
          )
          .orderBy(...empOrder)
      ).filter((x) => !rowSet.has(x.id))
    : [];
  const plannedMinutes = rows.reduce((n, r) => n + r.minutes, 0);
  const costKnown = rows.filter((r) => r.minutes > 0).every((r) => r.cost !== null);
  const cost = rows.reduce((t, r) => (r.cost ? t.plus(r.cost) : t), new D(0));
  const teams = [...new Set([...rows.map((r) => r.employee.team), ...unassigned.map((s) => s.team)])];
  return {
    monday,
    days,
    rows,
    hidden,
    loanable,
    unassigned,
    teams,
    alerts,
    plannedMinutes,
    cost: costKnown ? cost : null,
    costPartial: !costKnown ? cost : null,
    status: week?.publishedAt
      ? week.changedAt
        ? "modifie"
        : "publie"
      : ("brouillon" as "brouillon" | "publie" | "modifie"),
    publishedAt: week?.publishedAt ?? null,
    shiftCount: shiftRows.length,
    /** Services laissés au planning d'un salarié absent toute la journée : affichés, jamais comptés. */
    idleShifts,
    /** null = toutes les équipes (ou rien de publié) ; sinon les équipes publiées. */
    publishedTeams: week?.publishedAt ? (week.publishedTeams ?? null) : null,
    hasPublishedPdf: !!week?.publishedAt && week.hasPdf,
    notes: Object.fromEntries(noteRows.map((n) => [n.date, n.text])) as Record<string, string>,
    budget: {
      salesForecastHt: week?.salesForecastHt ? new D(week.salesForecastHt) : null,
      hoursBudget: week?.hoursBudget ? new D(week.hoursBudget) : null,
    },
  };
}
