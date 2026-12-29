import { and, eq, gte, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { addDays } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedElsewhere, tellHosts } from "@/lib/services/team/absence-ailleurs";
import { tellLeaveRemoved, tellPastAbsence } from "@/lib/services/team/alertes-salarie";
import { isUuid, isoDate, PlanningError } from "@/lib/services/team/planning-commun";
import { markAbsenceChanged, openAbsencePeriod } from "@/lib/services/team/planning-shifts-commun";

/* ── Longue absence : retour plus tôt que prévu (audit 360°, C02-279) ── */

/** Un an au plus, comme la pose. */
const MAX_DAYS = 366;

const A = schema.planningAbsences;
const daysBetween = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

/**
 * Suite d'une absence : pour chaque absence d'un salarié à une date, le dernier des jours qui la suivent sans interruption avec
 * le même motif et la même durée. Rien quand elle s'arrête ce jour-là.
 */
export async function absenceSuites(
  ctx: AccessContext,
  employeeId: string,
  date: string,
  dbx: DB = defaultDb,
): Promise<ReadonlyMap<string, { until: string; days: number }>> {
  assertPermission(ctx, "team.manage");
  const out = new Map<string, { until: string; days: number }>();
  if (!isUuid(employeeId)) return out;
  const [e] = await dbx
    .select({ est: schema.employees.establishmentId })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) return out;
  await requireEstablishment(ctx, e.est, dbx);
  const rows = await dbx
    .select({ id: A.id, date: A.date, kind: A.kind, part: A.part })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.employeeId, employeeId),
        gte(A.date, date),
        lte(A.date, addDays(date, MAX_DAYS - 1)),
      ),
    );
  for (const first of rows.filter((r) => r.date === date)) {
    const same = new Set(rows.filter((r) => r.kind === first.kind && r.part === first.part).map((r) => r.date));
    let until = date,
      days = 1;
    while (same.has(addDays(until, 1))) {
      until = addDays(until, 1);
      days++;
    }
    if (days > 1) out.set(first.id, { until, days });
  }
  return out;
}

/**
 * Retire une absence de son jour jusqu'à `until` compris (la date lue à l'écran) : seulement les jours du même motif et de la
 * même durée. Un arrêt de trois mois écourté se retirait jour par jour.
 */
export async function removeAbsenceUntil(ctx: AccessContext, id: string, untilIn: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  const until = isoDate.parse(untilIn);
  const [a] = await dbx
    .select({ a: A, est: schema.employees.establishmentId, e: schema.employees })
    .from(A)
    .innerJoin(schema.employees, eq(schema.employees.id, A.employeeId))
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!a) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.est, dbx);
  const { employeeId, date: from, kind, part } = a.a;
  if (until < from) throw new PlanningError("La fin précède le début.");
  if (until > addDays(from, MAX_DAYS - 1)) throw new PlanningError("Un an au maximum en une fois.");
  await openAbsencePeriod(dbx, ctx, employeeId, a.est, { from, to: until });
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${employeeId}`);
    const elsewhere = await expectedElsewhere(tx, ctx.organizationId, a.e, daysBetween(from, until));
    const gone = await tx
      .delete(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          eq(A.employeeId, employeeId),
          eq(A.kind, kind),
          eq(A.part, part),
          gte(A.date, from),
          lte(A.date, until),
        ),
      )
      .returning({ date: A.date });
    const dates = gone.map((g) => g.date).sort();
    if (!dates.length) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
    await markAbsenceChanged(tx, ctx, employeeId, a.est, dates);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.remove",
      entityType: "employee",
      entityId: employeeId,
      before: { from, until, kind, part, dates },
    });
    await tellLeaveRemoved(tx, ctx, employeeId, dates);
    await tellPastAbsence(tx, ctx, employeeId, dates);
    await tellHosts(tx, ctx, a.e, dates, elsewhere);
    return { removed: dates.length };
  });
}
