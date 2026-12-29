import { rangerParNom } from "@/lib/format/ordre";
import { and, eq, ne, isNull, sql, asc, inArray, gt, gte, lte, type SQL, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { empreinteDe, LectureGardee } from "@/lib/cache/empreinte";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type Period, Money, priceChangePct } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { beforeUnitChange, signed } from "@/lib/services/purchasing/purchases-commun";

/** Fenêtre de recherche des doublons de facture, en jours de part et d'autre de la date de la pièce. */
export const DUPLICATE_WINDOW_DAYS = 7;

/**
 * Doublons possibles d'une pièce (audit Achats du 20/12/2026, lot 2) : même fournisseur, même type, même TTC, date à
 * 7 jours près, numéro différent (le même numéro est déjà refusé). Avertissement seulement : rien n'est annulé ni bloqué.
 */
export async function possibleDuplicateInvoicesUnchecked(
  ctx: AccessContext,
  inv: Pick<
    typeof schema.purchaseInvoices.$inferSelect,
    "id" | "supplierId" | "kind" | "totalTtc" | "invoiceDate" | "establishmentId"
  >,
  dbx: DB,
) {
  const P = schema.purchaseInvoices;
  return dbx
    .select({ id: P.id, invoiceNumber: P.invoiceNumber, invoiceDate: P.invoiceDate, totalTtc: P.totalTtc })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.supplierId, inv.supplierId),
        eq(P.kind, inv.kind),
        eq(P.totalTtc, inv.totalTtc),
        ne(P.id, inv.id),
        isNull(P.cancelledAt),
        sql`${P.invoiceDate} BETWEEN ${inv.invoiceDate}::date - ${DUPLICATE_WINDOW_DAYS}::int AND ${inv.invoiceDate}::date + ${DUPLICATE_WINDOW_DAYS}::int`,
      ),
    )
    .orderBy(asc(P.invoiceDate))
    .limit(5);
}

/** Lignes des factures et avoirs d'achat de la période, hors annulés. */
export async function purchaseLinesOf(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      kind: schema.purchaseInvoices.kind,
      category: schema.purchaseInvoiceLines.category,
      label: schema.purchaseInvoiceLines.label,
      quantity: schema.purchaseInvoiceLines.quantity,
      unit: schema.purchaseInvoiceLines.unit,
      lineHt: schema.purchaseInvoiceLines.lineHt,
      item: schema.purchaseItems.name,
      family: schema.purchaseItems.family,
      supplier: schema.suppliers.name,
      invoiceId: schema.purchaseInvoices.id,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseInvoiceLines.itemId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        gte(schema.purchaseInvoices.invoiceDate, period.from),
        lte(schema.purchaseInvoices.invoiceDate, period.to),
        isNull(schema.purchaseInvoices.cancelledAt),
      ),
    );
}

/** Achats HT de chaque date de facture (factures − avoirs, hors annulées). */
export async function purchasesByDay(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const P = schema.purchaseInvoices,
    L = schema.purchaseInvoiceLines;
  return dbx
    .select({
      jour: P.invoiceDate,
      ht: sql<string>`sum(CASE WHEN ${P.kind} = 'credit_note' THEN -${L.lineHt} ELSE ${L.lineHt} END)::text`,
      factures: sql<number>`count(DISTINCT ${P.id})::int`,
    })
    .from(L)
    .innerJoin(P, eq(P.id, L.invoiceId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.invoiceDate, period.from),
        lte(P.invoiceDate, period.to),
        isNull(P.cancelledAt),
      ),
    )
    .groupBy(P.invoiceDate)
    .orderBy(asc(P.invoiceDate));
}

/** Achats HT de la période par catégorie et par fournisseur (factures − avoirs, hors annulées). */
export async function purchasesSummary(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const rows = await purchaseLinesOf(ctx, establishmentIds, period, dbx);
  const byCategory = new Map<string, Money>();
  const bySup = new Map<string, { ht: Money; invoices: Set<string> }>();
  let total = Money.zero();
  for (const r of rows) {
    const v = signed(r.kind, r.lineHt);
    total = total.add(v);
    byCategory.set(r.category, (byCategory.get(r.category) ?? Money.zero()).add(v));
    const s = bySup.get(r.supplier) ?? { ht: Money.zero(), invoices: new Set<string>() };
    s.ht = s.ht.add(v);
    s.invoices.add(r.invoiceId);
    bySup.set(r.supplier, s);
  }
  const bySupplier = [...bySup.entries()]
    .map(([name, s]) => ({ name, ht: s.ht, count: s.invoices.size }))
    .sort((a, b) => b.ht.compare(a.ht));
  return { totalHt: total, byCategory, bySupplier, invoiceCount: new Set(rows.map((r) => r.invoiceId)).size };
}

export async function priceHistory(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!z.string().uuid().safeParse(itemId).success) return null;
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) return null;
  const scope = ctx.establishmentIds;
  // Prix au fût d'avant le passage au litre : une courbe de 51 € à 1,70 € annonçait une baisse de 97 % (CMD-323).
  const convertedAt = sql`${item.unitConvertedAt?.toISOString() ?? null}::timestamptz`;
  const oldUnit = (day: SQLWrapper, savedAt: SQLWrapper) => beforeUnitChange(convertedAt, day, savedAt);
  const rows = await dbx
    .select({
      date: schema.purchaseInvoices.invoiceDate,
      unitPriceHt: schema.purchaseInvoiceLines.unitPriceHt,
      supplier: schema.suppliers.name,
      invoiceId: schema.purchaseInvoices.id,
      invoiceNumber: schema.purchaseInvoices.invoiceNumber,
      establishment: schema.establishments.name,
      oldUnit: oldUnit(schema.purchaseInvoices.invoiceDate, schema.purchaseInvoiceLines.createdAt),
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .where(
      and(
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoiceLines.itemId, itemId),
        // Ligne offerte (0 €) : pas un prix payé (C03-285).
        gt(schema.purchaseInvoiceLines.unitPriceHt, "0"),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
        scope
          ? inArray(
              schema.purchaseInvoices.establishmentId,
              scope.length ? scope : ["00000000-0000-0000-0000-000000000000"],
            )
          : undefined,
      ),
    )
    .orderBy(asc(schema.purchaseInvoices.invoiceDate), asc(schema.purchaseInvoiceLines.createdAt));
  // Livraisons reçues dont la facture n'est pas saisie (C03-035) : même règle que la liste des articles suivis.
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const received = await dbx
    .select({
      date: sql<string>`${O.receivedDate}::text`,
      unitPriceHt: sql<string>`${OL.receivedUnitPriceHt}::text`,
      supplier: schema.suppliers.name,
      invoiceId: O.id,
      invoiceNumber: O.number,
      establishment: schema.establishments.name,
      oldUnit: oldUnit(O.receivedDate, O.updatedAt),
    })
    .from(OL)
    .innerJoin(O, eq(O.id, OL.orderId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(OL.itemId, itemId),
        eq(O.status, "received"),
        sql`${O.receivedDate} is not null and ${OL.receivedQuantity} > 0 and ${OL.receivedUnitPriceHt} > 0`,
        sql`not exists (select 1 from purchase_invoices f where f.purchase_order_id = ${O.id} and f.cancelled_at is null and f.kind = 'invoice')`,
        scope ? inArray(O.establishmentId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(asc(O.receivedDate), asc(OL.createdAt));
  // Factures fournisseurs lues dans Pennylane (prix ramené à l'unité de stock), intercalées par date.
  const P = schema.pennylaneItemPrices,
    R = schema.pennylaneRecords;
  const pl = await dbx
    .select({
      date: P.invoiceDate,
      unitPriceHt: P.unitPriceHt,
      supplier: P.supplierName,
      invoiceId: P.recordId,
      invoiceNumber: R.number,
      establishment: schema.establishments.name,
      // Recalculés dans l'unité du produit à chaque lecture de Pennylane.
      oldUnit: item.unitConvertedAt
        ? sql<boolean>`${P.createdAt} < ${item.unitConvertedAt.toISOString()}::timestamptz`
        : sql<boolean>`false`,
    })
    .from(P)
    .innerJoin(R, eq(R.id, P.recordId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.itemId, itemId),
        gt(P.unitPriceHt, "0"),
        scope ? inArray(P.establishmentId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(asc(P.invoiceDate), asc(P.lineIndex));
  const all = [
    ...received.map((r) => ({ ...r, source: "reception" as const })),
    ...rows.map((r) => ({ ...r, source: "facture" as const })),
    ...pl.map((r) => ({
      ...r,
      supplier: r.supplier ?? "Facture Pennylane",
      invoiceNumber: r.invoiceNumber ?? "—",
      source: "pennylane" as const,
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const kept = all.filter((r) => !r.oldUnit);
  const points = kept.map(({ oldUnit: _, ...r }, i, rows) => ({
    ...r,
    changePct: i > 0 ? (priceChangePct(rows[i - 1]!.unitPriceHt, r.unitPriceHt)?.toFixed(1) ?? null) : null,
  }));
  return { item, points, beforeUnitChange: all.length - kept.length };
}

/**
 * Articles suivis avec dernier prix, prix précédent, variation et nombre de relevés. Les prix viennent des factures saisies, des
 * factures Pennylane et des livraisons reçues (C03-035 : sans facture saisie, la page restait vide pour un restaurant relié à
 * Pennylane). Une livraison dont la facture est saisie ne compte qu'une fois, au prix de la facture.
 */
export async function listTrackedItems(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const scope = ctx.establishmentIds;
  if (scope && !scope.length) return [];
  const org = ctx.organizationId;
  const load = () => trackedItems(org, scope, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : lecture directe.
  if (dbx !== defaultDb) return load();
  const { purchaseItems: I, pennylaneItemPrices: P } = schema;
  return KEPT_TRACKED.lire(
    JSON.stringify([org, scope && [...scope].sort()]),
    () =>
      empreinteDe(dbx, [
        { suivie: "purchase_orders", org },
        { suivie: "purchase_order_lines", org },
        { suivie: "purchase_invoices", org },
        { suivie: "purchase_invoice_lines", org },
        { suivie: "suppliers", org },
        { table: I, where: eq(I.organizationId, org) },
        { table: P, where: eq(P.organizationId, org) },
      ]),
    load,
  );
}

type TrackedItem = Awaited<ReturnType<typeof trackedItems>>[number];
/** Relus quand un achat, un fournisseur, un produit ou un prix Pennylane change : tout l'historique des prix (vitesse, tour 111). */
const KEPT_TRACKED = new LectureGardee<readonly TrackedItem[]>((v) => v.length);

async function trackedItems(org: string, scope: readonly string[] | null, dbx: DB) {
  const within = (col: SQL) =>
    scope
      ? sql`and ${col} in (${sql.join(
          scope.map((x) => sql`${x}::uuid`),
          sql`, `,
        )})`
      : sql``;
  const r = await dbx.execute<{
    item_id: string;
    name: string;
    unit: string;
    category: string;
    n: number;
    date: string;
    price: string;
    supplier: string;
    previous_date: string | null;
    previous_price: string | null;
  }>(sql`
    with releves as (
      select l.item_id, o.received_date as date, l.received_unit_price_ht as price, s.name as supplier, 0 as rang, l.created_at
      from purchase_order_lines l
      join purchase_items i on i.id = l.item_id
      join purchase_orders o on o.id = l.order_id
      join suppliers s on s.id = o.supplier_id
      where o.organization_id = ${org} and o.status = 'received' and o.received_date is not null
        and l.received_quantity > 0 and l.received_unit_price_ht > 0 ${within(sql`o.establishment_id`)}
        and not exists (select 1 from purchase_invoices f where f.purchase_order_id = o.id and f.cancelled_at is null
          and f.kind = 'invoice')
        -- Prix au fût d'avant le passage au litre : comparé au prix du litre, il annonçait « −97 % » (CMD-323).
        and not ${beforeUnitChange(sql`i.unit_converted_at`, sql`o.received_date`, sql`o.updated_at`)}
      union all
      select l.item_id, f.invoice_date, l.unit_price_ht, s.name, 1, l.created_at
      from purchase_invoice_lines l
      join purchase_invoices f on f.id = l.invoice_id
      join suppliers s on s.id = f.supplier_id
      join purchase_items i on i.id = l.item_id
      where f.organization_id = ${org} and f.cancelled_at is null and f.kind = 'invoice'
        and l.item_id is not null and l.unit_price_ht > 0 ${within(sql`f.establishment_id`)}
        and not ${beforeUnitChange(sql`i.unit_converted_at`, sql`f.invoice_date`, sql`l.created_at`)}
      union all
      select p.item_id, p.invoice_date, p.unit_price_ht, coalesce(p.supplier_name, 'Facture Pennylane'), 2, p.created_at
      from pennylane_item_prices p
      join purchase_items i on i.id = p.item_id
      where p.organization_id = ${org} and p.unit_price_ht > 0 ${within(sql`p.establishment_id`)}
        -- Prix recalculés dans l'unité du produit à chaque lecture de Pennylane : seuls ceux d'avant le changement sont faux.
        and (i.unit_converted_at is null or p.created_at >= i.unit_converted_at)
    ), ordre as (
      -- Le relevé précédent est la ligne suivante du même tri : le chercher par une seconde lecture des relevés coûtait
      -- (articles × relevés), 80 ms pour 95 articles et 13 000 livraisons.
      select item_id, date, price, supplier, count(*) over (partition by item_id)::int as n,
        row_number() over du_plus_recent as pos,
        lead(date) over du_plus_recent as previous_date,
        lead(price) over du_plus_recent as previous_price
      from releves
      window du_plus_recent as (partition by item_id order by date desc, rang desc, created_at desc)
    )
    select i.id as item_id, i.name, i.unit, i.category, a.n, a.date::text as date, a.price::text as price, a.supplier,
      a.previous_date::text as previous_date, a.previous_price::text as previous_price
    from ordre a
    join purchase_items i on i.id = a.item_id and i.organization_id = ${org} and i.archived_at is null
    where a.pos = 1
    order by i.name`);
  return rangerParNom(r.rows, (x) => x.name).map((x) => ({
    itemId: x.item_id,
    name: x.name,
    unit: x.unit,
    category: x.category,
    purchases: x.n,
    last: { date: x.date, price: x.price, supplier: x.supplier },
    previous: x.previous_price ? { date: x.previous_date!, price: x.previous_price } : null,
    changePct: x.previous_price ? (priceChangePct(x.previous_price, x.price)?.toFixed(1) ?? null) : null,
  }));
}
