/**
 * Hausses de prix sur une fenêtre glissante et impact annuel (FIN-PURCH-004 et 005, ADR-090).
 * P1 = dernier prix connu (facture, réception, facture Pennylane, ou catalogue / mercuriale plus récent), P0 = dernier prix connu au début de la fenêtre
 * (à défaut, premier prix de la fenêtre). Transferts entre établissements exclus : ce ne sont pas des prix fournisseurs.
 * Chaque fonction publique : permission, filtrage organization_id, contrôle d'établissement (aucune écriture).
 */
import { and, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  addDays,
  annualRiseImpact,
  isRiseAlert,
  measureRise,
  type Figure,
  type PurchaseControl,
  type RiseMeasure,
  type RisePoint,
} from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { parisDate } from "@/lib/team/clock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { purchasedQuantitiesUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { purchaseControlForUnchecked, sharedRiseControlUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { listEstablishments } from "@/lib/services/account/structure";

export interface PriceRiseRow {
  item: { id: string; name: string; unit: string; category: string };
  measure: RiseMeasure;
  thresholdPct: string;
  windowDays: number;
  windowStart: string;
  alert: boolean;
  quantity12m: D;
  firstPurchaseDate: string | null;
  impact: Figure;
}

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

/** Prix d'avant le passage au litre ou au kilo : un prix par fût ne se compare pas à un prix par litre (C03-077). */
function oldUnitPrice(convertedAt: Date | undefined, c: { date: string; createdAt?: Date }): boolean {
  if (!convertedAt) return false;
  const day = parisDate(convertedAt);
  return c.date < day || (c.date === day && (!c.createdAt || c.createdAt < convertedAt));
}

/** Premier prix payé par produit dans ]start ; today], hors lignes offertes à 0 € : factures, réceptions et prix catalogue. */
async function firstPricesInWindow(
  ctx: AccessContext,
  establishmentIds: string[],
  start: string,
  today: string,
  itemIds: string[],
  convertedAt: ReadonlyMap<string, Date>,
  dbx: DB,
) {
  const out = new Map<string, RisePoint>();
  if (!itemIds.length || !establishmentIds.length) return out;
  const cand: (RisePoint & { itemId: string; createdAt?: Date })[] = [];
  const inv = await dbx
    .select({
      itemId: schema.purchaseInvoiceLines.itemId,
      price: schema.purchaseInvoiceLines.unitPriceHt,
      date: schema.purchaseInvoices.invoiceDate,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
        gt(schema.purchaseInvoiceLines.unitPriceHt, "0"),
        gt(schema.purchaseInvoices.invoiceDate, start),
        lte(schema.purchaseInvoices.invoiceDate, today),
        inArray(schema.purchaseInvoiceLines.itemId, itemIds),
      ),
    )
    .orderBy(schema.purchaseInvoices.invoiceDate, schema.purchaseInvoiceLines.createdAt);
  for (const r of inv)
    cand.push({ itemId: r.itemId!, price: r.price, date: r.date, source: "facture", supplier: r.supplier });
  const rec = await dbx
    .select({
      itemId: schema.purchaseOrderLines.itemId,
      price: schema.purchaseOrderLines.receivedUnitPriceHt,
      date: schema.purchaseOrders.receivedDate,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        inArray(schema.purchaseOrders.establishmentId, establishmentIds),
        eq(schema.purchaseOrders.status, "received"),
        gt(schema.purchaseOrderLines.receivedUnitPriceHt, "0"),
        sql`${schema.purchaseOrderLines.receivedQuantity} > 0`,
        gt(schema.purchaseOrders.receivedDate, start),
        lte(schema.purchaseOrders.receivedDate, today),
        inArray(schema.purchaseOrderLines.itemId, itemIds),
      ),
    )
    .orderBy(schema.purchaseOrders.receivedDate, schema.purchaseOrderLines.createdAt, schema.purchaseOrderLines.id);
  for (const r of rec)
    if (r.price && r.date)
      cand.push({ itemId: r.itemId, price: r.price, date: r.date, source: "reception", supplier: r.supplier });
  const cat = await dbx
    .select({
      itemId: schema.catalogPriceChanges.itemId,
      price: schema.catalogPriceChanges.newPriceHt,
      date: schema.catalogPriceChanges.effectiveDate,
      supplier: schema.suppliers.name,
      createdAt: schema.catalogPriceChanges.createdAt,
    })
    .from(schema.catalogPriceChanges)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.catalogPriceChanges.supplierId))
    .where(
      and(
        eq(schema.catalogPriceChanges.organizationId, ctx.organizationId),
        gt(schema.catalogPriceChanges.newPriceHt, "0"),
        gt(schema.catalogPriceChanges.effectiveDate, start),
        lte(schema.catalogPriceChanges.effectiveDate, today),
        inArray(schema.catalogPriceChanges.itemId, itemIds),
      ),
    )
    .orderBy(schema.catalogPriceChanges.effectiveDate, schema.catalogPriceChanges.createdAt);
  for (const r of cat)
    cand.push({
      itemId: r.itemId,
      price: r.price,
      date: r.date,
      source: "catalogue",
      supplier: r.supplier ?? "Prix catalogue",
      createdAt: r.createdAt,
    });
  const pl = await dbx
    .select({
      itemId: schema.pennylaneItemPrices.itemId,
      price: schema.pennylaneItemPrices.unitPriceHt,
      date: schema.pennylaneItemPrices.invoiceDate,
      supplier: schema.pennylaneItemPrices.supplierName,
    })
    .from(schema.pennylaneItemPrices)
    .where(
      and(
        eq(schema.pennylaneItemPrices.organizationId, ctx.organizationId),
        inArray(schema.pennylaneItemPrices.establishmentId, establishmentIds),
        gt(schema.pennylaneItemPrices.unitPriceHt, "0"),
        gt(schema.pennylaneItemPrices.invoiceDate, start),
        lte(schema.pennylaneItemPrices.invoiceDate, today),
        inArray(schema.pennylaneItemPrices.itemId, itemIds),
      ),
    )
    .orderBy(schema.pennylaneItemPrices.invoiceDate, schema.pennylaneItemPrices.lineIndex);
  for (const r of pl)
    cand.push({
      itemId: r.itemId,
      price: r.price,
      date: r.date,
      source: "pennylane",
      supplier: r.supplier ?? "Facture Pennylane",
    });
  // Tri stable par date : à date égale, l'ordre facture → réception → catalogue est conservé.
  for (const c of [...cand].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)))
    if (!out.has(c.itemId) && !oldUnitPrice(convertedAt.get(c.itemId), c))
      out.set(c.itemId, { price: c.price, date: c.date, source: c.source, supplier: c.supplier });
  return out;
}

/**
 * Hausses d'un groupe d'établissements (mêmes données, un seul réglage). Ne vérifie aucun droit : l'appelant a vérifié
 * « purchases.view » ou « stock.view » et le périmètre.
 */
export async function measureRisesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  control: PurchaseControl,
  opts: { itemIds?: string[]; isDemo?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<PriceRiseRow[]> {
  if (!establishmentIds.length || (opts.itemIds && !opts.itemIds.length)) return [];
  const start = addDays(today, -control.riseWindowDays);
  const items = await dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
      convertedAt: schema.purchaseItems.unitConvertedAt,
    })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        isNull(schema.purchaseItems.archivedAt),
        opts.itemIds ? inArray(schema.purchaseItems.id, opts.itemIds) : undefined,
      ),
    );
  if (!items.length) return [];
  const ids = items.map((i) => i.id);
  const [current, before, qty, isDemo] = await Promise.all([
    lastPricesUnchecked(ctx, establishmentIds, today, ids, dbx, { preferNewerCatalog: true, excludeTransfers: true }),
    lastPricesUnchecked(ctx, establishmentIds, start, ids, dbx, { preferNewerCatalog: true, excludeTransfers: true }),
    purchasedQuantitiesUnchecked(ctx, establishmentIds, addDays(today, -365), today, dbx),
    opts.isDemo ?? orgIsDemo(ctx, dbx),
  ]);
  const withPrice = items.filter((i) => current.has(i.id));
  const convertedAt = new Map(items.flatMap((i) => (i.convertedAt ? [[i.id, i.convertedAt] as const] : [])));
  const reference = new Map(
    [...before].filter(([id]) => !convertedAt.has(id) || parisDate(convertedAt.get(id)!) <= start),
  );
  const first = await firstPricesInWindow(
    ctx,
    establishmentIds,
    start,
    today,
    withPrice.filter((i) => !reference.has(i.id)).map((i) => i.id),
    convertedAt,
    dbx,
  );
  const computedAt = new Date().toISOString();
  return withPrice.map(({ convertedAt: changedAt, ...item }) => {
    const c = current.get(item.id)!,
      r = reference.get(item.id) ?? null;
    const measure = measureRise({
      reference: r ? { price: r.price, date: r.date, source: r.source, supplier: r.supplier } : null,
      firstInWindow: first.get(item.id) ?? null,
      current: { price: c.price, date: c.date, source: c.source, supplier: c.supplier },
      windowStart: start,
    });
    // Quantités de l'année en deux unités : l'impact annuel reste « Donnée manquante » jusqu'à une année entière dans la nouvelle.
    const mixed = !!changedAt && parisDate(changedAt) > addDays(today, -365);
    const quantity12m = mixed ? new D(0) : (qty.quantity.get(item.id) ?? new D(0));
    const firstPurchaseDate = qty.first.get(item.id) ?? null;
    return {
      item,
      measure,
      thresholdPct: control.riseThresholdPct,
      windowDays: control.riseWindowDays,
      windowStart: start,
      alert: isRiseAlert(measure, control.riseThresholdPct),
      quantity12m,
      firstPurchaseDate,
      impact: annualRiseImpact({
        reference: measure.reference?.price ?? null,
        current: measure.current?.price ?? null,
        quantity12m,
        unit: item.unit,
        firstPurchaseDate,
        today,
        isDemo,
        computedAt,
      }),
    };
  });
}

/** Hausses par établissement, chacune au seuil réglé pour cet établissement (centre d'alertes). */
export async function priceRises(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const controls = await purchaseControlForUnchecked(ctx, establishmentIds, dbx);
  const isDemo = await orgIsDemo(ctx, dbx);
  const out: (PriceRiseRow & { establishmentId: string })[] = [];
  for (const id of establishmentIds)
    for (const r of await measureRisesUnchecked(ctx, [id], today, controls.get(id)!, { isDemo }, dbx))
      out.push({ ...r, establishmentId: id });
  return { rows: out, controls };
}

/** Hausses au niveau organisation (tous les établissements accessibles, seuil commun, `sharedRiseControlUnchecked`) : page des prix, fiche produit. */
export async function organizationPriceRises(
  ctx: AccessContext,
  today: string,
  opts: { itemIds?: string[] } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const ests = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const { control, differents } = await sharedRiseControlUnchecked(ctx, ests, dbx);
  const rows = await measureRisesUnchecked(ctx, ests, today, control, opts, dbx);
  return { rows, control, differents, byItem: new Map(rows.map((r) => [r.item.id, r])) };
}
