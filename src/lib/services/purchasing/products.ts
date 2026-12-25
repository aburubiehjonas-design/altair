import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { cache } from "react";
import { garder } from "@/lib/web/saisie-fusion";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { moveRecipeDosesUnchecked } from "./recipe-doses";
import { repackTemplatesUnchecked } from "@/lib/services/purchasing/template-packs";
import { productVatField } from "@/lib/purchasing/product-vat";
import { PACK_UNIT, lossQuantityInStock, lossUnits } from "@/lib/purchasing/loss-units";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { resolveFamily } from "@/lib/purchasing/families";
import { familyKey } from "@/lib/purchasing/product-images";
/**
 * Produits (articles stockés), stock en continu et pertes (lot 3 bis, étape 1).
 * Stock en continu = dernier inventaire validé + réceptions + achats nets hors réceptions − pertes (FINANCIAL_RULES §11).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { normalizeAllergens } from "@/lib/recipes/allergens";
import { BarcodeError, normalizeBarcode } from "@/lib/stock/barcode";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  CONTENT_UNITS,
  D,
  EXPENSE_CATEGORIES,
  Money,
  addDays,
  isMeasureUnit,
  valueStock,
  type DataStatus,
  type Figure,
  type Reliability,
  type ValuationInput,
  type ValuationMethod,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases";
import { lastPricesUnchecked, type PriceSource } from "@/lib/services/purchasing/stock";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { transferMovementsUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import { computeTheoreticalUnchecked, coverageFigure } from "@/lib/services/purchasing/sales-recipes";
import { closeLotsForLossUnchecked, reopenLotsForLossUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class ProductError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const decimalStr = (label: string, scale: number) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);

export const LOSS_REASONS = [
  { code: "peremption", label: "Péremption" },
  { code: "casse", label: "Casse" },
  { code: "erreur_production", label: "Erreur de production" },
  { code: "retour_client", label: "Retour client" },
  { code: "repas_personnel", label: "Repas du personnel" },
  { code: "offert", label: "Offert" },
  { code: "vol", label: "Vol" },
  { code: "retour_fournisseur", label: "Retour fournisseur" },
  { code: "autre", label: "Autre" },
] as const;

export const productSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    unit: z.enum(PURCHASE_UNITS, { message: "Unité de stock obligatoire" }),
    category: z.enum(EXPENSE_CATEGORIES.map((c) => c.code) as [string, ...string[]], {
      message: "Catégorie obligatoire",
    }),
    family: optText(60),
    storageZone: optText(60),
    packLabel: optText(40),
    packSize: decimalStr("Contenance du conditionnement", 4).refine(
      // Format déjà refusé plus haut (Zod 4 passe quand même ici) : pas de nombre à comparer.
      (v) => v === null || !/^\d{1,13}(\.\d{1,4})?$/.test(v) || new D(v).gt(0),
      "Contenance du conditionnement invalide",
    ),
    /** Contenance d'une unité achetée au compte (v0.327, ex. 1 bouteille = 75 cl). Absent = inchangé ; vide = retirée. */
    netQuantity: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : v ? typedNumber(v, "") : null))
      .refine(
        (v) => v == null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)),
        "Volume ou poids d'une unité invalide (ex. 75)",
      ),
    netUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : v || null))
      .refine(
        (v) => v == null || (CONTENT_UNITS as readonly string[]).includes(v),
        "Unité de contenance invalide (L, cl, ml, kg ou g)",
      ),
    defaultSupplierId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Fournisseur invalide"),
    supplierRef: optText(60),
    /** Absent = inchangé ; vide = retiré. */
    barcode: z
      .string()
      .max(40)
      .optional()
      .nullable()
      .superRefine((v, c) => {
        try {
          normalizeBarcode(v);
        } catch (e) {
          c.addIssue({ code: "custom", message: (e as Error).message });
        }
      })
      .transform((v) => (v === undefined ? undefined : normalizeBarcode(v))),
    catalogPriceHt: decimalStr("Prix catalogue", 6),
    /** Taux de TVA (v0.290) : absent = inchangé, vide = à choisir. */
    vatRate: productVatField,
    allergens: z
      .array(z.string())
      .max(14)
      .optional()
      .default([])
      .transform((v) => normalizeAllergens(v)),
    allergenTraces: z
      .array(z.string())
      .max(14)
      .optional()
      .default([])
      .transform((v) => normalizeAllergens(v)),
    /** Allergènes vérifiés sur l'étiquette ou la fiche du fournisseur. Absent = inchangé (remis à zéro si les allergènes changent). */
    allergensVerified: z.boolean().optional(),
  })
  .transform((d) => {
    // Un produit suivi en kg ou en L n'a pas de contenance : 1 kg vaut déjà 1 kg.
    const net =
      d.netQuantity === undefined
        ? {}
        : isMeasureUnit(d.unit) || !d.netQuantity || !d.netUnit
          ? { netQuantity: null, netUnit: null }
          : { netQuantity: d.netQuantity, netUnit: d.netUnit };
    return { ...d, ...net, allergenTraces: d.allergenTraces.filter((c) => !d.allergens.includes(c)) };
  });
export type ProductInput = z.input<typeof productSchema>;

async function checkSupplier(ctx: AccessContext, id: string | null, dbx: DB) {
  if (!id) return;
  const [s] = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, id),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!s) throw new ProductError("Fournisseur introuvable.", { code: "introuvable" });
}

const errText = (e: unknown) =>
  String(e) +
  String((e as { cause?: unknown }).cause ?? "") +
  String((e as { cause?: { constraint?: string } }).cause?.constraint ?? "");
const dupBarcode = (e: unknown) => /purchase_items_org_barcode_uq/.test(errText(e));
const dup = (e: unknown) => /purchase_items_org_name_unit_uq|duplicate key/.test(errText(e));
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const today = () => parisDay(new Date());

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
 * historique de prix catalogue, transferts entre établissements, offres fournisseurs) : au-delà de 0, son unité est figée, car ces quantités et prix sont exprimés dans l'unité de stock.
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
  const priceChanged =
    (data.catalogPriceHt ?? null) !== null &&
    (before.catalogPriceHt === null || !new D(before.catalogPriceHt).eq(data.catalogPriceHt!));
  try {
    return await dbx.transaction(async (tx) => {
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

/* ───────────── Seuils de stock ───────────── */

const qty = (label: string) => decimalStr(label, 4);
/** Jours de surstock : entier de 1 à 365, vide = aucun seuil propre au produit (réglage de l'établissement). */
export function parseOverstockDays(raw: string | null | undefined): number | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^\d{1,3}$/.test(v) || Number.parseInt(v, 10) < 1 || Number.parseInt(v, 10) > 365)
    throw new ProductError("Seuil de surstock invalide : nombre de jours entre 1 et 365.");
  return Number.parseInt(v, 10);
}

/**
 * Seuils par produit. `overstockDays` absent (undefined) = inchangé : le formulaire des seuils et les appels existants gardent leur sens.
 */
export async function saveStockSettings(
  ctx: AccessContext,
  establishmentId: string,
  rows: {
    itemId: string;
    minStock?: string | null;
    targetStock?: string | null;
    overstockDays?: string | null;
    /** Unité affichée pendant la saisie : « 2 fûts » enregistrés après un passage en litres devenaient 2 L. */
    unit?: string;
  }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const parsed = rows.map((r, i) => {
    const min = qty("Stock minimum").safeParse(r.minStock),
      target = qty("Stock cible").safeParse(r.targetStock);
    if (!isUuid(r.itemId) || !min.success || !target.success)
      throw new ProductError(`Ligne ${i + 1} : ${!min.success ? "stock minimum" : "stock cible"} invalide (ex. 2,5).`);
    if (min.data && target.data && new D(target.data).lt(min.data))
      throw new ProductError(`Ligne ${i + 1} : le stock cible doit être au moins égal au stock minimum.`);
    let overstockDays: number | null | undefined;
    try {
      overstockDays = r.overstockDays === undefined ? undefined : parseOverstockDays(r.overstockDays);
    } catch (e) {
      throw new ProductError(
        `Ligne ${i + 1} : ${(e as Error).message.charAt(0).toLowerCase()}${(e as Error).message.slice(1)}`,
      );
    }
    return {
      itemId: r.itemId,
      minStock: min.data,
      targetStock: target.data,
      ...(overstockDays !== undefined ? { overstockDays } : {}),
    };
  });
  if (!parsed.length) return 0;
  const owned = await dbx
    .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(
          schema.purchaseItems.id,
          parsed.map((p) => p.itemId),
        ),
      ),
    );
  if (owned.length !== new Set(parsed.map((p) => p.itemId)).size) throw new ProductError("Produit inconnu.");
  const seen = new Map(rows.map((r) => [r.itemId, r.unit]));
  const moved = owned.find((i) => seen.get(i.id) && seen.get(i.id) !== i.unit);
  if (moved)
    throw new ProductError(
      `« ${moved.name} » se compte maintenant en ${moved.unit} : rechargez la page, puis vérifiez ses seuils.`,
      { code: "conflit" },
    );
  await dbx.transaction(async (tx) => {
    for (const p of parsed) {
      await tx
        .insert(schema.itemStockSettings)
        .values({ organizationId: ctx.organizationId, establishmentId, ...p })
        .onConflictDoUpdate({
          target: [schema.itemStockSettings.establishmentId, schema.itemStockSettings.itemId],
          set: {
            minStock: p.minStock,
            targetStock: p.targetStock,
            ...("overstockDays" in p ? { overstockDays: p.overstockDays } : {}),
            updatedAt: new Date(),
          },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.settings_saved",
      entityType: "establishment",
      entityId: establishmentId,
      after: { rows: parsed },
    });
  });
  return parsed.length;
}

/* ───────────── Stock en continu ───────────── */

/**
 * Mouvements de stock d'un établissement (partagés par le stock en continu et l'écart théorique / réel, FIN-STOCK-002 et 006) :
 * entrées nettes (factures hors commande − avoirs, réceptions), transferts reçus et envoyés, et pertes non annulées datées dans
 * ]sinceExcl ; toIncl], dernière date de mouvement (toutes dates ≤ toIncl). Ne vérifie aucun droit : l'appelant vérifie stock.view et l'établissement.
 */
export async function stockMovementsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  sinceExcl: string | null,
  toIncl: string,
  dbx: DB = defaultDb,
) {
  const since = sinceExcl ?? "0001-01-01";
  const totals = await purchaseMovementTotals(ctx, establishmentId, since, toIncl, dbx);
  const losses = await dbx
    .select({
      itemId: schema.stockLosses.itemId,
      quantity: schema.stockLosses.quantity,
      date: schema.stockLosses.lossDate,
      reason: schema.stockLosses.reason,
    })
    .from(schema.stockLosses)
    .where(
      and(
        eq(schema.stockLosses.organizationId, ctx.organizationId),
        eq(schema.stockLosses.establishmentId, establishmentId),
        isNull(schema.stockLosses.cancelledAt),
        lte(schema.stockLosses.lossDate, toIncl),
      ),
    );
  const purchased = new Map<string, D>(),
    lost = new Map<string, D>(),
    last = new Map<string, string>(),
    lossReasons = new Map<string, Set<string>>();
  /** Dernière entrée (achat ou réception, transfert reçu ; toutes dates ≤ toIncl) : les pertes et les ventes n'en sont pas. */
  const lastInflow = new Map<string, string>();
  /** Dernière entrée datée au plus tard de `sinceExcl` (le jour de l'inventaire de départ compris). */
  const lastInflowBefore = new Map<string, string>();
  const bump = (m: Map<string, string>, k: string, d: string) => {
    if (!m.has(k) || m.get(k)! < d) m.set(k, d);
  };
  for (const t of totals) {
    if (t.last) bump(last, t.itemId, t.last);
    if (t.lastInflow) bump(lastInflow, t.itemId, t.lastInflow);
    if (t.lastInflowBefore) bump(lastInflowBefore, t.itemId, t.lastInflowBefore);
    if (t.quantity === null) continue;
    purchased.set(t.itemId, (purchased.get(t.itemId) ?? new D(0)).plus(new D(t.quantity)));
  }
  for (const l of losses) {
    bump(last, l.itemId, l.date);
    if (l.date <= since) continue;
    lost.set(l.itemId, (lost.get(l.itemId) ?? new D(0)).plus(l.quantity));
    lossReasons.set(l.itemId, (lossReasons.get(l.itemId) ?? new Set()).add(l.reason));
  }
  const tr = await transferMovementsUnchecked(ctx, establishmentId, sinceExcl, toIncl, undefined, dbx);
  for (const [id, d] of tr.last) bump(last, id, d);
  for (const [id, d] of tr.lastIn) bump(lastInflow, id, d);
  for (const [id, d] of tr.lastInBefore) bump(lastInflowBefore, id, d);
  return {
    purchased,
    lost,
    last,
    lossReasons,
    lastInflow,
    lastInflowBefore,
    transferIn: tr.transferIn,
    transferOut: tr.transferOut,
  };
}

/**
 * Dernier inventaire validé daté de ce jour ou d'après, ou null. Un comptage vaut fin de journée : une livraison ou une perte
 * datée du même jour ou d'avant est réputée déjà comptée et ne change plus le stock ; l'écran le dit au lieu de laisser croire
 * à un oubli.
 */
export async function countCovering(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const I = schema.inventories;
  const [r] = await dbx
    .select({ last: sql<string | null>`max(${I.countDate})::text` })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        eq(I.establishmentId, establishmentId),
        eq(I.status, "validated"),
        gte(I.countDate, date),
      ),
    );
  return r?.last ?? null;
}

/** Dernier comptage validé de chaque produit avant une date (exclue). Ne vérifie aucun droit. */
async function lastCountsBeforeUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  before: string,
  dbx: DB,
): Promise<Map<string, { quantity: string; date: string }>> {
  const I = schema.inventories,
    L = schema.inventoryLines;
  const rows = await dbx
    .selectDistinctOn([L.itemId], { itemId: L.itemId, quantity: L.quantity, date: I.countDate })
    .from(L)
    .innerJoin(I, eq(I.id, L.inventoryId))
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        eq(I.establishmentId, establishmentId),
        eq(I.status, "validated"),
        lt(I.countDate, before),
      ),
    )
    .orderBy(L.itemId, desc(I.countDate));
  return new Map(rows.map((r) => [r.itemId, { quantity: r.quantity, date: r.date }]));
}

/**
 * Mêmes entrées que purchaseMovementRows, totalisées par produit dans la base (une ligne par produit, et non toute l'année
 * d'achats : le stock en continu ne ralentit plus avec l'historique) : dernière date (toutes dates ≤ toIncl), dernière entrée
 * hors avoir, quantité nette (avoirs déduits) datée dans ]since ; toIncl] (null s'il n'y en a pas).
 */
async function purchaseMovementTotals(
  ctx: AccessContext,
  establishmentId: string,
  since: string,
  toIncl: string,
  dbx: DB,
) {
  const org = ctx.organizationId,
    read = () => purchaseMovementTotalsUncached(ctx, establishmentId, since, toIncl, dbx);
  if (dbx !== defaultDb) return read();
  return KEPT_MOVEMENTS.lire(
    `${org}|${establishmentId}|${since}|${toIncl}`,
    () => achatsPrint(org, establishmentId),
    read,
  );
}
/** Relus seulement quand un achat a changé (vitesse, tour 29). */
const KEPT_MOVEMENTS = new LectureGardee<Awaited<ReturnType<typeof purchaseMovementTotalsUncached>>>(
  (v) => v.length,
  80_000,
);
const achatsPrint = (org: string, ...establishmentIds: string[]) =>
  empreinteDe(defaultDb, [
    { suivie: "purchase_invoices", org },
    { suivie: "purchase_invoice_lines", org },
    // Commandes reçues seulement ; leurs lignes ne peuvent plus changer (altair_order_lines_frozen).
    { suivie: "purchase_orders", org, scopes: establishmentIds, recues: true },
  ]);

async function purchaseMovementTotalsUncached(
  ctx: AccessContext,
  establishmentId: string,
  since: string,
  toIncl: string,
  dbx: DB,
) {
  const IL = schema.purchaseInvoiceLines,
    I = schema.purchaseInvoices,
    OL = schema.purchaseOrderLines,
    O = schema.purchaseOrders;
  const signed = sql`case when ${I.kind} = 'credit_note' then -${IL.quantity} else ${IL.quantity} end`;
  const [purchases, receptions] = await allFor(dbx, [
    () =>
      dbx
        .select({
          itemId: sql<string>`${IL.itemId}`,
          last: sql<string>`max(${I.invoiceDate})::text`,
          lastInflow: sql<string | null>`(max(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note'))::text`,
          lastInflowBefore: sql<
            string | null
          >`(max(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note' and ${I.invoiceDate} <= ${since}))::text`,
          quantity: sql<string | null>`(sum(${signed}) filter (where ${I.invoiceDate} > ${since}))::text`,
        })
        .from(IL)
        .innerJoin(I, eq(I.id, IL.invoiceId))
        .where(
          and(
            eq(I.organizationId, ctx.organizationId),
            eq(I.establishmentId, establishmentId),
            isNull(I.cancelledAt),
            lte(I.invoiceDate, toIncl),
            sql`${IL.itemId} IS NOT NULL`,
            isNull(I.purchaseOrderId),
          ),
        )
        .groupBy(IL.itemId),
    () =>
      dbx
        .select({
          itemId: OL.itemId,
          // Reçu 0 (manquant à la livraison) : rien n'est entré, ce n'est ni un mouvement ni un réapprovisionnement.
          last: sql<string | null>`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0))::text`,
          lastInflow: sql<string | null>`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0))::text`,
          lastInflowBefore: sql<
            string | null
          >`(max(${O.receivedDate}) filter (where ${OL.receivedQuantity} > 0 and ${O.receivedDate} <= ${since}))::text`,
          quantity: sql<string | null>`(sum(${OL.receivedQuantity}) filter (where ${O.receivedDate} > ${since}))::text`,
        })
        .from(OL)
        .innerJoin(O, eq(O.id, OL.orderId))
        .where(
          and(
            eq(O.organizationId, ctx.organizationId),
            eq(O.establishmentId, establishmentId),
            eq(O.status, "received"),
            lte(O.receivedDate, toIncl),
          ),
        )
        .groupBy(OL.itemId),
  ]);
  return [...purchases, ...receptions];
}

/**
 * Quantités nettes achetées par produit dans ]sinceExcl ; toIncl] sur plusieurs établissements (Q12 de l'impact annuel,
 * FIN-PURCH-005) : factures hors commande − avoirs + réceptions, en unité de stock ; transferts exclus. `first` = date du
 * premier achat connu (toutes dates ≤ toIncl). Ne vérifie aucun droit.
 */
export async function purchasedQuantitiesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  sinceExcl: string,
  toIncl: string,
  dbx: DB = defaultDb,
): Promise<PurchasedQuantities> {
  return dbx === defaultDb
    ? purchasedQuantitiesMemo(ctx.organizationId, [...establishmentIds].sort().join(","), sinceExcl, toIncl)
    : readPurchasedQuantities(ctx.organizationId, establishmentIds, sinceExcl, toIncl, dbx);
}

type PurchasedQuantities = { quantity: ReadonlyMap<string, D>; first: ReadonlyMap<string, string> };

/** Environ quatre-vingts restaurants de mille produits par processus. */
const KEPT_QUANTITIES = new LectureGardee<PurchasedQuantities>((v) => v.quantity.size + v.first.size, 160_000);
/**
 * Une seule lecture par page : hausses de prix et comparaison des fournisseurs demandent la même année d'achats. Gardée
 * d'une page à l'autre tant qu'aucun achat n'a changé : le premier achat se cherche dans tout l'historique (C10-056).
 */
const purchasedQuantitiesMemo = cache((org: string, ests: string, sinceExcl: string, toIncl: string) => {
  const ids = ests ? ests.split(",") : [];
  return KEPT_QUANTITIES.lire(
    `${org}|${ests}|${sinceExcl}|${toIncl}`,
    () => achatsPrint(org, ...ids),
    () => readPurchasedQuantities(org, ids, sinceExcl, toIncl, defaultDb),
  );
});

async function readPurchasedQuantities(
  organizationId: string,
  establishmentIds: string[],
  sinceExcl: string,
  toIncl: string,
  dbx: DB,
): Promise<PurchasedQuantities> {
  const quantity = new Map<string, D>(),
    first = new Map<string, string>();
  if (!establishmentIds.length) return { quantity, first };
  const I = schema.purchaseInvoices,
    IL = schema.purchaseInvoiceLines,
    O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  // Additionné par produit dans la base (sommes exactes en numeric) : tout l'historique d'achats n'est plus relu ligne à
  // ligne à chaque page. Mêmes règles qu'avant : quantité vide ignorée, avoir en négatif, `first` hors avoirs.
  const [purchases, receptions] = await allFor(dbx, [
    () =>
      dbx
        .select({
          itemId: IL.itemId,
          first: sql<string | null>`(min(${I.invoiceDate}) filter (where ${I.kind} <> 'credit_note'))::text`,
          quantity: sql<
            string | null
          >`(sum(case when ${I.kind} = 'credit_note' then -${IL.quantity} else ${IL.quantity} end)
            filter (where ${I.invoiceDate} > ${sinceExcl}))::text`,
        })
        .from(IL)
        .innerJoin(I, eq(I.id, IL.invoiceId))
        .where(
          and(
            eq(I.organizationId, organizationId),
            inArray(I.establishmentId, establishmentIds),
            isNull(I.cancelledAt),
            lte(I.invoiceDate, toIncl),
            sql`${IL.itemId} IS NOT NULL`,
            sql`${IL.quantity} IS NOT NULL`,
            // Une facture issue d'une réception ne compte pas deux fois : la réception porte déjà les quantités.
            isNull(I.purchaseOrderId),
          ),
        )
        .groupBy(IL.itemId),
    () =>
      dbx
        .select({
          itemId: OL.itemId,
          first: sql<string | null>`min(${O.receivedDate})::text`,
          quantity: sql<
            string | null
          >`(sum(${OL.receivedQuantity}) filter (where ${O.receivedDate} > ${sinceExcl}))::text`,
        })
        .from(OL)
        .innerJoin(O, eq(O.id, OL.orderId))
        .where(
          and(
            eq(O.organizationId, organizationId),
            inArray(O.establishmentId, establishmentIds),
            eq(O.status, "received"),
            lte(O.receivedDate, toIncl),
            sql`${OL.receivedQuantity} IS NOT NULL`,
          ),
        )
        .groupBy(OL.itemId),
  ]);
  for (const p of [...purchases, ...receptions]) {
    if (!p.itemId) continue;
    if (p.first && (!first.has(p.itemId) || first.get(p.itemId)! > p.first)) first.set(p.itemId, p.first);
    if (p.quantity !== null) quantity.set(p.itemId, (quantity.get(p.itemId) ?? new D(0)).plus(new D(p.quantity)));
  }
  return { quantity, first };
}

/** Motifs de perte qui peuvent doubler un offert déjà présent en caisse (K-119). */
export const COMP_LOSS_REASONS = ["offert", "repas_personnel"] as const;

export type StockStatus = "inconnu" | "rupture" | "sous_minimum" | "ok";
export interface StockRow {
  item: typeof schema.purchaseItems.$inferSelect;
  /** null = aucun inventaire validé, ou produit laissé vide au dernier inventaire (`uncounted`) : « Donnée manquante ». */
  quantity: D | null;
  /** Laissé vide au dernier inventaire validé (vide = non compté) sans rien qui prouve un stock nul : inconnu, pas 0. */
  uncounted: boolean;
  baseline: { date: string; quantity: D } | null;
  purchased: D;
  lost: D;
  /** Transferts reçus d'un autre établissement et envoyés, depuis le dernier inventaire (FIN-STOCK-008). */
  transferredIn: D;
  transferredOut: D;
  price: { price: string; date: string; supplier: string; source: PriceSource; supplierId?: string | null } | null;
  /** Données de valorisation (stock de départ, couches d'entrée, dernier prix) : coût de sortie d'un transfert. */
  valuationInput: ValuationInput;
  /** Valeur selon la méthode de l'organisation (null = prix inconnu ou stock inconnu). */
  value: Money | null;
  /** Coût unitaire HT retenu par la méthode de valorisation. */
  unitCost: D | null;
  method: ValuationMethod;
  minStock: D | null;
  targetStock: D | null;
  status: StockStatus;
  /** Quantité à commander pour atteindre le stock cible (null si cible ou stock inconnu). */
  toOrder: D | null;
  lastMovement: string | null;
  /**
   * Dernière entrée de stock (inventaire validé où le produit est compté, achat ou réception, transfert reçu), ou null :
   * repère d'un épisode de réapprovisionnement (clé d'occurrence des automatisations, v0.88). Une perte ou une vente ne la change pas.
   */
  lastInflow: string | null;
  /** Seuil de surstock propre au produit, en jours (FIN-STOCK-007) ; null = réglage de l'établissement. */
  overstockDays: number | null;
  /** Stock théorique (FIN-STOCK-005), chiffre séparé : null si non demandé. Ne modifie jamais quantity (stock compté). */
  theoretical: TheoreticalStock | null;
  /**
   * Stock qui fixe l'état et la quantité à commander (K-118) : « compte » par défaut ; « theorique » si l'établissement l'a choisi
   * ET que le théorique est calculable et couvert pour ce produit (sinon repli sur le compté). La valeur reste au compté.
   */
  levelSource: "compte" | "theorique";
  levelQuantity: D | null;
}

/** Base des états et des quantités à commander d'un établissement (K-118). */
export async function stockLevelBasisUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
): Promise<"compte" | "theorique"> {
  const R = schema.stockRotationSettings;
  const [r] = await dbx
    .select({ b: R.levelBasis })
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.establishmentId, establishmentId)));
  return r?.b === "theorique" ? "theorique" : "compte";
}

export interface TheoreticalStock {
  /** Consommation théorique depuis le dernier inventaire ; null = « Donnée manquante » (aucun inventaire ou aucune vente). */
  consumed: D | null;
  /** quantity − consumed ; null si l'un des deux est inconnu. Peut être négatif (signalé). */
  quantity: D | null;
  /** false = produit présent dans aucune fiche ayant une correspondance : consommation calculée 0, « non couvert ». */
  covered: boolean;
  status: DataStatus;
  reliability: Reliability;
  warnings: string[];
  /** Couverture des ventes de la fenêtre (même objet pour toutes les lignes). */
  coverage: Figure;
  since: string | null;
}

/**
 * Lectures indépendantes (v0.666) : ensemble sur le pool, l'une après l'autre dans une transaction (un seul client ; pg
 * déconseille deux requêtes à la fois sur le même client).
 */
async function together<T extends readonly unknown[]>(
  dbx: DB,
  tasks: { readonly [K in keyof T]: () => Promise<T[K]> },
): Promise<T> {
  if (dbx === defaultDb) return (await Promise.all(tasks.map((t) => t()))) as unknown as T;
  const out: unknown[] = [];
  for (const t of tasks) out.push(await t());
  return out as unknown as T;
}

/**
 * Stock en continu d'un établissement à une date (incluse) :
 * quantité du dernier inventaire validé (0 pour un produit non compté) + achats nets (factures − avoirs liés au produit,
 * datés après l'inventaire) + transferts reçus − transferts envoyés − pertes non annulées datées après l'inventaire.
 */
export async function stockLevels(
  ctx: AccessContext,
  establishmentId: string,
  opts: { asOf?: string; includeArchived?: boolean; theoretical?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<StockRow[]> {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const asOf = opts.asOf ?? today();
  // Rapidité (v0.666) : les lectures indépendantes partent ensemble (avant : dix allers-retours l'un après l'autre).
  const [items, [inv], settingRows, method, basis] = await together(dbx, [
    () =>
      dbx
        .select()
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
            opts.includeArchived ? undefined : isNull(schema.purchaseItems.archivedAt),
          ),
        )
        .orderBy(asc(sql`lower(${schema.purchaseItems.name})`)),
    () =>
      dbx
        .select()
        .from(schema.inventories)
        .where(
          and(
            eq(schema.inventories.organizationId, ctx.organizationId),
            eq(schema.inventories.establishmentId, establishmentId),
            eq(schema.inventories.status, "validated"),
            lte(schema.inventories.countDate, asOf),
          ),
        )
        .orderBy(desc(schema.inventories.countDate))
        .limit(1),
    () =>
      dbx
        .select()
        .from(schema.itemStockSettings)
        .where(
          and(
            eq(schema.itemStockSettings.organizationId, ctx.organizationId),
            eq(schema.itemStockSettings.establishmentId, establishmentId),
          ),
        ),
    () => getValuationMethod(ctx, dbx),
    () => stockLevelBasisUnchecked(ctx, establishmentId, dbx),
  ] as const);
  if (!items.length) return [];
  const settings = new Map(settingRows.map((s) => [s.itemId, s]));
  const [invLines, prices, lots, movements, earlier] = await together(dbx, [
    () =>
      inv
        ? dbx.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, inv.id))
        : Promise.resolve([]),
    () =>
      lastPricesUnchecked(
        ctx,
        [establishmentId],
        asOf,
        items.map((i) => i.id),
        dbx,
      ),
    () =>
      method === "dernier_prix"
        ? Promise.resolve(new Map())
        : stockLotsUnchecked(ctx, establishmentId, inv?.countDate ?? null, asOf, undefined, dbx),
    () => stockMovementsUnchecked(ctx, establishmentId, inv?.countDate ?? null, asOf, dbx),
    () => (inv ? lastCountsBeforeUnchecked(ctx, establishmentId, inv.countDate, dbx) : Promise.resolve(new Map())),
  ] as const);
  const counted = new Map<string, D>(),
    countedCost = new Map<string, string | null>();
  for (const l of invLines) {
    counted.set(l.itemId, new D(l.quantity));
    countedCost.set(l.itemId, l.unitCost);
  }
  const { purchased, lost, last, lossReasons, lastInflow, lastInflowBefore, transferIn, transferOut } = movements;
  const bump = (m: Map<string, string>, k: string, d: string) => {
    if (!m.has(k) || m.get(k)! < d) m.set(k, d);
  };
  if (inv)
    for (const id of counted.keys()) {
      bump(last, id, inv.countDate);
      bump(lastInflow, id, inv.countDate);
    }
  const theo =
    opts.theoretical || basis === "theorique"
      ? await theoreticalSinceInventory(ctx, establishmentId, inv?.countDate ?? null, asOf, dbx)
      : null;

  /**
   * Vide au dernier inventaire = non compté, jamais 0 (K-026, audit 360° C03-002). Si le produit était là avant (dernier
   * comptage non nul, ou entrée entre ce comptage et l'inventaire), ou s'il n'a jamais été vu, son stock est inconnu : le
   * prendre à 0 annonçait une rupture et faisait recommander un produit présent. Il part de 0 seulement s'il était épuisé au
   * comptage d'avant, ou si sa première entrée date d'après l'inventaire.
   */
  const stockUnknown = (id: string) => {
    const prev = earlier.get(id);
    const inflow = lastInflowBefore.get(id);
    if (!prev) return !!inflow || !lastInflow.has(id);
    return new D(prev.quantity).gt(0) || (!!inflow && inflow > prev.date);
  };

  return items.map((item) => {
    const p = purchased.get(item.id) ?? new D(0),
      l = lost.get(item.id) ?? new D(0);
    const tin = transferIn.get(item.id) ?? new D(0),
      tout = transferOut.get(item.id) ?? new D(0);
    // Compté en fûts, suivi en litres depuis : ce nombre ne vaut plus rien, le produit est à recompter (C03-077).
    const oldUnit =
      !!inv &&
      !!item.unitConvertedAt &&
      parisDay(item.unitConvertedAt) <= asOf &&
      (inv.validatedAt ?? inv.createdAt) < item.unitConvertedAt;
    const uncounted = oldUnit || (!!inv && !counted.has(item.id) && stockUnknown(item.id));
    const base = !inv || uncounted ? null : (counted.get(item.id) ?? new D(0));
    const quantity = base === null ? null : base.plus(p).plus(tin).minus(tout).minus(l);
    const s = settings.get(item.id);
    const minStock = s?.minStock ? new D(s.minStock) : null,
      targetStock = s?.targetStock ? new D(s.targetStock) : null;
    const price = prices.get(item.id) ?? null;
    const valuationInput: ValuationInput = {
      baseline: base !== null ? { quantity: base, unitCost: countedCost.get(item.id) ?? null } : null,
      lots: lots.get(item.id) ?? [],
      lastPrice: price?.price ?? null,
    };
    const val = quantity === null ? null : valueStock(method, quantity, valuationInput);
    const theoretical = theo ? theoreticalRow(theo, item.id, quantity, lossReasons.get(item.id)) : null;
    const useTheo = basis === "theorique" && !!theoretical?.covered && theoretical.quantity !== null;
    const level = useTheo ? theoretical!.quantity : quantity;
    const status: StockStatus =
      level === null ? "inconnu" : level.lte(0) ? "rupture" : minStock && level.lt(minStock) ? "sous_minimum" : "ok";
    return {
      item,
      quantity,
      uncounted,
      baseline: inv && base ? { date: inv.countDate, quantity: base } : null,
      purchased: p,
      lost: l,
      transferredIn: tin,
      transferredOut: tout,
      price,
      valuationInput,
      value: val?.value ?? null,
      unitCost: val?.unitCost ?? null,
      method,
      minStock,
      targetStock,
      status,
      toOrder: level !== null && targetStock ? D.max(targetStock.minus(level), 0) : null,
      lastMovement: last.get(item.id) ?? null,
      lastInflow: lastInflow.get(item.id) ?? null,
      overstockDays: s?.overstockDays ?? null,
      theoretical,
      levelSource: useTheo ? ("theorique" as const) : ("compte" as const),
      levelQuantity: level,
    };
  });
}

type TheoWindow = {
  since: string | null;
  result: Awaited<ReturnType<typeof computeTheoreticalUnchecked>> | null;
  coverage: Figure;
};

/** Consommation théorique sur ]dernier inventaire ; asOf] (FIN-STOCK-005). Sans inventaire : aucune fenêtre (« Donnée manquante »). */
async function theoreticalSinceInventory(
  ctx: AccessContext,
  establishmentId: string,
  invDate: string | null,
  asOf: string,
  dbx: DB,
): Promise<TheoWindow> {
  if (!invDate) {
    return {
      since: null,
      result: null,
      coverage: await coverageFigure(
        ctx,
        null,
        { from: asOf, to: asOf },
        { warnings: ["Aucun inventaire validé : le stock théorique part d'un premier comptage."] },
        dbx,
      ),
    };
  }
  const from = addDays(invDate, 1);
  const result = await computeTheoreticalUnchecked(ctx, [establishmentId], from, asOf, dbx);
  return { since: invDate, result, coverage: await coverageFigure(ctx, result, { from, to: asOf }, {}, dbx) };
}

function theoreticalRow(
  w: TheoWindow,
  itemId: string,
  quantity: D | null,
  reasons: Set<string> | undefined,
): TheoreticalStock {
  const r = w.result?.theoretical;
  const covered = !!r?.coveredItems.has(itemId);
  const consumed = !r || r.byItem === null ? null : covered ? (r.byItem.get(itemId) ?? new D(0)) : new D(0);
  const tq = quantity !== null && consumed !== null ? quantity.minus(consumed) : null;
  const warnings: string[] = [];
  if (tq?.lt(0))
    warnings.push(
      "Consommation théorique supérieure au stock : vérifier les fiches, les portions ou les entrées non saisies.",
    );
  if (covered && reasons && COMP_LOSS_REASONS.some((c) => reasons.has(c)))
    warnings.push(
      "Des pertes « offert » ou « repas du personnel » existent sur ce produit : si ces offerts sont aussi en caisse, ils sont déduits deux fois (K-119).",
    );
  // Sans inventaire validé ou sans vente v2 : « Donnée manquante » (et non « non couvert », qui suppose des ventes mesurées).
  if (!w.result) warnings.push("Aucun inventaire validé : le stock théorique part d'un premier comptage.");
  else if (r!.byItem === null) warnings.push("Aucune vente importée depuis le dernier inventaire.");
  else if (!covered)
    warnings.push("Non couvert par les fiches : aucune fiche associée à un produit vendu n'utilise ce produit.");
  return {
    consumed,
    quantity: tq,
    covered,
    status: consumed === null ? "missing" : "estimated",
    reliability: consumed === null ? "none" : w.coverage.reliability,
    warnings,
    coverage: w.coverage,
    since: w.since,
  };
}

/* ───────────── Pertes ───────────── */

export const lossSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  itemId: z.string().uuid("Produit obligatoire"),
  lossDate: isoDate,
  quantity: z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Quantité invalide (ex. 1,5)"),
  unit: z.string().min(1),
  /** « colis de 6 » lu à l'écran : une perte gardée sans réseau peut partir après un changement de colis (tour 71). */
  packShown: z.string().max(200).optional(),
  reason: z.enum(LOSS_REASONS.map((r) => r.code) as [string, ...string[]], { message: "Motif obligatoire" }),
  comment: optText(300),
});
export type LossInput = z.input<typeof lossSchema>;

export async function recordLoss(ctx: AccessContext, input: LossInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = lossSchema.parse(input);
  if (data.lossDate > today()) throw new ProductError("La date de la perte ne peut pas être dans le futur.");
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, data.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  // AC-16 (audit Achats du 18/12/2026) : pas de perte dans un mois clos ; « 4 cl » d'une bouteille ou « 1 colis » acceptés.
  await assertStockPeriodOpen(dbx, ctx.organizationId, data.establishmentId, data.lossDate, (m) => new ProductError(m));
  const pack = lossUnits(item).find((u) => u.value === PACK_UNIT)?.label;
  if (data.unit === PACK_UNIT && data.unit !== item.unit && data.packShown && data.packShown !== pack)
    throw new ProductError(
      `Le colis de « ${item.name} » a changé depuis la saisie (${data.packShown}${pack ? `, maintenant ${pack}` : ""}). Déclarez de nouveau cette perte.`,
      { code: "conflit" },
    );
  let inStock: D;
  try {
    inStock = lossQuantityInStock(data.quantity, data.unit, item);
  } catch (e) {
    throw new ProductError((e as Error).message);
  }
  const quantity = inStock.toDecimalPlaces(4, D.ROUND_HALF_UP);
  if (quantity.lte(0)) throw new ProductError("Quantité trop petite.");
  const price = (await lastPricesUnchecked(ctx, [data.establishmentId], data.lossDate, [item.id], dbx)).get(item.id);
  const value = price ? Money.of(quantity.times(price.price)).round() : null;
  // Plus que le stock connu : enregistré quand même (le comptage peut être en retard), mais signalé (« 100 » pour « 10 »).
  const known = (await stockLevels(ctx, data.establishmentId, { asOf: data.lossDate }, dbx)).find(
    (r) => r.item.id === item.id,
  )?.quantity;
  const beyondStock = known && known.lt(quantity) ? { known, quantity, unit: item.unit } : null;
  const countedOn = await countCovering(ctx, data.establishmentId, data.lossDate, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.stockLosses)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        itemId: item.id,
        lossDate: data.lossDate,
        quantity: quantity.toFixed(4),
        reason: data.reason,
        comment: data.comment,
        unitCost: price?.price ?? null,
        value: value?.toFixed() ?? null,
        createdBy: ctx.userId,
      })
      .returning();
    // Perte « péremption » : les lots périmés qu'elle solde sont clos d'eux-mêmes (Stocks › Dates limites).
    const closedLots = data.reason === "peremption" ? await closeLotsForLossUnchecked(tx, ctx, row!) : [];
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loss.create",
      entityType: "stock_loss",
      entityId: row!.id,
      after: { ...row, closedLots },
    });
    return Object.assign(row!, { closedLots, beyondStock, countedOn });
  });
}

export async function cancelLoss(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ProductError("Perte introuvable.", { code: "introuvable" });
  const why = motifSaisi(reason);
  if (why.length < 3) throw new ProductError("Indiquez le motif de l'annulation.");
  const [loss] = await dbx
    .select()
    .from(schema.stockLosses)
    .where(and(eq(schema.stockLosses.id, id), eq(schema.stockLosses.organizationId, ctx.organizationId)));
  if (!loss) throw new ProductError("Perte introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, loss.establishmentId, dbx);
  if (loss.cancelledAt) throw new ProductError("Perte déjà annulée.");
  await assertStockPeriodOpen(dbx, ctx.organizationId, loss.establishmentId, loss.lossDate, (m) => new ProductError(m));
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.stockLosses)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.stockLosses.id, id), isNull(schema.stockLosses.cancelledAt)))
      .returning({ id: schema.stockLosses.id });
    if (!done) throw new ProductError("Perte déjà annulée.");
    const reopenedLots = await reopenLotsForLossUnchecked(tx, ctx, id);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loss.cancel",
      entityType: "stock_loss",
      entityId: id,
      before: loss,
      after: { reason: why, reopenedLots },
    });
  });
}

export async function listLosses(
  ctx: AccessContext,
  establishmentIds: string[],
  period: { from: string; to: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length)
    return {
      rows: [],
      total: Money.zero(),
      unvalued: 0,
      byReason: [] as { reason: string; value: Money; count: number }[],
    };
  const rows = await dbx
    .select({
      loss: schema.stockLosses,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      establishmentName: schema.establishments.name,
    })
    .from(schema.stockLosses)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.stockLosses.itemId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.stockLosses.establishmentId))
    .where(
      and(
        eq(schema.stockLosses.organizationId, ctx.organizationId),
        inArray(schema.stockLosses.establishmentId, establishmentIds),
        sql`${schema.stockLosses.lossDate} >= ${period.from}`,
        lte(schema.stockLosses.lossDate, period.to),
      ),
    )
    .orderBy(desc(schema.stockLosses.lossDate), desc(schema.stockLosses.createdAt));
  const active = rows.filter((r) => !r.loss.cancelledAt);
  const byReason = LOSS_REASONS.map((r) => {
    const own = active.filter((a) => a.loss.reason === r.code);
    return {
      reason: r.code,
      count: own.length,
      value: Money.sum(own.map((a) => (a.loss.value ? Money.of(a.loss.value) : Money.zero()))),
    };
  }).filter((r) => r.count);
  return {
    rows,
    total: Money.sum(active.map((a) => (a.loss.value ? Money.of(a.loss.value) : Money.zero()))),
    unvalued: active.filter((a) => !a.loss.value).length,
    byReason,
  };
}

/** Pertes d'un produit (historique sur sa fiche). */
export async function productMovements(
  ctx: AccessContext,
  itemId: string,
  establishmentIds: string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  if (!isUuid(itemId) || !establishmentIds.length) return [];
  const inv = await dbx
    .select({
      date: schema.inventories.countDate,
      quantity: schema.inventoryLines.quantity,
      est: schema.establishments.name,
      id: schema.inventories.id,
    })
    .from(schema.inventoryLines)
    .innerJoin(schema.inventories, eq(schema.inventories.id, schema.inventoryLines.inventoryId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.inventories.establishmentId))
    .where(
      and(
        eq(schema.inventoryLines.itemId, itemId),
        eq(schema.inventoryLines.organizationId, ctx.organizationId),
        eq(schema.inventories.status, "validated"),
        inArray(schema.inventories.establishmentId, establishmentIds),
      ),
    );
  const buy = await dbx
    .select({
      date: schema.purchaseInvoices.invoiceDate,
      quantity: schema.purchaseInvoiceLines.quantity,
      kind: schema.purchaseInvoices.kind,
      est: schema.establishments.name,
      id: schema.purchaseInvoices.id,
      supplier: schema.suppliers.name,
      cancelled: schema.purchaseInvoices.cancelledAt,
      fromOrder: schema.purchaseInvoices.purchaseOrderId,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoiceLines.itemId, itemId),
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
      ),
    );
  const rec = await dbx
    .select({
      date: schema.purchaseOrders.receivedDate,
      quantity: schema.purchaseOrderLines.receivedQuantity,
      est: schema.establishments.name,
      id: schema.purchaseOrders.id,
      number: schema.purchaseOrders.number,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseOrders.establishmentId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .where(
      and(
        eq(schema.purchaseOrderLines.itemId, itemId),
        eq(schema.purchaseOrderLines.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.status, "received"),
        inArray(schema.purchaseOrders.establishmentId, establishmentIds),
      ),
    );
  const lossRows = await dbx
    .select({
      date: schema.stockLosses.lossDate,
      quantity: schema.stockLosses.quantity,
      reason: schema.stockLosses.reason,
      est: schema.establishments.name,
      cancelled: schema.stockLosses.cancelledAt,
    })
    .from(schema.stockLosses)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.stockLosses.establishmentId))
    .where(
      and(
        eq(schema.stockLosses.itemId, itemId),
        eq(schema.stockLosses.organizationId, ctx.organizationId),
        inArray(schema.stockLosses.establishmentId, establishmentIds),
      ),
    );
  const reasonLabel = (c: string) => LOSS_REASONS.find((r) => r.code === c)?.label ?? c;
  // Transferts entre établissements (FIN-STOCK-008) : une sortie pour l'établissement de départ, une entrée pour celui d'arrivée.
  const src = alias(schema.establishments, "tr_from"),
    dst = alias(schema.establishments, "tr_to");
  const trRows = await dbx
    .select({
      id: schema.stockTransfers.id,
      number: schema.stockTransfers.number,
      date: schema.stockTransfers.transferDate,
      quantity: schema.stockTransferLines.quantity,
      fromId: schema.stockTransfers.fromEstablishmentId,
      toId: schema.stockTransfers.toEstablishmentId,
      fromName: src.name,
      toName: dst.name,
      cancelled: schema.stockTransfers.cancelledAt,
    })
    .from(schema.stockTransferLines)
    .innerJoin(schema.stockTransfers, eq(schema.stockTransfers.id, schema.stockTransferLines.transferId))
    .innerJoin(src, eq(src.id, schema.stockTransfers.fromEstablishmentId))
    .innerJoin(dst, eq(dst.id, schema.stockTransfers.toEstablishmentId))
    .where(
      and(
        eq(schema.stockTransferLines.itemId, itemId),
        eq(schema.stockTransferLines.organizationId, ctx.organizationId),
        or(
          inArray(schema.stockTransfers.fromEstablishmentId, establishmentIds),
          inArray(schema.stockTransfers.toEstablishmentId, establishmentIds),
        ),
      ),
    );
  const transfers = trRows.flatMap((r) => [
    ...(establishmentIds.includes(r.fromId)
      ? [
          {
            date: r.date,
            kind: "transfert_sortie" as const,
            label: `Transfert ${r.number} vers ${r.toName}`,
            quantity: new D(r.quantity).negated(),
            establishment: r.fromName,
            href: `/stocks/transferts/${r.id}`,
            cancelled: !!r.cancelled,
          },
        ]
      : []),
    ...(establishmentIds.includes(r.toId)
      ? [
          {
            date: r.date,
            kind: "transfert_entree" as const,
            label: `Transfert ${r.number} depuis ${r.fromName}`,
            quantity: new D(r.quantity),
            establishment: r.toName,
            href: `/stocks/transferts/${r.id}`,
            cancelled: !!r.cancelled,
          },
        ]
      : []),
  ]);
  return [
    ...transfers,
    ...inv.map((r) => ({
      date: r.date,
      kind: "inventaire" as const,
      label: "Inventaire (quantité comptée)",
      quantity: new D(r.quantity),
      establishment: r.est,
      href: `/stocks/inventaires/${r.id}`,
      cancelled: false,
    })),
    ...rec.map((r) => ({
      date: r.date!,
      kind: "reception" as const,
      label: `Réception ${r.number ?? ""} ${r.supplier}`,
      quantity: new D(r.quantity ?? "0"),
      establishment: r.est,
      href: `/achats/commandes/${r.id}`,
      cancelled: false,
    })),
    ...buy
      .filter((r) => !r.fromOrder)
      .map((r) => ({
        date: r.date,
        kind: r.kind === "credit_note" ? ("avoir" as const) : ("achat" as const),
        label: `${r.kind === "credit_note" ? "Avoir" : "Facture"} ${r.supplier}`,
        quantity: new D(r.quantity).times(r.kind === "credit_note" ? -1 : 1),
        establishment: r.est,
        href: `/achats/factures/${r.id}`,
        cancelled: !!r.cancelled,
      })),
    ...lossRows.map((r) => ({
      date: r.date,
      kind: "perte" as const,
      label: `Perte : ${reasonLabel(r.reason)}`,
      quantity: new D(r.quantity).negated(),
      establishment: r.est,
      href: null,
      cancelled: !!r.cancelled,
    })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
