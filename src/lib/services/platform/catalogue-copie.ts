import { and, eq, inArray, isNull, sql, asc } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { offerUnitPrice } from "@/lib/finance/supplier-offers";
import { type Tx, todayParis } from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import {
  type CatalogItemRow,
  allowedSuppliers,
  O,
  type PSupplier,
  type POffer,
  hiddenSuppliers,
  SHARED_SUPPLIER_FIELDS,
  type SupplierValues,
  refKey,
} from "@/lib/services/platform/catalogue-commun";

export const AP = () => schema.platformOfferAccountPrices;
/** Prix propres à un compte (v0.302) : prix de la base → prix HT de ce compte. Absent = prix de la base. */
export async function accountPrices(
  tx: Tx | DB,
  organizationId: string,
  offerIds?: string[],
): Promise<Map<string, string>> {
  if (offerIds && !offerIds.length) return new Map();
  const rows = await tx
    .select({ id: AP().offerId, p: AP().priceHt })
    .from(AP())
    .where(and(eq(AP().organizationId, organizationId), offerIds ? inArray(AP().offerId, offerIds) : undefined));
  return new Map(rows.map((r) => [r.id, r.p]));
}
/** Comptes qui ont leur propre prix pour un prix de la base : compte → prix HT. */
export async function pricesOfOffer(tx: Tx | DB, offerId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ org: AP().organizationId, p: AP().priceHt })
    .from(AP())
    .where(eq(AP().offerId, offerId));
  return new Map(rows.map((r) => [r.org, r.p]));
}
export const withPrice = <T extends { priceHt: string }>(o: T, p: string | undefined): T =>
  p ? { ...o, priceHt: p } : o;

/**
 * Ajoute des produits de la base dans une organisation (sans doublon nom + unité ; un produit identique non relié est relié).
 * Compte limité à certains fournisseurs (v0.230) : seulement les produits qu'un de ses fournisseurs vend dans la base.
 */
export async function addItemsToOrganization(
  tx: Tx,
  organizationId: string,
  items: CatalogItemRow[],
  userId: string | null,
): Promise<number> {
  const allowed = await allowedSuppliers(tx, organizationId);
  let list = items;
  if (allowed) {
    if (!allowed.size || !items.length) return 0;
    const sold = await tx
      .selectDistinct({ id: O().itemId })
      .from(O())
      .where(
        and(
          isNull(O().archivedAt),
          inArray(
            O().itemId,
            items.map((i) => i.id),
          ),
          inArray(O().supplierId, [...allowed]),
        ),
      );
    const ok = new Set(sold.map((r) => r.id));
    list = items.filter((i) => ok.has(i.id));
  }
  let added = 0;
  const I = schema.purchaseItems;
  for (const c of list) {
    const [same] = await tx
      .select({ id: I.id, link: I.platformItemId, vat: I.vatRate })
      .from(I)
      .where(
        and(eq(I.organizationId, organizationId), eq(I.unit, c.unit), sql`lower(${I.name}) = ${c.name.toLowerCase()}`),
      )
      .limit(1);
    if (same) {
      if (!same.link)
        await tx
          .update(I)
          .set({ platformItemId: c.id, ...(same.vat === null && c.vatRate !== null ? { vatRate: c.vatRate } : {}) })
          .where(eq(I.id, same.id));
      continue;
    }
    await tx.insert(I).values({
      organizationId,
      name: c.name,
      unit: c.unit,
      category: c.category,
      family: c.family,
      packLabel: c.packLabel,
      packSize: c.packSize,
      vatRate: c.vatRate,
      platformItemId: c.id,
    });
    added++;
  }
  if (added)
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "product.platform_add",
      entityType: "organization",
      entityId: organizationId,
      after: { added, source: "base_achats_altair" },
    });
  return added;
}

/** Auteur des lignes créées chez un restaurant : l'utilisateur de l'action, sinon le propriétaire du restaurant. */
async function authorFor(tx: Tx, organizationId: string, userId: string | null): Promise<string | null> {
  if (userId) return userId;
  const [m] = await tx
    .select({ u: schema.memberships.userId })
    .from(schema.memberships)
    .where(eq(schema.memberships.organizationId, organizationId))
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  return m?.u ?? null;
}

/**
 * Ajoute des fournisseurs et des prix de la base chez un restaurant, en une passe : fournisseur de même nom relié (jamais
 * modifié), prix seulement sur un produit relié de même unité, prix déjà présent relié. Les produits sans fournisseur habituel
 * reçoivent le moins cher comme fournisseur habituel et prix catalogue.
 */
export async function addSuppliersAndOffers(
  tx: Tx,
  organizationId: string,
  suppliersIn: PSupplier[],
  offersIn: POffer[],
  userId: string | null,
) {
  const allowed = await allowedSuppliers(tx, organizationId);
  // Fournisseurs masqués pour ce restaurant (v0.288) : ni fiche ni prix tant qu'ils restent cochés.
  const masked = await hiddenSuppliers(tx, organizationId);
  const ok = (id: string) => (!allowed || allowed.has(id)) && !masked.has(id);
  const suppliers = suppliersIn.filter((s) => ok(s.id));
  let offers = offersIn.filter((o) => ok(o.supplierId));
  // Prix réservés à certains restaurants (v0.259) : seulement si ce compte est coché.
  const reserved = offers.filter((o) => o.restricted);
  if (reserved.length) {
    const A = schema.platformOfferAssignments;
    const ok = new Set(
      (
        await tx
          .select({ id: A.offerId })
          .from(A)
          .where(
            and(
              eq(A.organizationId, organizationId),
              inArray(
                A.offerId,
                reserved.map((o) => o.id),
              ),
            ),
          )
      ).map((r) => r.id),
    );
    offers = offers.filter((o) => !o.restricted || ok.has(o.id));
  }
  if (!suppliers.length && !offers.length) return { suppliers: 0, offers: 0 };
  // Compte limité : les produits de ses fournisseurs arrivent avec eux.
  if (allowed && offers.length) {
    const its = await tx
      .select()
      .from(schema.platformCatalogItems)
      .where(
        and(
          isNull(schema.platformCatalogItems.archivedAt),
          isNull(schema.platformCatalogItems.hiddenAt),
          inArray(schema.platformCatalogItems.id, [...new Set(offers.map((o) => o.itemId))]),
        ),
      );
    await addItemsToOrganization(tx, organizationId, its, userId);
  }
  const author = await authorFor(tx, organizationId, userId);
  if (!author) return { suppliers: 0, offers: 0 };
  const RS = schema.suppliers,
    RI = schema.purchaseItems,
    RO = schema.supplierOffers;
  const own = await tx
    .select({ id: RS.id, name: RS.name, link: RS.platformSupplierId, archivedAt: RS.archivedAt })
    .from(RS)
    .where(eq(RS.organizationId, organizationId));
  const byLink = new Map(own.filter((r) => r.link && !r.archivedAt).map((r) => [r.link!, r.id]));
  const byName = new Map(own.map((r) => [r.name.toLowerCase(), r]));
  let addedSuppliers = 0;
  for (const s of suppliers) {
    if (byLink.has(s.id)) continue;
    const same = byName.get(s.name.toLowerCase());
    if (same) {
      if (!same.link && !same.archivedAt) {
        await tx.update(RS).set({ platformSupplierId: s.id }).where(eq(RS.id, same.id));
        byLink.set(s.id, same.id);
      }
      continue;
    }
    const values = Object.fromEntries(SHARED_SUPPLIER_FIELDS.map((f) => [f, s[f]])) as SupplierValues;
    const [row] = await tx
      .insert(RS)
      .values({ ...values, organizationId, platformSupplierId: s.id, createdBy: author })
      .returning({ id: RS.id });
    byLink.set(s.id, row!.id);
    byName.set(s.name.toLowerCase(), { id: row!.id, name: s.name, link: s.id, archivedAt: null });
    addedSuppliers++;
  }
  let addedOffers = 0;
  if (offers.length) {
    const items = await tx
      .select({
        id: RI.id,
        link: RI.platformItemId,
        unit: RI.unit,
        defaultSupplierId: RI.defaultSupplierId,
        catalogPriceHt: RI.catalogPriceHt,
      })
      .from(RI)
      .where(
        and(
          eq(RI.organizationId, organizationId),
          isNull(RI.archivedAt),
          inArray(RI.platformItemId, [...new Set(offers.map((o) => o.itemId))]),
        ),
      );
    const itemByLink = new Map(items.map((i) => [i.link!, i]));
    const current = items.length
      ? await tx
          .select({
            id: RO.id,
            itemId: RO.itemId,
            supplierId: RO.supplierId,
            ref: RO.supplierRef,
            link: RO.platformOfferId,
          })
          .from(RO)
          .where(
            and(
              eq(RO.organizationId, organizationId),
              isNull(RO.archivedAt),
              inArray(
                RO.itemId,
                items.map((i) => i.id),
              ),
            ),
          )
      : [];
    const key = (itemId: string, supplierId: string, ref: string | null) => `${itemId}|${supplierId}|${refKey(ref)}`;
    const byKey = new Map(current.map((o) => [key(o.itemId, o.supplierId, o.ref), o]));
    const linkedOffers = new Set(current.map((o) => o.link).filter(Boolean));
    // Prix masqués pour ce restaurant (v0.262) : il les reçoit déjà masqués dans Commander.
    const H = schema.platformOfferHidden;
    const masked = new Set(
      (
        await tx
          .select({ id: H.offerId })
          .from(H)
          .where(
            and(
              eq(H.organizationId, organizationId),
              inArray(
                H.offerId,
                offers.map((o) => o.id),
              ),
            ),
          )
      ).map((r) => r.id),
    );
    // Prix propre à ce compte (v0.302), sinon celui de la base.
    const ownPrice = await accountPrices(
      tx,
      organizationId,
      offers.map((o) => o.id),
    );
    const fresh: (typeof RO.$inferInsert)[] = [];
    for (const o of offers) {
      if (linkedOffers.has(o.id)) continue;
      const supplierId = byLink.get(o.supplierId),
        it = itemByLink.get(o.itemId);
      if (!supplierId || !it || it.unit !== o.contentUnit) continue;
      const k = key(it.id, supplierId, o.supplierRef);
      const same = byKey.get(k);
      if (same) {
        if (!same.link) await tx.update(RO).set({ platformOfferId: o.id }).where(eq(RO.id, same.id));
        continue;
      }
      byKey.set(k, { id: "", itemId: it.id, supplierId, ref: o.supplierRef, link: o.id });
      fresh.push({
        organizationId,
        itemId: it.id,
        supplierId,
        supplierRef: o.supplierRef,
        label: o.label,
        priceHt: ownPrice.get(o.id) ?? o.priceHt,
        contentQuantity: o.contentQuantity,
        contentUnit: o.contentUnit,
        packLabel: o.packLabel,
        priceDate: o.priceDate ?? todayParis(),
        source: "import",
        platformOfferId: o.id,
        createdBy: author,
        hiddenAt: masked.has(o.id) ? new Date() : null,
      });
    }
    for (let i = 0; i < fresh.length; i += 500) {
      const rows = await tx
        .insert(RO)
        .values(fresh.slice(i, i + 500))
        .returning();
      await tx.insert(schema.supplierOfferPrices).values(
        rows.map((r) => ({
          organizationId,
          offerId: r.id,
          priceHt: r.priceHt,
          contentQuantity: r.contentQuantity,
          contentUnit: r.contentUnit,
          effectiveDate: r.priceDate ?? todayParis(),
          source: "import",
          createdBy: author,
        })),
      );
      // Produit sans fournisseur habituel : le prix le moins cher (ramené à son unité) devient son prix catalogue.
      const best = new Map<string, { supplierId: string; unit: D; date: string; ref: string | null }>();
      for (const r of rows) {
        const it = items.find((x) => x.id === r.itemId)!;
        if (it.defaultSupplierId || it.catalogPriceHt) continue;
        const u = offerUnitPrice(
          { priceHt: r.priceHt, contentQuantity: r.contentQuantity, contentUnit: r.contentUnit },
          it.unit,
        );
        if (!u) continue;
        const cur = best.get(it.id);
        if (!cur || u.lt(cur.unit))
          best.set(it.id, { supplierId: r.supplierId, unit: u, date: r.priceDate ?? todayParis(), ref: r.supplierRef });
      }
      for (const [itemId, b] of best) {
        await tx
          .update(RI)
          .set({
            defaultSupplierId: b.supplierId,
            supplierRef: b.ref,
            catalogPriceHt: b.unit.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6),
            catalogPriceDate: b.date,
            updatedAt: new Date(),
          })
          .where(eq(RI.id, itemId));
        const it = items.find((x) => x.id === itemId)!;
        it.defaultSupplierId = b.supplierId;
        it.catalogPriceHt = b.unit.toFixed(6);
      }
      addedOffers += rows.length;
    }
  }
  if (addedSuppliers || addedOffers)
    await writeAudit(tx, {
      organizationId,
      userId: author,
      action: "supplier.platform_add",
      entityType: "organization",
      entityId: organizationId,
      after: { suppliers: addedSuppliers, offers: addedOffers, source: "base_achats_altair" },
    });
  return { suppliers: addedSuppliers, offers: addedOffers };
}
