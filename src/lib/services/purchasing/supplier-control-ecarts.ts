/** Écarts fournisseurs à signaler et écarts déjà vus. */
import { and, eq, inArray, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, addDays, overchargedHt, gapsLeftByInvoice } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { parisDate } from "@/lib/team/clock";
import {
  type Order,
  loadOrder,
  SupplierControlError,
  settleGapAlerts,
  today,
  prefetchExpected,
} from "@/lib/services/purchasing/supplier-control-commun";
import { orderInvoiceUnchecked, invoicesOfPeriodUnchecked } from "@/lib/services/purchasing/supplier-control-factures";
import {
  prefetchLatestScans,
  deliveryNoteControlUnchecked,
  gapSummary,
} from "@/lib/services/purchasing/supplier-control";

/** Fenêtre des alertes « écart fournisseur » (jours). */
export const SUPPLIER_ALERT_DAYS = 30;

/* ───────── Écarts traités, alertes ───────── */

type AckColumns = Pick<Order, "supplierGapsAckAt" | "supplierGapsAckInvoice">;
const invoiceKey = (i: { id: string; number: string | null }) => i.number?.trim() || i.id;

/** Écart du bon de livraison traité : seulement si le bon a été lu avant. */
export const noteGapsAcknowledged = (o: AckColumns, scan: { createdAt: Date } | null) =>
  !!o.supplierGapsAckAt && !!scan && scan.createdAt <= o.supplierGapsAckAt;

/** Écart de la facture traité : seulement si cette facture était déjà comparée à ce moment-là (C03-203). */
export const invoiceGapsAcknowledged = (o: AckColumns, invoice: { id: string; number: string | null } | null) =>
  !!o.supplierGapsAckAt &&
  (o.supplierGapsAckInvoice === "toutes" || (!!invoice && o.supplierGapsAckInvoice === invoiceKey(invoice)));

/** Marque les écarts de la commande comme vus et traités (avoir demandé, accord du fournisseur…). */
export async function acknowledgeSupplierGaps(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o) throw new SupplierControlError("Bon de commande introuvable.", { code: "introuvable" });
  const seen = o.status === "received" ? await orderInvoiceUnchecked(ctx, o, dbx) : null;
  const ackInvoice = seen?.match && seen.invoice ? invoiceKey(seen.invoice) : null;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.purchaseOrders)
      .set({ supplierGapsAckAt: new Date(), supplierGapsAckBy: ctx.userId, supplierGapsAckInvoice: ackInvoice })
      .where(and(eq(schema.purchaseOrders.id, o.id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.supplier_gaps_ack",
      entityType: "purchase_order",
      entityId: o.id,
      before: { ackAt: o.supplierGapsAckAt },
      after: { invoice: ackInvoice },
    });
    await settleGapAlerts(ctx, o.id, tx);
  });
}

export interface SupplierGap {
  orderId: string;
  orderNumber: string | null;
  establishmentId: string;
  establishmentName: string;
  supplierName: string;
  source: "bon_de_livraison" | "pennylane";
  date: string;
  summary: string;
  gapCount: number;
  impactHt: Money;
  /**
   * Montant facturé en trop, ligne à ligne : un manque de 15 € n'efface pas un surcoût de 9 € (C03-172). Le bon de livraison
   * vaut 0 dès que la facture est comparée : c'est elle qui fait foi, le même surcoût ne compte pas deux fois (C03-173).
   * Seules les lignes que la facture laisse « à vérifier » gardent leur surcoût (CMD-359).
   */
  overchargedHt: Money;
}

/**
 * Commandes des `days` derniers jours avec un écart non traité : bon de livraison lu (dernier scan postérieur au dernier
 * « vu et traité ») ou facture Pennylane rapprochée (tant que cette facture n'a pas été marquée traitée). Centre d'alertes.
 */
export async function supplierGaps(
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string = today(),
  dbx: DB = defaultDb,
  days = SUPPLIER_ALERT_DAYS,
): Promise<SupplierGap[]> {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const O = schema.purchaseOrders;
  const since = addDays(asOf, -days);
  const orders = await dbx
    .select({ order: O, supplierName: schema.suppliers.name, establishmentName: schema.establishments.name })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, scope),
        inArray(O.status, ["sent", "confirmed", "received"]),
        sql`coalesce(${O.receivedDate}, ${O.expectedDate}) >= ${since}`,
        sql`(EXISTS (SELECT 1 FROM delivery_note_scans s WHERE s.order_id = ${O.id} AND s.status = 'lu') OR EXISTS (SELECT 1 FROM pennylane_records p WHERE p.establishment_id = ${O.establishmentId} AND p.kind = 'supplier_invoice' AND (p.lines IS NOT NULL OR p.file_lines IS NOT NULL)))`,
      ),
    );
  // Audit performance PERF-07 (v0.642) : bons de livraison, lignes attendues et factures lus une fois pour toutes les
  // commandes (8 requêtes par commande auparavant : 771 requêtes pour le comparatif d'un restaurant).
  const toCheck = orders.map((r) => r.order);
  const [scans, invoices] = await Promise.all([
    prefetchLatestScans(
      ctx,
      toCheck.map((o) => o.id),
      dbx,
    ),
    // Toutes les commandes, même déjà traitées : une facture qui leur appartient ne passe pas à une autre livraison.
    invoicesOfPeriodUnchecked(ctx, toCheck, dbx),
  ]);
  const expected = await prefetchExpected(
    ctx,
    toCheck.filter((o) => scans.get(o.id)?.status === "lu"),
    dbx,
  );
  const out: SupplierGap[] = [];
  for (const r of orders) {
    const o = r.order;
    const base = {
      orderId: o.id,
      orderNumber: o.number,
      establishmentId: o.establishmentId,
      establishmentName: r.establishmentName,
      supplierName: r.supplierName,
    };
    const bl = await deliveryNoteControlUnchecked(ctx, o, dbx, { scans, expected });
    const billed = o.status === "received" ? invoices.get(o.id)!.match : null;
    if (bl.match && bl.match.status === "ecart" && !noteGapsAcknowledged(o, bl.scan))
      out.push({
        ...base,
        source: "bon_de_livraison",
        date: parisDate(bl.scan!.createdAt),
        summary: gapSummary(bl.match),
        gapCount: bl.match.gapCount,
        impactHt: bl.match.impactHt,
        overchargedHt:
          billed && billed.status !== "a_verifier" ? Money.zero() : overchargedHt(gapsLeftByInvoice(bl.match, billed)),
      });
    if (o.status === "received") {
      const pl = invoices.get(o.id)!;
      if (pl.match && pl.match.status === "ecart" && !invoiceGapsAcknowledged(o, pl.invoice))
        out.push({
          ...base,
          source: "pennylane",
          date: pl.invoice!.date ?? asOf,
          summary: `Facture ${pl.invoice!.number ?? ""} : ${gapSummary(pl.match)}`.replace(/\s+/g, " "),
          gapCount: pl.match.gapCount,
          impactHt: pl.match.impactHt,
          overchargedHt: overchargedHt(pl.match),
        });
    }
  }
  return out;
}
