/** Comparatif des offres au kg, au litre ou à l'unité ; les transferts entre établissements en sont exclus. */
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";
import { groupBy } from "@/lib/cache/memo";
import { and, eq, inArray, isNull, asc, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  addDays,
  comparisonBaseForItem,
  compareOffers,
  normalizedOfferPrice,
  D,
  normalizeStockPrice,
  quantityInBase,
  potentialSaving,
  supplierPriceStats,
  Money,
  type Figure,
} from "@/lib/finance";
import { purchasedQuantitiesUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { listEstablishments } from "@/lib/services/account/structure";
import { parisDate } from "@/lib/team/clock";
import { isUuid, today, orgIsDemo } from "@/lib/services/purchasing/supplier-offers-commun";
import { offersInForce } from "@/lib/services/purchasing/supplier-offers-lecture";

/**
 * Comparatif d'un produit : prix normalisé de chaque offre active, meilleure offre, écart, dernier prix payé normalisé
 * (factures et réceptions des établissements accessibles, transferts exclus) et économie potentielle sur 12 mois (Figure estimée).
 * Les offres masquées et celles d'un fournisseur archivé restent listées mais ne comptent jamais comme meilleure offre (v0.366).
 */
export async function offerComparison(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!isUuid(itemId)) return null;
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) return null;
  return (await compareItems(ctx, [item], dbx))[0]!;
}

/** Comparatif de plusieurs produits en une fois (alertes de hausse, v0.397). Produits d'une autre organisation ignorés. */
export async function offerComparisons(ctx: AccessContext, itemIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const ids = itemIds.filter(isUuid);
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof compareItems>>[number]>();
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, ids)));
  return new Map((await compareItems(ctx, items, dbx)).map((c) => [c.item.id, c]));
}

/** Motif d'exclusion d'une offre du comparatif : on ne peut pas la commander. */
export type OfferExclusion = "masquée" | "fournisseur archivé";

async function compareItems(
  ctx: AccessContext,
  items: (typeof schema.purchaseItems.$inferSelect)[],
  dbx: DB,
  establishmentIds?: string[],
) {
  const ids = items.map((i) => i.id);
  const found = ids.length
    ? await dbx
        .select({
          offer: schema.supplierOffers,
          supplierName: schema.suppliers.name,
          supplierArchivedAt: schema.suppliers.archivedAt,
        })
        .from(schema.supplierOffers)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
        .where(
          and(
            eq(schema.supplierOffers.organizationId, ctx.organizationId),
            inArray(schema.supplierOffers.itemId, ids),
            isNull(schema.supplierOffers.archivedAt),
          ),
        )
        .orderBy(asc(schema.suppliers.name))
    : [];
  const current = new Map(
    (
      await offersInForce(
        ctx,
        found.map((x) => x.offer),
        dbx,
      )
    ).map((o) => [o.id, o]),
  );
  const offersByItem = groupBy(
    found.map((x) => ({ ...x, offer: current.get(x.offer.id)! })),
    (x) => x.offer.itemId,
  );
  // Établissements : ceux demandés (déjà contrôlés par l'appelant), sinon tous ceux accessibles.
  const ests = establishmentIds ?? (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const t = today();
  const [paid, qty, isDemo] = await Promise.all([
    // Dernier prix payé : factures et réceptions seulement (ni catalogue, ni transfert).
    lastPricesUnchecked(ctx, ests, t, ids, dbx, { excludeTransfers: true }),
    purchasedQuantitiesUnchecked(ctx, ests, addDays(t, -365), t, dbx),
    orgIsDemo(ctx, dbx),
  ]);
  return items.map((item) => {
    const base = comparisonBaseForItem(item);
    const all = (offersByItem.get(item.id) ?? []).map((o) => ({
      ...o,
      priceHt: o.offer.priceHt,
      contentQuantity: o.offer.contentQuantity,
      contentUnit: o.offer.contentUnit,
      excluded: (o.supplierArchivedAt
        ? "fournisseur archivé"
        : o.offer.hiddenAt
          ? "masquée"
          : null) as OfferExclusion | null,
    }));
    const cmp = compareOffers(
      all.filter((o) => !o.excluded),
      base,
    );
    const others = all
      .filter((o) => o.excluded)
      .map((o) => {
        const n = normalizedOfferPrice(o, base);
        return {
          offer: o,
          normalized: n.value,
          reason: n.reason,
          best: false,
          gapPct:
            cmp.best && n.value && !cmp.best.isZero()
              ? n.value.minus(cmp.best).div(cmp.best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
              : null,
        };
      });
    const p = paid.get(item.id);
    const lastPaid =
      p && p.source !== "catalogue" ? { ...p, normalized: normalizeStockPrice(p.price, item.unit, base) } : null;
    const q = qty.quantity.get(item.id) ?? new D(0);
    // Produit passé au litre ou au kilo dans l'année : « 30 fûts + 100 L » ne fait pas 130 L, l'économie reste inconnue (CMD-318).
    const unitChanged = !!item.unitConvertedAt && parisDate(item.unitConvertedAt) > addDays(t, -365);
    const qBase = unitChanged ? null : quantityInBase(q, item.unit, base);
    const saving = potentialSaving({
      lastPaidNormalized: lastPaid?.normalized ?? null,
      best: cmp.best,
      quantity12mInBase: qBase,
      unitChanged,
      baseLabel: base.label,
      firstPurchaseDate: qty.first.get(item.id) ?? null,
      today: t,
      isDemo,
    });
    return {
      item,
      base,
      rows: [...cmp.rows, ...others],
      best: cmp.best,
      lastPaid,
      quantity12m: q,
      quantity12mInBase: qBase,
      unitChanged,
      saving,
      offerCount: all.length,
    };
  });
}

/**
 * Produits vendus par au moins deux fournisseurs actifs (offres non masquées), avec leur comparatif (page Comparatif,
 * recommandations). Deux références d'un même fournisseur ne suffisent pas (v0.366).
 */
export async function offersOverview(ctx: AccessContext, dbx: DB = defaultDb, establishmentIds?: string[]) {
  assertPermission(ctx, "purchases.view");
  const O = schema.supplierOffers,
    S = schema.suppliers;
  const counts = await dbx
    .select({ itemId: O.itemId, n: sql<number>`count(distinct ${O.supplierId})::int` })
    .from(O)
    .innerJoin(S, eq(S.id, O.supplierId))
    .where(
      and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt), isNull(O.hiddenAt), isNull(S.archivedAt)),
    )
    .groupBy(O.itemId);
  const ids = counts.filter((c) => c.n >= 2).map((c) => c.itemId);
  if (!ids.length) return [];
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(schema.purchaseItems.id, ids),
        isNull(schema.purchaseItems.archivedAt),
      ),
    )
    .orderBy(asc(ordreNom(schema.purchaseItems.name)));
  return compareItems(ctx, items, dbx, establishmentIds);
}

/** Meilleur prix normalisé de chaque fournisseur pour un produit (sa référence la moins chère), offres commandables seulement. */
function pricesBySupplier(rows: Awaited<ReturnType<typeof compareItems>>[number]["rows"]) {
  const out = new Map<
    string,
    { supplierId: string; supplierName: string; normalized: D; gapPct: D | null; label: string | null }
  >();
  for (const r of rows) {
    if (r.offer.excluded || r.normalized === null) continue;
    const id = r.offer.offer.supplierId;
    const cur = out.get(id);
    if (!cur || r.normalized.lt(cur.normalized))
      out.set(id, {
        supplierId: id,
        supplierName: r.offer.supplierName,
        normalized: r.normalized,
        gapPct: r.gapPct,
        label: r.offer.offer.label,
      });
  }
  return [...out.values()].sort(
    (a, b) => a.normalized.comparedTo(b.normalized) || a.supplierName.localeCompare(b.supplierName, "fr"),
  );
}

/** Mercuriale de plus de STALE_DAYS jours sans nouveau prix : le comparatif peut être faux. */
export const MERCURIALE_STALE_DAYS = 30;

/**
 * Page Comparatif fournisseurs (v0.366) : chiffres clés, une ligne par fournisseur et une ligne par produit comparable.
 * Offres et fournisseurs sont ceux de l'organisation ; prix payés et quantités viennent des établissements demandés
 * (contrôlés par l'appelant). Les économies sont des estimations de gestion (Figure « estimated »), jamais un résultat comptable.
 */
export async function supplierComparison(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const t = today();
  const O = schema.supplierOffers,
    S = schema.suppliers;
  const [compared, suppliers, refs] = await Promise.all([
    offersOverview(ctx, dbx, establishmentIds),
    dbx
      .select()
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.archivedAt)))
      .orderBy(asc(S.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx
      .select({
        supplierId: O.supplierId,
        n: sql<number>`count(*)::int`,
        last: sql<
          string | null
        >`max(coalesce(${O.priceDate}, (${O.updatedAt} at time zone 'Europe/Paris')::date))::text`,
      })
      .from(O)
      .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, O.itemId))
      .where(
        and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt), isNull(schema.purchaseItems.archivedAt)),
      )
      .groupBy(O.supplierId),
  ]);
  const products = compared
    .map((c) => {
      const prices = pricesBySupplier(c.rows);
      const best = prices[0] ?? null;
      const second = prices.find((x) => best && x.supplierId !== best.supplierId) ?? null;
      const paidGapPct =
        c.lastPaid?.normalized && c.best && !c.best.isZero()
          ? c.lastPaid.normalized.minus(c.best).div(c.best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
          : null;
      return {
        item: c.item,
        base: c.base,
        prices,
        best,
        second,
        lastPaid: c.lastPaid,
        paidGapPct,
        quantity12mInBase: c.quantity12mInBase,
        saving: c.saving,
        offerCount: c.offerCount,
        incomparable: c.rows.filter((r) => !r.offer.excluded && r.normalized === null).length,
      };
    })
    .filter((p) => p.prices.length >= 2);
  const stats = supplierPriceStats(
    products.map((p) => ({
      prices: p.prices,
      lastPaidSupplierId: p.lastPaid?.supplierId ?? null,
      saving: p.saving.value,
    })),
  );
  const refBy = new Map(refs.map((r) => [r.supplierId, r]));
  const staleFrom = addDays(t, -MERCURIALE_STALE_DAYS);
  const supplierRows = suppliers
    .filter((s) => refBy.has(s.id))
    .map((s) => {
      const r = refBy.get(s.id)!;
      const st = stats.get(s.id) ?? null;
      return {
        supplier: s,
        references: r.n,
        lastPriceDate: r.last,
        stale: r.last !== null && r.last < staleFrom,
        compared: st?.compared ?? 0,
        cheapest: st?.cheapest ?? 0,
        avgGapPct: st?.avgGapPct ?? null,
        saving: st ? st.saving : Money.zero(),
        savingProducts: st?.savingProducts ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.saving.amount.comparedTo(a.saving.amount) ||
        b.compared - a.compared ||
        a.supplier.name.localeCompare(b.supplier.name, "fr"),
    );
  const withPaid = products.filter((p) => p.paidGapPct !== null);
  const atBest = withPaid.filter((p) => !p.paidGapPct!.gt(0)).length;
  const savings = products.filter((p) => p.saving.value !== null && new D(p.saving.value).gt(0));
  const total = Money.sum(savings.map((p) => Money.of(p.saving.value!)));
  const isDemo = await orgIsDemo(ctx, dbx);
  const totalSaving: Figure = {
    key: "purchases.potential_saving_total",
    label: "Économies possibles sur 12 mois",
    unit: "EUR",
    value: products.some((p) => p.saving.value !== null) ? total.toFixed() : null,
    status: products.some((p) => p.saving.value !== null) ? "estimated" : "missing",
    reliability: !savings.length
      ? products.some((p) => p.saving.value !== null)
        ? "medium"
        : "none"
      : savings.every((p) => p.saving.reliability === "high")
        ? "high"
        : "medium",
    formula:
      "Somme, produit par produit, de (dernier prix payé − meilleure offre) × quantité nette achetée sur 12 mois, quand le prix payé est plus cher",
    sources: ["Offres fournisseurs (mercuriales)", "Factures d'achat et réceptions — module ALTAIR Achats"],
    period: { from: addDays(t, -364), to: t },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings: ["À volume constant.", "Estimation de gestion, pas un résultat comptable."],
  };
  return {
    today: t,
    products,
    suppliers: supplierRows,
    kpis: {
      comparable: products.length,
      withPaid: withPaid.length,
      atBest,
      totalSaving,
      stale: supplierRows.filter((s) => s.stale).length,
    },
  };
}
