import {
  closedLineUnit,
  unitsBeforeChangeUnchecked,
  type UnitChange,
} from "@/lib/services/purchasing/purchases-commun";
import { and, eq, inArray, ne, sql, asc, isNull, desc } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, type ReceptionLineControl, Money, convertQuantity, receptionLineControl } from "@/lib/finance";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { type Order, loadOrder } from "@/lib/services/purchasing/orders-commun";

/* ───────────── Contrôle de réception (FIN-PURCH-007) ───────────── */

/** Fenêtre des alertes « Écart de réception » : commandes reçues depuis au plus ce nombre de jours. */
export const RECEPTION_ALERT_DAYS = 30;

export interface ReceptionControlLine {
  lineId: string;
  itemId: string;
  label: string;
  unit: string;
  ordered: D;
  received: D;
  /** Arrivé ensuite avec un reliquat et couvert par la facture de cette commande (0 sinon). */
  receivedLater: D;
  orderedUnitPrice: D;
  receivedUnitPrice: D | null;
  /** Σ des lignes des factures non annulées liées à la commande (même produit), en unité de stock ; null = Donnée manquante. */
  invoiced: D | null;
  invoicedReason: string | null;
  invoicedUnitPrice: D | null;
  control: ReceptionLineControl;
}

/**
 * Reliquats d'une commande (audit 360° Achats, tour 13) : un reliquat non annulé porte le manquant, qui ne se réclame donc pas
 * sur la commande d'origine ; ce qui est arrivé ensuite, sans facture à part, est couvert par la facture d'origine.
 */
async function backorderCover(ctx: AccessContext, orderId: string, past: ReadonlyMap<string, UnitChange>, dbx: DB) {
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines;
  /** Par produit, dans son unité actuelle. */
  const arrived = new Map<string, D>();
  const seen: string[] = [];
  for (let from = [orderId]; from.length;) {
    const next = await dbx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.backorderOfId, from), ne(O.status, "cancelled")));
    from = next.map((x) => x.id).filter((id) => !seen.includes(id));
    seen.push(...from);
  }
  if (seen.length) {
    const rows = await dbx
      .select({
        itemId: L.itemId,
        quantity: L.receivedQuantity,
        packSize: L.packSize,
        createdAt: L.createdAt,
        updatedAt: O.updatedAt,
      })
      .from(L)
      .innerJoin(O, eq(O.id, L.orderId))
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          inArray(O.id, seen),
          eq(O.status, "received"),
          sql`NOT EXISTS (SELECT 1 FROM purchase_invoices pi WHERE pi.purchase_order_id = ${O.id} AND pi.cancelled_at IS NULL AND pi.kind = 'invoice')`,
        ),
      );
    for (const x of rows) {
      const change = past.get(x.itemId);
      // Reliquat reçu en fûts avant le passage au litre : compté dans l'unité actuelle, comme les autres (CMD-334).
      const kegs = !!change && closedLineUnit(x, x, "", change) === change.unit;
      const q = new D(x.quantity ?? "0").times(kegs ? change.factor : 1);
      arrived.set(x.itemId, (arrived.get(x.itemId) ?? new D(0)).plus(q));
    }
  }
  return { exists: seen.length > 0, arrived };
}

/** Contrôle commandé / reçu / facturé d'une commande reçue. Ne vérifie aucun droit : l'appelant a chargé la commande dans son périmètre. */
export async function receptionControlUnchecked(ctx: AccessContext, o: Order, dbx: DB = defaultDb) {
  const control = (await purchaseControlForUnchecked(ctx, [o.establishmentId], dbx)).get(o.establishmentId)!;
  const lines = await dbx
    .select({ line: schema.purchaseOrderLines, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(
      and(
        eq(schema.purchaseOrderLines.orderId, o.id),
        eq(schema.purchaseOrderLines.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.purchaseOrderLines.position));
  // Reçue avant que le produit passe au litre : une facture en « fûts » ne se comparait plus à la livraison (CMD-329).
  const past = await unitsBeforeChangeUnchecked(
    ctx.organizationId,
    lines.map((l) => l.line.itemId),
    dbx,
  );
  const invLines = await dbx
    .select({
      itemId: schema.purchaseInvoiceLines.itemId,
      quantity: schema.purchaseInvoiceLines.quantity,
      unit: schema.purchaseInvoiceLines.unit,
      lineHt: schema.purchaseInvoiceLines.lineHt,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.purchaseOrderId, o.id),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
      ),
    );
  const hasInvoice = invLines.length > 0;
  const later = await backorderCover(ctx, o.id, past, dbx);
  const out: ReceptionControlLine[] = lines.map(({ line: l, name, unit: current }) => {
    const unit = closedLineUnit(o, l, current, past.get(l.itemId));
    let invoiced: D | null = null,
      reason: string | null = hasInvoice ? null : "aucune facture liée à la commande",
      amount = Money.zero();
    if (hasInvoice) {
      invoiced = new D(0);
      for (const il of invLines.filter((x) => x.itemId === l.itemId)) {
        try {
          const change = unit === current ? undefined : past.get(l.itemId);
          // Facture saisie en litres après le changement, livraison en fûts.
          invoiced = invoiced!.plus(
            change && il.unit === current
              ? new D(il.quantity).div(change.factor)
              : convertQuantity(il.quantity, il.unit, unit),
          );
          amount = amount.add(Money.of(il.lineHt));
        } catch {
          invoiced = null;
          reason = `unité incompatible : ${il.unit} ↔ ${unit}`;
          break;
        }
      }
    }
    const ordered = new D(l.quantity),
      received = new D(l.receivedQuantity ?? "0");
    // Seule la part facturée au-delà de la première livraison compte : une facture des 8 kg livrés d'abord reste juste.
    const arrived = (later.arrived.get(l.itemId) ?? new D(0)).div(unit === current ? 1 : past.get(l.itemId)!.factor);
    const receivedLater = invoiced ? D.min(arrived, D.max(0, invoiced.minus(received))) : new D(0);
    return {
      lineId: l.id,
      itemId: l.itemId,
      label: name,
      unit,
      ordered,
      received,
      receivedLater,
      orderedUnitPrice: new D(l.unitPriceHt),
      receivedUnitPrice: l.receivedUnitPriceHt ? new D(l.receivedUnitPriceHt) : null,
      invoiced,
      invoicedReason: reason,
      invoicedUnitPrice:
        invoiced && invoiced.gt(0) ? amount.amount.div(invoiced).toDecimalPlaces(6, D.ROUND_HALF_UP) : null,
      control: receptionLineControl({
        ordered,
        received,
        receivedLater,
        invoiced,
        tolerancePct: control.receptionTolerancePct,
      }),
    };
  });
  const status = out.some((l) => l.control.status === "ecart")
    ? "ecart"
    : out.some((l) => l.control.status === "donnee_manquante")
      ? "donnee_manquante"
      : "ok";
  return {
    lines: out,
    hasInvoice,
    /** Le manquant est attendu ou arrivé avec un reliquat : il ne se réclame pas. */
    hasBackorder: later.exists,
    tolerancePct: control.receptionTolerancePct,
    toleranceOrigin: control.origin.receptionTolerancePct,
    status: status as "ok" | "ecart" | "donnee_manquante",
  };
}

/** Contrôle de réception d'une commande reçue (null si la commande n'est pas reçue). */
export async function receptionControl(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o || o.status !== "received") return null;
  return { order: o, ...(await receptionControlUnchecked(ctx, o, dbx)) };
}

/** Commandes reçues depuis `since` avec au moins une ligne hors tolérance et aucune demande d'avoir ouverte, envoyée ou acceptée. */
export async function receptionGaps(
  ctx: AccessContext,
  establishmentIds: string[],
  since: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const orders = await dbx
    .select({
      order: schema.purchaseOrders,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
    })
    .from(schema.purchaseOrders)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseOrders.establishmentId))
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        inArray(schema.purchaseOrders.establishmentId, scope),
        eq(schema.purchaseOrders.status, "received"),
        sql`${schema.purchaseOrders.receivedDate} >= ${since}`,
        sql`NOT EXISTS (SELECT 1 FROM credit_requests cr WHERE cr.purchase_order_id = ${schema.purchaseOrders.id} AND cr.status IN ('open', 'sent', 'partial', 'accepted'))`,
      ),
    )
    .orderBy(desc(schema.purchaseOrders.receivedDate));
  const out = [];
  for (const r of orders) {
    const c = await receptionControlUnchecked(ctx, r.order, dbx);
    // Manquant suivi par un reliquat : rien à réclamer, donc pas d'alerte (sauf quantité facturée en trop).
    const gaps = c.lines.filter(
      (l) => l.control.status === "ecart" && (!c.hasBackorder || l.control.invoicedOutside || l.received.gt(l.ordered)),
    );
    if (gaps.length) out.push({ ...r, tolerancePct: c.tolerancePct, lines: gaps });
  }
  return out;
}
