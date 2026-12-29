/**
 * Méthode de valorisation du stock de l'organisation et entrées datées servant au CUMP / FIFO (FINANCIAL_RULES §15).
 */
import { pushTo } from "@/lib/cache/memo";
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { DEFAULT_VALUATION_METHOD, isValuationMethod, type StockLot, type ValuationMethod } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { transferMovementsUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import { beforeUnitChange } from "@/lib/services/purchasing/purchases-commun";
import { parisDate } from "@/lib/team/clock";
import { DomainError } from "@/lib/errors";

export class ValuationError extends DomainError {}

export async function getValuationMethod(ctx: AccessContext, dbx: DB = defaultDb): Promise<ValuationMethod> {
  const [o] = await parAffichage(dbx, ["valorisation", ctx.organizationId], async () =>
    dbx
      .select({ m: schema.organizations.stockValuation })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId)),
  );
  return o && isValuationMethod(o.m) ? o.m : DEFAULT_VALUATION_METHOD;
}

/** Change la méthode. Les inventaires déjà validés gardent la valeur figée à leur validation. */
export async function setValuationMethod(ctx: AccessContext, method: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  await requireAllEstablishments(ctx, dbx);
  if (!isValuationMethod(method)) throw new ValuationError("Méthode de valorisation inconnue.");
  const before = await getValuationMethod(ctx, dbx);
  if (before === method) return;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ stockValuation: method })
      .where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "organization.stock_valuation",
      entityType: "organization",
      entityId: ctx.organizationId,
      before: { method: before },
      after: { method },
    });
  });
}

/**
 * Entrées en stock d'un établissement dans ]since ; asOf] : réceptions de commandes (prix livré)
 * et factures saisies hors commande (une facture issue d'une réception ne compte pas deux fois), entrées par transfert.
 * Les avoirs ne sont pas des entrées.
 * Ne vérifie aucun droit (AC-19, audit Achats du 18/12/2026) : l'appelant contrôle la permission et le périmètre.
 */
export async function stockLotsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  since: string | null,
  asOf: string,
  itemIds: string[] | undefined,
  dbx: DB = defaultDb,
  /** Écarte les entrées notées avant que le produit change d'unité : le stock valorisé est compté dans la nouvelle (CMD-324). */
  currentUnitOnly = false,
) {
  const I = schema.purchaseItems;
  const out = new Map<string, StockLot[]>();
  if (itemIds && !itemIds.length) return out;
  const push = (id: string, lot: StockLot) => pushTo(out, id, lot);
  const inv = await dbx
    .select({
      itemId: schema.purchaseInvoiceLines.itemId,
      quantity: schema.purchaseInvoiceLines.quantity,
      price: schema.purchaseInvoiceLines.unitPriceHt,
      date: schema.purchaseInvoices.invoiceDate,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(I, eq(I.id, schema.purchaseInvoiceLines.itemId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, establishmentId),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
        isNull(schema.purchaseInvoices.purchaseOrderId),
        since ? gt(schema.purchaseInvoices.invoiceDate, since) : undefined,
        lte(schema.purchaseInvoices.invoiceDate, asOf),
        currentUnitOnly
          ? sql`NOT ${beforeUnitChange(I.unitConvertedAt, schema.purchaseInvoices.invoiceDate, schema.purchaseInvoiceLines.createdAt)}`
          : undefined,
        itemIds
          ? inArray(schema.purchaseInvoiceLines.itemId, itemIds)
          : sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
      ),
    )
    // Deux achats du même jour à des prix différents : le dernier saisi est la couche la plus récente (C12-345).
    .orderBy(desc(schema.purchaseInvoiceLines.createdAt), desc(schema.purchaseInvoiceLines.id));
  for (const r of inv) if (r.itemId) push(r.itemId, { date: r.date, quantity: r.quantity, unitPrice: r.price });
  const rec = await dbx
    .select({
      itemId: schema.purchaseOrderLines.itemId,
      quantity: schema.purchaseOrderLines.receivedQuantity,
      // Commandé et reçu à 0 € : prix inconnu, le dernier prix s'applique (C03-289). Reçu à 0 € mais commandé à un prix : offert.
      price: sql<
        string | null
      >`CASE WHEN ${schema.purchaseOrderLines.receivedUnitPriceHt} = 0 AND ${schema.purchaseOrderLines.unitPriceHt} = 0
        THEN NULL ELSE ${schema.purchaseOrderLines.receivedUnitPriceHt} END`,
      date: schema.purchaseOrders.receivedDate,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .innerJoin(I, eq(I.id, schema.purchaseOrderLines.itemId))
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.establishmentId, establishmentId),
        eq(schema.purchaseOrders.status, "received"),
        sql`${schema.purchaseOrderLines.receivedQuantity} > 0`,
        since ? gt(schema.purchaseOrders.receivedDate, since) : undefined,
        lte(schema.purchaseOrders.receivedDate, asOf),
        currentUnitOnly
          ? sql`NOT ${beforeUnitChange(I.unitConvertedAt, schema.purchaseOrders.receivedDate, schema.purchaseOrders.updatedAt)}`
          : undefined,
        itemIds ? inArray(schema.purchaseOrderLines.itemId, itemIds) : undefined,
      ),
    )
    .orderBy(desc(schema.purchaseOrderLines.createdAt), desc(schema.purchaseOrderLines.id));
  for (const r of rec)
    if (r.quantity && r.date) push(r.itemId, { date: r.date, quantity: r.quantity, unitPrice: r.price });
  // Entrées par transfert depuis un autre établissement (FIN-STOCK-008) : couche au coût du transfert. Les sorties n'en créent pas.
  const tr = await transferMovementsUnchecked(ctx, establishmentId, since, asOf, itemIds, dbx);
  const changed = new Map(
    currentUnitOnly && tr.lots.size
      ? (
          await dbx
            .select({ id: I.id, at: I.unitConvertedAt })
            .from(I)
            .where(and(eq(I.organizationId, ctx.organizationId), inArray(I.id, [...tr.lots.keys()])))
        ).flatMap((r) => (r.at ? [[r.id, parisDate(r.at)] as const] : []))
      : [],
  );
  for (const [id, ls] of tr.lots)
    for (const lot of ls) if (!changed.has(id) || lot.date > changed.get(id)!) push(id, lot);
  return out;
}
