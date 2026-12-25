import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { offerUnitPrice } from "@/lib/finance/supplier-offers";
import { type Tx, todayParis } from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import {
  type SupplierValues,
  SHARED_SUPPLIER_FIELDS,
  sameField,
  type SField,
  type OfferValues,
  type POffer,
  sameOffer,
  refKey,
  O,
} from "@/lib/services/platform/catalogue-commun";
import { pricesOfOffer, withPrice } from "@/lib/services/platform/catalogue-copie";

/* ───────────── Report des modifications ───────────── */

/** Reporte une fiche modifiée, champ par champ, chez les restaurants qui ont encore l'ancienne valeur de ce champ. */
export async function propagateSupplierUpdate(
  tx: Tx,
  before: SupplierValues & { id: string },
  after: SupplierValues,
  userId: string,
): Promise<number> {
  const RS = schema.suppliers;
  const changed = SHARED_SUPPLIER_FIELDS.filter((f) => !sameField(f, before[f], after[f]));
  if (!changed.length) return 0;
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.platformSupplierId, before.id), isNull(RS.archivedAt)));
  let n = 0;
  for (const r of linked) {
    const patch: Partial<typeof RS.$inferInsert> = {};
    for (const f of changed) if (sameField(f, r[f], before[f])) (patch as Record<string, unknown>)[f] = after[f];
    if (patch.name) {
      const [clash] = await tx
        .select({ id: RS.id })
        .from(RS)
        .where(
          and(
            eq(RS.organizationId, r.organizationId),
            ne(RS.id, r.id),
            sql`lower(${RS.name}) = ${patch.name.toLowerCase()}`,
          ),
        )
        .limit(1);
      if (clash) delete patch.name;
    }
    if (!Object.keys(patch).length) continue;
    await tx.update(RS).set(patch).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier.update",
      entityType: "supplier",
      entityId: r.id,
      before: Object.fromEntries(Object.keys(patch).map((k) => [k, r[k as SField]])),
      after: { ...patch, source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

/** Écrit un prix de la base chez un restaurant (prix, historique, prix catalogue du fournisseur habituel, journal). */
export async function applyRestaurantOffer(
  tx: Tx,
  r: typeof schema.supplierOffers.$inferSelect,
  after: OfferValues,
  userId: string,
) {
  const RO = schema.supplierOffers,
    RI = schema.purchaseItems;
  const date = after.priceDate ?? todayParis();
  await tx
    .update(RO)
    .set({
      supplierRef: after.supplierRef,
      label: after.label,
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      packLabel: after.packLabel,
      priceDate: date,
      source: "import",
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(eq(RO.id, r.id));
  const priceMoved = !new D(r.priceHt).eq(after.priceHt) || !new D(r.contentQuantity).eq(after.contentQuantity);
  if (priceMoved) {
    await tx.insert(schema.supplierOfferPrices).values({
      organizationId: r.organizationId,
      offerId: r.id,
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      contentUnit: r.contentUnit,
      effectiveDate: date,
      source: "import",
      createdBy: userId,
    });
    const [it] = await tx.select().from(RI).where(eq(RI.id, r.itemId));
    const unit =
      it && it.defaultSupplierId === r.supplierId
        ? offerUnitPrice(
            { priceHt: after.priceHt, contentQuantity: after.contentQuantity, contentUnit: r.contentUnit },
            it.unit,
          )
        : null;
    if (it && unit && !(it.catalogPriceHt && new D(it.catalogPriceHt).eq(unit.toDecimalPlaces(6, D.ROUND_HALF_UP)))) {
      const price = unit.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6);
      await tx
        .update(RI)
        .set({ catalogPriceHt: price, catalogPriceDate: date, updatedAt: new Date() })
        .where(eq(RI.id, it.id));
      await tx.insert(schema.catalogPriceChanges).values({
        organizationId: r.organizationId,
        itemId: it.id,
        supplierId: r.supplierId,
        oldPriceHt: it.catalogPriceHt,
        newPriceHt: price,
        effectiveDate: date,
        source: "import",
        fileName: "Base Achats ALTAIR",
        createdBy: userId,
      });
    }
  }
  await writeAudit(tx, {
    organizationId: r.organizationId,
    userId,
    action: "supplier_offer.update",
    entityType: "supplier_offer",
    entityId: r.id,
    before: { priceHt: r.priceHt, contentQuantity: r.contentQuantity, supplierRef: r.supplierRef },
    after: {
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      supplierRef: after.supplierRef,
      source: "base_achats_altair",
    },
  });
}

/**
 * Reporte un prix modifié chez les restaurants qui ne l'ont pas changé ; historique et prix catalogue suivent. Un compte qui a
 * son propre prix (v0.302) le garde : seuls la référence, le libellé et le conditionnement le suivent.
 */
export async function propagateOfferUpdate(
  tx: Tx,
  before: POffer,
  after: OfferValues,
  userId: string,
): Promise<number> {
  const RO = schema.supplierOffers;
  if (sameOffer(before, after) && (before.label ?? null) === (after.label ?? null)) return 0;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.platformOfferId, before.id), isNull(RO.archivedAt)));
  const own = linked.length ? await pricesOfOffer(tx, before.id) : new Map<string, string>();
  let n = 0;
  for (const r of linked) {
    const p = own.get(r.organizationId);
    const b = withPrice(before, p),
      a = withPrice(after, p);
    if (!sameOffer(r, b) || r.contentUnit !== a.contentUnit) continue;
    if (sameOffer(r, a) && (r.label ?? null) === (a.label ?? null)) continue;
    if (refKey(a.supplierRef) !== refKey(r.supplierRef)) {
      const [clash] = await tx
        .select({ id: RO.id })
        .from(RO)
        .where(
          and(
            eq(RO.itemId, r.itemId),
            eq(RO.supplierId, r.supplierId),
            ne(RO.id, r.id),
            isNull(RO.archivedAt),
            sql`lower(coalesce(${RO.supplierRef}, '')) = ${refKey(a.supplierRef)}`,
          ),
        )
        .limit(1);
      if (clash) continue;
    }
    await applyRestaurantOffer(tx, r, a, userId);
    n++;
  }
  return n;
}

/** Retire un prix supprimé de la base chez les restaurants qui ne l'ont pas changé. */
export async function propagateOfferDelete(tx: Tx, offer: POffer, userId: string): Promise<number> {
  const RO = schema.supplierOffers;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.platformOfferId, offer.id), isNull(RO.archivedAt)));
  const own = linked.length ? await pricesOfOffer(tx, offer.id) : new Map<string, string>();
  let n = 0;
  for (const r of linked) {
    if (!sameOffer(r, withPrice(offer, own.get(r.organizationId)))) continue;
    await tx
      .update(RO)
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(RO.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier_offer.archive",
      entityType: "supplier_offer",
      entityId: r.id,
      after: { source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

/** Archive les prix d'un produit de la base (produit supprimé) et les retire chez les restaurants. */
export async function archiveOffersOfItem(tx: Tx, itemId: string, userId: string): Promise<number> {
  const rows = await tx
    .update(O())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(and(eq(O().itemId, itemId), isNull(O().archivedAt)))
    .returning();
  let n = 0;
  for (const o of rows) n += await propagateOfferDelete(tx, o, userId);
  return n;
}
