/** Même explication que le planning de la semaine, pour les écrans qui ne lisent pas la semaine (mois, import, pointeuse). */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { horsPlanning } from "@/lib/team/hors-planning";

export async function equipeHorsPlanning(
  ctx: AccessContext,
  establishmentId: string,
  fin: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees;
  const fiches = await dbx
    .select({
      id: E.id,
      firstName: E.firstName,
      lastName: E.lastName,
      archivedAt: E.archivedAt,
      planningHidden: E.planningHidden,
    })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)))
    .orderBy(E.lastName, E.firstName);
  const contrats = fiches.length
    ? await dbx
        .select({ employeeId: schema.employeeContracts.employeeId, startDate: schema.employeeContracts.startDate })
        .from(schema.employeeContracts)
        .where(
          inArray(
            schema.employeeContracts.employeeId,
            fiches.map((e) => e.id),
          ),
        )
    : [];
  return horsPlanning(fiches, contrats, fin);
}
