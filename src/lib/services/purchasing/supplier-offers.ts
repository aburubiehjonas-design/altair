/**
 * Offres fournisseurs par produit et comparatif au kg, au litre ou à l'unité (FIN-PURCH-006).
 * Une offre est archivée, jamais supprimée ; chaque écriture est auditée. Le comparatif exclut les transferts entre établissements.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement pour les quantités, audit pour toute écriture.
 */
import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { productVatField } from "@/lib/purchasing/product-vat-field";
import { garder } from "@/lib/web/saisie-fusion";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isCalendarDay } from "@/lib/format/date-heure";
import { and, eq, isNull, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { D } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { orgFamily } from "@/lib/services/purchasing/products";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { isDuplicate } from "@/lib/errors";
import {
  isUuid,
  PRICE_KINDS,
  SupplierOfferError,
  type OfferRow,
  today,
  type Tx,
} from "@/lib/services/purchasing/supplier-offers-commun";
import {
  recordOfferPriceUnchecked,
  syncCatalogFromOfferUnchecked,
  firstOfferPriceUnchecked,
} from "@/lib/services/purchasing/supplier-offers-prix";
import { tenirFournisseurUnchecked, tenirProduitsUnchecked } from "@/lib/services/purchasing/produits-tenus";

const dec = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(pasTropGrand, tropGrand(label))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide (ex. 12,50)`);

export const offerSchema = z.object({
  id: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Offre invalide"),
  itemId: z.string().uuid("Produit obligatoire"),
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  supplierRef: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => v || null),
  label: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => v || null),
  priceHt: dec("Prix HT", 6).refine((v) => !/^0+(\.0+)?$/.test(v), "Le prix HT doit être supérieur à 0 €"),
  contentQuantity: dec("Contenu", 4).refine(
    (v) => !/^\d{1,13}(\.\d{1,4})?$/.test(v) || new D(v).gt(0),
    "Le contenu doit être supérieur à 0",
  ),
  contentUnit: z.enum(PURCHASE_UNITS, { message: "Unité du contenu obligatoire" }),
  priceDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
  /** Nom du conditionnement (« Colis x40pcs ») depuis la fiche produit (v0.357) ; absent = inchangé. */
  packLabel: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? undefined : v || null)),
  /**
   * Prix indiqué (v0.417, demande du porteur) : « unite » = pour 1 unité de stock, « colis » = pour le colis entier, « autre » = pour
   * le contenu saisi. Absent = contenu tel que saisi et conditionnement inchangé (imports, anciens formulaires).
   */
  priceMode: z.enum(["unite", "colis", "autre"]).optional(),
  /** Unités de stock par colis commandé (x20, x6…) ; vide = commandé à l'unité. */
  packCount: z
    .string()
    .optional()
    .nullable()
    .transform((v) => typedNumber(v ?? "", "") || null)
    .refine(
      (v) => v === null || (/^\d{1,7}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)),
      "Unités par colis : un nombre supérieur à 0 (ex. 20)",
    ),
  /** Nature du nouveau prix (audit Achats du 20/12/2026, lot 2) ; vide = non précisé. */
  priceKind: z
    .union([z.enum(PRICE_KINDS), z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  /** Motif du changement de prix (lot 2), gardé dans l'historique. */
  priceReason: z
    .string()
    .trim()
    .max(200, "Motif : 200 caractères au plus")
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type OfferInput = z.input<typeof offerSchema>;

/**
 * Ce que couvre le prix saisi (v0.417) : à l'unité, le prix vaut pour 1 unité de stock ; au colis, pour le colis entier (contenu =
 * unités par colis). Dans les deux cas le colis est retenu : le panier calcule prix unitaire × colis, sans jamais multiplier deux fois.
 */
export function offerContent(
  data: {
    priceMode?: "unite" | "colis" | "autre";
    packCount?: string | null;
    contentQuantity: string;
    contentUnit: string;
  },
  itemUnit: string,
): { contentQuantity: string; contentUnit: string; orderPackSize: string | null | undefined } {
  const pack = data.packCount ? new D(data.packCount).toFixed(4) : null;
  if (!data.priceMode)
    return {
      contentQuantity: new D(data.contentQuantity).toFixed(4),
      contentUnit: data.contentUnit,
      orderPackSize: undefined,
    };
  if (!(PURCHASE_UNITS as readonly string[]).includes(itemUnit) && data.priceMode !== "autre")
    throw new SupplierOfferError(`Unité du produit « ${itemUnit} » inconnue : choisissez « pour une autre quantité ».`);
  if (data.priceMode === "unite") return { contentQuantity: "1.0000", contentUnit: itemUnit, orderPackSize: pack };
  if (data.priceMode === "colis") {
    if (!pack) throw new SupplierOfferError("Prix au colis : indiquez le nombre d'unités par colis (ex. 20).");
    return { contentQuantity: pack, contentUnit: itemUnit, orderPackSize: pack };
  }
  return {
    contentQuantity: new D(data.contentQuantity).toFixed(4),
    contentUnit: data.contentUnit,
    orderPackSize: pack,
  };
}

/** Crée ou met à jour une offre (produit et fournisseur de l'organisation). Une seule offre active par produit, fournisseur et référence. */
type OfferValues = Pick<
  OfferRow,
  "itemId" | "supplierId" | "supplierRef" | "label" | "priceHt" | "contentQuantity" | "contentUnit" | "priceDate"
> &
  Partial<Pick<OfferRow, "packLabel" | "orderPackSize">>;

/** Le prix, ce qu'il couvre et le colis se lisent ensemble : ces cases vont par groupe. */
const OFFER_PRICE_FIELDS = ["priceHt", "priceMode", "packCount", "contentQuantity", "contentUnit"] as const;

/**
 * Offre modifiée pendant l'arrivée d'une mercuriale (appli Commande, tour 64) : une case non touchée garde la valeur enregistrée
 * entre-temps. Un prix non touché reste le prix actuel, avec sa date et son origine, tant qu'il couvre la même quantité.
 */
function keepUntouchedOffer(values: OfferValues, before: OfferRow, inchanges: ReadonlySet<string>) {
  const kept = garder(values, before, new Set([...inchanges].filter((k) => OFFER_TEXT_FIELDS.has(k))));
  const all = OFFER_PRICE_FIELDS.every((k) => inchanges.has(k));
  const sameContent =
    new D(values.contentQuantity).eq(before.contentQuantity) && values.contentUnit === before.contentUnit;
  if (!all && !(inchanges.has("priceHt") && sameContent)) return { ...kept, source: "manual" as const };
  return {
    ...kept,
    priceHt: before.priceHt,
    source: before.source,
    ...(inchanges.has("priceDate") && before.priceDate ? { priceDate: before.priceDate } : {}),
    ...(all
      ? {
          contentQuantity: before.contentQuantity,
          contentUnit: before.contentUnit,
          orderPackSize: before.orderPackSize,
        }
      : {}),
  };
}
const OFFER_TEXT_FIELDS: ReadonlySet<string> = new Set(["supplierId", "supplierRef", "label", "packLabel"]);

const uniteChangee = (now: string, before: string) =>
  new SupplierOfferError(
    `Ce produit se compte maintenant en ${now}, plus en ${before}. Rien n'est enregistré : rechargez la page.`,
    { code: "conflit" },
  );

/** Produits de ces offres, tenus avant elles : même ordre que l'import d'une mercuriale (C12-365). */
async function tenirProduitsDesOffres(tx: Tx, ctx: AccessContext, which: SQL | undefined) {
  const O = schema.supplierOffers;
  const rows = await tx
    .selectDistinct({ itemId: O.itemId })
    .from(O)
    .where(and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt), which));
  await tenirProduitsUnchecked(
    tx,
    ctx.organizationId,
    rows.map((r) => r.itemId),
    true,
  );
}

export async function saveOffer(
  ctx: AccessContext,
  input: OfferInput,
  dbx: DB = defaultDb,
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "purchases.manage");
  const data = offerSchema.parse(input);
  const [item] = await dbx
    .select({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, data.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new SupplierOfferError("Produit introuvable.", { code: "introuvable" });
  const [sup] = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, data.supplierId),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!sup) throw new SupplierOfferError("Fournisseur introuvable.", { code: "introuvable" });
  // Page ouverte avant une conversion (fût en litres) : « 90 € l'unité » deviendrait 90 € le litre (tour 68).
  const priced = !OFFER_PRICE_FIELDS.every((k) => inchanges.has(k));
  if (priced && data.priceMode && data.priceMode !== "autre" && data.contentUnit !== item.unit)
    throw uniteChangee(item.unit, data.contentUnit);
  const content = offerContent(data, item.unit);
  const values: OfferValues = {
    itemId: data.itemId,
    supplierId: data.supplierId,
    supplierRef: data.supplierRef,
    label: data.label,
    priceHt: new D(data.priceHt).toFixed(6),
    contentQuantity: content.contentQuantity,
    contentUnit: content.contentUnit as (typeof PURCHASE_UNITS)[number],
    priceDate: data.priceDate ?? today(),
    ...(data.packLabel !== undefined ? { packLabel: data.packLabel } : {}),
    ...(content.orderPackSize !== undefined ? { orderPackSize: content.orderPackSize } : {}),
  };
  try {
    return await dbx.transaction(async (tx) => {
      if (!(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.supplierId)))
        throw new SupplierOfferError("Fournisseur introuvable.", { code: "introuvable" });
      // Produit passé en litres pendant l'enregistrement : « 90 € le fût » se rangeait à côté d'un produit compté en litres.
      const unit = (await tenirProduitsUnchecked(tx, ctx.organizationId, [item.id], true)).get(item.id);
      if (unit !== item.unit) throw uniteChangee(unit ?? item.unit, item.unit);
      if (data.id) {
        const [before] = await tx
          .select()
          .from(schema.supplierOffers)
          .where(
            and(
              eq(schema.supplierOffers.id, data.id),
              eq(schema.supplierOffers.organizationId, ctx.organizationId),
              isNull(schema.supplierOffers.archivedAt),
            ),
          );
        if (!before) throw new SupplierOfferError("Offre introuvable ou archivée.", { code: "introuvable" });
        const [row] = await tx
          .update(schema.supplierOffers)
          .set({ ...keepUntouchedOffer(values, before, inchanges), updatedBy: ctx.userId, updatedAt: new Date() })
          .where(eq(schema.supplierOffers.id, data.id))
          .returning();
        const changed = await recordOfferPriceUnchecked(tx, ctx, row!, "manual", before, {
          priceKind: data.priceKind,
          reason: data.priceReason,
        });
        const catalog = changed ? await syncCatalogFromOfferUnchecked(tx, ctx, row!) : null;
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "supplier_offer.update",
          entityType: "supplier_offer",
          entityId: data.id,
          before,
          after: { ...row, catalog },
        });
        return row!;
      }
      const [row] = await tx
        .insert(schema.supplierOffers)
        .values({ ...values, organizationId: ctx.organizationId, source: "manual", createdBy: ctx.userId })
        .returning();
      await recordOfferPriceUnchecked(tx, ctx, row!, "manual", null, {
        priceKind: data.priceKind,
        reason: data.priceReason,
      });
      const catalog = await firstOfferPriceUnchecked(tx, ctx, row!);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier_offer.create",
        entityType: "supplier_offer",
        entityId: row!.id,
        after: { ...row, ...(catalog ? { catalog } : {}) },
      });
      return row!;
    });
  } catch (e) {
    if (isDuplicate(e, "supplier_offers_active_uq"))
      throw new SupplierOfferError("Ce fournisseur a déjà une offre active pour ce produit avec cette référence.");
    throw e;
  }
}

/**
 * Produit retiré de la mercuriale d'un fournisseur (v0.222, demande du porteur : « supprimé partout ») : s'il n'y a plus d'offre
 * active de ce fournisseur pour le produit et que c'était son fournisseur habituel, ce lien est retiré. Le produit n'est donc plus
 * proposé chez lui dans Commandes ni dans les suggestions (avant, le dernier prix payé ou le prix catalogue le gardaient visible).
 * Les commandes, réceptions, factures et l'historique restent intacts. Renvoie le nombre de produits concernés.
 */
async function releaseDefaultSupplier(
  tx: Tx,
  ctx: AccessContext,
  supplierId: string,
  itemIds: string[],
): Promise<number> {
  if (!itemIds.length) return 0;
  const O = schema.supplierOffers,
    I = schema.purchaseItems;
  const r = await tx
    .update(I)
    // Sa référence part avec lui : sans fournisseur sur la fiche, elle s'écrivait sur le bon du suivant (CMD-339).
    .set({ defaultSupplierId: null, supplierRef: null, updatedAt: new Date() })
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        eq(I.defaultSupplierId, supplierId),
        inArray(I.id, itemIds),
        sql`NOT EXISTS (SELECT 1 FROM ${O} WHERE ${O.itemId} = ${I.id} AND ${O.supplierId} = ${supplierId} AND ${O.archivedAt} IS NULL)`,
      ),
    )
    .returning({ id: I.id });
  return r.length;
}

/** Masque ou réaffiche une offre (v0.222) : masquée, elle reste dans la mercuriale mais n'est plus proposée dans Commandes. */
export async function setOfferHidden(ctx: AccessContext, id: string, hidden: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(id)) throw new SupplierOfferError("Offre introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const O = schema.supplierOffers;
    const r = await tx
      .update(O)
      .set({ hiddenAt: hidden ? new Date() : null, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(O.id, id), eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt)))
      .returning({ id: O.id, itemId: O.itemId, supplierId: O.supplierId });
    if (!r.length) throw new SupplierOfferError("Offre introuvable ou supprimée.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: hidden ? "supplier_offer.hide" : "supplier_offer.show",
      entityType: "supplier_offer",
      entityId: id,
      after: { itemId: r[0]!.itemId, supplierId: r[0]!.supplierId, hidden },
    });
  });
}

export async function archiveOffer(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await requireAllEstablishments(ctx, dbx);
  if (!isUuid(id)) throw new SupplierOfferError("Offre introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tenirProduitsDesOffres(tx, ctx, eq(schema.supplierOffers.id, id));
    const r = await tx
      .update(schema.supplierOffers)
      .set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.supplierOffers.id, id),
          eq(schema.supplierOffers.organizationId, ctx.organizationId),
          isNull(schema.supplierOffers.archivedAt),
        ),
      )
      .returning({
        id: schema.supplierOffers.id,
        itemId: schema.supplierOffers.itemId,
        supplierId: schema.supplierOffers.supplierId,
      });
    if (!r.length) throw new SupplierOfferError("Offre introuvable ou déjà archivée.", { code: "introuvable" });
    const released = await releaseDefaultSupplier(tx, ctx, r[0]!.supplierId, [r[0]!.itemId]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier_offer.archive",
      entityType: "supplier_offer",
      entityId: id,
      after: { itemId: r[0]!.itemId, defaultSupplierCleared: released },
    });
  });
}

/**
 * Actions en lot sur les références cochées (v0.425, demande du porteur du 13/12/2026, Mercuriales › Références fournisseurs) :
 * masquer ou réafficher dans Commandes, supprimer (offres archivées, commandes et factures passées intactes), changer la catégorie
 * (famille des pastilles) ou le type de produit (boissons, alimentaire, ménager, autre). La catégorie et le type appartiennent au
 * produit : toutes ses références suivent. Une seule transaction, un seul journal d'audit pour le lot.
 * Droits : masquer et supprimer = `purchases.manage` ; catégorie et type = `stock.manage` ou `purchases.manage` (comme l'écran Catégories).
 */
export type OfferBulkOp =
  | { kind: "hide" }
  | { kind: "show" }
  | { kind: "delete" }
  | { kind: "family"; family: string }
  | { kind: "category"; category: string }
  /** TVA des produits cochés : « » la retire (à choisir). */
  | { kind: "vat"; vatRate: string };
const bulkVat = (raw: string): string | null => {
  const r = productVatField.safeParse(raw);
  if (!r.success) throw new SupplierOfferError("Taux de TVA : 0 %, 5,5 %, 10 % ou 20 %.");
  return r.data ?? null;
};
export const OFFER_BULK_MAX = 5000;
export async function bulkOffers(
  ctx: AccessContext,
  ids: string[],
  op: OfferBulkOp,
  dbx: DB = defaultDb,
): Promise<{ offers: number; products: number; value: string | null }> {
  if (op.kind === "vat") assertPermission(ctx, "stock.manage");
  else if (op.kind === "family" || op.kind === "category") {
    if (!hasPermission(ctx, "stock.manage") && !hasPermission(ctx, "purchases.manage"))
      throw new PermissionDeniedError("purchases.manage");
  } else assertPermission(ctx, "purchases.manage");
  if (op.kind === "delete") await requireAllEstablishments(ctx, dbx);
  const list = [...new Set(ids)].filter(isUuid);
  if (!list.length) throw new SupplierOfferError("Cochez au moins une référence.");
  if (list.length > OFFER_BULK_MAX)
    throw new SupplierOfferError(`Trop de références d'un coup (${OFFER_BULK_MAX} au plus).`);
  if (op.kind === "category" && !PRODUCT_CATEGORIES.some((c) => c.code === op.category))
    throw new SupplierOfferError("Type de produit inconnu.");
  const vat = op.kind === "vat" ? bulkVat(op.vatRate) : null;
  const family = op.kind === "family" ? await orgFamily(ctx, op.family, dbx) : null;
  return dbx.transaction(async (tx) => {
    const O = schema.supplierOffers,
      I = schema.purchaseItems;
    const mine = and(eq(O.organizationId, ctx.organizationId), inArray(O.id, list), isNull(O.archivedAt));
    const now = new Date();
    let offers = 0,
      products = 0;
    let after: Record<string, unknown> = {};
    if (op.kind === "hide" || op.kind === "show") {
      const r = await tx
        .update(O)
        .set({ hiddenAt: op.kind === "hide" ? now : null, updatedBy: ctx.userId, updatedAt: now })
        .where(and(mine, op.kind === "hide" ? isNull(O.hiddenAt) : sql`${O.hiddenAt} IS NOT NULL`))
        .returning({ id: O.id });
      offers = r.length;
      after = { ids: r.map((x) => x.id) };
    } else if (op.kind === "delete") {
      await tenirProduitsDesOffres(tx, ctx, inArray(O.id, list));
      const r = await tx
        .update(O)
        .set({ archivedAt: now, updatedBy: ctx.userId, updatedAt: now })
        .where(mine)
        .returning({ id: O.id, itemId: O.itemId, supplierId: O.supplierId });
      if (!r.length)
        throw new SupplierOfferError("Références introuvables ou déjà supprimées.", { code: "introuvable" });
      const bySupplier = new Map<string, Set<string>>();
      for (const x of r) {
        const set = bySupplier.get(x.supplierId) ?? new Set<string>();
        set.add(x.itemId);
        bySupplier.set(x.supplierId, set);
      }
      let released = 0;
      for (const [supplierId, items] of bySupplier)
        released += await releaseDefaultSupplier(tx, ctx, supplierId, [...items]);
      offers = r.length;
      products = new Set(r.map((x) => x.itemId)).size;
      after = { ids: r.map((x) => x.id), defaultSupplierCleared: released };
    } else {
      const rows = await tx.selectDistinct({ itemId: O.itemId }).from(O).where(mine);
      const itemIds = rows.map((x) => x.itemId);
      offers = itemIds.length
        ? (
            await tx
              .select({ n: sql<number>`count(*)::int` })
              .from(O)
              .where(mine)
          )[0]!.n
        : 0;
      if (!itemIds.length)
        throw new SupplierOfferError("Références introuvables ou supprimées.", { code: "introuvable" });
      const where = and(eq(I.organizationId, ctx.organizationId), inArray(I.id, itemIds));
      const r =
        op.kind === "family"
          ? await tx
              .update(I)
              .set({ family, updatedAt: now })
              .where(and(where, sql`${I.family} IS DISTINCT FROM ${family}`))
              .returning({ id: I.id })
          : op.kind === "vat"
            ? await tx
                .update(I)
                .set({ vatRate: vat, updatedAt: now })
                .where(and(where, sql`${I.vatRate} IS DISTINCT FROM ${vat}::numeric`))
                .returning({ id: I.id })
            : await tx
                .update(I)
                .set({ category: op.category, updatedAt: now })
                .where(and(where, sql`${I.category} <> ${op.category}`))
                .returning({ id: I.id });
      products = r.length;
      after =
        op.kind === "family"
          ? { family, items: r.map((x) => x.id) }
          : op.kind === "vat"
            ? { vatRate: vat, items: r.map((x) => x.id) }
            : { category: op.category, items: r.map((x) => x.id) };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `supplier_offer.bulk_${op.kind}`,
      entityType: "supplier_offer",
      entityId: null,
      after: { ...after, offers, products },
    });
    return { offers, products, value: op.kind === "family" ? family : op.kind === "category" ? op.category : vat };
  });
}

/**
 * Nouvelle mercuriale qui remplace l'ancienne (import, v0.225) : les offres actives du fournisseur absentes du nouveau fichier
 * sont retirées, comme une suppression (fournisseur habituel retiré, historique intact). Renvoie le nombre de lignes retirées.
 */
export async function replaceSupplierOffers(
  ctx: AccessContext,
  supplierId: string,
  keepOfferIds: string[],
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "purchases.manage");
  await requireAllEstablishments(ctx, dbx);
  if (!isUuid(supplierId)) throw new SupplierOfferError("Fournisseur introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const O = schema.supplierOffers;
    await tenirProduitsDesOffres(tx, ctx, eq(O.supplierId, supplierId));
    const r = await tx
      .update(O)
      .set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() })
      .where(
        and(
          eq(O.supplierId, supplierId),
          eq(O.organizationId, ctx.organizationId),
          isNull(O.archivedAt),
          keepOfferIds.length
            ? sql`${O.id} NOT IN (${sql.join(
                keepOfferIds.map((x) => sql`${x}`),
                sql`, `,
              )})`
            : undefined,
        ),
      )
      .returning({ id: O.id, itemId: O.itemId });
    if (!r.length) return 0;
    const released = await releaseDefaultSupplier(tx, ctx, supplierId, [...new Set(r.map((x) => x.itemId))]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier_offer.replace",
      entityType: "supplier",
      entityId: supplierId,
      after: { removed: r.length, kept: keepOfferIds.length, defaultSupplierCleared: released },
    });
    return r.length;
  });
}

/**
 * Supprime toute la mercuriale d'un fournisseur (v0.208, demande du porteur) : ses offres actives sont archivées d'un coup.
 * Les commandes passées, les factures et l'historique des prix restent intacts.
 */
export async function archiveSupplierOffers(
  ctx: AccessContext,
  supplierId: string,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(supplierId)) throw new SupplierOfferError("Fournisseur introuvable.", { code: "introuvable" });
  await requireAllEstablishments(ctx, dbx);
  return dbx.transaction(async (tx) => {
    await tenirProduitsDesOffres(tx, ctx, eq(schema.supplierOffers.supplierId, supplierId));
    const r = await tx
      .update(schema.supplierOffers)
      .set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.supplierOffers.supplierId, supplierId),
          eq(schema.supplierOffers.organizationId, ctx.organizationId),
          isNull(schema.supplierOffers.archivedAt),
        ),
      )
      .returning({ id: schema.supplierOffers.id, itemId: schema.supplierOffers.itemId });
    if (!r.length) throw new SupplierOfferError("Ce fournisseur n'a aucune ligne de mercuriale active.");
    const released = await releaseDefaultSupplier(tx, ctx, supplierId, [...new Set(r.map((x) => x.itemId))]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier_offer.archive_all",
      entityType: "supplier",
      entityId: supplierId,
      after: { offers: r.length, defaultSupplierCleared: released },
    });
    return r.length;
  });
}
