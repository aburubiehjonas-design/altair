/**
 * Import d'une mercuriale fournisseur : aperçu (rapprochement des produits, variations) puis application
 * des prix catalogue, historisée dans catalog_price_changes et auditée. Aucun envoi vers le fournisseur.
 */
import { pushTo } from "@/lib/cache/memo";
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { jsonSur } from "@/lib/db/json-sur";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, isPriceRise, offerUnitPrice, priceRiseStatus } from "@/lib/finance";
import { cleNom } from "@/lib/format/sans-accent";
import { variationPct, type PriceListRow } from "@/lib/imports/price-list";
import { writeAudit } from "@/lib/services/core/audit";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { parisToday } from "@/lib/services/purchasing/stock-commun";
import { listEstablishments } from "@/lib/services/account/structure";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { pickOffer } from "@/lib/services/purchasing/supplier-offers-lecture";
import { recordOfferPricesUnchecked } from "@/lib/services/purchasing/supplier-offers-prix";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { guessVat } from "@/lib/purchasing/import-vat";
import { productVatField } from "@/lib/purchasing/product-vat-field";
import { newProductPrice, packInItemUnit, priceInItemUnit } from "@/lib/purchasing/file-unit";
import { contentInName } from "@/lib/purchasing/written-content";
import { PURCHASE_UNITS, restoreArchivedItemUnchecked } from "@/lib/services/purchasing/purchases-commun";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { souffleur } from "@/lib/web/souffleur";

export class PriceImportError extends DomainError {}

export type PriceBasis = "unit" | "pack";
export type PreviewStatus =
  | "hausse_forte"
  | "hausse"
  | "baisse"
  | "identique"
  | "nouveau"
  | "non_reconnu"
  | "prix_illisible"
  | "sans_colis"
  | "unite_differente"
  | "doublon";
export interface PreviewLine {
  line: number;
  ref: string | null;
  name: string | null;
  rawPrice: string;
  item: { id: string; name: string; unit: string; packSize: string | null } | null;
  matchedBy: "ref" | "name" | null;
  /** Prix HT par unité de stock issu du fichier. */
  newPrice: string | null;
  /** Prix lu dans le fichier (par unité ou par colis selon la base), avant division par le colis. */
  filePrice: string | null;
  /** Prix au colis : contenu écrit dans le fichier, en unités de la fiche, quand il remplace celui de la fiche. */
  filePack?: string | null;
  /** Dernier prix connu (facture, réception ou catalogue ; transferts exclus). */
  oldPrice: string | null;
  variation: D | null;
  status: PreviewStatus;
  /** Unité lue dans la colonne « Unité » du fichier (texte brut). */
  fileUnit: string | null;
  /** Produit non reconnu : fiche proposée à la création (famille, catégorie, unité devinées). */
  proposal: { name: string; family: string | null; category: string; unit: string; priceHt: string } | null;
  /** TVA après l'import (null : à choisir) et d'où elle vient : écrite dans le fichier, déjà sur la fiche, ou d'après la famille. */
  vat?: { rate: string | null; from: "fichier" | "fiche" | "famille" | null; before: string | null };
}

/** Le taux du fichier l'emporte, puis celui de la fiche, puis celui de la famille (Jonas, 25/12/2026). */
function vatOf(
  fromFile: string | null | undefined,
  it: Pick<Item, "name" | "family" | "category" | "vatRate"> | null,
  sheet: { name: string; family: string | null; category: string },
  supplierFamily: string | null,
): NonNullable<PreviewLine["vat"]> {
  const before = it?.vatRate ?? null;
  if (fromFile) return { rate: fromFile, from: "fichier", before };
  if (before) return { rate: before, from: "fiche", before };
  const rate = guessVat({ ...(it ?? sheet), supplierFamily });
  return { rate, from: rate ? "famille" : null, before };
}

async function loadSupplier(ctx: AccessContext, id: string, dbx: DB) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PriceImportError("Fournisseur introuvable.", { code: "introuvable" });
  const [s] = await dbx
    .select()
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, id),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!s) throw new PriceImportError("Fournisseur introuvable.", { code: "introuvable" });
  return s;
}

/** Seuil de hausse de l'organisation (FIN-PURCH-004) : la mercuriale est une donnée de niveau organisation. */
export async function priceListThreshold(ctx: AccessContext, dbx: DB = defaultDb) {
  return (await purchaseControlForUnchecked(ctx, [], dbx)).org.riseThresholdPct;
}

type Item = typeof schema.purchaseItems.$inferSelect;
/** Le prix catalogue d'un produit suit son fournisseur habituel (ou le premier fournisseur connu s'il n'en a pas). */
const isMainSupplier = (it: Pick<Item, "defaultSupplierId">, supplierId: string) =>
  !it.defaultSupplierId || it.defaultSupplierId === supplierId;

/**
 * Prix de comparaison d'une mercuriale (audit 360°, C03-024) : fournisseur habituel, dernier prix connu du produit ; autre
 * fournisseur, SON prix (offre active ou dernier achat chez lui, le plus récent), jamais celui du fournisseur habituel : deux
 * fournisseurs différents ne font pas une « hausse ».
 */
async function comparisonPrices(
  ctx: AccessContext,
  supplierId: string,
  items: readonly Item[],
  dbx: DB,
): Promise<Map<string, string>> {
  const est = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const last = await lastPricesUnchecked(
    ctx,
    est,
    null,
    items.map((i) => i.id),
    dbx,
    { preferNewerCatalog: true, excludeTransfers: true },
  );
  const out = new Map<string, string>();
  const secondary = items.filter((i) => !isMainSupplier(i, supplierId));
  for (const it of items) if (isMainSupplier(it, supplierId) && last.has(it.id)) out.set(it.id, last.get(it.id)!.price);
  if (!secondary.length) return out;
  const offers = new Map<string, (typeof schema.supplierOffers.$inferSelect)[]>();
  for (const o of await dbx
    .select()
    .from(schema.supplierOffers)
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        eq(schema.supplierOffers.supplierId, supplierId),
        isNull(schema.supplierOffers.archivedAt),
      ),
    ))
    pushTo(offers, o.itemId, o);
  for (const it of secondary) {
    const o = pickOffer(offers.get(it.id) ?? [], it.supplierRef);
    const unit = o && offerUnitPrice(o, it.unit);
    const paid = last.get(it.id);
    const paidHere = paid && paid.source !== "catalogue" && paid.supplierId === supplierId ? paid : null;
    if (paidHere && (!unit || !o?.priceDate || paidHere.date > o.priceDate)) out.set(it.id, paidHere.price);
    else if (unit) out.set(it.id, unit.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed());
  }
  return out;
}

/** Référence aux signes que la lecture d'une photo confond (O et 0, I, L et 1) ramenés à un seul. */
const lookalikeRef = (ref: string) => ref.trim().toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");

/** Rapproche chaque ligne d'un produit (référence fournisseur, puis désignation) et calcule la variation (seuil de l'organisation). */
export async function previewPriceList(
  ctx: AccessContext,
  supplierId: string,
  rows: PriceListRow[],
  basis: PriceBasis,
  dbx: DB = defaultDb,
): Promise<PreviewLine[]> {
  assertPermission(ctx, "stock.manage");
  const supplier = await loadSupplier(ctx, supplierId, dbx);
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)));
  const byRef = new Map<string, typeof items>(),
    byName = new Map<string, typeof items>();
  for (const it of items) {
    if (it.supplierRef && (!it.defaultSupplierId || it.defaultSupplierId === supplierId)) {
      const k = it.supplierRef.trim().toLowerCase();
      pushTo(byRef, k, it);
    }
    const n = cleNom(it.name);
    pushTo(byName, n, it);
  }
  // Références de CE fournisseur sur ses offres (v0.238) : un produit acheté surtout ailleurs est reconnu par sa référence ici,
  // au lieu de tomber sur la désignation (et de créer une seconde fiche si le libellé a changé).
  const itemById = new Map(items.map((i) => [i.id, i]));
  const offerRefs = await dbx
    .select({ itemId: schema.supplierOffers.itemId, ref: schema.supplierOffers.supplierRef })
    .from(schema.supplierOffers)
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        eq(schema.supplierOffers.supplierId, supplierId),
        isNull(schema.supplierOffers.archivedAt),
      ),
    );
  for (const o of offerRefs) {
    const it = o.ref?.trim() ? itemById.get(o.itemId) : undefined;
    if (!it) continue;
    const k = o.ref!.trim().toLowerCase(),
      cur = byRef.get(k) ?? [];
    if (!cur.some((x) => x.id === it.id)) byRef.set(k, [...cur, it]);
  }
  // Photo ou PDF : « VL0450 » est souvent lu « VLO450 ». Reconnue si un seul produit s'écrit ainsi et qu'aucune autre ligne du
  // document ne porte sa référence exacte.
  const written = new Set(rows.flatMap((r) => (r.ref ? [r.ref.trim().toLowerCase()] : [])));
  const byLookalike = new Map<string, typeof items>();
  if (rows.some((r) => r.scanned))
    for (const [k, list] of byRef) if (!written.has(k)) for (const x of list) pushTo(byLookalike, lookalikeRef(k), x);
  const prices = await comparisonPrices(ctx, supplierId, items, dbx);
  const threshold = await priceListThreshold(ctx, dbx);
  const used = new Set<string>();
  // Même désignation et même unité qu'une ligne plus haut : annoncée « nouveau produit », elle remplaçait en silence le prix de
  // la première. La première ligne au prix lisible l'emporte. Sans prix lisible, la ligne ne prend la place de personne.
  const seen = new Set<string>();
  const alreadyRead = (r: PriceListRow) => {
    if (!r.name || r.price === null) return false;
    const key = `${cleNom(r.name)}|${guessProductSheet(r.name, r.unit).unit}`;
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };
  // Fiche créée avant que le calibre reste dans le nom lu (« Crevettes » pour « Crevettes 16/20 ») : retrouvée si une seule ligne
  // du document peut la désigner, jamais entre deux calibres (C03-363).
  const shortNames = new Map<string, number>();
  if (rows.some((r) => r.shortName))
    for (const r of rows) {
      const k = cleNom(r.shortName ?? r.name ?? "");
      shortNames.set(k, (shortNames.get(k) ?? 0) + 1);
    }
  return rows.map((r) => {
    const repeated = alreadyRead(r);
    const refHit = r.ref
      ? (byRef.get(r.ref.trim().toLowerCase()) ?? (r.scanned ? byLookalike.get(lookalikeRef(r.ref)) : undefined))
      : undefined;
    // Produit créé avant que l'unité soit séparée du nom lu (« Bavette d'aloyau kg ») : retrouvé aussi, jamais créé deux fois.
    const nameHit = r.name
      ? (byName.get(cleNom(r.name)) ??
        (r.scanned && r.unit
          ? (byName.get(cleNom(`${r.name} ${r.unit}`)) ??
            byName.get(cleNom(`${r.name} ${r.unit.replace(/^[\d.,\s]+/, "")}`)))
          : undefined) ??
        (r.shortName && shortNames.get(cleNom(r.shortName)) === 1 ? byName.get(cleNom(r.shortName)) : undefined))
      : undefined;
    // Un rapprochement ambigu (plusieurs produits) ou déjà pris par une autre ligne n'est pas retenu.
    const pick = (l: typeof items | undefined) => (l && l.length === 1 && !used.has(l[0]!.id) ? l[0]! : null);
    const byR = pick(refHit),
      it = byR ?? pick(nameHit);
    const matchedBy = byR ? "ref" : it ? "name" : null;
    if (it) used.add(it.id);
    const base = {
      line: r.line,
      ref: r.ref,
      name: r.name,
      rawPrice: r.rawPrice,
      filePrice: r.price,
      matchedBy,
      item: it ? { id: it.id, name: it.name, unit: it.unit, packSize: it.packSize } : null,
      fileUnit: r.unit ?? null,
      proposal: null,
      vat: vatOf(r.vat, it, { name: r.name ?? "", family: null, category: "food" }, supplier.family),
    } as const;
    const oldPrice = it ? (prices.get(it.id) ?? null) : null;
    if (r.price === null) return { ...base, newPrice: null, oldPrice, variation: null, status: "prix_illisible" };
    // Reconnue par sa propre référence, une ligne au même nom reste un autre produit.
    if (!it && repeated) return { ...base, newPrice: null, oldPrice: null, variation: null, status: "doublon" };
    if (!it) {
      const label = (r.name ?? "").trim();
      const g = guessProductSheet(label, r.unit);
      const read =
        basis === "pack"
          ? { unit: "colis", price: r.price }
          : newProductPrice(r.price, r.unit ?? contentInName(label, g.unit), g.unit);
      const proposal =
        label.length >= 2 && label.length <= 120
          ? {
              name: label,
              family: g.family,
              category: g.category,
              unit: read.unit,
              priceHt: new D(read.price).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(),
            }
          : null;
      return { ...base, newPrice: r.price, oldPrice: null, variation: null, status: "non_reconnu", proposal };
    }
    // Au colis, le contenu écrit dans le fichier, sinon celui de la fiche, donne le prix à l'unité ; à l'unité, celle écrite dans
    // le fichier est comparée à la fiche.
    const pack = basis === "pack" ? packInItemUnit(r.price, r.unit, it, oldPrice) : null;
    if (basis === "pack" && !pack) return { ...base, newPrice: null, oldPrice, variation: null, status: "sans_colis" };
    const read = pack
      ? { price: new D(r.price).div(pack.size), doubt: pack.doubt }
      : priceInItemUnit(r.price, r.unit ?? contentInName(r.name, it.unit), it, oldPrice);
    const newPrice = new D(read.price).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed();
    const variation = variationPct(oldPrice, newPrice);
    return {
      ...base,
      filePack: pack && !(it.packSize && new D(it.packSize).eq(pack.size)) ? pack.size : null,
      newPrice,
      oldPrice,
      variation,
      status: read.doubt ? "unite_differente" : priceRiseStatus(oldPrice, newPrice, variation, threshold),
    };
  });
}

const applySchema = z.object({
  fileName: z.string().trim().max(200),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date d'application incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date d'application incomplète : choisissez le jour, le mois et l'année."),
  /** Base des prix du fichier : par unité de stock (défaut) ou par colis (l'offre garde le prix du colis et son contenu). */
  basis: z.enum(["unit", "pack"]).default("unit"),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        priceHt: z
          .string()
          .regex(/^\d{1,13}(\.\d{1,6})?$/, "Prix illisible (ex. 14,50).")
          .refine((v) => !/^0+(\.0+)?$/.test(v), "Un prix à 0 € n'est pas un prix : décochez cette ligne."),
        /** Unité et colis de la fiche quand ce prix a été lu : un prix au fût ne devient jamais un prix au litre (tour 68). */
        unit: z.string().nullable().optional(),
        packSize: z
          .string()
          .regex(/^\d{1,13}(\.\d{1,6})?$/)
          .nullable()
          .optional(),
        ref: z.string().trim().max(80).nullable().optional(),
        /** Prix du colis lu dans le fichier (base colis). */
        offerPriceHt: z
          .string()
          .regex(/^\d{1,13}(\.\d{1,6})?$/, "Prix illisible (ex. 14,50).")
          .nullable()
          .optional(),
        /** Conditionnement de ce fournisseur (contenu en unité de stock et nom), s'il diffère de la fiche produit (v0.225). */
        offerPackSize: z
          .string()
          .regex(/^\d{1,9}(\.\d{1,4})?$/)
          .nullable()
          .optional(),
        offerPackLabel: z.string().trim().max(40).nullable().optional(),
        /** TVA du fichier ou choisie à l'aperçu ; null = à choisir ; absente = la fiche garde la sienne, ou celle de sa famille. */
        vatRate: productVatField,
      }),
    )
    .min(1, "Aucune ligne cochée.")
    .max(5000),
});
export type ApplyPriceListInput = z.input<typeof applySchema>;
type PriceLine = z.output<typeof applySchema>["lines"][number];

/** Fiche convertie (fût en litres, colis de 6 devenu 12) depuis la lecture du prix : refusé, ce prix ne dit plus la même chose. */
function assertSameMeasure(
  it: Item,
  l: { unit?: string | null; packSize?: string | null; offerPackSize?: string | null },
  basis: PriceBasis,
) {
  if (l.unit && l.unit !== it.unit)
    throw new PriceImportError(
      `« ${it.name} » se compte maintenant en ${it.unit}, plus en ${l.unit} : le prix lu n'est plus juste. Aucun prix n'est enregistré. Décochez ce produit, puis mettez son prix à jour sur sa fiche.`,
      { code: "conflit" },
    );
  const read = l.packSize ? new D(l.packSize) : null;
  if (basis === "pack" && read && !l.offerPackSize && !(it.packSize && read.eq(it.packSize)))
    throw new PriceImportError(
      `Le colis de « ${it.name} » vient de changer : le prix lu n'est plus juste. Aucun prix n'est enregistré. Relisez le fichier.`,
      { code: "conflit" },
    );
}

/** Lots de 500 lignes : une requête PostgreSQL ne porte pas plus de 65 535 valeurs. */
function* parLots<T>(rows: readonly T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += 500) yield rows.slice(i, i + 500);
}

/** Prix, contenu et colis de l'offre du fournisseur pour une ligne de mercuriale ; `before` = son offre déjà enregistrée. */
function offerOfLine(
  l: PriceLine,
  it: typeof schema.purchaseItems.$inferSelect,
  before: typeof schema.supplierOffers.$inferSelect | undefined,
  data: { basis: "unit" | "pack"; effectiveDate: string },
) {
  // Offre du fournisseur : prix du colis et contenu si la mercuriale est au colis, sinon 1 × unité du produit.
  // Conditionnement propre au fournisseur (import d'un catalogue, v0.225) : il prime sur celui de la fiche produit.
  const packSize = l.offerPackSize && new D(l.offerPackSize).gt(0) ? l.offerPackSize : it.packSize;
  const pack = data.basis === "pack" && packSize && l.offerPriceHt;
  const offer = {
    priceHt: pack ? new D(l.offerPriceHt!).toFixed(6) : new D(l.priceHt).toFixed(6),
    contentQuantity: pack ? new D(packSize!).toFixed(4) : "1.0000",
    contentUnit: it.unit,
    priceDate: data.effectiveDate,
    packLabel: pack ? (l.offerPackLabel?.trim() || it.packLabel || "Colis").slice(0, 40) : null,
  };
  // Prix à l'unité, offre au carton de 6 : le carton est gardé, à son nouveau prix (C03-275). Remplacé par « 1 unité », la
  // commande suivante perdait le colis de ce fournisseur.
  if (before && data.basis === "unit" && before.contentUnit === it.unit && !new D(before.contentQuantity).eq(1)) {
    const content = new D(before.contentQuantity);
    offer.priceHt = content
      .times(l.priceHt)
      .toDecimalPlaces(content.gt(1) ? 4 : 6, D.ROUND_HALF_UP)
      .toFixed(6);
    offer.contentQuantity = before.contentQuantity;
  }
  // Le colis de ce fournisseur suit sa mercuriale (CMD-319) : carton de 6 devenu carton de 12, le panier comptait encore 6.
  // Prix à l'unité : son nom reste (« Caisse de 20 »), effacé, la commande perdait le colis.
  if (before && !pack && (before.orderPackSize || (data.basis === "unit" && before.contentUnit === it.unit)))
    offer.packLabel = before.packLabel;
  if (pack && before?.packLabel && !l.offerPackLabel && new D(before.contentQuantity).eq(offer.contentQuantity))
    offer.packLabel = before.packLabel;
  const orderPackSize = pack && before?.orderPackSize ? offer.contentQuantity : (before?.orderPackSize ?? null);
  return { offer, orderPackSize };
}

/** Mercuriale à venir, alors que le prix du jour du produit n'est encore dans aucun historique. */
function todayPriceUnnoted(
  it: typeof schema.purchaseItems.$inferSelect,
  effectiveDate: string,
  now: string,
  priced: ReadonlySet<string>,
) {
  return effectiveDate > now && (it.catalogPriceDate ?? "") <= now && !priced.has(it.id);
}

/** Fiche du produit après la mercuriale de son fournisseur habituel. */
function sheetOfLine(
  l: PriceLine,
  it: typeof schema.purchaseItems.$inferSelect,
  supplierId: string,
  effectiveDate: string,
) {
  // Mercuriale plus ancienne que le prix en cours : gardée dans l'historique, elle ne le remplace pas.
  const current = !it.catalogPriceHt || !it.catalogPriceDate || it.catalogPriceDate <= effectiveDate;
  return {
    id: it.id,
    price: current ? l.priceHt : it.catalogPriceHt,
    day: current ? effectiveDate : it.catalogPriceDate,
    supplier: it.defaultSupplierId ?? supplierId,
    // Fiche sans fournisseur : la référence du fichier l'emporte, l'ancienne venait peut-être d'un autre (CMD-342).
    ref: it.defaultSupplierId ? (it.supplierRef ?? (l.ref || null)) : l.ref || it.supplierRef,
  };
}

/**
 * Applique les prix cochés comme prix catalogue du produit si ce fournisseur est son fournisseur habituel (chez un autre
 * fournisseur, seule son offre change, comme à la saisie manuelle d'une offre ; C03-024), rattache le fournisseur et sa référence s'ils manquent, et crée ou
 * met à jour l'offre du fournisseur (produit, fournisseur, référence) : base unité = 1 × unité du produit, base colis = prix du colis
 * et contenu du colis (FIN-PURCH-006).
 */
export async function applyPriceList(
  ctx: AccessContext,
  supplierId: string,
  input: ApplyPriceListInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const supplier = await loadSupplier(ctx, supplierId, dbx);
  const data = applySchema.parse(input);
  if (new Set(data.lines.map((l) => l.itemId)).size !== data.lines.length)
    throw new PriceImportError("Un produit apparaît deux fois.");
  const ids = data.lines.map((l) => l.itemId);
  const now = parisToday();
  const threshold = await priceListThreshold(ctx, dbx);
  let up = 0,
    strong = 0,
    outdated = 0;
  let offers: { itemId: string; offerId: string; created: boolean }[] = [];
  const vat: { itemId: string; before: string | null; after: string | null }[] = [];
  const fileRefs = new Set(data.lines.map((l) => (l.ref ?? "").trim().toLowerCase()).filter(Boolean));
  await dbx.transaction(async (tx) => {
    // Fiches tenues dans le même ordre pour tous : deux mercuriales appliquées en même temps ne se bloquent pas l'une l'autre.
    const held = await tx
      .select()
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, ids)))
      .orderBy(schema.purchaseItems.id)
      .for("no key update");
    const items = new Map(held.map((i) => [i.id, i]));
    if (items.size !== ids.length) throw new PriceImportError("Produit introuvable.", { code: "introuvable" });
    for (const l of data.lines) assertSameMeasure(items.get(l.itemId)!, l, data.basis);
    const prices = await comparisonPrices(ctx, supplier.id, held, tx as unknown as DB);
    // Tout est lu en une fois, calculé ligne à ligne, puis écrit par lots : 4 000 produits demandaient 16 000 requêtes et tenaient
    // les fiches 17 secondes (C12-121). Un produit n'apparaît qu'une fois : les lignes ne dépendent pas les unes des autres.
    const O = schema.supplierOffers,
      C = schema.catalogPriceChanges;
    const offersOf = new Map<string, (typeof O.$inferSelect)[]>();
    for (const o of await tx
      .select()
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.supplierId, supplier.id),
          isNull(O.archivedAt),
          inArray(O.itemId, ids),
        ),
      )
      .orderBy(O.id)
      .for("no key update")) {
      const list = offersOf.get(o.itemId);
      if (list) list.push(o);
      else offersOf.set(o.itemId, [o]);
    }
    // Mercuriale à venir : produits dont le prix du jour est déjà dans l'historique.
    const priced = new Set(
      data.effectiveDate > now
        ? (
            await tx
              .selectDistinct({ itemId: C.itemId })
              .from(C)
              .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.itemId, ids), lte(C.effectiveDate, now)))
          ).map((c) => c.itemId)
        : [],
    );
    type Offer = typeof O.$inferSelect;
    const created: (typeof O.$inferInsert)[] = [],
      updated: Offer[] = [],
      history: { offer: Offer; before?: Offer }[] = [],
      sheets: { id: string; price: string | null; day: string | null; supplier: string; ref: string | null }[] = [],
      changes: (typeof C.$inferInsert)[] = [];
    const kept = new Map<string, string>();
    const souffle = souffleur();
    for (const l of data.lines) {
      await souffle();
      const it = items.get(l.itemId)!;
      const rate = l.vatRate === undefined ? vatOf(null, it, it, supplier.family).rate : l.vatRate;
      if (rate !== it.vatRate) vat.push({ itemId: it.id, before: it.vatRate, after: rate });
      const oldPrice = prices.get(it.id) ?? null;
      const v = variationPct(oldPrice, l.priceHt);
      if (isPriceRise(v, threshold)) strong++;
      if (v?.gt(0)) up++;
      const ref = l.ref?.trim() || null;
      const mine = offersOf.get(it.id) ?? [];
      // Même référence ; sinon (référence changée par le fournisseur, v0.238) son prix unique pour ce produit est repris, pas doublé.
      const before =
        mine.find((o) => (o.supplierRef ?? "").trim().toLowerCase() === (ref ?? "").toLowerCase()) ??
        (mine.length === 1 && !fileRefs.has((mine[0]!.supplierRef ?? "").trim().toLowerCase()) ? mine[0] : undefined);
      const { offer, orderPackSize } = offerOfLine(l, it, before, data);
      if (before) {
        // Mercuriale plus ancienne que le prix de l'offre : notée dans son historique, elle ne le remplace pas (C03-025).
        const older = !!before.priceDate && before.priceDate > data.effectiveDate;
        if (older) outdated++;
        updated.push({
          ...before,
          ...(older ? {} : { ...offer, orderPackSize }),
          supplierRef:
            ref && (before.supplierRef ?? "").trim().toLowerCase() !== ref.toLowerCase() ? ref : before.supplierRef,
        });
        history.push({ offer: { ...before, ...offer }, before });
        kept.set(it.id, before.id);
      } else
        created.push({
          ...offer,
          organizationId: ctx.organizationId,
          itemId: it.id,
          supplierId: supplier.id,
          supplierRef: ref,
          source: "import",
          createdBy: ctx.userId,
        });
      // Autre fournisseur que l'habituel : son offre suffit. Son prix ne devient ni le prix du produit, ni le coût des fiches.
      if (!isMainSupplier(it, supplier.id)) continue;
      // Mercuriale à venir : le prix de la fiche, s'il n'est dans aucun historique, y est noté pour rester le prix du jour.
      if (it.catalogPriceHt && todayPriceUnnoted(it, data.effectiveDate, now, priced))
        changes.push({
          organizationId: ctx.organizationId,
          itemId: it.id,
          supplierId: it.defaultSupplierId,
          oldPriceHt: null,
          newPriceHt: it.catalogPriceHt,
          effectiveDate: it.catalogPriceDate ?? now,
          source: "manual",
          createdBy: ctx.userId,
        });
      sheets.push(sheetOfLine(l, it, supplier.id, data.effectiveDate));
      changes.push({
        organizationId: ctx.organizationId,
        itemId: it.id,
        supplierId: supplier.id,
        oldPriceHt: oldPrice,
        newPriceHt: l.priceHt,
        effectiveDate: data.effectiveDate,
        source: "import",
        fileName: data.fileName || null,
        createdBy: ctx.userId,
      });
    }
    for (const part of parLots(updated))
      await tx.execute(sql`
        update ${O} set price_ht = x.price_ht, content_quantity = x.content_quantity, content_unit = x.content_unit,
          price_date = x.price_date, pack_label = x.pack_label, order_pack_size = x.order_pack_size,
          supplier_ref = x.supplier_ref,
          source = 'import', updated_by = ${ctx.userId}::uuid, updated_at = now()
        from jsonb_to_recordset(${jsonSur(
          part.map((o) => ({
            id: o.id,
            price_ht: o.priceHt,
            content_quantity: o.contentQuantity,
            content_unit: o.contentUnit,
            price_date: o.priceDate,
            pack_label: o.packLabel,
            order_pack_size: o.orderPackSize,
            supplier_ref: o.supplierRef,
          })),
        )}::jsonb) as x(id uuid, price_ht numeric, content_quantity numeric, content_unit text, price_date date,
          pack_label text, order_pack_size numeric, supplier_ref text)
        where ${O}.id = x.id and ${O}.organization_id = ${ctx.organizationId}::uuid`);
    for (const part of parLots(created))
      for (const o of await tx.insert(O).values(part).returning()) {
        history.push({ offer: o });
        kept.set(o.itemId, o.id);
      }
    await recordOfferPricesUnchecked(tx, ctx, history, "import");
    for (const part of parLots(sheets))
      await tx.execute(sql`
        update ${schema.purchaseItems} set catalog_price_ht = x.price, catalog_price_date = x.day,
          default_supplier_id = x.supplier, supplier_ref = x.ref, updated_at = now()
        from jsonb_to_recordset(${jsonSur(part)}::jsonb) as x(id uuid, price numeric, day date, supplier uuid, ref text)
        where ${schema.purchaseItems}.id = x.id
          and ${schema.purchaseItems}.organization_id = ${ctx.organizationId}::uuid`);
    for (const part of parLots(changes)) await tx.insert(C).values(part);
    for (const part of parLots(vat))
      await tx.execute(sql`
        update ${schema.purchaseItems} set vat_rate = x.rate, updated_at = now()
        from jsonb_to_recordset(${jsonSur(part.map((v) => ({ id: v.itemId, rate: v.after })))}::jsonb) as x(id uuid, rate numeric)
        where ${schema.purchaseItems}.id = x.id
          and ${schema.purchaseItems}.organization_id = ${ctx.organizationId}::uuid`);
    const known = new Set(updated.map((o) => o.id));
    offers = data.lines.map((l) => {
      const offerId = kept.get(l.itemId)!;
      return { itemId: l.itemId, offerId, created: !known.has(offerId) };
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.apply",
      entityType: "supplier",
      entityId: supplier.id,
      after: {
        fileName: data.fileName,
        effectiveDate: data.effectiveDate,
        lines: data.lines.length,
        increases: up,
        strongIncreases: strong,
        thresholdPct: threshold,
        basis: data.basis,
        offers,
        ...(vat.length ? { vat } : {}),
      },
    });
  });
  return {
    applied: data.lines.length,
    increases: up,
    strongIncreases: strong,
    /** Lignes plus anciennes que le prix en cours : gardées dans l'historique seulement. */
    outdated,
    offerIds: offers.map((o) => o.offerId),
    /** Produits dont la TVA vient d'être mise ou changée. */
    vatSet: vat.length,
  };
}

/** Changements de prix récents (alertes et historique). */
export async function recentPriceChanges(
  ctx: AccessContext,
  opts: { since: string; supplierId?: string; limit?: number },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  const rows = await dbx
    .select({
      c: schema.catalogPriceChanges,
      item: { id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit },
      supplier: schema.suppliers.name,
    })
    .from(schema.catalogPriceChanges)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.catalogPriceChanges.itemId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.catalogPriceChanges.supplierId))
    .where(
      and(
        eq(schema.catalogPriceChanges.organizationId, ctx.organizationId),
        gte(schema.catalogPriceChanges.effectiveDate, opts.since),
        opts.supplierId ? eq(schema.catalogPriceChanges.supplierId, opts.supplierId) : undefined,
      ),
    )
    .orderBy(desc(schema.catalogPriceChanges.effectiveDate), desc(schema.catalogPriceChanges.createdAt))
    .limit(opts.limit ?? 200);
  const main = rows.map((r) => ({
    c: {
      id: r.c.id,
      oldPriceHt: r.c.oldPriceHt,
      newPriceHt: r.c.newPriceHt,
      effectiveDate: r.c.effectiveDate,
      source: r.c.source,
      fileName: r.c.fileName,
      createdAt: r.c.createdAt,
    },
    item: r.item,
    supplier: r.supplier,
  }));
  const all = opts.supplierId ? [...main, ...(await secondaryPriceChanges(ctx, opts.supplierId, main, dbx))] : main;
  return all
    .filter((r) => r.c.effectiveDate >= opts.since)
    .sort(
      (a, b) => b.c.effectiveDate.localeCompare(a.c.effectiveDate) || b.c.createdAt.getTime() - a.c.createdAt.getTime(),
    )
    .slice(0, opts.limit ?? 200)
    .map((r) => ({ ...r, variation: variationPct(r.c.oldPriceHt, r.c.newPriceHt) }));
}

/**
 * Changements de prix d'un fournisseur sur les produits dont il n'est pas le fournisseur habituel, lus dans l'historique de ses
 * offres (ramenés à l'unité de stock). Un changement déjà présent dans l'historique du produit n'est pas répété.
 */
async function secondaryPriceChanges(
  ctx: AccessContext,
  supplierId: string,
  known: readonly { c: { newPriceHt: string; effectiveDate: string }; item: { id: string } }[],
  dbx: DB,
) {
  const H = schema.supplierOfferPrices,
    O = schema.supplierOffers,
    I = schema.purchaseItems;
  const rows = await dbx
    .select({ h: H, item: { id: I.id, name: I.name, unit: I.unit }, supplier: schema.suppliers.name })
    .from(H)
    .innerJoin(O, eq(O.id, H.offerId))
    .innerJoin(I, eq(I.id, O.itemId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .where(
      and(
        eq(H.organizationId, ctx.organizationId),
        eq(O.supplierId, supplierId),
        sql`${I.defaultSupplierId} IS DISTINCT FROM ${supplierId}::uuid`,
      ),
    )
    .orderBy(H.offerId, H.effectiveDate, H.createdAt);
  const seen = new Set(known.map((k) => `${k.item.id}|${k.c.effectiveDate}|${new D(k.c.newPriceHt).toFixed(6)}`));
  const before = new Map<string, string>();
  return rows.flatMap(({ h, item, supplier }) => {
    const unit = offerUnitPrice(h, item.unit)?.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6);
    if (!unit) return [];
    const oldPriceHt = before.get(h.offerId) ?? null;
    before.set(h.offerId, unit);
    if (seen.has(`${item.id}|${h.effectiveDate}|${unit}`)) return [];
    return [
      {
        c: {
          id: h.id,
          oldPriceHt,
          newPriceHt: unit,
          effectiveDate: h.effectiveDate,
          source: h.source,
          fileName: null as string | null,
          createdAt: h.createdAt,
        },
        item,
        supplier: supplier as string | null,
      },
    ];
  });
}

const createSchema = z
  .array(
    z.object({
      name: z.string().trim().min(2).max(120),
      unit: z.enum(PURCHASE_UNITS),
      ref: z.string().trim().max(60).nullable().optional(),
      priceHt: z.string().regex(/^\d{1,13}(\.\d{1,6})?$/, "Prix illisible (ex. 14,50)."),
      /** Conditionnement facturé (import d'un catalogue, v0.216) : contenu en unité de stock et nom (« Bocal »). */
      packSize: z
        .string()
        .regex(/^\d{1,9}(\.\d{1,4})?$/)
        .nullable()
        .optional(),
      packLabel: z.string().trim().max(40).nullable().optional(),
      /** Famille et catégorie connues (sinon devinées d'après le nom). */
      category: z.enum(["food", "beverage", "cleaning_maintenance", "other"]).nullable().optional(),
      family: z.string().trim().max(60).nullable().optional(),
      /** TVA du fichier ou choisie à l'aperçu ; null = à choisir ; absente = d'après la famille. */
      vatRate: productVatField,
    }),
  )
  .max(5000);

/**
 * Produits d'une mercuriale absents d'ALTAIR (v0.206, demande du porteur : « tout se place automatiquement ») : chaque ligne
 * cochée à l'aperçu devient une fiche produit (famille, catégorie devinées d'après le nom ; fournisseur habituel = ce fournisseur ;
 * référence du fichier). Un produit déjà présent avec le même nom et la même unité est repris, jamais dupliqué ;
 * archivé, il est réactivé (C12-024).
 * Renvoie les lignes de prix à appliquer ensuite avec `applyPriceList`.
 */
export async function createItemsFromPriceList(
  ctx: AccessContext,
  supplierId: string,
  input: unknown,
  dbx: DB = defaultDb,
  touched: Set<string> = new Set(),
) {
  assertPermission(ctx, "stock.manage");
  const supplier = await loadSupplier(ctx, supplierId, dbx);
  const rows = createSchema.parse(input);
  const out: { itemId: string; priceHt: string; ref: string | null; vatRate?: string | null }[] = [];
  let created = 0,
    restored = 0,
    repaired = 0;
  await dbx.transaction(async (tx) => {
    for (const r of rows) {
      const g = guessProductSheet(r.name);
      const family = r.family || g.family;
      const I = schema.purchaseItems;
      const same = await tx
        .select({ id: I.id, unit: I.unit })
        .from(I)
        .where(
          and(
            eq(I.organizationId, ctx.organizationId),
            isNull(I.archivedAt),
            sql`lower(${I.name}) = ${r.name.toLowerCase()}`,
          ),
        );
      let id = same.find((x) => x.unit === r.unit)?.id;
      if (!id) {
        id = (await restoreArchivedItemUnchecked(tx, ctx, r.name, r.unit)) ?? undefined;
        if (id) restored++;
      }
      // Même produit déjà importé avec une mauvaise unité (« pièce » au lieu de kg, v0.225) : corrigé s'il n'a encore aucun historique.
      // Jamais un produit déjà repris dans ce même import (un autre fournisseur le vend dans une autre unité : deux fiches).
      if (!id && same.length === 1 && !touched.has(same[0]!.id) && !(await itemHasHistory(tx, same[0]!.id))) {
        const pack =
          r.packSize && Number(r.packSize) > 0
            ? { packSize: r.packSize, packLabel: r.packLabel || "Colis" }
            : { packSize: null, packLabel: null };
        const [before] = await tx.select().from(I).where(eq(I.id, same[0]!.id));
        await tx
          .update(I)
          .set({ unit: r.unit, ...pack, ...(r.family ? { family: r.family } : {}), updatedAt: new Date() })
          .where(eq(I.id, same[0]!.id));
        // Ses offres gardaient l'ancienne unité : elles sont retirées, l'import en écrit de nouvelles.
        await tx
          .update(schema.supplierOffers)
          .set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() })
          .where(
            and(
              eq(schema.supplierOffers.itemId, same[0]!.id),
              isNull(schema.supplierOffers.archivedAt),
              sql`${schema.supplierOffers.contentUnit} <> ${r.unit}`,
            ),
          );
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "product.update",
          entityType: "purchase_item",
          entityId: same[0]!.id,
          before: { unit: before!.unit, packSize: before!.packSize, packLabel: before!.packLabel },
          after: { unit: r.unit, ...pack, source: "import_unite_corrigee" },
        });
        id = same[0]!.id;
        repaired++;
      }
      if (!id) {
        const [row] = await tx
          .insert(schema.purchaseItems)
          .values({
            organizationId: ctx.organizationId,
            name: r.name,
            unit: r.unit,
            category: g.family ? g.category : (r.category ?? g.category),
            family,
            vatRate:
              r.vatRate === undefined
                ? guessVat({ name: r.name, family, category: r.category, supplierFamily: supplier.family })
                : r.vatRate,
            defaultSupplierId: supplier.id,
            supplierRef: r.ref?.trim() || null,
            ...(r.packSize && Number(r.packSize) > 0
              ? { packSize: r.packSize, packLabel: r.packLabel || "Colis" }
              : {}),
          })
          .returning();
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "product.create",
          entityType: "purchase_item",
          entityId: row!.id,
          after: { ...row, source: "mercuriale" },
        });
        id = row!.id;
        created++;
      }
      touched.add(id);
      if (!out.some((o) => o.itemId === id))
        out.push({
          itemId: id,
          priceHt: r.priceHt,
          ref: r.ref?.trim() || null,
          ...(r.vatRate === undefined ? {} : { vatRate: r.vatRate }),
        });
    }
  });
  return { created, restored, repaired, lines: out };
}

/** Le produit a-t-il déjà servi (facture, commande, inventaire, fiche technique, perte, avoir, transfert, demande de prix) ? */
export async function itemHasHistory(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  itemId: string,
): Promise<boolean> {
  const r = await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM purchase_invoice_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM inventory_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM recipe_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_losses WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM credit_request_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_transfer_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM price_request_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM order_template_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM item_stock_settings WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_expiry_lots WHERE item_id = ${itemId}) AS used`);
  return Boolean((r.rows[0] as { used?: boolean } | undefined)?.used);
}

/**
 * Mercuriale importée à l'écran : produits cochés « à créer » puis prix, tout ou rien (audit 360°, C03-331). Un prix refusé
 * (fiche convertie entre-temps, date invalide) laissait sinon des produits créés sans prix alors que l'écran annonçait que rien n'était
 * enregistré.
 */
export async function importPriceList(
  ctx: AccessContext,
  supplierId: string,
  input: ApplyPriceListInput & { create: readonly unknown[] },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const { create, ...prices } = input;
  return dbx.transaction(async (raw) => {
    const tx = raw as unknown as DB;
    const made = create.length
      ? await createItemsFromPriceList(ctx, supplierId, create, tx)
      : { created: 0, restored: 0, lines: [] };
    const known = new Set(prices.lines.map((l) => l.itemId));
    const lines = [...prices.lines, ...made.lines.filter((l) => !known.has(l.itemId))];
    const applied = await applyPriceList(ctx, supplierId, { ...prices, lines }, tx);
    return { ...applied, created: made.created, restored: made.restored };
  });
}
