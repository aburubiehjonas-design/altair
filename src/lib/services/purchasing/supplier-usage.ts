import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import type { SupplierUsage } from "@/lib/purchasing/supplier-archive-warning";

/**
 * Ce qui est encore en cours chez un fournisseur, tous restaurants de la société confondus : seule une personne qui les voit
 * tous peut l'archiver (`setSupplierArchived`), donc la lire.
 */
export async function supplierUsage(
  ctx: AccessContext,
  supplierId: string,
  dbx: DB = defaultDb,
): Promise<SupplierUsage> {
  assertPermission(ctx, "purchases.manage");
  await requireAllEstablishments(ctx, dbx);
  const O = schema.purchaseOrders;
  const T = schema.orderTemplates;
  const I = schema.purchaseItems;
  const org = ctx.organizationId;
  const [orders, templates, items] = await allFor(dbx, [
    () =>
      dbx
        .select({ status: O.status, n: count() })
        .from(O)
        .where(
          and(
            eq(O.organizationId, org),
            eq(O.supplierId, supplierId),
            inArray(O.status, ["draft", "sent", "confirmed"]),
          ),
        )
        .groupBy(O.status),
    () =>
      dbx
        .select({ n: count() })
        .from(T)
        .where(
          and(
            eq(T.organizationId, org),
            eq(T.supplierId, supplierId),
            eq(T.active, true),
            sql`cardinality(${T.weekdays}) > 0`,
          ),
        ),
    () =>
      dbx
        .select({ n: count() })
        .from(I)
        .where(
          and(
            eq(I.organizationId, org),
            isNull(I.archivedAt),
            sql`(${I.defaultSupplierId} = ${supplierId} OR EXISTS (SELECT 1 FROM supplier_offers o WHERE o.item_id = ${I.id} AND o.supplier_id = ${supplierId} AND o.archived_at IS NULL AND o.hidden_at IS NULL))`,
            sql`NOT EXISTS (SELECT 1 FROM supplier_offers o JOIN suppliers s ON s.id = o.supplier_id WHERE o.item_id = ${I.id} AND o.supplier_id <> ${supplierId} AND o.archived_at IS NULL AND o.hidden_at IS NULL AND s.archived_at IS NULL)`,
          ),
        ),
  ]);
  const n = (s: string) => orders.find((r) => r.status === s)?.n ?? 0;
  return {
    pending: n("sent") + n("confirmed"),
    drafts: n("draft"),
    recurring: templates[0]?.n ?? 0,
    onlyHere: items[0]?.n ?? 0,
  };
}
