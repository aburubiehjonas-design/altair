/** Lecture des offres et du prix en vigueur chez chaque fournisseur. */
import { rangerParNom } from "@/lib/format/ordre";
import { eq, and, isNull, asc, inArray, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { comparisonBase, normalizedOfferPrice, D, offerUnitPrice } from "@/lib/finance";
import { packCountFromName } from "@/lib/purchasing/pack-count";
import { isUuid, type OfferRow, today } from "@/lib/services/purchasing/supplier-offers-commun";

/** Offres actives d'un produit ou d'un fournisseur (archivées comprises sur demande). */
export async function listOffers(
  ctx: AccessContext,
  ref: { itemId?: string; supplierId?: string; includeArchived?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const cond =
    ref.itemId && isUuid(ref.itemId)
      ? eq(schema.supplierOffers.itemId, ref.itemId)
      : ref.supplierId && isUuid(ref.supplierId)
        ? eq(schema.supplierOffers.supplierId, ref.supplierId)
        : null;
  if (!cond) return [];
  return dbx
    .select({
      offer: schema.supplierOffers,
      supplierName: schema.suppliers.name,
      itemName: schema.purchaseItems.name,
      itemUnit: schema.purchaseItems.unit,
    })
    .from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.supplierOffers.itemId))
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        cond,
        ref.includeArchived ? undefined : isNull(schema.supplierOffers.archivedAt),
      ),
    )
    .orderBy(asc(schema.purchaseItems.name), asc(schema.suppliers.name))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.itemName,
        (x) => x.supplierName,
      ),
    );
}

/**
 * Toutes les références actives de l'organisation (page Mercuriales, v0.196), produit et fournisseur non archivés.
 * `supplierId` : ce fournisseur seulement, même archivé, car sa fiche montre encore ses prix et propose de les exporter (C11-135).
 */
export async function listAllOffers(ctx: AccessContext, dbx: DB = defaultDb, supplierId?: string) {
  assertPermission(ctx, "purchases.view");
  const rows = await dbx
    .select({
      offer: schema.supplierOffers,
      supplierName: schema.suppliers.name,
      itemName: schema.purchaseItems.name,
      itemUnit: schema.purchaseItems.unit,
      family: schema.purchaseItems.family,
      vatRate: schema.purchaseItems.vatRate,
    })
    .from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.supplierOffers.itemId))
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        isNull(schema.supplierOffers.archivedAt),
        supplierId ? eq(schema.suppliers.id, supplierId) : isNull(schema.suppliers.archivedAt),
        isNull(schema.purchaseItems.archivedAt),
      ),
    )
    .orderBy(asc(schema.purchaseItems.name), asc(schema.suppliers.name))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.itemName,
        (x) => x.supplierName,
      ),
    );
  return rows.map((r) => {
    const base = comparisonBase(r.itemUnit);
    const n = normalizedOfferPrice(
      { priceHt: r.offer.priceHt, contentQuantity: r.offer.contentQuantity, contentUnit: r.offer.contentUnit },
      base,
    ).value;
    return { ...r, base, normalized: n && n.gt(0) ? n.toDecimalPlaces(6) : null };
  });
}
/** Choix parmi les offres actives d'un même fournisseur pour un produit : référence de la fiche produit, sinon la plus récente. */
export function pickOffer<T extends Pick<OfferRow, "supplierRef" | "priceDate" | "updatedAt">>(
  offers: T[],
  itemSupplierRef: string | null,
): T | null {
  if (!offers.length) return null;
  const ref = itemSupplierRef?.trim().toLowerCase() || null;
  const byRef = ref ? offers.find((o) => o.supplierRef?.trim().toLowerCase() === ref) : undefined;
  if (byRef) return byRef;
  const recency = (o: T) => o.priceDate ?? o.updatedAt.toISOString().slice(0, 10);
  return [...offers].sort(
    (a, b) => recency(b).localeCompare(recency(a)) || b.updatedAt.getTime() - a.updatedAt.getTime(),
  )[0]!;
}

export interface OfferPrice {
  /** Prix HT par unité de stock du produit (6 décimales) ; null si l'unité de l'offre est incompatible ou le prix nul. */
  price: string | null;
  offerId: string;
  label: string | null;
  supplierRef: string | null;
  priceDate: string | null;
  /** Nombre d'offres actives de ce fournisseur pour ce produit (plusieurs références possibles). */
  count: number;
  /** Toutes ses offres actives pour ce produit sont masquées (v0.222) : non proposé dans Commandes. */
  hidden: boolean;
  /** Conditionnement de ce fournisseur en unités de stock (offre au colis), sinon null (v0.225). */
  packSize: string | null;
  packLabel: string | null;
}

/**
 * Prix au colis à venir dans un autre colis (carton de 6 devenant 12 le mois prochain) : jusque-là, c'est l'ancien carton qui se
 * commande. Le nouveau faisait commander le double, à l'ancien prix (CMD-358).
 */
function packInForce(
  next: Pick<OfferRow, "contentQuantity" | "contentUnit" | "orderPackSize" | "packLabel">,
  now: Pick<OfferRow, "contentQuantity" | "contentUnit">,
): Partial<Pick<OfferRow, "orderPackSize" | "packLabel">> {
  const size = new D(now.contentQuantity);
  if (!next.orderPackSize || !new D(next.orderPackSize).eq(next.contentQuantity)) return {};
  if (now.contentUnit !== next.contentUnit || !size.gt(1) || size.eq(next.orderPackSize)) return {};
  // « Carton de 12 » ne nomme pas le carton de 6 encore livré.
  const named = packCountFromName(next.packLabel);
  return { orderPackSize: now.contentQuantity, ...(named && !size.eq(named) ? { packLabel: "Colis" } : {}) };
}

/**
 * Prix daté du futur (mercuriale à venir) : jusqu'à ce jour, le prix d'avant reste celui des commandes et du comparatif (C03-025).
 * Une offre sans prix antérieur garde le sien. Les offres sont déjà filtrées par organisation.
 */
export async function offersInForce(ctx: AccessContext, offers: OfferRow[], dbx: DB): Promise<OfferRow[]> {
  const now = today();
  const upcoming = offers.filter((o) => o.priceDate && o.priceDate > now).map((o) => o.id);
  if (!upcoming.length) return offers;
  const P = schema.supplierOfferPrices;
  const history = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.offerId, upcoming), lte(P.effectiveDate, now)))
    .orderBy(asc(P.effectiveDate), asc(P.createdAt));
  const inForce = new Map(history.map((h) => [h.offerId, h]));
  return offers.map((o) => {
    const h = inForce.get(o.id);
    return h
      ? {
          ...o,
          priceHt: h.priceHt,
          contentQuantity: h.contentQuantity,
          contentUnit: h.contentUnit,
          priceDate: h.effectiveDate,
          ...packInForce(o, h),
        }
      : o;
  });
}

/**
 * Prix des offres actives d'UN fournisseur pour des produits (préremplissage des bons de commande, K-122, FIN-PURCH-006).
 * Plusieurs offres actives pour un produit : celle dont la référence correspond à la référence fournisseur de la fiche produit
 * (casse ignorée), sinon la plus récente (date du prix, à défaut dernière modification). Les offres sont propres à
 * l'organisation, pas à un établissement : l'appelant a déjà contrôlé l'établissement de la commande.
 */
export async function offerPricesFor(
  ctx: AccessContext,
  supplierId: string,
  items: { id: string; unit: string; supplierRef: string | null }[],
  dbx: DB = defaultDb,
): Promise<Map<string, OfferPrice>> {
  if (!isUuid(supplierId)) {
    assertPermission(ctx, "purchases.view");
    return new Map();
  }
  return (await offerPricesForSuppliers(ctx, [supplierId], items, dbx)).get(supplierId) ?? new Map();
}

/**
 * Prix de plusieurs fournisseurs en UNE requête (v0.257) : Commander chargeait une requête par fournisseur (47 chez le pilote,
 * chacune avec ~900 produits) puis parcourait toutes les offres pour chaque produit. Offres groupées par fournisseur et produit.
 */
export async function offerPricesForSuppliers(
  ctx: AccessContext,
  supplierIds: string[],
  items: { id: string; unit: string; supplierRef: string | null }[],
  dbx: DB = defaultDb,
): Promise<Map<string, Map<string, OfferPrice>>> {
  assertPermission(ctx, "purchases.view");
  const result = new Map<string, Map<string, OfferPrice>>();
  const ids = supplierIds.filter(isUuid);
  if (!ids.length || !items.length) return result;
  const wanted = new Map(items.map((i) => [i.id, i]));
  const rows = await dbx
    .select()
    .from(schema.supplierOffers)
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        inArray(schema.supplierOffers.supplierId, ids),
        isNull(schema.supplierOffers.archivedAt),
      ),
    );
  const current = await offersInForce(
    ctx,
    rows.filter((o) => wanted.has(o.itemId)),
    dbx,
  );
  const grouped = new Map<string, Map<string, OfferRow[]>>();
  for (const o of current) {
    const bySup = grouped.get(o.supplierId) ?? new Map<string, OfferRow[]>();
    grouped.set(o.supplierId, bySup);
    const l = bySup.get(o.itemId);
    if (l) l.push(o);
    else bySup.set(o.itemId, [o]);
  }
  for (const sid of ids) {
    const out = new Map<string, OfferPrice>();
    result.set(sid, out);
    for (const [itemId, mine] of grouped.get(sid) ?? []) {
      const item = wanted.get(itemId)!;
      const visible = mine.filter((o) => !o.hiddenAt);
      const chosen = pickOffer(visible.length ? visible : mine, item.supplierRef);
      if (!chosen) continue;
      const price = offerUnitPrice(
        { priceHt: chosen.priceHt, contentQuantity: chosen.contentQuantity, contentUnit: chosen.contentUnit },
        item.unit,
      );
      const content = offerPackSize(chosen, item.unit);
      out.set(item.id, {
        price: price?.toFixed(6) ?? null,
        offerId: chosen.id,
        label: chosen.label,
        supplierRef: chosen.supplierRef,
        priceDate: chosen.priceDate,
        count: mine.length,
        hidden: !visible.length,
        packSize: content,
        packLabel: content ? (chosen.packLabel ?? (chosen.orderPackSize ? "Colis" : null)) : null,
      });
    }
  }
  return result;
}

/** Colis d'une offre en unités de stock : le conditionnement saisi (v0.417), sinon le colis venu de l'import (v0.225). */
export function offerPackSize(
  o: Pick<OfferRow, "contentQuantity" | "contentUnit" | "packLabel" | "orderPackSize">,
  itemUnit: string,
): string | null {
  if (o.orderPackSize && new D(o.orderPackSize).gt(0)) return new D(o.orderPackSize).toFixed(4);
  if (o.contentUnit !== itemUnit) return null;
  const q = new D(o.contentQuantity);
  // Ancien colis de plus d'une unité (prix au colis).
  if (q.gt(1)) return q.toFixed(4);
  // Prix à l'unité avec un nom de colis (v0.420, bug porteur) : « x20 » ou « Caisse de 20 » donne le colis ; sans nombre, c'est le
  // conditionnement de la fiche produit qui compte (avant, un libellé forçait un colis de 1 : 0,56 € « / x20 » au lieu de 11,20 €).
  const n = packCountFromName(o.packLabel);
  return n ? new D(n).toFixed(4) : null;
}
