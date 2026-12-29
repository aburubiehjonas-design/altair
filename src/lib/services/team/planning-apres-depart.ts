import { and, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { isUuid, PlanningError } from "@/lib/services/team/planning-commun";
import {
  markAbsenceChanged,
  markChanged,
  openAbsencePeriod,
  openPeriod,
} from "@/lib/services/team/planning-shifts-commun";
import { lastDayOf } from "@/lib/services/team/team-depart";

/**
 * Planning d'après le dernier jour d'un salarié, réglé en un geste (appli Planning, tour 186). Il fallait ouvrir chaque semaine et
 * chaque shift. Les shifts redeviennent « à pourvoir », avec leur équipe, leurs heures et leur note : le besoin reste. Ses absences
 * et repos posés après cette date sont retirés. Seulement les jours à venir : un shift passé, pointé ou validé se règle à la main.
 */
export async function clearPlanningAfterExit(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(employeeId)) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  const E = schema.employees,
    S = schema.shifts,
    A = schema.planningAbsences,
    K = schema.clockEvents;
  const [e] = await dbx
    .select({ est: E.establishmentId })
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.est, dbx);
  return dbx.transaction(async (tx) => {
    // Un contrat ajouté au même instant est vu : ses shifts ne partent pas.
    await unSeulGeste(tx, `contrat:${employeeId}`);
    const lastDay = await lastDayOf(tx, ctx.organizationId, employeeId);
    if (!lastDay) throw new PlanningError("Aucune fin de contrat n'est saisie : rien n'a été changé.");
    const today = todayParis();
    const rows = await tx
      .select({ id: S.id, est: S.establishmentId, date: S.date })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.employeeId, employeeId),
          gt(S.date, lastDay),
          gte(S.date, today),
          isNull(S.validatedAt),
          sql`not exists (select 1 from ${K} ck where ck.employee_id = ${employeeId} and ck.day = "shifts"."date"
            and ck.status <> 'annule')`,
        ),
      )
      .for("update");
    // Prêté à un restaurant que ce responsable ne gère pas : ses shifts là-bas restent, et c'est dit.
    const mine = rows.filter((r) => canAccessEstablishment(ctx, r.est));
    for (const est of new Set(mine.map((r) => r.est))) {
      const days = mine.filter((r) => r.est === est).map((r) => r.date);
      await openPeriod(tx as unknown as DB, ctx, est, { from: min(days), to: max(days) });
    }
    if (mine.length)
      await tx
        .update(S)
        .set({ employeeId: null, meals: 0, missedClockAlertAt: null, updatedAt: new Date() })
        .where(
          inArray(
            S.id,
            mine.map((r) => r.id),
          ),
        );
    const late = and(
      eq(A.organizationId, ctx.organizationId),
      eq(A.employeeId, employeeId),
      gt(A.date, lastDay),
      gte(A.date, today),
    );
    const planned = (await tx.select({ date: A.date }).from(A).where(late)).map((a) => a.date);
    if (planned.length) {
      await openAbsencePeriod(tx as unknown as DB, ctx, employeeId, e.est, { from: min(planned), to: max(planned) });
      await tx.delete(A).where(late);
      await markAbsenceChanged(tx, ctx, employeeId, e.est, planned);
    }
    for (const r of mine) await markChanged(tx, ctx, r.est, r.date);
    const absences = new Set(planned).size;
    if (mine.length || absences)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "planning.clear_after_exit",
        entityType: "employee",
        entityId: employeeId,
        establishmentId: e.est,
        before: { lastDay, shifts: mine.map((r) => ({ id: r.id, date: r.date })), absences: planned },
      });
    return { lastDay, shifts: mine.length, absences, elsewhere: rows.length - mine.length };
  });
}

const min = (days: string[]) => days.reduce((a, b) => (b < a ? b : a));
const max = (days: string[]) => days.reduce((a, b) => (b > a ? b : a));
