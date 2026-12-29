/**
 * Note des fournisseurs (v0.162) : calculée seule à partir des commandes, des réceptions, des factures et des demandes
 * d'avoir déjà présentes dans ALTAIR ; aucune saisie. Recalculée dès qu'un achat change (rien n'est enregistré).
 * Droits : purchases.view ; filtrage organization_id ; périmètre d'établissements vérifié.
 */
import { and, eq, gt, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { groupBy } from "@/lib/cache/memo";
import { scoreSupplier, type SupplierScore } from "@/lib/finance/supplier-score";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { requireEstablishment } from "@/lib/services/core/scope";
import { souffleur } from "@/lib/web/souffleur";
import { agreedDeliveryDate } from "@/lib/services/purchasing/orders-commun";

/** Période observée par défaut : 6 mois. */
export const SUPPLIER_RATING_DAYS = 180;

export interface SupplierRating extends SupplierScore {
  supplierId: string;
  name: string;
  period: { from: string; to: string };
}

export async function supplierRatings(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  opts: { days?: number; supplierIds?: string[] } = {},
  dbx: DB = defaultDb,
): Promise<ReadonlyMap<string, SupplierRating>> {
  assertPermission(ctx, "purchases.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return new Map();
  const read = () => ratingsUncached(ctx, establishmentIds, today, opts, dbx);
  if (dbx !== defaultDb) return read();
  const org = ctx.organizationId;
  return KEPT_RATINGS.lire(
    [org, [...establishmentIds].sort().join(), today, opts.days ?? "", opts.supplierIds?.toSorted().join() ?? "*"].join(
      "|",
    ),
    () =>
      empreinteDe(dbx, [
        // Une livraison reportée (`agreedDeliveryDate`, lue dans le journal) change aussi la date de la commande.
        { suivie: "purchase_orders", org, scopes: establishmentIds },
        { suivie: "purchase_order_lines", org },
        { suivie: "purchase_invoices", org },
        { suivie: "purchase_invoice_lines", org },
        { suivie: "suppliers", org },
        ...[schema.purchaseItems, schema.creditRequests, schema.purchaseControlSettings].map((table) => ({
          table,
          where: eq(table.organizationId, org),
        })),
      ]),
    read,
  );
}
/** Notes gardées tant qu'aucun achat n'a changé (C10-132) : six mois de lignes étaient relus à chaque ouverture. */
const KEPT_RATINGS = new LectureGardee<ReadonlyMap<string, SupplierRating>>((v) => v.size);

async function ratingsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  opts: { days?: number; supplierIds?: string[] },
  dbx: DB,
): Promise<Map<string, SupplierRating>> {
  const out = new Map<string, SupplierRating>();
  const from = addDays(today, -(opts.days ?? SUPPLIER_RATING_DAYS));
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    I = schema.purchaseInvoices,
    IL = schema.purchaseInvoiceLines,
    C = schema.creditRequests;
  const supFilter = (col: typeof O.supplierId | typeof I.supplierId | typeof C.supplierId) =>
    opts.supplierIds
      ? inArray(col, opts.supplierIds.length ? opts.supplierIds : ["00000000-0000-0000-0000-000000000000"])
      : undefined;
  const [suppliers, orders, lines, invoiceLines, credits, control] = await Promise.all([
    dbx
      .select({ id: schema.suppliers.id, name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(
        and(
          eq(schema.suppliers.organizationId, ctx.organizationId),
          opts.supplierIds
            ? inArray(
                schema.suppliers.id,
                opts.supplierIds.length ? opts.supplierIds : ["00000000-0000-0000-0000-000000000000"],
              )
            : undefined,
        ),
      ),
    dbx
      .select({
        id: O.id,
        supplierId: O.supplierId,
        // Jour changé après l'envoi (CMD-326) : la ponctualité se juge sur la première date convenue.
        expectedDate: agreedDeliveryDate,
        receivedDate: O.receivedDate,
        status: O.status,
      })
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          inArray(O.establishmentId, establishmentIds),
          inArray(O.status, ["sent", "confirmed", "received"]),
          gte(O.expectedDate, from),
          lte(O.expectedDate, today),
          supFilter(O.supplierId),
        ),
      ),
    dbx
      .select({
        supplierId: O.supplierId,
        establishmentId: O.establishmentId,
        quantity: L.quantity,
        receivedQuantity: L.receivedQuantity,
        unitPriceHt: L.unitPriceHt,
        receivedUnitPriceHt: L.receivedUnitPriceHt,
      })
      .from(L)
      .innerJoin(O, eq(O.id, L.orderId))
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          inArray(O.establishmentId, establishmentIds),
          eq(O.status, "received"),
          gte(O.expectedDate, from),
          lte(O.expectedDate, today),
          supFilter(O.supplierId),
        ),
      ),
    dbx
      .select({
        supplierId: I.supplierId,
        establishmentId: I.establishmentId,
        itemId: IL.itemId,
        date: I.invoiceDate,
        price: IL.unitPriceHt,
      })
      .from(IL)
      .innerJoin(I, eq(I.id, IL.invoiceId))
      .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, IL.itemId))
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          inArray(I.establishmentId, establishmentIds),
          isNull(I.cancelledAt),
          eq(I.kind, "invoice"),
          gt(IL.unitPriceHt, "0"),
          gte(I.invoiceDate, from),
          lte(I.invoiceDate, today),
          supFilter(I.supplierId),
          // Prix au fût d'avant le passage au litre : incomparable, il cachait toutes les hausses suivantes (C03-133).
          sql`NOT (${schema.purchaseItems.unitConvertedAt} IS NOT NULL AND ${IL.createdAt} < ${schema.purchaseItems.unitConvertedAt})`,
        ),
      )
      .orderBy(I.invoiceDate, IL.position),
    dbx
      .select({ supplierId: C.supplierId })
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          inArray(C.establishmentId, establishmentIds),
          ne(C.status, "cancelled"),
          gte(C.createdAt, new Date(`${from}T00:00:00Z`)),
          supFilter(C.supplierId),
        ),
      ),
    purchaseControlForUnchecked(ctx, establishmentIds, dbx),
  ]);
  // Rangées par fournisseur en un passage : avec cinquante fournisseurs, toutes les lignes étaient relues cinquante fois.
  const bySupplier = <T extends { supplierId: string }>(rows: readonly T[]) => {
    const m = groupBy(rows, (r) => r.supplierId);
    return (id: string) => m.get(id) ?? [];
  };
  const ordersOf = bySupplier(orders),
    linesOf = bySupplier(lines),
    invoiceLinesOf = bySupplier(invoiceLines),
    creditsOf = bySupplier(credits);
  // Réglages de l'établissement livré, comme à la réception et au contrôle : ceux de l'organisation comptaient en « non
  // conforme » une livraison que la réception venait d'accepter (CMD-357).
  const settingsOf = (establishmentId: string) => control.get(establishmentId) ?? control.org;
  const souffler = souffleur();
  for (const s of suppliers) {
    await souffler();
    const series = new Map<string, { first: string; last: string; n: number; riseThresholdPct: string }>();
    for (const l of invoiceLinesOf(s.id)) {
      if (!l.itemId) continue;
      const cur = series.get(l.itemId);
      if (cur) {
        cur.last = l.price;
        cur.riseThresholdPct = settingsOf(l.establishmentId).riseThresholdPct;
        cur.n++;
      } else
        series.set(l.itemId, {
          first: l.price,
          last: l.price,
          n: 1,
          riseThresholdPct: settingsOf(l.establishmentId).riseThresholdPct,
        });
    }
    const sc = scoreSupplier({
      orders: ordersOf(s.id),
      lines: linesOf(s.id).map((l) => ({
        ...l,
        tolerancePct: settingsOf(l.establishmentId).receptionTolerancePct ?? "0",
      })),
      prices: [...series.values()].filter((x) => x.n >= 2),
      disputes: creditsOf(s.id).length,
      today,
      tolerancePct: control.org.receptionTolerancePct ?? "0",
      riseThresholdPct: control.org.riseThresholdPct,
    });
    out.set(s.id, { ...sc, supplierId: s.id, name: s.name, period: { from, to: today } });
  }
  return out;
}
