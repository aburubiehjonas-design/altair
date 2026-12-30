import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { isUuid, PlanningError } from "@/lib/services/team/planning-commun";
import { markChanged, openPeriod } from "@/lib/services/team/planning-shifts-commun";

const S = schema.shifts;

/** Shift à venir d'une personne absente toute la journée, ni pointé ni validé. */
const absentShift = (ctx: AccessContext, establishmentId: string, from: string, employeeId?: string) =>
  and(
    eq(S.organizationId, ctx.organizationId),
    eq(S.establishmentId, establishmentId),
    employeeId ? eq(S.employeeId, employeeId) : undefined,
    gte(S.date, from),
    lte(S.date, addDays(from, 400)),
    isNull(S.validatedAt),
    sql`exists (select 1 from planning_absences pa where pa.employee_id = "shifts"."employee_id" and pa.date = "shifts"."date"
      group by pa.date having bool_or(pa.part = 'journee') or count(distinct pa.part) > 1)`,
    sql`not exists (select 1 from clock_events ck where ck.employee_id = "shifts"."employee_id"
      and ck.day = "shifts"."date" and ck.status <> 'annule')`,
  );

const depuis = (from: string) => {
  const today = todayParis();
  return from > today ? from : today;
};

export type AbsentShifts = { employeeId: string; count: number; first: string; last: string };

/**
 * Shifts restés au nom d'une personne absente, sur toutes les semaines à venir (appli Planning, tour 239) : après un arrêt ou un
 * congé long, chaque semaine ne montrait que les siens.
 */
export async function shiftsOfAbsentees(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  dbx: DB = defaultDb,
): Promise<AbsentShifts[]> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const first = sql<string>`min(${S.date})::text`;
  const rows = await dbx
    .select({
      employeeId: S.employeeId,
      count: sql<number>`count(*)::int`,
      first,
      last: sql<string>`max(${S.date})::text`,
    })
    .from(S)
    .where(absentShift(ctx, establishmentId, depuis(from)))
    .groupBy(S.employeeId)
    .orderBy(asc(first));
  return rows.flatMap((r) => (r.employeeId ? [{ ...r, employeeId: r.employeeId }] : []));
}

/** Rend ces shifts « à pourvoir », avec leur équipe, leurs heures et leur note : le besoin reste, l'absence aussi. */
export async function freeAbsentShifts(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; from: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(input.employeeId)) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, input.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select({ id: S.id, date: S.date })
      .from(S)
      .where(absentShift(ctx, input.establishmentId, depuis(input.from), input.employeeId))
      .orderBy(asc(S.date))
      .for("update");
    if (!rows.length) return { shifts: 0 };
    await openPeriod(tx as unknown as DB, ctx, input.establishmentId, {
      from: rows[0]!.date,
      to: rows.at(-1)!.date,
    });
    const ids = rows.map((r) => r.id);
    await tx
      .update(S)
      .set({ employeeId: null, meals: 0, missedClockAlertAt: null, updatedAt: new Date() })
      .where(inArray(S.id, ids));
    for (const date of new Set(rows.map((r) => r.date))) await markChanged(tx, ctx, input.establishmentId, date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.free_absent",
      entityType: "employee",
      entityId: input.employeeId,
      establishmentId: input.establishmentId,
      before: { shifts: rows.map((r) => ({ id: r.id, date: r.date })) },
    });
    return { shifts: rows.length };
  });
}
