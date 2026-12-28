/** Historique des prix d'une offre et report dans le catalogue de commande. */
import { pushTo } from "@/lib/cache/memo";
import { and, eq, ne, isNull, inArray, desc } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, offerUnitPrice } from "@/lib/finance";
import { type OfferRow, today, type Tx, type PriceKind } from "@/lib/services/purchasing/supplier-offers-commun";

type OfferAmount = Pick<OfferRow, "priceHt" | "contentQuantity" | "contentUnit">;
type PricedOffer = OfferAmount & Pick<OfferRow, "id" | "priceDate">;
type OfferPriceSource = "manual" | "import" | "demande_prix";
const samePrice = (offer: OfferAmount, before?: OfferAmount | null) =>
  !!before &&
  new D(before.priceHt).eq(offer.priceHt) &&
  new D(before.contentQuantity).eq(offer.contentQuantity) &&
  before.contentUnit === offer.contentUnit;
const pricePoint = (ctx: AccessContext, offer: PricedOffer, source: OfferPriceSource) => ({
  organizationId: ctx.organizationId,
  offerId: offer.id,
  priceHt: offer.priceHt,
  contentQuantity: offer.contentQuantity,
  contentUnit: offer.contentUnit,
  effectiveDate: offer.priceDate ?? today(),
  source,
  createdBy: ctx.userId,
});

/**
 * Historique des prix d'offre (K-120) : ajoute un point si le prix ou le contenu a changé (ou à la création). Appelée dans la
 * transaction de l'écriture d'origine (droits et organisation déjà vérifiés). Aussi utilisée par l'import de mercuriale.
 */
export async function recordOfferPriceUnchecked(
  tx: Tx | DB,
  ctx: AccessContext,
  offer: OfferRow,
  source: OfferPriceSource,
  before?: OfferAmount | null,
  note: { priceKind?: PriceKind | null; reason?: string | null } = {},
) {
  if (samePrice(offer, before)) return false;
  await tx.insert(schema.supplierOfferPrices).values({
    ...pricePoint(ctx, offer, source),
    priceKind: note.priceKind ?? null,
    reason: note.reason ?? null,
  });
  return true;
}

/** Même historique pour une mercuriale entière, écrit par lots de 500 (C12-121). */
export async function recordOfferPricesUnchecked(
  tx: Tx | DB,
  ctx: AccessContext,
  changes: { offer: PricedOffer; before?: OfferAmount | null }[],
  source: OfferPriceSource,
) {
  const rows = changes.filter((c) => !samePrice(c.offer, c.before)).map((c) => pricePoint(ctx, c.offer, source));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(schema.supplierOfferPrices).values(rows.slice(i, i + 500));
}

/**
 * Offre modifiée à la main chez le fournisseur habituel du produit : son prix ramené à l'unité de stock devient le prix
 * catalogue et un changement de prix est tracé (source « manual »), comme une mercuriale importée. Les hausses de prix
 * et leur alerte en tiennent compte (K-120). Offre d'un autre fournisseur ou contenu non convertible : rien.
 */
export async function syncCatalogFromOfferUnchecked(tx: Tx, ctx: AccessContext, offer: OfferRow) {
  const [item] = await tx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, offer.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item || item.defaultSupplierId !== offer.supplierId) return null;
  if (
    item.supplierRef &&
    offer.supplierRef &&
    item.supplierRef.trim().toLowerCase() !== offer.supplierRef.trim().toLowerCase()
  )
    return null;
  const unit = offerUnitPrice(
    { priceHt: offer.priceHt, contentQuantity: offer.contentQuantity, contentUnit: offer.contentUnit },
    item.unit,
  );
  if (!unit) return null;
  const price = unit.toDecimalPlaces(6, D.ROUND_HALF_UP);
  if (item.catalogPriceHt && new D(item.catalogPriceHt).eq(price)) return null;
  const date = offer.priceDate ?? today();
  await tx
    .update(schema.purchaseItems)
    .set({ catalogPriceHt: price.toFixed(6), catalogPriceDate: date, updatedAt: new Date() })
    .where(eq(schema.purchaseItems.id, item.id));
  await tx.insert(schema.catalogPriceChanges).values({
    organizationId: ctx.organizationId,
    itemId: item.id,
    supplierId: offer.supplierId,
    oldPriceHt: item.catalogPriceHt,
    newPriceHt: price.toFixed(6),
    effectiveDate: date,
    source: "manual",
    createdBy: ctx.userId,
  });
  return { oldPriceHt: item.catalogPriceHt, newPriceHt: price.toFixed(6) };
}

/**
 * Première offre du fournisseur habituel : son prix devient celui de la fiche, comme une mercuriale importée. Sans cela, les
 * recettes et le stock restaient « Donnée manquante » alors que Commander connaissait déjà le prix (C03-335). Une seconde
 * référence du même fournisseur ne change rien à une fiche qui a son prix.
 */
export async function firstOfferPriceUnchecked(tx: Tx, ctx: AccessContext, offer: OfferRow) {
  const O = schema.supplierOffers;
  const [other] = await tx
    .select({ price: schema.purchaseItems.catalogPriceHt })
    .from(O)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, O.itemId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(O.itemId, offer.itemId),
        eq(O.supplierId, offer.supplierId),
        ne(O.id, offer.id),
        isNull(O.archivedAt),
      ),
    )
    .limit(1);
  if (other && new D(other.price ?? 0).gt(0)) return null;
  return syncCatalogFromOfferUnchecked(tx, ctx, offer);
}

/** Historique des prix de plusieurs offres, le plus récent d'abord. */
export async function offerPriceHistory(ctx: AccessContext, offerIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!offerIds.length) return new Map<string, (typeof schema.supplierOfferPrices.$inferSelect)[]>();
  const P = schema.supplierOfferPrices;
  const rows = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.offerId, offerIds)))
    .orderBy(desc(P.effectiveDate), desc(P.createdAt));
  const out = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) pushTo(out, r.offerId, r);
  return out;
}
