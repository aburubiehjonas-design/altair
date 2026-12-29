import { garder } from "@/lib/web/saisie-fusion";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { moveRecipeDosesUnchecked } from "./recipe-doses";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { repackTemplatesUnchecked } from "@/lib/services/purchasing/template-packs";
import { resolveFamily } from "@/lib/purchasing/families";
import { familyKey } from "@/lib/purchasing/product-images";
import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { normalizeBarcode, BarcodeError } from "@/lib/stock/barcode";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, CONTENT_UNITS, isMeasureUnit } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import {
  type ProductInput,
  productSchema,
  checkSupplier,
  today,
  dupBarcode,
  ProductError,
  dup,
  isUuid,
} from "@/lib/services/purchasing/products-commun";

/** Famille ramenée à une famille déjà utilisée par le compte si elle lui ressemble (v0.259 : ni faute ni doublon). */
export async function orgFamily(
  ctx: AccessContext,
  family: string | null | undefined,
  dbx: DB,
): Promise<string | null> {
  if (!family?.trim()) return null;
  const rows = await dbx
    .selectDistinct({ f: schema.purchaseItems.family })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)));
  // Catégories ajoutées sans produit (v0.366, Mercuriales › Catégories) : un produit peut y être rangé.
  const own = await dbx
    .select({ f: schema.purchaseFamilies.family })
    .from(schema.purchaseFamilies)
    .where(eq(schema.purchaseFamilies.organizationId, ctx.organizationId));
  return resolveFamily(family, [...rows.map((r) => r.f), ...own.map((r) => r.f)]);
}

export async function createProduct(ctx: AccessContext, input: ProductInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const { allergensVerified, ...data } = productSchema.parse(input);
  data.family = await orgFamily(ctx, data.family, dbx);
  await checkSupplier(ctx, data.defaultSupplierId, dbx);
  try {
    return await dbx.transaction(async (tx) => {
      if (data.defaultSupplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.defaultSupplierId)))
        throw new ProductError("Fournisseur introuvable.", { code: "introuvable" });
      const [row] = await tx
        .insert(schema.purchaseItems)
        .values({
          ...data,
          allergensVerifiedAt: allergensVerified ? new Date() : null,
          allergensVerifiedBy: allergensVerified ? ctx.userId : null,
          organizationId: ctx.organizationId,
          catalogPriceDate: data.catalogPriceHt ? today() : null,
        })
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "product.create",
        entityType: "purchase_item",
        entityId: row!.id,
        after: row,
      });
      return row!;
    });
  } catch (e) {
    if (dupBarcode(e)) throw new ProductError("Ce code-barres est déjà attribué à un autre produit.");
    if (dup(e)) throw new ProductError("Un produit porte déjà ce nom avec cette unité.");
    throw e;
  }
}

/** Produit actif de l'organisation portant ce code-barres (scan à l'inventaire, à la réception ou dans la recherche). */
export async function findProductByBarcode(ctx: AccessContext, raw: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  let code: string | null;
  try {
    code = normalizeBarcode(raw);
  } catch (e) {
    if (e instanceof BarcodeError) return { code: null, error: e.message, item: null };
    throw e;
  }
  if (!code) return { code: null, error: "Code-barres vide.", item: null };
  const [item] = await dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      archivedAt: schema.purchaseItems.archivedAt,
    })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), eq(schema.purchaseItems.barcode, code)));
  return { code, error: null, item: item ?? null };
}

/**
 * Nombre d'utilisations d'un produit (factures, commandes et réceptions, inventaires, fiches, pertes, seuils de stock,
 * historique de prix catalogue, transferts entre établissements, avoirs, demandes de prix, lots à date limite, offres
 * fournisseurs) : au-delà de 0, la fiche prévient avant un changement d'unité, car ces quantités et prix gardent leur nombre.
 */
async function usageCount(itemId: string, dbx: DB) {
  const r = await dbx.execute<{ n: number }>(sql`select
    (select count(*) from purchase_invoice_lines where item_id = ${itemId}) +
    (select count(*) from purchase_order_lines where item_id = ${itemId}) +
    (select count(*) from inventory_lines where item_id = ${itemId}) +
    (select count(*) from recipe_lines where item_id = ${itemId}) +
    (select count(*) from stock_losses where item_id = ${itemId}) +
    (select count(*) from item_stock_settings where item_id = ${itemId} and (min_stock is not null or target_stock is not null)) +
    (select count(*) from catalog_price_changes where item_id = ${itemId}) +
    (select count(*) from stock_transfer_lines where item_id = ${itemId}) +
    (select count(*) from credit_request_lines where item_id = ${itemId}) +
    (select count(*) from price_request_lines where item_id = ${itemId}) +
    (select count(*) from reception_control_lines where item_id = ${itemId} and quantity is not null) +
    (select count(*) from stock_expiry_lots where item_id = ${itemId}) +
    (select count(*) from supplier_offers where item_id = ${itemId}) as n`);
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * `uniteVue` : l'unité affichée à l'ouverture. Produit converti depuis (fûts comptés en litres) : l'enregistrer comme avant
 * remettait « fût » sur des quantités déjà multipliées par 30 (C12-079).
 */
export async function updateProduct(
  ctx: AccessContext,
  id: string,
  input: ProductInput,
  dbx: DB = defaultDb,
  uniteVue?: string | null,
  /** Cases que la personne n'a pas touchées : elles gardent ce qu'une mercuriale, une réception ou un collègue y a mis entre-temps. */
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  const { allergensVerified, ...typed } = productSchema.parse(input);
  typed.family = await orgFamily(ctx, typed.family, dbx);
  const [before] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!before) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  const data = garder(typed, before, inchanges);
  // Unité corrigée : même nombre, autre nom ; les offres fournisseurs suivent. Jamais figée (porteur, 14/12/2026), même pour kg ou L
  // d'un produit déjà utilisé : les quantités et prix enregistrés gardent leur nombre (l'écran le dit avant d'enregistrer).
  const relabel = data.unit !== before.unit;
  const convertie = (unit: string) =>
    new ProductError(
      `L'unité de ce produit vient de changer : ses quantités sont maintenant en ${unit}. Rien n'est enregistré : rechargez la page.`,
      { code: "conflit" },
    );
  if (uniteVue && uniteVue !== before.unit) throw convertie(before.unit);
  await checkSupplier(ctx, data.defaultSupplierId, dbx);
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const allergensChanged =
    !sameSet(data.allergens, before.allergens) || !sameSet(data.allergenTraces, before.allergenTraces);
  // HX-17 (audit HACCP v0.610) : un nouveau fournisseur principal = un autre produit, peut-être une autre recette.
  // La vérification repart à zéro, même si la case reste cochée dans le formulaire (elle était pré-cochée) :
  // il faut revérifier l'étiquette du nouveau fournisseur et cocher à nouveau.
  const supplierChanged =
    !!data.defaultSupplierId && !!before.allergensVerifiedAt && data.defaultSupplierId !== before.defaultSupplierId;
  const keepVerification =
    !!before.allergensVerifiedAt && !allergensChanged && !supplierChanged && allergensVerified !== false;
  const verification = supplierChanged
    ? { allergensVerifiedAt: null, allergensVerifiedBy: null }
    : keepVerification
      ? { allergensVerifiedAt: before.allergensVerifiedAt, allergensVerifiedBy: before.allergensVerifiedBy }
      : allergensVerified
        ? { allergensVerifiedAt: new Date(), allergensVerifiedBy: ctx.userId }
        : { allergensVerifiedAt: null, allergensVerifiedBy: null };
  // Nouveau fournisseur, référence laissée telle quelle : si c'est celle de l'ancien dans sa mercuriale, elle ne suit pas
  // (le nouveau préparerait un autre article, CMD-340).
  if (
    before.supplierRef &&
    data.supplierRef === before.supplierRef &&
    before.defaultSupplierId &&
    data.defaultSupplierId !== before.defaultSupplierId
  ) {
    const O = schema.supplierOffers;
    const [sold] = await dbx
      .select({ id: O.id })
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.itemId, id),
          eq(O.supplierId, before.defaultSupplierId),
          sql`lower(trim(${O.supplierRef})) = ${before.supplierRef.trim().toLowerCase()}`,
        ),
      )
      .limit(1);
    if (sold) data.supplierRef = null;
  }
  const priceChanged =
    (data.catalogPriceHt ?? null) !== null &&
    (before.catalogPriceHt === null || !new D(before.catalogPriceHt).eq(data.catalogPriceHt!));
  try {
    return await dbx.transaction(async (tx) => {
      if (data.defaultSupplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.defaultSupplierId)))
        throw new ProductError("Fournisseur introuvable.", { code: "introuvable" });
      const [tenu] = await tx
        .select({ unit: schema.purchaseItems.unit })
        .from(schema.purchaseItems)
        .where(eq(schema.purchaseItems.id, id))
        .for("no key update");
      if (!tenu) throw new ProductError("Produit introuvable.", { code: "introuvable" });
      if (tenu.unit !== before.unit) throw convertie(tenu.unit);
      const [row] = await tx
        .update(schema.purchaseItems)
        .set({
          ...data,
          ...verification,
          updatedAt: new Date(),
          catalogPriceDate: data.catalogPriceHt === null ? null : priceChanged ? today() : before.catalogPriceDate,
        })
        .where(eq(schema.purchaseItems.id, id))
        .returning();
      let recipeLines = 0;
      if (relabel) {
        const O = schema.supplierOffers;
        const moved = await tx
          .update(O)
          .set({ contentUnit: data.unit, updatedBy: ctx.userId, updatedAt: new Date() })
          .where(and(eq(O.organizationId, ctx.organizationId), eq(O.itemId, id), eq(O.contentUnit, before.unit)))
          .returning({ id: O.id });
        if (moved.length)
          await tx
            .update(schema.supplierOfferPrices)
            .set({ contentUnit: data.unit })
            .where(
              and(
                inArray(
                  schema.supplierOfferPrices.offerId,
                  moved.map((m) => m.id),
                ),
                eq(schema.supplierOfferPrices.contentUnit, before.unit),
              ),
            );
        // « 1 bouteille » dans une fiche technique devient « 1 fût », même nombre : le coût du plat reste connu et inchangé.
        recipeLines = await moveRecipeDosesUnchecked(tx, ctx.organizationId, id, before.unit, data.unit, (q) => q);
      }
      const templateLines = await repackTemplatesUnchecked(tx, ctx.organizationId, id, before, row!);
      if (priceChanged)
        await tx.insert(schema.catalogPriceChanges).values({
          organizationId: ctx.organizationId,
          itemId: id,
          supplierId: row!.defaultSupplierId,
          oldPriceHt: before.catalogPriceHt,
          newPriceHt: data.catalogPriceHt!,
          effectiveDate: today(),
          source: "manual",
          createdBy: ctx.userId,
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "product.update",
        entityType: "purchase_item",
        entityId: id,
        before,
        after: { ...row, ...(recipeLines ? { recipeLines } : {}), ...(templateLines ? { templateLines } : {}) },
        ...(supplierChanged ? { reason: "Nouveau fournisseur principal : allergènes à revérifier" } : {}),
      });
      return row!;
    });
  } catch (e) {
    if (dupBarcode(e)) throw new ProductError("Ce code-barres est déjà attribué à un autre produit.");
    if (dup(e)) throw new ProductError("Un produit porte déjà ce nom avec cette unité.");
    throw e;
  }
}

/** Change seulement la famille d'un produit (choix rapide sur la fiche, v0.229) ; vide = sans famille. */
export async function setProductFamily(ctx: AccessContext, id: string, family: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  const value = await orgFamily(ctx, family, dbx);
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({ family: schema.purchaseItems.family })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
    if (!before) throw new ProductError("Produit introuvable.", { code: "introuvable" });
    if ((before.family ?? null) === value) return value;
    await tx
      .update(schema.purchaseItems)
      .set({ family: value, updatedAt: new Date() })
      .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.update",
      entityType: "purchase_item",
      entityId: id,
      before,
      after: { family: value },
    });
    return value;
  });
}

/**
 * Range dans une zone les produits qui n'en ont pas encore, en une fois (comptage d'inventaire « Je compte dans… »). Avant,
 * chaque produit partait dans son propre envoi, avant le comptage : 200 produits retardaient l'enregistrement de plusieurs
 * secondes. Un produit déjà rangé ne bouge pas. Rend le nombre de produits rangés.
 */
export async function fillProductZones(ctx: AccessContext, ids: readonly string[], zone: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const value = zone.trim().replace(/\s+/g, " ").slice(0, 60);
  const wanted = [...new Set(ids)].filter(isUuid);
  if (!value || !wanted.length) return 0;
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .update(schema.purchaseItems)
      .set({ storageZone: value, updatedAt: new Date() })
      .where(
        and(
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          inArray(schema.purchaseItems.id, wanted),
          isNull(schema.purchaseItems.storageZone),
        ),
      )
      .returning({ id: schema.purchaseItems.id });
    for (const r of rows)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "product.update",
        entityType: "purchase_item",
        entityId: r.id,
        before: { storageZone: null },
        after: { storageZone: value },
      });
    return rows.length;
  });
}

/**
 * Enregistre la contenance d'une unité achetée au compte (1 bouteille = 75 cl), depuis la fiche technique (v0.327).
 * Vide = retirée (la contenance lue dans le nom reprend alors le relais).
 */
export async function setProductContent(
  ctx: AccessContext,
  id: string,
  quantity: string,
  unit: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  const q = typedNumber(quantity, "");
  const clear = !q;
  if (!clear && (!/^\d{1,9}(\.\d{1,4})?$/.test(q) || new D(q).lte(0)))
    throw new ProductError("Volume ou poids invalide (ex. 75).");
  if (!clear && !(CONTENT_UNITS as readonly string[]).includes(unit))
    throw new ProductError("Unité invalide (L, cl, ml, kg ou g).");
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({
        unit: schema.purchaseItems.unit,
        netQuantity: schema.purchaseItems.netQuantity,
        netUnit: schema.purchaseItems.netUnit,
      })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
    if (!before) throw new ProductError("Produit introuvable.", { code: "introuvable" });
    if (isMeasureUnit(before.unit))
      throw new ProductError(`Produit suivi en ${before.unit} : pas de contenance à indiquer.`);
    const after = clear ? { netQuantity: null, netUnit: null } : { netQuantity: new D(q).toFixed(4), netUnit: unit };
    await tx
      .update(schema.purchaseItems)
      .set({ ...after, updatedAt: new Date() })
      .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.update",
      entityType: "purchase_item",
      entityId: id,
      before: { netQuantity: before.netQuantity, netUnit: before.netUnit },
      after,
    });
    return after;
  });
}

export async function setProductArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  if (archived) await requireAllEstablishments(ctx, dbx);
  if (!isUuid(id)) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const r = await tx
      .update(schema.purchaseItems)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)))
      .returning({ id: schema.purchaseItems.id });
    if (!r.length) throw new ProductError("Produit introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "product.archive" : "product.restore",
      entityType: "purchase_item",
      entityId: id,
    });
  });
}

/**
 * « Supprimer le produit » depuis Mercuriales ou la fiche fournisseur (demande de Jonas du 20/12/2026) : le produit et toutes
 * ses offres sortent des listes et de Commandes, mais rien n'est effacé. Commandes, réceptions, factures, inventaires et
 * historique des prix gardent leurs lignes ; « Réactiver » sur la fiche produit le fait revenir (offres à ressaisir).
 */
export async function deleteProduct(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(id)) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  await requireAllEstablishments(ctx, dbx);
  return dbx.transaction(async (tx) => {
    const now = new Date();
    const [item] = await tx
      .update(schema.purchaseItems)
      .set({ archivedAt: now, updatedAt: now })
      .where(
        and(
          eq(schema.purchaseItems.id, id),
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          isNull(schema.purchaseItems.archivedAt),
        ),
      )
      .returning({ id: schema.purchaseItems.id, name: schema.purchaseItems.name });
    if (!item) throw new ProductError("Produit introuvable ou déjà supprimé.", { code: "introuvable" });
    const offers = await tx
      .update(schema.supplierOffers)
      .set({ archivedAt: now, updatedBy: ctx.userId, updatedAt: now })
      .where(
        and(
          eq(schema.supplierOffers.itemId, id),
          eq(schema.supplierOffers.organizationId, ctx.organizationId),
          isNull(schema.supplierOffers.archivedAt),
        ),
      )
      .returning({ id: schema.supplierOffers.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.delete",
      entityType: "purchase_item",
      entityId: id,
      after: { name: item.name, offersArchived: offers.length },
    });
    return { name: item.name, offersArchived: offers.length };
  });
}

export async function getProduct(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!isUuid(id)) return null;
  const [p] = await dbx
    .select({ item: schema.purchaseItems, supplierName: schema.suppliers.name })
    .from(schema.purchaseItems)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseItems.defaultSupplierId))
    .where(and(eq(schema.purchaseItems.id, id), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!p) return null;
  return { ...p, used: (await usageCount(id, dbx)) > 0 };
}

/** Familles et zones déjà utilisées (suggestions de saisie). */
export async function productVocabulary(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const rows = await dbx
    .selectDistinct({ family: schema.purchaseItems.family, zone: schema.purchaseItems.storageZone })
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.organizationId, ctx.organizationId));
  const own = await dbx
    .select({ f: schema.purchaseFamilies.family })
    .from(schema.purchaseFamilies)
    .where(eq(schema.purchaseFamilies.organizationId, ctx.organizationId));
  const uniq = (xs: (string | null)[]) =>
    [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, "fr"));
  // Les catégories ajoutées sans produit (v0.366) sont proposées aussi ; même clé = une seule entrée.
  const seen = new Set(
    rows
      .map((r) => r.family)
      .filter((x): x is string => !!x)
      .map(familyKey),
  );
  return {
    families: uniq([...rows.map((r) => r.family), ...own.map((r) => r.f).filter((f) => !seen.has(familyKey(f)))]),
    zones: uniq(rows.map((r) => r.zone)),
  };
}
