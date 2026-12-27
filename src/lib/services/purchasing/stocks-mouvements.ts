import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { cache } from "react";
import { and, eq, isNull, isNotNull, lte, not, sql, gte, lt, desc, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closedLineUnit, unitsBeforeChangeUnchecked } from "@/lib/services/purchasing/purchases-commun";
import { alreadyRemovedFromStock, priceOnlyCredit } from "@/lib/services/purchasing/stock-entry-date";
import { transferMovementsUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import { isUuid, LOSS_REASONS } from "@/lib/services/purchasing/products-commun";

/* ───────────── Stock en continu ───────────── */

/**
 * Mouvements de stock d'un établissement (partagés par le stock en continu et l'écart théorique / réel, FIN-STOCK-002 et 006) :
 * entrées nettes (factures hors commande − avoirs, réceptions), transferts reçus et envoyés, et pertes non annulées datées dans
 * ]sinceExcl ; toIncl], dernière date de mouvement (toutes dates ≤ toIncl). Ne vérifie aucun droit : l'appelant vérifie stock.view et l'établissement.
 */
export async function stockMovementsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  sinceExcl: string | null,
  toIncl: string,
  dbx: DB = defaultDb,
) {
  const since = sinceExcl ?? "0001-01-01";
  const totals = await purchaseMovementTotals(ctx, establishmentId, since, toIncl, dbx);
  // Additionnées par la base : une ligne par produit au lieu de toutes les pertes depuis l'ouverture (C10-066).
  const LO = schema.stockLosses,
    counted = sql`${LO.lossDate} > ${since}`;
  const losses = await dbx
    .select({
      itemId: LO.itemId,
      last: sql<string>`max(${LO.lossDate})::text`,
      quantity: sql<string | null>`(sum(${LO.quantity}) filter (where ${counted}))::text`,
      reasons: sql<string[] | null>`array_agg(distinct ${LO.reason}::text) filter (where ${counted})`,
    })
    .from(LO)
    .where(
      and(
        eq(LO.organizationId, ctx.organizationId),
        eq(LO.establishmentId, establishmentId),
        isNull(LO.cancelledAt),
        lte(LO.lossDate, toIncl),
      ),
    )
    .groupBy(LO.itemId);
  const purchased = new Map<string, D>(),
    lost = new Map<string, D>(),
    last = new Map<string, string>(),
    lossReasons = new Map<string, Set<string>>();
  /** Dernière entrée (achat ou réception, transfert reçu ; toutes dates ≤ toIncl) : les pertes et les ventes n'en sont pas. */
  const lastInflow = new Map<string, string>();
  /** Dernière entrée datée au plus tard de `sinceExcl` (le jour de l'inventaire de départ compris). */
  const lastInflowBefore = new Map<string, string>();
  const bump = (m: Map<string, string>, k: string, d: string) => {
    if (!m.has(k) || m.get(k)! < d) m.set(k, d);
  };
  for (const t of totals) {
    if (t.last) bump(last, t.itemId, t.last);
    if (t.lastInflow) bump(lastInflow, t.itemId, t.lastInflow);
    if (t.lastInflowBefore) bump(lastInflowBefore, t.itemId, t.lastInflowBefore);
    if (t.quantity === null) continue;
    purchased.set(t.itemId, (purchased.get(t.itemId) ?? new D(0)).plus(new D(t.quantity)));
  }
  for (const l of losses) {
    bump(last, l.itemId, l.last);
    if (l.quantity === null) continue;
    lost.set(l.itemId, new D(l.quantity));
    lossReasons.set(l.itemId, new Set(l.reasons));
  }
  const tr = await transferMovementsUnchecked(ctx, establishmentId, sinceExcl, toIncl, undefined, dbx);
  for (const [id, d] of tr.last) bump(last, id, d);
  for (const [id, d] of tr.lastIn) bump(lastInflow, id, d);
  for (const [id, d] of tr.lastInBefore) bump(lastInflowBefore, id, d);
  return {
    purchased,
    lost,
    last,
    lossReasons,
    lastInflow,
    lastInflowBefore,
    transferIn: tr.transferIn,
    transferOut: tr.transferOut,
  };
}

/**
 * Dernier inventaire validé daté de ce jour ou d'après, ou null. Un comptage vaut fin de journée : une livraison ou une perte
 * datée du même jour ou d'avant est réputée déjà comptée et ne change plus le stock ; l'écran le dit au lieu de laisser croire
 * à un oubli.
 */
export async function countCovering(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const I = schema.inventories;
  const [r] = await dbx
    .select({ last: sql<string | null>`max(${I.countDate})::text` })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        eq(I.establishmentId, establishmentId),
        eq(I.status, "validated"),
        gte(I.countDate, date),
      ),
    );
  return r?.last ?? null;
}

/**
 * Jours où chaque produit est entré en stock (commande reçue, facture sans commande, transfert reçu) après une date, sous la
 * forme « produit|jour ». Ne vérifie aucun droit.
 */
export async function inflowDaysUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  since: string,
  itemIds: readonly string[],
  dbx: DB,
): Promise<Set<string>> {
  if (!itemIds.length) return new Set();
  const ids = sql.join(
    itemIds.map((x) => sql`${x}::uuid`),
    sql`, `,
  );
  const r = await dbx.execute<{ k: string }>(sql`
    select l.item_id || '|' || o.received_date as k from purchase_order_lines l join purchase_orders o on o.id = l.order_id
    where o.organization_id = ${ctx.organizationId} and o.establishment_id = ${establishmentId} and o.status = 'received'
      and l.received_quantity > 0 and o.received_date > ${since}::date and l.item_id in (${ids})
    union
    select l.item_id || '|' || f.invoice_date from purchase_invoice_lines l join purchase_invoices f on f.id = l.invoice_id
    where f.organization_id = ${ctx.organizationId} and f.establishment_id = ${establishmentId} and f.cancelled_at is null
      and f.kind = 'invoice' and f.purchase_order_id is null and f.invoice_date > ${since}::date and l.item_id in (${ids})
    union
    select l.item_id || '|' || t.transfer_date from stock_transfer_lines l join stock_transfers t on t.id = l.transfer_id
    where t.organization_id = ${ctx.organizationId} and t.to_establishment_id = ${establishmentId} and t.cancelled_at is null
      and t.transfer_date > ${since}::date and l.item_id in (${ids})`);
  return new Set(r.rows.map((x) => x.k));
}

/** Dernier comptage validé de chaque produit avant une date (exclue). Ne vérifie aucun droit. */
export async function lastCountsBeforeUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  before: string,
  dbx: DB,
): Promise<Map<string, { quantity: string; date: string }>> {
  const I = schema.inventories,
    L = schema.inventoryLines;
  const rows = await dbx
    .selectDistinctOn([L.itemId], { itemId: L.itemId, quantity: L.quantity, date: I.countDate })
    .from(L)
    .innerJoin(I, eq(I.id, L.inventoryId))
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        eq(I.establishmentId, establishmentId),
        eq(I.status, "validated"),
        lt(I.countDate, before),
      ),
    )
    .orderBy(L.itemId, desc(I.countDate));
  return new Map(rows.map((r) => [r.itemId, { quantity: r.quantity, date: r.date }]));
}

/**
 * Mêmes entrées que purchaseMovementRows, totalisées par produit dans la base (une ligne par produit, et non toute l'année
 * d'achats : le stock en continu ne ralentit plus avec l'historique) : dernière date (toutes dates ≤ toIncl), dernière entrée
 * hors avoir, quantité nette (avoirs déduits) datée dans ]since ; toIncl] (null s'il n'y en a pas).
 */
async function purchaseMovementTotals(
  ctx: AccessContext,
  establishmentId: string,
  since: string,
  toIncl: string,
  dbx: DB,
) {
  const org = ctx.organizationId,
    read = () => purchaseMovementTotalsUncached(ctx, establishmentId, since, toIncl, dbx);
  if (dbx !== defaultDb) return read();
  return KEPT_MOVEMENTS.lire(
    `${org}|${establishmentId}|${since}|${toIncl}`,
    () => achatsPrint(org, establishmentId),
    read,
  );
}
/** Relus seulement quand un achat a changé (vitesse, tour 29). */
const KEPT_MOVEMENTS = new LectureGardee<Awaited<ReturnType<typeof purchaseMovementTotalsUncached>>>(
  (v) => v.length,
  80_000,
);
const LOST = schema.stockLosses;
const achatsPrint = (org: string, ...establishmentIds: string[]) =>
  empreinteDe(defaultDb, [
    // Sorties de stock des demandes d'avoir : annulées, l'avoir compte de nouveau.
    { table: LOST, where: and(eq(LOST.organizationId, org), isNotNull(LOST.creditRequestId)) },
    { suivie: "purchase_invoices", org },
    { suivie: "purchase_invoice_lines", org },
    // Commandes reçues seulement ; leurs lignes ne peuvent plus changer (altair_order_lines_frozen).
    { suivie: "purchase_orders", org, scopes: establishmentIds, recues: true },
  ]);

async function purchaseMovementTotalsUncached(
  ctx: AccessContext,
  establishmentId: string,
  since: string,
  toIncl: string,
  dbx: DB,
) {
  const IL = schema.purchaseInvoiceLines,
    I = schema.purchaseInvoices,
    OL = schema.purchaseOrderLines,
    O = schema.purchaseOrders;
  const signed = sql`case when ${I.kind} = 'credit_note' then -${IL.quantity} else ${IL.quantity} end`;
  const [purchases, receptions] = await allFor(dbx, [
    () =>
      dbx
        .select({
          itemId: sql<string>`${IL.itemId}`,
          last: sql<string>`max(${I.invoiceDate})::text`,
          lastInflow: sql<string | null>`(max(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note'))::text`,
          lastInflowBefore: sql<
            string | null
          >`(max(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note' and ${I.invoiceDate} <= ${since}))::text`,
          quantity: sql<string | null>`(sum(${signed}) filter (where ${I.invoiceDate} > ${since}))::text`,
        })
        .from(IL)
        .innerJoin(I, eq(I.id, IL.invoiceId))
        .where(
          and(
            eq(I.organizationId, ctx.organizationId),
            eq(I.establishmentId, establishmentId),
            isNull(I.cancelledAt),
            lte(I.invoiceDate, toIncl),
            sql`${IL.itemId} IS NOT NULL`,
            isNull(I.purchaseOrderId),
            // Prix corrigé, ou produit déjà sorti par la demande d'avoir : rien ne quitte le stock à l'arrivée de l'avoir (CMD-346).
            not(priceOnlyCredit()),
            not(alreadyRemovedFromStock()),
          ),
        )
        .groupBy(IL.itemId),
    () =>
      dbx
        .select({
          itemId: OL.itemId,
          // Reçu 0 (manquant à la livraison) : rien n'est entré, ce n'est ni un mouvement ni un réapprovisionnement.
          last: sql<string | null>`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0))::text`,
          lastInflow: sql<string | null>`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0))::text`,
          lastInflowBefore: sql<
            string | null
          >`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0 and ${O.receivedDate} <= ${since}))::text`,
          quantity: sql<string | null>`(sum(${OL.receivedQuantity}) filter (where ${O.receivedDate} > ${since}))::text`,
        })
        .from(OL)
        .innerJoin(O, eq(O.id, OL.orderId))
        .where(
          and(
            eq(O.organizationId, ctx.organizationId),
            eq(O.establishmentId, establishmentId),
            eq(O.status, "received"),
            lte(O.receivedDate, toIncl),
          ),
        )
        .groupBy(OL.itemId),
  ]);
  return [...purchases, ...receptions];
}

/**
 * Quantités nettes achetées par produit dans ]sinceExcl ; toIncl] sur plusieurs établissements (Q12 de l'impact annuel,
 * FIN-PURCH-005) : factures hors commande − avoirs + réceptions, en unité de stock ; transferts exclus. `first` = date du
 * premier achat connu (toutes dates ≤ toIncl). Ne vérifie aucun droit.
 */
export async function purchasedQuantitiesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  sinceExcl: string,
  toIncl: string,
  dbx: DB = defaultDb,
): Promise<PurchasedQuantities> {
  return dbx === defaultDb
    ? purchasedQuantitiesMemo(ctx.organizationId, [...establishmentIds].sort().join(","), sinceExcl, toIncl)
    : readPurchasedQuantities(ctx.organizationId, establishmentIds, sinceExcl, toIncl, dbx);
}

type PurchasedQuantities = { quantity: ReadonlyMap<string, D>; first: ReadonlyMap<string, string> };

/** Environ quatre-vingts restaurants de mille produits par processus. */
const KEPT_QUANTITIES = new LectureGardee<PurchasedQuantities>((v) => v.quantity.size + v.first.size, 160_000);
/**
 * Une seule lecture par page : hausses de prix et comparaison des fournisseurs demandent la même année d'achats. Gardée
 * d'une page à l'autre tant qu'aucun achat n'a changé : le premier achat se cherche dans tout l'historique (C10-056).
 */
const purchasedQuantitiesMemo = cache((org: string, ests: string, sinceExcl: string, toIncl: string) => {
  const ids = ests ? ests.split(",") : [];
  return KEPT_QUANTITIES.lire(
    `${org}|${ests}|${sinceExcl}|${toIncl}`,
    () => achatsPrint(org, ...ids),
    () => readPurchasedQuantities(org, ids, sinceExcl, toIncl, defaultDb),
  );
});

async function readPurchasedQuantities(
  organizationId: string,
  establishmentIds: string[],
  sinceExcl: string,
  toIncl: string,
  dbx: DB,
): Promise<PurchasedQuantities> {
  const quantity = new Map<string, D>(),
    first = new Map<string, string>();
  if (!establishmentIds.length) return { quantity, first };
  const I = schema.purchaseInvoices,
    IL = schema.purchaseInvoiceLines,
    O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  // Additionné par produit dans la base (sommes exactes en numeric) : tout l'historique d'achats n'est plus relu ligne à
  // ligne à chaque page. Mêmes règles qu'avant : quantité vide ignorée, avoir en négatif, `first` hors avoirs.
  const [purchases, receptions] = await allFor(dbx, [
    () =>
      dbx
        .select({
          itemId: IL.itemId,
          first: sql<string | null>`(min(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note'))::text`,
          quantity: sql<
            string | null
          >`(sum(case when ${I.kind} = 'credit_note' then -${IL.quantity} else ${IL.quantity} end)
            filter (where ${I.invoiceDate} > ${sinceExcl}))::text`,
        })
        .from(IL)
        .innerJoin(I, eq(I.id, IL.invoiceId))
        .where(
          and(
            eq(I.organizationId, organizationId),
            inArray(I.establishmentId, establishmentIds),
            isNull(I.cancelledAt),
            lte(I.invoiceDate, toIncl),
            sql`${IL.itemId} IS NOT NULL`,
            sql`${IL.quantity} IS NOT NULL`,
            // Une facture issue d'une réception ne compte pas deux fois : la réception porte déjà les quantités.
            isNull(I.purchaseOrderId),
            not(priceOnlyCredit()),
          ),
        )
        .groupBy(IL.itemId),
    () =>
      dbx
        .select({
          itemId: OL.itemId,
          first: sql<string | null>`min(${O.receivedDate})::text`,
          quantity: sql<
            string | null
          >`(sum(${OL.receivedQuantity}) filter (where ${O.receivedDate} > ${sinceExcl}))::text`,
        })
        .from(OL)
        .innerJoin(O, eq(O.id, OL.orderId))
        .where(
          and(
            eq(O.organizationId, organizationId),
            inArray(O.establishmentId, establishmentIds),
            eq(O.status, "received"),
            lte(O.receivedDate, toIncl),
            sql`${OL.receivedQuantity} IS NOT NULL`,
          ),
        )
        .groupBy(OL.itemId),
  ]);
  for (const p of [...purchases, ...receptions]) {
    if (!p.itemId) continue;
    if (p.first && (!first.has(p.itemId) || first.get(p.itemId)! > p.first)) first.set(p.itemId, p.first);
    if (p.quantity !== null) quantity.set(p.itemId, (quantity.get(p.itemId) ?? new D(0)).plus(new D(p.quantity)));
  }
  return { quantity, first };
}

/** Pertes d'un produit (historique sur sa fiche). */
export async function productMovements(
  ctx: AccessContext,
  itemId: string,
  establishmentIds: string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  if (!isUuid(itemId) || !establishmentIds.length) return [];
  // Unité du produit quand chaque pièce a été enregistrée : après un passage au litre, « 3 fûts » s'affichait « 3 L » (CMD-328).
  const I = schema.purchaseItems;
  const [item] = await dbx
    .select({ unit: I.unit })
    .from(I)
    .where(and(eq(I.id, itemId), eq(I.organizationId, ctx.organizationId)));
  if (!item) return [];
  const before = (await unitsBeforeChangeUnchecked(ctx.organizationId, [itemId], dbx)).get(itemId);
  const unitAt = (savedAt: Date) => (before && savedAt < before.at ? before.unit : item.unit);
  const inv = await dbx
    .select({
      date: schema.inventories.countDate,
      quantity: schema.inventoryLines.quantity,
      savedAt: sql<string>`coalesce(${schema.inventories.validatedAt}, ${schema.inventories.createdAt})::text`,
      est: schema.establishments.name,
      id: schema.inventories.id,
    })
    .from(schema.inventoryLines)
    .innerJoin(schema.inventories, eq(schema.inventories.id, schema.inventoryLines.inventoryId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.inventories.establishmentId))
    .where(
      and(
        eq(schema.inventoryLines.itemId, itemId),
        eq(schema.inventoryLines.organizationId, ctx.organizationId),
        eq(schema.inventories.status, "validated"),
        inArray(schema.inventories.establishmentId, establishmentIds),
      ),
    );
  const buy = await dbx
    .select({
      date: schema.purchaseInvoices.invoiceDate,
      quantity: schema.purchaseInvoiceLines.quantity,
      unit: schema.purchaseInvoiceLines.unit,
      kind: schema.purchaseInvoices.kind,
      est: schema.establishments.name,
      id: schema.purchaseInvoices.id,
      supplier: schema.suppliers.name,
      cancelled: schema.purchaseInvoices.cancelledAt,
      fromOrder: schema.purchaseInvoices.purchaseOrderId,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoiceLines.itemId, itemId),
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        not(priceOnlyCredit()),
        not(alreadyRemovedFromStock()),
      ),
    );
  const rec = await dbx
    .select({
      date: schema.purchaseOrders.receivedDate,
      quantity: schema.purchaseOrderLines.receivedQuantity,
      line: { createdAt: schema.purchaseOrderLines.createdAt, packSize: schema.purchaseOrderLines.packSize },
      order: { updatedAt: schema.purchaseOrders.updatedAt },
      est: schema.establishments.name,
      id: schema.purchaseOrders.id,
      number: schema.purchaseOrders.number,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseOrders.establishmentId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .where(
      and(
        eq(schema.purchaseOrderLines.itemId, itemId),
        eq(schema.purchaseOrderLines.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.status, "received"),
        inArray(schema.purchaseOrders.establishmentId, establishmentIds),
      ),
    );
  const lossRows = await dbx
    .select({
      date: schema.stockLosses.lossDate,
      quantity: schema.stockLosses.quantity,
      savedAt: schema.stockLosses.createdAt,
      reason: schema.stockLosses.reason,
      est: schema.establishments.name,
      cancelled: schema.stockLosses.cancelledAt,
    })
    .from(schema.stockLosses)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.stockLosses.establishmentId))
    .where(
      and(
        eq(schema.stockLosses.itemId, itemId),
        eq(schema.stockLosses.organizationId, ctx.organizationId),
        inArray(schema.stockLosses.establishmentId, establishmentIds),
      ),
    );
  const reasonLabel = (c: string) => LOSS_REASONS.find((r) => r.code === c)?.label ?? c;
  // Transferts entre établissements (FIN-STOCK-008) : une sortie pour l'établissement de départ, une entrée pour celui d'arrivée.
  const src = alias(schema.establishments, "tr_from"),
    dst = alias(schema.establishments, "tr_to");
  const trRows = await dbx
    .select({
      id: schema.stockTransfers.id,
      number: schema.stockTransfers.number,
      date: schema.stockTransfers.transferDate,
      quantity: schema.stockTransferLines.quantity,
      savedAt: schema.stockTransferLines.createdAt,
      fromId: schema.stockTransfers.fromEstablishmentId,
      toId: schema.stockTransfers.toEstablishmentId,
      fromName: src.name,
      toName: dst.name,
      cancelled: schema.stockTransfers.cancelledAt,
    })
    .from(schema.stockTransferLines)
    .innerJoin(schema.stockTransfers, eq(schema.stockTransfers.id, schema.stockTransferLines.transferId))
    .innerJoin(src, eq(src.id, schema.stockTransfers.fromEstablishmentId))
    .innerJoin(dst, eq(dst.id, schema.stockTransfers.toEstablishmentId))
    .where(
      and(
        eq(schema.stockTransferLines.itemId, itemId),
        eq(schema.stockTransferLines.organizationId, ctx.organizationId),
        or(
          inArray(schema.stockTransfers.fromEstablishmentId, establishmentIds),
          inArray(schema.stockTransfers.toEstablishmentId, establishmentIds),
        ),
      ),
    );
  const transfers = trRows.flatMap((r) => [
    ...(establishmentIds.includes(r.fromId)
      ? [
          {
            date: r.date,
            kind: "transfert_sortie" as const,
            label: `Transfert ${r.number} vers ${r.toName}`,
            quantity: new D(r.quantity).negated(),
            unit: unitAt(r.savedAt),
            establishment: r.fromName,
            href: `/stocks/transferts/${r.id}`,
            cancelled: !!r.cancelled,
          },
        ]
      : []),
    ...(establishmentIds.includes(r.toId)
      ? [
          {
            date: r.date,
            kind: "transfert_entree" as const,
            label: `Transfert ${r.number} depuis ${r.fromName}`,
            quantity: new D(r.quantity),
            unit: unitAt(r.savedAt),
            establishment: r.toName,
            href: `/stocks/transferts/${r.id}`,
            cancelled: !!r.cancelled,
          },
        ]
      : []),
  ]);
  return [
    ...transfers,
    ...inv.map((r) => ({
      date: r.date,
      kind: "inventaire" as const,
      label: "Inventaire (quantité comptée)",
      quantity: new D(r.quantity),
      unit: unitAt(new Date(r.savedAt)),
      establishment: r.est,
      href: `/stocks/inventaires/${r.id}`,
      cancelled: false,
    })),
    ...rec.map((r) => ({
      date: r.date!,
      kind: "reception" as const,
      label: `Réception ${r.number ?? ""} ${r.supplier}`,
      quantity: new D(r.quantity ?? "0"),
      unit: closedLineUnit(r.order, r.line, item.unit, before),
      establishment: r.est,
      href: `/achats/commandes/${r.id}`,
      cancelled: false,
    })),
    ...buy
      .filter((r) => !r.fromOrder)
      .map((r) => ({
        date: r.date,
        kind: r.kind === "credit_note" ? ("avoir" as const) : ("achat" as const),
        label: `${r.kind === "credit_note" ? "Avoir" : "Facture"} ${r.supplier}`,
        quantity: new D(r.quantity).times(r.kind === "credit_note" ? -1 : 1),
        unit: r.unit,
        establishment: r.est,
        href: `/achats/factures/${r.id}`,
        cancelled: !!r.cancelled,
      })),
    ...lossRows.map((r) => ({
      date: r.date,
      kind: "perte" as const,
      label: `Perte : ${reasonLabel(r.reason)}`,
      quantity: new D(r.quantity).negated(),
      unit: unitAt(r.savedAt),
      establishment: r.est,
      href: null,
      cancelled: !!r.cancelled,
    })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
