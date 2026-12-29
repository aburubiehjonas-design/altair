import { rangerParNom } from "@/lib/format/ordre";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, asc, inArray, isNull, gte, lte, ne } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import {
  buildSessions,
  type ClockKind,
  compareWithPlan,
  stillWorking,
  forgotOut,
  dueMinutes,
  plannedMinutes,
  workedMinutes,
  stateAfter,
  MISSING_OUT,
  planGaps,
} from "@/lib/team/clock";
import { requireEstablishment } from "@/lib/services/core/scope";
import { fullName, isoDate } from "@/lib/services/team/clock-commun";

/* ───────────── Responsable : présences, corrections ───────────── */

/** Journée de pointage : chaque salarié prévu ou pointé, ses périodes, ses heures et les écarts. */
/**
 * Lignes du jour (pointages, shifts prévus, écarts) d'un établissement. Ne vérifie aucun droit : l'appelant a vérifié
 * clock.view et l'établissement (dayBoard, déclencheurs « pointage » des automatisations).
 */
export async function clockDayRowsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  d: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  const all = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        eq(schema.clockEvents.day, d),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        eq(schema.shifts.date, d),
        expectedShift(),
      ),
    )
    .orderBy(asc(schema.shifts.startTime));
  const ids = [
    ...new Set([...all.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))]),
  ];
  const people = ids.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
    : [];
  return people
    .map((p) => {
      const events = all.filter((e) => e.employeeId === p.id);
      const valid = events.filter((e) => e.status !== "annule");
      const counted = valid.filter((e) => e.status === "ok");
      const { sessions, issues } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
      const mineShifts = shifts.filter((s) => s.employeeId === p.id);
      const gaps = compareWithPlan(mineShifts, sessions, now, d);
      const pending = valid.filter((e) => e.status === "a_valider").length;
      const running = stillWorking(sessions, mineShifts, d, now);
      return {
        employee: { id: p.id, name: fullName(p), team: p.team },
        home: p.establishmentId,
        shifts: mineShifts.map((s) => ({
          id: s.id,
          startTime: s.startTime,
          endTime: s.endTime,
          breakMinutes: s.breakMinutes,
          validated: !!s.validatedAt,
          meals: s.meals,
          minutes: plannedMinutes(s),
        })),
        events,
        sessions,
        worked: workedMinutes(sessions),
        planned: mineShifts.reduce((t, s) => t + plannedMinutes(s), 0),
        /** Prévu jusqu'ici : ce à quoi se compare le temps pointé en cours de journée. */
        due: dueMinutes(mineShifts, d, now),
        // Pointé sans réseau : la personne est là, même si le responsable n'a pas encore accepté son pointage.
        state: stateAfter((valid[valid.length - 1]?.kind ?? null) as ClockKind | null),
        /** Jour passé, départ jamais pointé : plus personne n'est « présent » (tour 28). */
        forgotOut: forgotOut(
          valid.map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
          mineShifts,
          d,
          now,
        ),
        /** Service en cours : le départ n'est pas encore attendu, il n'est donc pas « à regarder ». */
        running,
        issues: [
          ...issues.filter((i) => !running || i !== MISSING_OUT),
          ...(pending && !sessions.length ? [] : gaps),
          ...(pending ? [`${pluriel(pending, "pointage")} hors ligne à valider`] : []),
        ],
        /** Ce qui empêche un report automatique : pointages incohérents ou en attente (pas les simples écarts). */
        blocking: [...issues, ...(pending ? [`${pluriel(pending, "pointage")} hors ligne à valider`] : [])],
        pending,
        planGaps: planGaps(mineShifts, sessions, now, d),
      };
    })
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
}

export async function dayBoard(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  const rows = await clockDayRowsUnchecked(ctx, establishmentId, d, now, dbx);
  const staff = await dbx
    .select({
      id: schema.employees.id,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      birthName: schema.employees.birthName,
    })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.employees.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.firstName,
        (x) => x.lastName,
      ),
    );
  const eventIds = rows.flatMap((r) => r.events.map((e) => e.id));
  const photos =
    eventIds.length && hasPermission(ctx, "clock.manage")
      ? (
          await dbx
            .select({ id: schema.clockEventPhotos.eventId })
            .from(schema.clockEventPhotos)
            .where(
              and(
                eq(schema.clockEventPhotos.organizationId, ctx.organizationId),
                inArray(schema.clockEventPhotos.eventId, eventIds),
              ),
            )
        ).map((x) => x.id)
      : [];
  return {
    day: d,
    rows,
    photos,
    present: rows.filter((r) => r.state === "present" && !r.forgotOut).length,
    onBreak: rows.filter((r) => r.state === "pause" && !r.forgotOut).length,
    clocked: rows.filter((r) => r.state !== "absent").length,
    forgotOut: rows.filter((r) => r.forgotOut).length,
    withIssues: rows.filter((r) => r.issues.length).length,
    // Salariés prêtés compris : un oubli de pointage se corrige là où ils ont travaillé.
    employees: [
      ...staff.map((s) => ({ id: s.id, name: fullName(s) })),
      ...rows
        // Parti depuis (AP-111) : son départ oublié se corrige encore, même un jour sans shift.
        .filter((r) => (r.shifts.length || r.home === establishmentId) && !staff.some((s) => s.id === r.employee.id))
        .map((r) => ({ id: r.employee.id, name: r.employee.name })),
    ],
  };
}

/** Semaine : minutes pointées et prévues par salarié et par jour (journées de service). */
export async function weekBoard(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const start = isoDate.parse(monday);
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = new Date(`${start}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() + i);
    return t.toISOString().slice(0, 10);
  });
  const ev = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        gte(schema.clockEvents.day, days[0]!),
        lte(schema.clockEvents.day, days[6]!),
        ne(schema.clockEvents.status, "annule"),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        expectedShift(),
        gte(schema.shifts.date, days[0]!),
        lte(schema.shifts.date, days[6]!),
      ),
    );
  const ids = [
    ...new Set([...ev.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))]),
  ];
  const people = ids.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
    : [];
  const rows = people
    .map((p) => {
      const cells = days.map((day) => {
        const valid = ev.filter((e) => e.employeeId === p.id && e.day === day);
        const counted = valid.filter((e) => e.status === "ok");
        const { sessions } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
        const mine = shifts.filter((s) => s.employeeId === p.id && s.date === day);
        const planned = mine.reduce((t, s) => t + plannedMinutes(s), 0);
        return {
          day,
          worked: workedMinutes(sessions),
          planned,
          due: dueMinutes(mine, day, now),
          running: stillWorking(sessions, mine, day, now),
          /** Pointages hors ligne pas encore acceptés : hors du compte, et la journée n'est ni vide ni sans départ (AP-110). */
          pending: valid.length - counted.length,
        };
      });
      // Le service en cours n'est pas encore compté ; un vrai départ oublié laisse le total inconnu.
      const worked = cells.some((c) => c.worked === null && !c.running)
        ? null
        : cells.reduce((t, c) => t + (c.worked ?? 0), 0);
      return {
        employee: { id: p.id, name: fullName(p), team: p.team },
        cells,
        worked,
        planned: cells.reduce((t, c) => t + c.planned, 0),
      };
    })
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
  return { days, rows };
}
