import { and, count, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { D } from "@/lib/finance";
import { stillComingFrom } from "@/lib/purchasing/order-day";
import { itemOrdersText, type SupplierUsage } from "@/lib/purchasing/supplier-archive-warning";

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

/**
 * Commandes en cours qui contiennent un produit, dites en une phrase ; `null` si aucune (C03-308). Tous restaurants confondus,
 * comme pour un fournisseur : seule une personne qui les voit tous peut archiver un produit.
 */
export async function itemOpenOrdersText(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireAllEstablishments(ctx, dbx);
  const O = schema.purchaseOrders;
  const L = schema.purchaseOrderLines;
  const rows = await dbx
    .select({ draft: sql<boolean>`${O.status} = 'draft'`, n: sql<number>`count(distinct ${O.id})::int` })
    .from(L)
    .innerJoin(O, eq(O.id, L.orderId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(L.itemId, itemId),
        inArray(O.status, ["draft", "sent", "confirmed"]),
      ),
    )
    .groupBy(sql`1`);
  return itemOrdersText({
    pending: rows.find((r) => !r.draft)?.n ?? 0,
    drafts: rows.find((r) => r.draft)?.n ?? 0,
  });
}

/** Quantités commandées, pas encore reçues, par produit : la même règle pour Commander, Stock, la fiche produit et les alertes. */
export async function incomingQuantities(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  opts: { itemId?: string; exceptOrderId?: string } = {},
  dbx: DB = defaultDb,
): Promise<Map<string, D>> {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const O = schema.purchaseOrders;
  const L = schema.purchaseOrderLines;
  const rows = await dbx
    .select({ itemId: L.itemId, quantity: sql<string>`sum(${L.quantity})` })
    .from(L)
    .innerJoin(O, eq(O.id, L.orderId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(O.establishmentId, establishmentId),
        inArray(O.status, ["sent", "confirmed"]),
        gte(O.expectedDate, stillComingFrom(today)),
        opts.itemId ? eq(L.itemId, opts.itemId) : undefined,
        opts.exceptOrderId ? ne(O.id, opts.exceptOrderId) : undefined,
      ),
    )
    .groupBy(L.itemId);
  return new Map(rows.map((r) => [r.itemId, new D(r.quantity)]));
}
