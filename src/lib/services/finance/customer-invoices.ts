/**
 * Factures client lues dans Pennylane (lot 4 « Pennylane dans ALTAIR », 17/12/2026), les plus récentes d'abord. Les factures
 * pas encore payées sont toujours toutes là, même anciennes : le total « À encaisser » de la page s'appuie dessus.
 */
import { and, desc, eq, inArray, or } from "drizzle-orm";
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
  const mine = and(
    eq(R.organizationId, ctx.organizationId),
    inArray(R.establishmentId, ids),
    eq(R.kind, "customer_invoice"),
  );
  const recent = dbx.select({ id: R.id }).from(R).where(mine).orderBy(desc(R.date), desc(R.externalId)).limit(limit);
  return dbx
    .select()
    .from(R)
    .where(and(mine, or(inArray(R.paymentStatus, ["unpaid", "partial"]), inArray(R.id, recent))))
    .orderBy(desc(R.date), desc(R.externalId));
}
