import { ordreNom } from "@/lib/db/contient";
import { eq, and, isNull, inArray, sql, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { PlatformActionError } from "@/lib/services/platform/platform";
import {
  type Meta,
  assertCatalogManager,
  subscriberIds,
  type Tx,
} from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import { loadOffer, O, S, type PSupplier, allowedSuppliers } from "@/lib/services/platform/catalogue-commun";
import { addSuppliersAndOffers } from "@/lib/services/platform/catalogue-copie";

/**
 * Restaurants qui peuvent utiliser un prix de la base (v0.259, demande du porteur du 07/12/2026) : « tous » (par défaut) ou
 * « seulement ceux cochés ». Un restaurant coché reçoit aussitôt le prix (et le fournisseur, le produit s'il ne les a pas) ;
 * un restaurant décoché le perd (prix relié archivé, même s'il l'avait modifié : c'est le choix de l'administration).
 */
export async function setCatalogOfferRestaurantsUnscoped(
  userId: string,
  offerId: string,
  input: { restricted: boolean; organizationIds: string[] },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(input.organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const offer = await loadOffer(tx, offerId);
    const subscribers = new Set(await subscriberIds(tx));
    const chosen = ids.filter((x) => subscribers.has(x));
    if (input.restricted && !chosen.length)
      throw new PlatformActionError("Cochez au moins un restaurant, ou choisissez « Tous les restaurants ».");
    const A = schema.platformOfferAssignments,
      RO = schema.supplierOffers;
    const before = offer.restricted
      ? new Set((await tx.select({ id: A.organizationId }).from(A).where(eq(A.offerId, offerId))).map((r) => r.id))
      : subscribers;
    await tx
      .update(O())
      .set({ restricted: input.restricted, updatedBy: userId, updatedAt: new Date() })
      .where(eq(O().id, offerId));
    await tx.delete(A).where(eq(A.offerId, offerId));
    if (input.restricted)
      await tx.insert(A).values(chosen.map((organizationId) => ({ offerId, organizationId, createdBy: userId })));
    const after = input.restricted ? new Set(chosen) : subscribers;
    // Retraits : le prix relié est archivé chez les restaurants décochés.
    let removed = 0;
    const linked = await tx
      .select()
      .from(RO)
      .where(and(eq(RO.platformOfferId, offerId), isNull(RO.archivedAt)));
    for (const r of linked) {
      if (after.has(r.organizationId)) continue;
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
        after: { source: "base_achats_altair", reason: "restaurant_non_autorise" },
      });
      removed++;
    }
    // Ajouts : restaurants nouvellement autorisés.
    let added = 0;
    const [supplier] = await tx.select().from(S()).where(eq(S().id, offer.supplierId));
    const fresh = { ...offer, restricted: input.restricted };
    for (const org of after)
      if (!before.has(org) || !linked.some((r) => r.organizationId === org))
        added += (await addSuppliersAndOffers(tx, org, supplier ? [supplier] : [], [fresh], userId)).offers;
    const out = {
      restricted: input.restricted,
      restaurants: input.restricted ? chosen.length : subscribers.size,
      added,
      removed,
    };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_restaurants",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { ...out, organizationIds: chosen },
    });
    return out;
  });
}

/**
 * Restaurants pour lesquels un prix de la base est masqué dans Commander (v0.262, demande du porteur du 08/12/2026 :
 * « quand je masque […] sélectionner ceux à qui c'est masqué et ceux à qui c'est pas masqué »).
 */
export async function offerHiddenRestaurantsUnscoped(userId: string, offerIds: string[], dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(offerIds.filter((x) => z.string().uuid().safeParse(x).success))];
  const H = schema.platformOfferHidden;
  const rows = ids.length
    ? await dbx.select({ offerId: H.offerId, orgId: H.organizationId }).from(H).where(inArray(H.offerId, ids))
    : [];
  const hiddenByOffer = new Map<string, string[]>();
  for (const r of rows) hiddenByOffer.set(r.offerId, [...(hiddenByOffer.get(r.offerId) ?? []), r.orgId]);
  const clients = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(ordreNom(schema.organizations.name)));
  return { clients, hiddenByOffer };
}

/**
 * Masque un prix de la base dans Commander pour les restaurants cochés, et le montre aux autres (v0.262). Le prix reste dans
 * leur mercuriale (« Masqué dans Commandes ») ; un restaurant qui le reçoit plus tard le reçoit masqué s'il est coché.
 */
export async function setOfferHiddenRestaurantsUnscoped(
  userId: string,
  offerId: string,
  organizationIds: string[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    await loadOffer(tx, offerId);
    const subscribers = new Set(await subscriberIds(tx));
    const chosen = new Set(ids.filter((x) => subscribers.has(x)));
    const H = schema.platformOfferHidden,
      RO = schema.supplierOffers;
    await tx.delete(H).where(eq(H.offerId, offerId));
    if (chosen.size)
      await tx.insert(H).values([...chosen].map((organizationId) => ({ offerId, organizationId, createdBy: userId })));
    let changed = 0;
    const linked = await tx
      .select()
      .from(RO)
      .where(and(eq(RO.platformOfferId, offerId), isNull(RO.archivedAt)));
    for (const r of linked) {
      const want = chosen.has(r.organizationId);
      if (!!r.hiddenAt === want) continue;
      await tx
        .update(RO)
        .set({ hiddenAt: want ? new Date() : null, updatedBy: userId, updatedAt: new Date() })
        .where(eq(RO.id, r.id));
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId,
        action: want ? "supplier_offer.hide" : "supplier_offer.show",
        entityType: "supplier_offer",
        entityId: r.id,
        after: { source: "base_achats_altair", hidden: want },
      });
      changed++;
    }
    const out = { hidden: chosen.size, total: subscribers.size, changed };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_hidden",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { ...out, organizationIds: [...chosen] },
    });
    return out;
  });
}

/** Fiche reliée archivée chez ce restaurant (masquée) : historique gardé, plus proposée dans Commander. */
export async function hideSupplierForOrg(
  tx: Tx,
  supplierId: string,
  organizationId: string,
  userId: string,
): Promise<number> {
  const RS = schema.suppliers;
  let n = 0;
  for (const r of await tx
    .select()
    .from(RS)
    .where(and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, supplierId), isNull(RS.archivedAt)))) {
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "supplier.platform_hide",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair", hidden: true },
    });
    n++;
  }
  return n;
}

/** Fiche revenue chez ce restaurant (désarchivée ou ajoutée avec ses prix), sauf compte limité qui ne l'a pas cochée. */
export async function showSupplierForOrg(
  tx: Tx,
  base: PSupplier,
  organizationId: string,
  userId: string,
): Promise<number> {
  const RS = schema.suppliers;
  const allowed = await allowedSuppliers(tx, organizationId);
  if (allowed && !allowed.has(base.id)) return 0;
  let changed = 0;
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, base.id)));
  const archived = linked.filter((x) => x.archivedAt);
  if (archived.length && !linked.some((x) => !x.archivedAt)) {
    const r = archived.sort((a, b) => b.archivedAt!.getTime() - a.archivedAt!.getTime())[0]!;
    await tx.update(RS).set({ archivedAt: null }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "supplier.platform_show",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair", hidden: false },
    });
    changed++;
  }
  const offers = await tx
    .select({ o: O() })
    .from(O())
    .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
    .where(and(isNull(O().archivedAt), isNull(schema.platformCatalogItems.archivedAt), eq(O().supplierId, base.id)));
  const added = await addSuppliersAndOffers(
    tx,
    organizationId,
    [base],
    offers.map((r) => r.o),
    userId,
  );
  return changed + (added.suppliers ? 1 : 0);
}

/**
 * Restaurants pour lesquels un fournisseur de la base est masqué (v0.288, demande du porteur du 08/12/2026 : « sur chaque
 * fournisseur, masqué pour un restaurant ou non, ou plusieurs »).
 */
export async function supplierHiddenRestaurantsUnscoped(userId: string, supplierIds: string[], dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(supplierIds.filter((x) => z.string().uuid().safeParse(x).success))];
  const H = schema.platformSupplierHidden;
  const rows = ids.length
    ? await dbx.select({ supplierId: H.supplierId, orgId: H.organizationId }).from(H).where(inArray(H.supplierId, ids))
    : [];
  const hiddenBySupplier = new Map<string, string[]>();
  for (const r of rows) hiddenBySupplier.set(r.supplierId, [...(hiddenBySupplier.get(r.supplierId) ?? []), r.orgId]);
  const clients = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(ordreNom(schema.organizations.name)));
  return { clients, hiddenBySupplier };
}

/**
 * Masque un fournisseur de la base pour les restaurants cochés et le montre aux autres (v0.288). Masqué : sa fiche est
 * archivée chez eux (commandes et factures gardées, plus proposé dans Commander) et ne leur revient pas. Démasqué : sa fiche
 * revient (désarchivée ou ajoutée avec ses prix), sauf pour un compte limité à des fournisseurs qui ne l'a pas coché.
 */
export async function setSupplierHiddenRestaurantsUnscoped(
  userId: string,
  supplierId: string,
  organizationIds: string[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  if (!z.string().uuid().safeParse(supplierId).success)
    throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
  const ids = [...new Set(organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const [base] = await tx
      .select()
      .from(S())
      .where(and(eq(S().id, supplierId), isNull(S().archivedAt)));
    if (!base) throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
    const subscribers = await subscriberIds(tx);
    const chosen = new Set(ids.filter((x) => subscribers.includes(x)));
    const H = schema.platformSupplierHidden;
    const before = new Set(
      (await tx.select({ id: H.organizationId }).from(H).where(eq(H.supplierId, supplierId))).map((r) => r.id),
    );
    await tx.delete(H).where(eq(H.supplierId, supplierId));
    if (chosen.size)
      await tx
        .insert(H)
        .values([...chosen].map((organizationId) => ({ supplierId, organizationId, createdBy: userId })));
    let changed = 0;
    for (const organizationId of subscribers) {
      const want = chosen.has(organizationId);
      if (want === before.has(organizationId)) continue;
      changed += want
        ? await hideSupplierForOrg(tx, supplierId, organizationId, userId)
        : await showSupplierForOrg(tx, base, organizationId, userId);
    }
    const out = { hidden: chosen.size, total: subscribers.length, changed };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_supplier_hidden",
      entityType: "platform_catalog_supplier",
      entityId: supplierId,
      ip: meta.ip,
      after: { ...out, organizationIds: [...chosen] },
    });
    return out;
  });
}
