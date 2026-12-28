/**
 * Base Achats commune, fournisseurs et prix (v0.227, « Partage tout » du porteur le 06/12/2026) : en plus des produits (v0.226),
 * la base partage les fiches fournisseurs (famille, e-mails de commande, franco, heure limite, délai, jours de livraison, frais,
 * cas particulier) et leurs prix par produit (référence, prix HT, conditionnement).
 *
 * Règles (ADR-227) :
 * - Inscription avec Achats (ou Achats ajouté) : fournisseurs visibles copiés (suppliers.platform_supplier_id), puis leurs prix
 *   sur les produits copiés (supplier_offers.platform_offer_id, historique de prix). Un fournisseur de même nom déjà présent
 *   est relié sans être modifié ; un prix déjà présent (même produit, fournisseur, référence) aussi.
 * - Modification d'une fiche : reportée CHAMP PAR CHAMP chez chaque abonné relié, seulement là où il a encore l'ancienne valeur.
 *   Le numéro client, le contact et les notes ne sont jamais partagés (propres au restaurant).
 * - Modification d'un prix : reportée tant que le restaurant n'a pas changé ce prix (prix négocié) ; un point d'historique est
 *   ajouté, et le prix catalogue du produit suit si ce fournisseur est son fournisseur habituel.
 * - Suppression d'un prix : retiré chez les abonnés qui ne l'ont pas changé. Suppression d'un fournisseur : ses prix d'abord,
 *   puis la fiche est archivée chez les abonnés qui n'ont ni commande ni facture ni autre prix chez lui.
 * - Masquer : plus proposé aux nouveaux abonnés.
 */
import { ordreNom } from "@/lib/db/contient";
import { isNull, asc, sql, eq, and } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { PlatformActionError } from "@/lib/services/platform/platform";
import {
  assertCatalogManager,
  type Meta,
  subscriberIds,
  uniqueViolation,
  type Tx,
  todayParis,
} from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import { resolveFamily } from "@/lib/purchasing/families";
import {
  S,
  O,
  type CatalogSupplierInput,
  catalogSupplierSchema,
  loadSupplier,
  type PSupplier,
  type CatalogOfferInput,
  catalogOfferSchema,
  type POffer,
  loadOffer,
} from "@/lib/services/platform/catalogue-commun";
import { accountsBySupplier } from "@/lib/services/platform/catalogue-comptes";
import { accountPrices, addSuppliersAndOffers } from "@/lib/services/platform/catalogue-copie";
import {
  propagateSupplierUpdate,
  propagateOfferDelete,
  propagateOfferUpdate,
} from "@/lib/services/platform/catalogue-report";

/* ───────────── Gestion depuis l'administration ───────────── */

export async function listCatalogSuppliersUnscoped(userId: string, dbx: DB = defaultDb, account: string | null = null) {
  await assertCatalogManager(userId, dbx);
  const suppliers = await dbx
    .select()
    .from(S())
    .where(isNull(S().archivedAt))
    .orderBy(asc(ordreNom(sql`coalesce(${S().family}, 'zzz')`)), asc(ordreNom(S().name)));
  const offers = await dbx
    .select({ o: O(), item: schema.platformCatalogItems.name, unit: schema.platformCatalogItems.unit })
    .from(O())
    .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
    .where(and(isNull(O().archivedAt), isNull(schema.platformCatalogItems.archivedAt)))
    .orderBy(asc(ordreNom(schema.platformCatalogItems.name)));
  const linked = await dbx
    .select({ id: schema.suppliers.platformSupplierId, n: sql<number>`count(*)::int` })
    .from(schema.suppliers)
    .where(and(isNull(schema.suppliers.archivedAt), sql`${schema.suppliers.platformSupplierId} IS NOT NULL`))
    .groupBy(schema.suppliers.platformSupplierId);
  const assignments = await dbx
    .select({ offerId: schema.platformOfferAssignments.offerId, orgId: schema.platformOfferAssignments.organizationId })
    .from(schema.platformOfferAssignments);
  const byOffer = new Map<string, string[]>();
  for (const a of assignments) byOffer.set(a.offerId, [...(byOffer.get(a.offerId) ?? []), a.orgId]);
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
  // Par compte (v0.302) : fournisseurs utilisés par chaque compte et prix propres au compte choisi.
  const usedBy = await accountsBySupplier(
    dbx,
    suppliers.map((x) => x.id),
    clients.map((c) => c.id),
  );
  const own =
    account && clients.some((c) => c.id === account) ? await accountPrices(dbx, account) : new Map<string, string>();
  return {
    suppliers,
    offers: offers.map((r) => ({
      ...r.o,
      itemName: r.item,
      itemUnit: r.unit,
      restaurantIds: byOffer.get(r.o.id) ?? [],
      accountPriceHt: own.get(r.o.id) ?? null,
    })),
    restaurantsPerSupplier: new Map(linked.map((r) => [r.id!, r.n])),
    clients,
    usedBy,
  };
}

export async function createCatalogSupplierUnscoped(
  userId: string,
  input: CatalogSupplierInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogSupplierSchema.parse(input);
  const v = {
    ...parsed,
    family: parsed.family
      ? resolveFamily(
          parsed.family,
          (await dbx.selectDistinct({ f: S().family }).from(S()).where(isNull(S().archivedAt))).map((r) => r.f),
        )
      : null,
  };
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(S())
        .values({ ...v, updatedBy: userId })
        .returning();
      let restaurants = 0;
      for (const org of await subscriberIds(tx))
        restaurants += (await addSuppliersAndOffers(tx, org, [row!], [], userId)).suppliers;
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_supplier_create",
        entityType: "platform_catalog_supplier",
        entityId: row!.id,
        ip: meta.ip,
        after: { ...v, restaurants },
      });
      return { supplier: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Un fournisseur de la base porte déjà ce nom.");
    throw e;
  }
}

export async function updateCatalogSupplierUnscoped(
  userId: string,
  id: string,
  input: CatalogSupplierInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogSupplierSchema.parse(input);
  const v = {
    ...parsed,
    family: parsed.family
      ? resolveFamily(
          parsed.family,
          (await dbx.selectDistinct({ f: S().family }).from(S()).where(isNull(S().archivedAt))).map((r) => r.f),
        )
      : null,
  };
  try {
    return await dbx.transaction(async (tx) => {
      const before = await loadSupplier(tx, id);
      const [row] = await tx
        .update(S())
        .set({ ...v, updatedBy: userId, updatedAt: new Date() })
        .where(eq(S().id, id))
        .returning();
      const restaurants = await propagateSupplierUpdate(tx, before, v, userId);
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_supplier_update",
        entityType: "platform_catalog_supplier",
        entityId: id,
        ip: meta.ip,
        before,
        after: { ...v, restaurants },
      });
      return { supplier: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Un autre fournisseur de la base porte déjà ce nom.");
    throw e;
  }
}

export async function setCatalogSupplierHiddenUnscoped(
  userId: string,
  id: string,
  hidden: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  await dbx.transaction(async (tx) => {
    await loadSupplier(tx, id);
    await tx
      .update(S())
      .set({ hiddenAt: hidden ? new Date() : null, updatedBy: userId, updatedAt: new Date() })
      .where(eq(S().id, id));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: hidden ? "platform.catalog_supplier_hide" : "platform.catalog_supplier_show",
      entityType: "platform_catalog_supplier",
      entityId: id,
      ip: meta.ip,
    });
  });
}

/** Supprime un fournisseur de la base : ses prix d'abord, puis sa fiche chez les restaurants qui n'ont rien fait avec lui. */
export async function deleteCatalogSupplierInTx(tx: Tx, supplier: PSupplier, userId: string) {
  const RS = schema.suppliers,
    RO = schema.supplierOffers;
  await tx
    .update(S())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(eq(S().id, supplier.id));
  const offers = await tx
    .update(O())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(and(eq(O().supplierId, supplier.id), isNull(O().archivedAt)))
    .returning();
  let prices = 0,
    restaurants = 0;
  for (const o of offers) prices += await propagateOfferDelete(tx, o, userId);
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.platformSupplierId, supplier.id), isNull(RS.archivedAt)));
  for (const r of linked) {
    const used = await tx.execute(
      sql`SELECT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = ${r.id}) OR EXISTS (SELECT 1 FROM purchase_invoices WHERE supplier_id = ${r.id}) AS used`,
    );
    if ((used.rows[0] as { used?: boolean } | undefined)?.used) continue;
    const [offer] = await tx
      .select({ id: RO.id })
      .from(RO)
      .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)))
      .limit(1);
    if (offer) continue;
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier.archive",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair" },
    });
    restaurants++;
  }
  return { prices, restaurants };
}

export async function deleteCatalogSupplierUnscoped(
  userId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const s = await loadSupplier(tx, id);
    const r = await deleteCatalogSupplierInTx(tx, s, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_supplier_delete",
      entityType: "platform_catalog_supplier",
      entityId: id,
      ip: meta.ip,
      before: s,
      after: r,
    });
    return r;
  });
}

export async function saveCatalogOfferUnscoped(
  userId: string,
  id: string | null,
  input: CatalogOfferInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const v = catalogOfferSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      await loadSupplier(tx, v.supplierId);
      const [item] = await tx
        .select()
        .from(schema.platformCatalogItems)
        .where(and(eq(schema.platformCatalogItems.id, v.itemId), isNull(schema.platformCatalogItems.archivedAt)));
      if (!item) throw new PlatformActionError("Produit introuvable dans la base.", { code: "introuvable" });
      const values = {
        supplierRef: v.supplierRef,
        label: v.label,
        priceHt: v.priceHt,
        contentQuantity: v.contentQuantity,
        contentUnit: item.unit,
        packLabel: v.packLabel,
        netQuantity: v.netQuantity,
        netUnit: v.netUnit,
        priceDate: v.priceDate ?? todayParis(),
      };
      let restaurants = 0,
        row: POffer;
      if (id) {
        const before = await loadOffer(tx, id);
        if (before.supplierId !== v.supplierId || before.itemId !== v.itemId)
          throw new PlatformActionError("Prix introuvable.", { code: "introuvable" });
        [row] = (await tx
          .update(O())
          .set({ ...values, updatedBy: userId, updatedAt: new Date() })
          .where(eq(O().id, id))
          .returning()) as [POffer];
        restaurants = await propagateOfferUpdate(tx, before, values, userId);
      } else {
        [row] = (await tx
          .insert(O())
          .values({ ...values, supplierId: v.supplierId, itemId: v.itemId, updatedBy: userId })
          .returning()) as [POffer];
        for (const org of await subscriberIds(tx))
          restaurants += (await addSuppliersAndOffers(tx, org, [], [row], userId)).offers;
      }
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: id ? "platform.catalog_offer_update" : "platform.catalog_offer_create",
        entityType: "platform_catalog_offer",
        entityId: row.id,
        ip: meta.ip,
        after: { ...values, item: item.name, restaurants },
      });
      return { offer: row, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e))
      throw new PlatformActionError("Ce fournisseur a déjà un prix pour ce produit avec cette référence.");
    throw e;
  }
}

export async function deleteCatalogOfferUnscoped(
  userId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const o = await loadOffer(tx, id);
    await tx
      .update(O())
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(O().id, id));
    const restaurants = await propagateOfferDelete(tx, o, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_delete",
      entityType: "platform_catalog_offer",
      entityId: id,
      ip: meta.ip,
      before: o,
      after: { restaurants },
    });
    return { restaurants };
  });
}
