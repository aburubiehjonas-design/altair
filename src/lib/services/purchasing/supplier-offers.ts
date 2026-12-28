/**
 * Offres fournisseurs par produit et comparatif au kg, au litre ou à l'unité (FIN-PURCH-006).
 * Une offre est archivée, jamais supprimée ; chaque écriture est auditée. Le comparatif exclut les transferts entre établissements.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement pour les quantités, audit pour toute écriture.
 */
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";
import { productVatField } from "@/lib/purchasing/product-vat-field";
import { garder } from "@/lib/web/saisie-fusion";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isCalendarDay } from "@/lib/format/date-heure";
import { groupBy, pushTo } from "@/lib/cache/memo";
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import {
  D,
  Money,
  addDays,
  compareOffers,
  comparisonBase,
  comparisonBaseForItem,
  normalizeStockPrice,
  normalizedOfferPrice,
  offerUnitPrice,
  potentialSaving,
  quantityInBase,
  supplierPriceStats,
  type Figure,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { packCountFromName } from "@/lib/purchasing/pack-count";
import { orgFamily } from "@/lib/services/purchasing/products";
import { purchasedQuantitiesUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock";
import { listEstablishments } from "@/lib/services/account/structure";
import { DomainError, isDuplicate } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";

export class SupplierOfferError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const dec = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide (ex. 12,50)`);

/** Nature d'un prix d'offre (lot 2 de l'audit Achats du 20/12/2026). */
export const PRICE_KINDS = ["tarif", "promotion", "negocie", "correction"] as const;
export type PriceKind = (typeof PRICE_KINDS)[number];
export const PRICE_KIND_LABELS: Record<PriceKind, string> = {
  tarif: "tarif",
  promotion: "promotion",
  negocie: "prix négocié",
  correction: "correction",
};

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

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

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
async function firstOfferPriceUnchecked(tx: Tx, ctx: AccessContext, offer: OfferRow) {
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
    .orderBy(asc(ordreNom(schema.purchaseItems.name)), asc(schema.suppliers.name));
  return rows.map((r) => {
    const base = comparisonBase(r.itemUnit);
    const n = normalizedOfferPrice(
      { priceHt: r.offer.priceHt, contentQuantity: r.offer.contentQuantity, contentUnit: r.offer.contentUnit },
      base,
    ).value;
    return { ...r, base, normalized: n && n.gt(0) ? n.toDecimalPlaces(6) : null };
  });
}

type OfferRow = typeof schema.supplierOffers.$inferSelect;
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
async function offersInForce(ctx: AccessContext, offers: OfferRow[], dbx: DB): Promise<OfferRow[]> {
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
    throw new SupplierOfferError(
      `Ce produit se compte maintenant en ${item.unit}, plus en ${data.contentUnit}. Rien n'est enregistré : rechargez la page.`,
      { code: "conflit" },
    );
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

/**
 * Comparatif d'un produit : prix normalisé de chaque offre active, meilleure offre, écart, dernier prix payé normalisé
 * (factures et réceptions des établissements accessibles, transferts exclus) et économie potentielle sur 12 mois (Figure estimée).
 * Les offres masquées et celles d'un fournisseur archivé restent listées mais ne comptent jamais comme meilleure offre (v0.366).
 */
export async function offerComparison(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!isUuid(itemId)) return null;
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) return null;
  return (await compareItems(ctx, [item], dbx))[0]!;
}

/** Comparatif de plusieurs produits en une fois (alertes de hausse, v0.397). Produits d'une autre organisation ignorés. */
export async function offerComparisons(ctx: AccessContext, itemIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const ids = itemIds.filter(isUuid);
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof compareItems>>[number]>();
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, ids)));
  return new Map((await compareItems(ctx, items, dbx)).map((c) => [c.item.id, c]));
}

/** Motif d'exclusion d'une offre du comparatif : on ne peut pas la commander. */
export type OfferExclusion = "masquée" | "fournisseur archivé";

async function compareItems(
  ctx: AccessContext,
  items: (typeof schema.purchaseItems.$inferSelect)[],
  dbx: DB,
  establishmentIds?: string[],
) {
  const ids = items.map((i) => i.id);
  const found = ids.length
    ? await dbx
        .select({
          offer: schema.supplierOffers,
          supplierName: schema.suppliers.name,
          supplierArchivedAt: schema.suppliers.archivedAt,
        })
        .from(schema.supplierOffers)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
        .where(
          and(
            eq(schema.supplierOffers.organizationId, ctx.organizationId),
            inArray(schema.supplierOffers.itemId, ids),
            isNull(schema.supplierOffers.archivedAt),
          ),
        )
        .orderBy(asc(schema.suppliers.name))
    : [];
  const current = new Map(
    (
      await offersInForce(
        ctx,
        found.map((x) => x.offer),
        dbx,
      )
    ).map((o) => [o.id, o]),
  );
  const offersByItem = groupBy(
    found.map((x) => ({ ...x, offer: current.get(x.offer.id)! })),
    (x) => x.offer.itemId,
  );
  // Établissements : ceux demandés (déjà contrôlés par l'appelant), sinon tous ceux accessibles.
  const ests = establishmentIds ?? (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const t = today();
  const [paid, qty, isDemo] = await Promise.all([
    // Dernier prix payé : factures et réceptions seulement (ni catalogue, ni transfert).
    lastPricesUnchecked(ctx, ests, t, ids, dbx, { excludeTransfers: true }),
    purchasedQuantitiesUnchecked(ctx, ests, addDays(t, -365), t, dbx),
    orgIsDemo(ctx, dbx),
  ]);
  return items.map((item) => {
    const base = comparisonBaseForItem(item);
    const all = (offersByItem.get(item.id) ?? []).map((o) => ({
      ...o,
      priceHt: o.offer.priceHt,
      contentQuantity: o.offer.contentQuantity,
      contentUnit: o.offer.contentUnit,
      excluded: (o.supplierArchivedAt
        ? "fournisseur archivé"
        : o.offer.hiddenAt
          ? "masquée"
          : null) as OfferExclusion | null,
    }));
    const cmp = compareOffers(
      all.filter((o) => !o.excluded),
      base,
    );
    const others = all
      .filter((o) => o.excluded)
      .map((o) => {
        const n = normalizedOfferPrice(o, base);
        return {
          offer: o,
          normalized: n.value,
          reason: n.reason,
          best: false,
          gapPct:
            cmp.best && n.value && !cmp.best.isZero()
              ? n.value.minus(cmp.best).div(cmp.best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
              : null,
        };
      });
    const p = paid.get(item.id);
    const lastPaid =
      p && p.source !== "catalogue" ? { ...p, normalized: normalizeStockPrice(p.price, item.unit, base) } : null;
    const q = qty.quantity.get(item.id) ?? new D(0);
    // Produit passé au litre ou au kilo dans l'année : « 30 fûts + 100 L » ne fait pas 130 L, l'économie reste inconnue (CMD-318).
    const unitChanged = !!item.unitConvertedAt && parisDate(item.unitConvertedAt) > addDays(t, -365);
    const qBase = unitChanged ? null : quantityInBase(q, item.unit, base);
    const saving = potentialSaving({
      lastPaidNormalized: lastPaid?.normalized ?? null,
      best: cmp.best,
      quantity12mInBase: qBase,
      unitChanged,
      baseLabel: base.label,
      firstPurchaseDate: qty.first.get(item.id) ?? null,
      today: t,
      isDemo,
    });
    return {
      item,
      base,
      rows: [...cmp.rows, ...others],
      best: cmp.best,
      lastPaid,
      quantity12m: q,
      quantity12mInBase: qBase,
      unitChanged,
      saving,
      offerCount: all.length,
    };
  });
}

/**
 * Produits vendus par au moins deux fournisseurs actifs (offres non masquées), avec leur comparatif (page Comparatif,
 * recommandations). Deux références d'un même fournisseur ne suffisent pas (v0.366).
 */
export async function offersOverview(ctx: AccessContext, dbx: DB = defaultDb, establishmentIds?: string[]) {
  assertPermission(ctx, "purchases.view");
  const O = schema.supplierOffers,
    S = schema.suppliers;
  const counts = await dbx
    .select({ itemId: O.itemId, n: sql<number>`count(distinct ${O.supplierId})::int` })
    .from(O)
    .innerJoin(S, eq(S.id, O.supplierId))
    .where(
      and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt), isNull(O.hiddenAt), isNull(S.archivedAt)),
    )
    .groupBy(O.itemId);
  const ids = counts.filter((c) => c.n >= 2).map((c) => c.itemId);
  if (!ids.length) return [];
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(schema.purchaseItems.id, ids),
        isNull(schema.purchaseItems.archivedAt),
      ),
    )
    .orderBy(asc(ordreNom(schema.purchaseItems.name)));
  return compareItems(ctx, items, dbx, establishmentIds);
}

/** Meilleur prix normalisé de chaque fournisseur pour un produit (sa référence la moins chère), offres commandables seulement. */
function pricesBySupplier(rows: Awaited<ReturnType<typeof compareItems>>[number]["rows"]) {
  const out = new Map<
    string,
    { supplierId: string; supplierName: string; normalized: D; gapPct: D | null; label: string | null }
  >();
  for (const r of rows) {
    if (r.offer.excluded || r.normalized === null) continue;
    const id = r.offer.offer.supplierId;
    const cur = out.get(id);
    if (!cur || r.normalized.lt(cur.normalized))
      out.set(id, {
        supplierId: id,
        supplierName: r.offer.supplierName,
        normalized: r.normalized,
        gapPct: r.gapPct,
        label: r.offer.offer.label,
      });
  }
  return [...out.values()].sort(
    (a, b) => a.normalized.comparedTo(b.normalized) || a.supplierName.localeCompare(b.supplierName, "fr"),
  );
}

/** Mercuriale de plus de STALE_DAYS jours sans nouveau prix : le comparatif peut être faux. */
export const MERCURIALE_STALE_DAYS = 30;

/**
 * Page Comparatif fournisseurs (v0.366) : chiffres clés, une ligne par fournisseur et une ligne par produit comparable.
 * Offres et fournisseurs sont ceux de l'organisation ; prix payés et quantités viennent des établissements demandés
 * (contrôlés par l'appelant). Les économies sont des estimations de gestion (Figure « estimated »), jamais un résultat comptable.
 */
export async function supplierComparison(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const t = today();
  const O = schema.supplierOffers,
    S = schema.suppliers;
  const [compared, suppliers, refs] = await Promise.all([
    offersOverview(ctx, dbx, establishmentIds),
    dbx
      .select()
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.archivedAt)))
      .orderBy(asc(S.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx
      .select({
        supplierId: O.supplierId,
        n: sql<number>`count(*)::int`,
        last: sql<
          string | null
        >`max(coalesce(${O.priceDate}, (${O.updatedAt} at time zone 'Europe/Paris')::date))::text`,
      })
      .from(O)
      .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, O.itemId))
      .where(
        and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt), isNull(schema.purchaseItems.archivedAt)),
      )
      .groupBy(O.supplierId),
  ]);
  const products = compared
    .map((c) => {
      const prices = pricesBySupplier(c.rows);
      const best = prices[0] ?? null;
      const second = prices.find((x) => best && x.supplierId !== best.supplierId) ?? null;
      const paidGapPct =
        c.lastPaid?.normalized && c.best && !c.best.isZero()
          ? c.lastPaid.normalized.minus(c.best).div(c.best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
          : null;
      return {
        item: c.item,
        base: c.base,
        prices,
        best,
        second,
        lastPaid: c.lastPaid,
        paidGapPct,
        quantity12mInBase: c.quantity12mInBase,
        saving: c.saving,
        offerCount: c.offerCount,
        incomparable: c.rows.filter((r) => !r.offer.excluded && r.normalized === null).length,
      };
    })
    .filter((p) => p.prices.length >= 2);
  const stats = supplierPriceStats(
    products.map((p) => ({
      prices: p.prices,
      lastPaidSupplierId: p.lastPaid?.supplierId ?? null,
      saving: p.saving.value,
    })),
  );
  const refBy = new Map(refs.map((r) => [r.supplierId, r]));
  const staleFrom = addDays(t, -MERCURIALE_STALE_DAYS);
  const supplierRows = suppliers
    .filter((s) => refBy.has(s.id))
    .map((s) => {
      const r = refBy.get(s.id)!;
      const st = stats.get(s.id) ?? null;
      return {
        supplier: s,
        references: r.n,
        lastPriceDate: r.last,
        stale: r.last !== null && r.last < staleFrom,
        compared: st?.compared ?? 0,
        cheapest: st?.cheapest ?? 0,
        avgGapPct: st?.avgGapPct ?? null,
        saving: st ? st.saving : Money.zero(),
        savingProducts: st?.savingProducts ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.saving.amount.comparedTo(a.saving.amount) ||
        b.compared - a.compared ||
        a.supplier.name.localeCompare(b.supplier.name, "fr"),
    );
  const withPaid = products.filter((p) => p.paidGapPct !== null);
  const atBest = withPaid.filter((p) => !p.paidGapPct!.gt(0)).length;
  const savings = products.filter((p) => p.saving.value !== null && new D(p.saving.value).gt(0));
  const total = Money.sum(savings.map((p) => Money.of(p.saving.value!)));
  const isDemo = await orgIsDemo(ctx, dbx);
  const totalSaving: Figure = {
    key: "purchases.potential_saving_total",
    label: "Économies possibles sur 12 mois",
    unit: "EUR",
    value: products.some((p) => p.saving.value !== null) ? total.toFixed() : null,
    status: products.some((p) => p.saving.value !== null) ? "estimated" : "missing",
    reliability: !savings.length
      ? products.some((p) => p.saving.value !== null)
        ? "medium"
        : "none"
      : savings.every((p) => p.saving.reliability === "high")
        ? "high"
        : "medium",
    formula:
      "Somme, produit par produit, de (dernier prix payé − meilleure offre) × quantité nette achetée sur 12 mois, quand le prix payé est plus cher",
    sources: ["Offres fournisseurs (mercuriales)", "Factures d'achat et réceptions — module ALTAIR Achats"],
    period: { from: addDays(t, -364), to: t },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings: ["À volume constant.", "Estimation de gestion, pas un résultat comptable."],
  };
  return {
    today: t,
    products,
    suppliers: supplierRows,
    kpis: {
      comparable: products.length,
      withPaid: withPaid.length,
      atBest,
      totalSaving,
      stale: supplierRows.filter((s) => s.stale).length,
    },
  };
}
