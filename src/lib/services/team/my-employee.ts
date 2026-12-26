/** Fiche salarié du compte connecté. À part des autres services pour que chacun puisse la lire sans dépendance circulaire. */
import { cache } from "react";
import { and, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

const read = async (organizationId: string, userId: string, dbx: DB) => {
  const rows = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, organizationId), eq(schema.employees.userId, userId)))
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt));
  return rows[0] ?? null;
};
/**
 * Mémorisée pour l'affichage en cours : une page de Mon espace la relisait jusqu'à huit fois. Hors rendu React (actions,
 * planificateur, tests), aucun effet : chaque appel lit la base.
 */
const readOnce = cache((organizationId: string, userId: string) => read(organizationId, userId, defaultDb));

/** La fiche active la plus récente d'abord, sinon la dernière fiche archivée ; null si le compte n'est relié à aucune. */
export async function myEmployee(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  return dbx === defaultDb ? readOnce(ctx.organizationId, ctx.userId) : read(ctx.organizationId, ctx.userId, dbx);
}

/** Dates des contrats d'un salarié, pour savoir si un jour demandé tombe après la fin (`contractEndedBefore`). */
export function contractDates(organizationId: string, employeeId: string, dbx: Pick<DB, "select"> = defaultDb) {
  const C = schema.employeeContracts;
  return dbx
    .select({ startDate: C.startDate, endDate: C.endDate, endReason: C.endReason })
    .from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.employeeId, employeeId)));
}
