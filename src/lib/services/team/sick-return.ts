/**
 * Retour d'arrêt : le responsable note qu'il a donné au salarié ses jours de congés et leur date limite (C. trav. art.
 * L3141-19-3). Avant, la tâche restait un mois sur l'accueil même une fois faite (audit 360°, chantier 08, tour 38).
 * Gardé dans le journal d'audit, qui ne s'efface pas : c'est aussi la preuve du jour où l'information a été donnée.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { SickReturn } from "@/lib/team/leave";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { LeaveError, leaveDetail } from "./leave";

// Noms neutres : le journal est lu par des personnes qui ne voient pas les motifs d'absence.
const TOLD = "leave.balance.told",
  UNTOLD = "leave.balance.untold";

/** Jour où l'information a été donnée, par salarié, pour le retour noté en dernier. */
export async function sickReturnsTold(
  ctx: AccessContext,
  employeeIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, { returnOn: string; on: string }>> {
  const out = new Map<string, { returnOn: string; on: string }>();
  // Un retour d'arrêt dit qu'il y a eu un arrêt : même droit que le motif d'une absence.
  if (!employeeIds.length || !seesAbsenceReason(ctx)) return out;
  const A = schema.auditLog;
  const rows = await dbx
    .selectDistinctOn([A.entityId], { id: A.entityId, action: A.action, after: A.after, at: A.createdAt })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.entityType, "employee"),
        inArray(A.entityId, [...employeeIds]),
        inArray(A.action, [TOLD, UNTOLD]),
      ),
    )
    .orderBy(A.entityId, desc(A.createdAt));
  for (const r of rows)
    if (r.id && r.action === TOLD)
      out.set(r.id, { returnOn: String((r.after as SickReturn | null)?.returnOn ?? ""), on: todayParis(r.at) });
  return out;
}

/** Note l'information donnée, ou annule une note faite par erreur (`told` faux). */
export async function noteSickReturn(ctx: AccessContext, employeeId: string, told: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const { row } = await leaveDetail(ctx, employeeId, {}, dbx);
  if (!row.sickReturn)
    throw new LeaveError("Il n'y a plus de retour d'arrêt à noter pour ce salarié.", { code: "introuvable" });
  const { returnOn } = row.sickReturn;
  await dbx.transaction((tx) =>
    writeAudit(tx, {
      organizationId: ctx.organizationId,
      establishmentId: row.employee.establishmentId,
      userId: ctx.userId,
      action: told ? TOLD : UNTOLD,
      entityType: "employee",
      entityId: employeeId,
      after: { returnOn },
    }),
  );
}
