/** Factures client lues dans Pennylane (lot 4 « Pennylane dans ALTAIR », 17/12/2026), les plus récentes d'abord. */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";

export async function listCustomerInvoices(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
  limit = 100,
) {
  assertPermission(ctx, "finance.view");
  const allowed = new Set(await resolveEstablishmentScope(ctx, "all", dbx));
  const ids = establishmentIds.filter((e) => allowed.has(e));
  if (!ids.length) return [];
  const R = schema.pennylaneRecords;
  return dbx
    .select()
    .from(R)
    .where(
      and(eq(R.organizationId, ctx.organizationId), inArray(R.establishmentId, ids), eq(R.kind, "customer_invoice")),
    )
    .orderBy(desc(R.date), desc(R.externalId))
    .limit(limit);
}
