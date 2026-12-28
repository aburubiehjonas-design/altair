import { ordreNom } from "@/lib/db/contient";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { inArray, and, isNull, eq, sql, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { PlatformActionError } from "@/lib/services/platform/platform";
import {
  type Tx,
  subscriberIds,
  assertCatalogManager,
  type Meta,
  todayParis,
} from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import {
  type PSupplier,
  loadSupplier,
  type POffer,
  loadOffer,
  O,
  sameOffer,
  S,
  allowedSuppliers,
} from "@/lib/services/platform/catalogue-commun";
import { showSupplierForOrg, hideSupplierForOrg } from "@/lib/services/platform/catalogue-masquage";
import {
  AP,
  addSuppliersAndOffers,
  accountPrices,
  withPrice,
  addItemsToOrganization,
} from "@/lib/services/platform/catalogue-copie";
import { applyRestaurantOffer } from "@/lib/services/platform/catalogue-report";

/* ───────────── Fournisseurs et prix par compte (v0.302) ───────────── */

/** Compte abonné à Achats, sinon erreur. */
async function loadAccount(tx: Tx | DB, organizationId: string) {
  if (!z.string().uuid().safeParse(organizationId).success || !(await subscriberIds(tx)).includes(organizationId))
    throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
}

/** Comptes qui utilisent chaque fournisseur de la base : autorisé (tous, ou coché pour un compte limité) et non masqué. */
export async function accountsBySupplier(
  tx: Tx | DB,
  supplierIds: string[],
  organizationIds: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(supplierIds.map((id) => [id, new Set<string>()]));
  if (!supplierIds.length || !organizationIds.length) return out;
  const orgs = await tx
    .select({ id: schema.organizations.id, r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(inArray(schema.organizations.id, organizationIds));
  const A = schema.platformSupplierAssignments,
    H = schema.platformSupplierHidden;
  const assigned = new Set(
    (
      await tx
        .select({ s: A.supplierId, o: A.organizationId })
        .from(A)
        .where(inArray(A.organizationId, organizationIds))
    ).map((r) => `${r.s}|${r.o}`),
  );
  const hidden = new Set(
    (
      await tx
        .select({ s: H.supplierId, o: H.organizationId })
        .from(H)
        .where(inArray(H.organizationId, organizationIds))
    ).map((r) => `${r.s}|${r.o}`),
  );
  for (const sid of supplierIds)
    for (const o of orgs)
      if ((!o.r || assigned.has(`${sid}|${o.id}`)) && !hidden.has(`${sid}|${o.id}`)) out.get(sid)!.add(o.id);
  return out;
}

/** Établissements abonnés et ceux qui utilisent un fournisseur de la base (cases de la mercuriale, v0.302). */
export async function supplierAccountsUnscoped(userId: string, supplierId: string, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  if (!z.string().uuid().safeParse(supplierId).success) return { accounts: [], usedBy: [] };
  const accounts = await dbx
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
  const used = await accountsBySupplier(
    dbx,
    [supplierId],
    accounts.map((a) => a.id),
  );
  return { accounts, usedBy: [...(used.get(supplierId) ?? [])] };
}

/** Le compte utilise ce fournisseur (coché si compte limité, plus masqué) : fiche et prix arrivent aussitôt. */
export async function linkSupplierToAccount(
  tx: Tx,
  base: PSupplier,
  organizationId: string,
  userId: string,
): Promise<number> {
  const [o] = await tx
    .select({ r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (o?.r)
    await tx
      .insert(schema.platformSupplierAssignments)
      .values({ organizationId, supplierId: base.id, createdBy: userId })
      .onConflictDoNothing();
  const H = schema.platformSupplierHidden;
  await tx.delete(H).where(and(eq(H.supplierId, base.id), eq(H.organizationId, organizationId)));
  return showSupplierForOrg(tx, base, organizationId, userId);
}

/**
 * Ajoute ou retire un fournisseur de la base pour un compte (v0.302, Base Achats › Fournisseurs et prix, pastilles par
 * établissement). Retiré = masqué pour ce compte (fiche archivée, historique gardé), comme « Masquer pour… » (v0.288).
 */
export async function setSupplierForAccountUnscoped(
  userId: string,
  supplierId: string,
  organizationId: string,
  use: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const base = await loadSupplier(tx, supplierId);
    await loadAccount(tx, organizationId);
    let changed: number;
    if (use) changed = await linkSupplierToAccount(tx, base, organizationId, userId);
    else {
      await tx
        .insert(schema.platformSupplierHidden)
        .values({ supplierId, organizationId, createdBy: userId })
        .onConflictDoNothing();
      changed = await hideSupplierForOrg(tx, supplierId, organizationId, userId);
    }
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: use ? "platform.catalog_supplier_account_on" : "platform.catalog_supplier_account_off",
      entityType: "platform_catalog_supplier",
      entityId: supplierId,
      ip: meta.ip,
      after: { organizationId, changed },
    });
    return { changed };
  });
}

/**
 * Prix d'un compte pour un prix de la base (v0.302) : enregistré, puis écrit chez ce restaurant (historique, prix catalogue).
 * `priceHt` null ou égal au prix de la base = le compte suit de nouveau le prix de la base. Le restaurant reçoit le prix (et le
 * fournisseur) s'il ne l'avait pas encore : un prix réservé lui est alors réservé aussi.
 */
export async function setAccountOfferPriceInTx(
  tx: Tx,
  offer: POffer,
  organizationId: string,
  priceHt: string | null,
  priceDate: string | null,
  userId: string,
) {
  const own = priceHt !== null && !new D(priceHt).eq(offer.priceHt) ? new D(priceHt).toFixed(6) : null;
  if (own)
    await tx
      .insert(AP())
      .values({ offerId: offer.id, organizationId, priceHt: own, priceDate, updatedBy: userId })
      .onConflictDoUpdate({
        target: [AP().offerId, AP().organizationId],
        set: { priceHt: own, priceDate, updatedBy: userId, updatedAt: new Date() },
      });
  else await tx.delete(AP()).where(and(eq(AP().offerId, offer.id), eq(AP().organizationId, organizationId)));
  const RO = schema.supplierOffers;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.organizationId, organizationId), eq(RO.platformOfferId, offer.id), isNull(RO.archivedAt)));
  const after = { ...offer, priceHt: own ?? offer.priceHt, priceDate: priceDate ?? offer.priceDate };
  for (const r of linked)
    if (!new D(r.priceHt).eq(after.priceHt) || !new D(r.contentQuantity).eq(after.contentQuantity))
      await applyRestaurantOffer(tx, r, after, userId);
  if (linked.length) return { added: 0 };
  if (offer.restricted)
    await tx
      .insert(schema.platformOfferAssignments)
      .values({ offerId: offer.id, organizationId, createdBy: userId })
      .onConflictDoNothing();
  const base = await loadSupplier(tx, offer.supplierId);
  await linkSupplierToAccount(tx, base, organizationId, userId);
  const r = await addSuppliersAndOffers(tx, organizationId, [base], [offer], userId);
  return { added: r.offers };
}

const accountPriceSchema = z.object({
  priceHt: z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine((v) => v === "" || /^\d{1,13}(\.\d{1,6})?$/.test(v), "Prix invalide")
    .transform((v) => v || null),
});
export async function setAccountOfferPriceUnscoped(
  userId: string,
  offerId: string,
  organizationId: string,
  input: { priceHt: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const { priceHt } = accountPriceSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const offer = await loadOffer(tx, offerId);
    await loadAccount(tx, organizationId);
    const r = await setAccountOfferPriceInTx(tx, offer, organizationId, priceHt, todayParis(), userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_account_price",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { organizationId, priceHt, basePriceHt: offer.priceHt },
    });
    return r;
  });
}

/* ───────────── Fournisseurs attribués à un compte (v0.230) ───────────── */

/** Retire d'un compte un fournisseur de la base qui ne lui est plus attribué : prix non modifiés, puis fiche et produits inutilisés. */
async function removeSupplierFromOrganization(
  tx: Tx,
  organizationId: string,
  platformSupplierId: string,
  userId: string,
) {
  const RS = schema.suppliers,
    RO = schema.supplierOffers,
    RI = schema.purchaseItems;
  const [r] = await tx
    .select()
    .from(RS)
    .where(
      and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, platformSupplierId), isNull(RS.archivedAt)),
    );
  if (!r) return { prices: 0, supplier: 0, items: 0 };
  const linked = await tx
    .select({ o: RO, base: O() })
    .from(RO)
    .innerJoin(O(), eq(O().id, RO.platformOfferId))
    .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)));
  let prices = 0;
  const itemIds = new Set<string>();
  const own = await accountPrices(
    tx,
    organizationId,
    linked.map((l) => l.base.id),
  );
  for (const { o, base } of linked) {
    if (!sameOffer(o, withPrice(base, own.get(base.id)))) continue;
    await tx
      .update(RO)
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(RO.id, o.id));
    itemIds.add(o.itemId);
    prices++;
  }
  let supplier = 0;
  const used = await tx.execute(
    sql`SELECT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = ${r.id}) OR EXISTS (SELECT 1 FROM purchase_invoices WHERE supplier_id = ${r.id}) AS used`,
  );
  const [left] = await tx
    .select({ id: RO.id })
    .from(RO)
    .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)))
    .limit(1);
  if (!(used.rows[0] as { used?: boolean } | undefined)?.used && !left) {
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    supplier = 1;
  }
  // Produits de la base devenus sans aucun prix, jamais utilisés : retirés aussi.
  let items = 0;
  for (const itemId of itemIds) {
    const [it] = await tx
      .select()
      .from(RI)
      .where(and(eq(RI.id, itemId), isNull(RI.archivedAt)));
    if (!it?.platformItemId) continue;
    const [other] = await tx
      .select({ id: RO.id })
      .from(RO)
      .where(and(eq(RO.itemId, itemId), isNull(RO.archivedAt)))
      .limit(1);
    if (other) continue;
    const used =
      await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM purchase_invoice_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE item_id = ${itemId})
      OR EXISTS (SELECT 1 FROM inventory_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM recipe_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_losses WHERE item_id = ${itemId}) AS used`);
    if ((used.rows[0] as { used?: boolean } | undefined)?.used) continue;
    await tx.update(RI).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(RI.id, itemId));
    items++;
  }
  await writeAudit(tx, {
    organizationId,
    userId,
    action: "supplier.platform_remove",
    entityType: "supplier",
    entityId: r.id,
    after: { prices, supplierArchived: !!supplier, items, source: "base_achats_altair" },
  });
  return { prices, supplier, items };
}

async function assertAdmin(userId: string, dbx: DB) {
  if ((await assertCatalogManager(userId, dbx)) !== "admin")
    throw new PlatformActionError("Réservé au super-administrateur.");
}

/** Fournisseurs de la base et ceux attribués à un compte (fiche client de l'Admin). */
export async function listOrganizationSuppliersUnscoped(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
) {
  await assertAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(organizationId).success)
    throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const [o] = await dbx
    .select({ r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!o) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const suppliers = await dbx
    .select({ id: S().id, name: S().name, family: S().family, hiddenAt: S().hiddenAt })
    .from(S())
    .where(isNull(S().archivedAt))
    .orderBy(asc(ordreNom(sql`coalesce(${S().family}, 'zzz')`)), asc(ordreNom(S().name)));
  const assigned = await dbx
    .select({ id: schema.platformSupplierAssignments.supplierId })
    .from(schema.platformSupplierAssignments)
    .where(eq(schema.platformSupplierAssignments.organizationId, organizationId));
  return { restricted: o.r, assigned: new Set(assigned.map((a) => a.id)), suppliers };
}

/**
 * Choisit les fournisseurs de la base d'un compte : « tous » (par défaut) ou « seulement ceux cochés ». Les fournisseurs
 * nouvellement autorisés arrivent aussitôt (fiche, prix, produits) ; ceux retirés partent (prix non modifiés, puis fiche et
 * produits jamais utilisés), sans toucher ce que le restaurant a changé ou déjà utilisé.
 */
export async function setOrganizationSuppliersUnscoped(
  adminUserId: string,
  organizationId: string,
  input: { restricted: boolean; supplierIds: string[] },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(organizationId).success)
    throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const ids = [...new Set(input.supplierIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const [org] = await tx
      .select({
        id: schema.organizations.id,
        deletedAt: schema.organizations.deletedAt,
        isDemo: schema.organizations.isDemo,
      })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    if (!org || org.deletedAt || org.isDemo)
      throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
    const before = await allowedSuppliers(tx, organizationId);
    const base = await tx.select().from(S()).where(isNull(S().archivedAt));
    const valid = new Set(base.map((b) => b.id));
    const chosen = ids.filter((x) => valid.has(x));
    await tx
      .update(schema.organizations)
      .set({ platformSuppliersRestricted: input.restricted })
      .where(eq(schema.organizations.id, organizationId));
    await tx
      .delete(schema.platformSupplierAssignments)
      .where(eq(schema.platformSupplierAssignments.organizationId, organizationId));
    if (input.restricted && chosen.length)
      await tx
        .insert(schema.platformSupplierAssignments)
        .values(chosen.map((supplierId) => ({ organizationId, supplierId, createdBy: adminUserId })));
    // Retraits : fournisseurs reliés qui ne sont plus autorisés.
    let removed = 0;
    if (input.restricted) {
      const keep = new Set(chosen);
      const linked = await tx
        .select({ link: schema.suppliers.platformSupplierId })
        .from(schema.suppliers)
        .where(
          and(
            eq(schema.suppliers.organizationId, organizationId),
            isNull(schema.suppliers.archivedAt),
            sql`${schema.suppliers.platformSupplierId} IS NOT NULL`,
          ),
        );
      for (const l of linked)
        if (!keep.has(l.link!)) {
          await removeSupplierFromOrganization(tx, organizationId, l.link!, adminUserId);
          removed++;
        }
    }
    // Ajouts : « tous » = fournisseurs et produits visibles ; « cochés » = ceux-là, même masqués.
    const toAdd = input.restricted ? base.filter((b) => chosen.includes(b.id)) : base.filter((b) => !b.hiddenAt);
    if (!input.restricted && before) {
      const items = await tx
        .select()
        .from(schema.platformCatalogItems)
        .where(and(isNull(schema.platformCatalogItems.archivedAt), isNull(schema.platformCatalogItems.hiddenAt)));
      await addItemsToOrganization(tx, organizationId, items, adminUserId);
    }
    const offers = toAdd.length
      ? await tx
          .select({ o: O() })
          .from(O())
          .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
          .where(
            and(
              isNull(O().archivedAt),
              isNull(schema.platformCatalogItems.archivedAt),
              inArray(
                O().supplierId,
                toAdd.map((s) => s.id),
              ),
            ),
          )
      : [];
    const added = await addSuppliersAndOffers(
      tx,
      organizationId,
      toAdd,
      offers.map((r) => r.o),
      adminUserId,
    );
    const out = {
      restricted: input.restricted,
      assigned: chosen.length,
      suppliersAdded: added.suppliers,
      pricesAdded: added.offers,
      suppliersRemoved: removed,
    };
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.catalog_assign",
      entityType: "organization",
      entityId: organizationId,
      ip: meta.ip,
      after: { ...out, supplierIds: chosen },
    });
    return out;
  });
}
