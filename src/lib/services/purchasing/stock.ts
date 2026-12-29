/**
 * ALTAIR Stocks : inventaires physiques datés, valorisés au dernier prix d'achat connu à la date d'inventaire,
 * et consommation réelle entre deux inventaires validés. ALTAIR Menus : fiches techniques et coût matière.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { ordreNom } from "@/lib/db/contient";
import { unitWhenSaved } from "@/lib/services/purchasing/purchases-commun";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { createHash } from "node:crypto";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { anyUuid } from "@/lib/db/uuid-list";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, addDays, consumption, inventoryLineValue, toDecimal, valueStock } from "@/lib/finance";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import {
  lastTransferPricesUnchecked,
  transferValuesByCategoryUnchecked,
} from "@/lib/services/purchasing/stock-transfer-moves";
import { allFor } from "@/lib/db/concurrency";
import { writeAudit } from "@/lib/services/core/audit";
import { closeConsumedLotsUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { deliveredOrderOf, neverDelivered, stockEntryDate } from "@/lib/services/purchasing/stock-entry-date";
import { DomainError, isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class StockError extends DomainError {}
export const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
export const frDate = (iso: string) => iso.split("-").reverse().join("/");
/** Fenêtre de la 1re lecture des derniers prix reçus (PERF-01) : au-delà, seuls les articles sans prix récent sont relus. */
const RECENT_PRICE_DAYS = 120;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const qtyStr = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Quantité invalide (ex. 2,5)");

export type PriceSource = "facture" | "reception" | "catalogue" | "transfert" | "pennylane";
type DerniersAchats = Awaited<ReturnType<typeof derniersAchatsUncached>>;
/** Derniers prix facturés et reçus, relus seulement quand un achat a changé (vitesse, tour 29). */
const KEPT_LAST = new LectureGardee<DerniersAchats>((v) => v.rows.length + v.rec.length);

async function derniersAchats(
  ctx: AccessContext,
  establishmentIds: string[],
  jour: string,
  borne: boolean,
  itemIds: string[] | undefined,
  dbx: DB,
): Promise<DerniersAchats> {
  const org = ctx.organizationId,
    read = () => derniersAchatsUncached(ctx, establishmentIds, jour, borne, itemIds, dbx);
  if (dbx !== defaultDb) return read();
  const items = itemIds
    ? createHash("sha1")
        .update([...itemIds].sort().join())
        .digest("hex")
    : "tous";
  return KEPT_LAST.lire(
    `${org}|${[...establishmentIds].sort().join()}|${jour}|${borne}|${items}`,
    () =>
      empreinteDe(dbx, [
        { suivie: "purchase_invoices", org },
        { suivie: "purchase_invoice_lines", org },
        // Commandes reçues seulement ; leurs lignes ne peuvent plus changer (altair_order_lines_frozen).
        { suivie: "purchase_orders", org, scopes: establishmentIds, recues: true },
        { suivie: "suppliers", org },
        // Sans liste, tous les articles de l'organisation sont cherchés : un article ajouté compte.
        ...(itemIds ? [] : [{ table: schema.purchaseItems, where: eq(schema.purchaseItems.organizationId, org) }]),
      ]),
    read,
  );
}

async function derniersAchatsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  jour: string,
  /** Vrai : rien après `jour`. Faux : sans limite, `jour` ne sert qu'à la fenêtre des réceptions récentes. */
  borne: boolean,
  itemIds: string[] | undefined,
  dbx: DB,
) {
  const asOf = borne ? jour : null;
  // Test de charge 20 restaurants (vitesse lot 2) : une seule ligne par produit lue en base (DISTINCT ON), plus tout l'historique.
  const rows = await dbx
    .selectDistinctOn([schema.purchaseInvoiceLines.itemId], {
      itemId: schema.purchaseInvoiceLines.itemId,
      price: schema.purchaseInvoiceLines.unitPriceHt,
      date: schema.purchaseInvoices.invoiceDate,
      supplier: schema.suppliers.name,
      supplierId: schema.purchaseInvoices.supplierId,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
        // Une ligne offerte (0 €) n'est pas un prix : recettes et stock tombaient à 0 € (C03-285).
        gt(schema.purchaseInvoiceLines.unitPriceHt, "0"),
        asOf ? lte(schema.purchaseInvoices.invoiceDate, asOf) : undefined,
        itemIds
          ? anyUuid(schema.purchaseInvoiceLines.itemId, itemIds)
          : sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
      ),
    )
    .orderBy(
      schema.purchaseInvoiceLines.itemId,
      desc(schema.purchaseInvoices.invoiceDate),
      desc(schema.purchaseInvoiceLines.createdAt),
    );
  // Réceptions de commandes : prix réellement livré, retenu s'il est plus récent que la dernière facture.
  // PERF-01 (audit performance 19/12/2026) : on lit d'abord les réceptions des RECENT_PRICE_DAYS derniers jours ; seuls les
  // articles sans réception récente vont chercher plus loin. Résultat identique (la dernière réception d'un article trouvée
  // dans la fenêtre est forcément la plus récente), sans relire trois ans de lignes à chaque clic.
  const receptions = (extra: ReturnType<typeof and>[]) =>
    dbx
      .selectDistinctOn([schema.purchaseOrderLines.itemId], {
        itemId: schema.purchaseOrderLines.itemId,
        price: schema.purchaseOrderLines.receivedUnitPriceHt,
        date: schema.purchaseOrders.receivedDate,
        supplier: schema.suppliers.name,
        supplierId: schema.purchaseOrders.supplierId,
        qty: schema.purchaseOrderLines.receivedQuantity,
      })
      .from(schema.purchaseOrderLines)
      .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
      .where(
        and(
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
          inArray(schema.purchaseOrders.establishmentId, establishmentIds),
          eq(schema.purchaseOrders.status, "received"),
          sql`${schema.purchaseOrderLines.receivedQuantity} > 0`,
          // Seule une ligne avec prix et date compte comme dernier prix ; 0 € = prix inconnu ou offert (C03-285).
          gt(schema.purchaseOrderLines.receivedUnitPriceHt, "0"),
          sql`${schema.purchaseOrders.receivedDate} IS NOT NULL`,
          asOf ? lte(schema.purchaseOrders.receivedDate, asOf) : undefined,
          ...extra,
        ),
      )
      .orderBy(
        schema.purchaseOrderLines.itemId,
        desc(schema.purchaseOrders.receivedDate),
        desc(schema.purchaseOrders.updatedAt),
      );
  const since = addDays(jour, -RECENT_PRICE_DAYS);
  const recent = await receptions([
    sql`${schema.purchaseOrders.receivedDate} >= ${since}::date`,
    itemIds ? anyUuid(schema.purchaseOrderLines.itemId, itemIds) : undefined,
  ]);
  const found = new Set(recent.map((r) => r.itemId));
  // Articles encore sans prix récent : la liste demandée, ou tous les articles de l'organisation.
  const older = itemIds
    ? itemIds.filter((id) => !found.has(id))
    : (
        await dbx
          .select({ id: schema.purchaseItems.id })
          .from(schema.purchaseItems)
          .where(eq(schema.purchaseItems.organizationId, ctx.organizationId))
      )
        .map((r) => r.id)
        .filter((id) => !found.has(id));
  const rec = older.length
    ? [
        ...recent,
        ...(await receptions([
          sql`${schema.purchaseOrders.receivedDate} < ${since}::date`,
          anyUuid(schema.purchaseOrderLines.itemId, older),
        ])),
      ]
    : recent;
  return { rows, rec };
}

type LastPrices = Map<
  string,
  { price: string; date: string; supplier: string; source: PriceSource; supplierId?: string | null }
>;

/** Dernière facture saisie dans ALTAIR, ou réception plus récente. */
async function purchasePrices(
  out: LastPrices,
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string | null,
  itemIds: string[] | undefined,
  dbx: DB,
) {
  const { rows, rec } = await derniersAchats(ctx, establishmentIds, asOf ?? parisToday(), asOf !== null, itemIds, dbx);
  for (const r of rows)
    if (r.itemId && !out.has(r.itemId))
      out.set(r.itemId, {
        price: r.price,
        date: r.date,
        supplier: r.supplier,
        source: "facture",
        supplierId: r.supplierId,
      });
  // Réception : prix réellement livré, retenu s'il est plus récent que la dernière facture.
  const seen = new Set<string>();
  for (const r of rec) {
    if (seen.has(r.itemId) || !r.price || !r.date) continue;
    seen.add(r.itemId);
    const cur = out.get(r.itemId);
    if (!cur || cur.date < r.date)
      out.set(r.itemId, {
        price: r.price,
        date: r.date,
        supplier: r.supplier,
        source: "reception",
        supplierId: r.supplierId,
      });
  }
}

/** Factures lues dans Pennylane, quand elles sont plus récentes. */
async function pennylanePrices(
  out: LastPrices,
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string | null,
  itemIds: string[] | undefined,
  dbx: DB,
) {
  // Factures fournisseurs lues dans Pennylane : ligne reliée à l'article, prix ramené à l'unité de stock (v0.148).
  const P = schema.pennylaneItemPrices;
  const pl = await dbx
    .selectDistinctOn([P.itemId], {
      itemId: P.itemId,
      price: P.unitPriceHt,
      date: P.invoiceDate,
      supplier: P.supplierName,
    })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gt(P.unitPriceHt, "0"),
        asOf ? lte(P.invoiceDate, asOf) : undefined,
        itemIds ? anyUuid(P.itemId, itemIds) : undefined,
      ),
    )
    .orderBy(P.itemId, desc(P.invoiceDate), desc(P.lineIndex));
  const seenPl = new Set<string>();
  for (const r of pl) {
    if (seenPl.has(r.itemId)) continue;
    seenPl.add(r.itemId);
    const cur = out.get(r.itemId);
    // À date égale, la facture ou la réception saisie dans ALTAIR l'emporte (souvent la même pièce).
    if (!cur || cur.date < r.date)
      out.set(r.itemId, {
        price: r.price,
        date: r.date,
        supplier: r.supplier ?? "Facture Pennylane",
        source: "pennylane",
        supplierId: null,
      });
  }
}

/** Produits dont le prix de fiche a été posé à la création, le jour même d'un achat. */
async function typedOnCreationDay(
  out: LastPrices,
  catalog: { id: string; date: string | null; createdAt: Date }[],
  ctx: AccessContext,
  opts: { preferNewerCatalog?: boolean },
  dbx: DB,
) {
  // Prix posé à la création du produit, le jour même d'un achat : l'achat est forcément venu après, son prix l'emporte (C03-038).
  const sameDay = opts.preferNewerCatalog
    ? catalog.filter((c) => c.date && out.get(c.id)?.date === c.date && parisDate(c.createdAt) === c.date)
    : [];
  const H = schema.catalogPriceChanges;
  const changed = new Set(
    sameDay.length
      ? (
          await dbx
            .selectDistinct({ id: H.itemId })
            .from(H)
            .where(
              and(
                eq(H.organizationId, ctx.organizationId),
                anyUuid(
                  H.itemId,
                  sameDay.map((c) => c.id),
                ),
              ),
            )
        ).map((r) => r.id)
      : [],
  );
  return new Set(sameDay.filter((c) => !changed.has(c.id)).map((c) => c.id));
}

/** Prix de la fiche produit, à la date demandée : à défaut d'achat, ou quand il est plus récent. */
async function catalogPrices(
  out: LastPrices,
  ctx: AccessContext,
  asOf: string | null,
  itemIds: string[] | undefined,
  opts: { preferNewerCatalog?: boolean; currentUnit?: boolean },
  dbx: DB,
) {
  const catalog = await dbx
    .select({
      id: schema.purchaseItems.id,
      price: schema.purchaseItems.catalogPriceHt,
      date: schema.purchaseItems.catalogPriceDate,
      supplier: schema.suppliers.name,
      supplierId: schema.purchaseItems.defaultSupplierId,
      createdAt: schema.purchaseItems.createdAt,
      convertedAt: schema.purchaseItems.unitConvertedAt,
    })
    .from(schema.purchaseItems)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseItems.defaultSupplierId))
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        // 0 € sur une fiche = pas de prix : ni recette, ni stock, ni commande à 0 € (C03-288).
        gt(schema.purchaseItems.catalogPriceHt, "0"),
        itemIds ? anyUuid(schema.purchaseItems.id, itemIds) : undefined,
      ),
    );
  // La fiche produit ne garde que le dernier prix catalogue : pour une date passée, on relit l'historique des changements.
  // Sans date demandée, c'est aujourd'hui : une mercuriale à venir n'est pas utilisée avant sa date (C03-025).
  const day = asOf ?? parisToday();
  const history = await catalogPricesAsOf(
    ctx,
    day,
    catalog.filter((c) => c.date && c.date > day).map((c) => c.id),
    dbx,
  );
  const typedAtCreation = await typedOnCreationDay(out, catalog, ctx, opts, dbx);
  for (const c of catalog) {
    if (opts.currentUnit && c.convertedAt && parisDate(c.convertedAt) > day) {
      out.set(c.id, {
        price: c.price!,
        date: c.date ?? "",
        supplier: c.supplier ?? "Prix catalogue",
        source: "catalogue",
        supplierId: c.supplierId,
      });
      continue;
    }
    let cand: { price: string; date: string; supplier: string | null } | undefined;
    if ((c.date ?? "0001-01-01") <= day) cand = { price: c.price!, date: c.date ?? "", supplier: c.supplier };
    else {
      const h = history.get(c.id);
      // Ancien prix d'un changement manuel postérieur : retenu seulement si le produit existait déjà à cette date.
      if (h && (h.date || parisDate(c.createdAt) <= day)) cand = h;
    }
    if (!cand) continue;
    const cur = out.get(c.id);
    // À date égale, le prix catalogue l'emporte : une mercuriale appliquée le jour d'une réception est le prix du jour.
    // Produit passé au litre ou au kilo : un achat d'avant est un prix par fût, le prix converti de la fiche le remplace (C03-077).
    const converted = c.convertedAt ? parisDate(c.convertedAt) : null;
    const oldUnit = !!cur && !!converted && cur.date <= converted && cand.date >= converted;
    if (
      !cur ||
      oldUnit ||
      (opts.preferNewerCatalog && cand.date && cand.date >= cur.date && !typedAtCreation.has(c.id))
    )
      out.set(c.id, {
        price: cand.price,
        date: cand.date,
        supplier: cand.supplier ?? "Prix catalogue",
        source: "catalogue",
        supplierId: c.supplierId,
      });
  }
}

/**
 * Dernier prix unitaire HT par article à une date donnée : dernière facture des établissements indiqués,
 * à défaut le prix catalogue saisi sur la fiche produit (daté au plus tard à cette date).
 * Avec `preferNewerCatalog` (coût des fiches techniques), un prix catalogue daté du jour du dernier achat ou plus récent
 * (mercuriale importée) l'emporte : on chiffre au prix du jour. La valorisation du stock reste aux prix payés.
 * Une entrée par transfert entre établissements (FIN-STOCK-008), plus récente que la dernière facture ou réception, donne le
 * dernier prix de l'établissement d'arrivée (source « transfert »), sauf avec `excludeTransfers` (détection des hausses,
 * mercuriale, comparatif d'offres, coût des fiches techniques à l'échelle de l'organisation : un transfert n'est pas un prix
 * fournisseur, et en FIFO il est valorisé aux couches les plus anciennes).
 * Ne vérifie aucun droit (AC-19, audit Achats du 18/12/2026) : l'appelant contrôle la permission et le périmètre.
 */
export async function lastPricesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string | null,
  itemIds?: string[],
  dbx: DB = defaultDb,
  opts: {
    preferNewerCatalog?: boolean;
    excludeTransfers?: boolean;
    /**
     * La quantité à chiffrer est dans l'unité actuelle du produit. Passé du fût au litre après `asOf`, son prix de ce jour-là est un
     * prix par fût : le prix converti de la fiche le remplace, sinon 60 L comptés la veille valaient 60 fûts (CMD-324).
     */
    currentUnit?: boolean;
  } = {},
) {
  /** supplierId : fournisseur du prix retenu (null pour un transfert ou un prix catalogue sans fournisseur), ajout v0.88. */
  const out: LastPrices = new Map();
  if (!establishmentIds.length || (itemIds && !itemIds.length)) return out;
  await purchasePrices(out, ctx, establishmentIds, asOf, itemIds, dbx);
  await pennylanePrices(out, ctx, establishmentIds, asOf, itemIds, dbx);
  if (!opts.excludeTransfers) {
    for (const [id, tr] of await lastTransferPricesUnchecked(ctx, establishmentIds, asOf, itemIds, dbx)) {
      const cur = out.get(id);
      if (!cur || cur.date < tr.date) out.set(id, { ...tr, source: "transfert", supplierId: null });
    }
  }
  await catalogPrices(out, ctx, asOf, itemIds, opts, dbx);
  return out;
}

const parisDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);

/**
 * Prix catalogue en vigueur à `asOf` d'après l'historique (catalog_price_changes) : dernier changement daté au plus tard ce jour.
 * À défaut, ancien prix du premier changement manuel postérieur (c'était le prix de la fiche juste avant ; date de début inconnue → ""),
 * seulement si aucun changement n'a été enregistré avant lui : sinon cet ancien prix a été posé par ce changement antérieur
 * (par exemple une mercuriale à effet futur) et n'était pas forcément en vigueur à `asOf`.
 * Les anciens prix des imports ne sont pas repris : ils peuvent provenir d'une facture et non du catalogue.
 */
async function catalogPricesAsOf(ctx: AccessContext, asOf: string, itemIds: string[], dbx: DB) {
  const out = new Map<string, { price: string; date: string; supplier: string | null }>();
  if (!itemIds.length) return out;
  const rows = await dbx
    .select({
      id: schema.catalogPriceChanges.id,
      createdAt: schema.catalogPriceChanges.createdAt,
      itemId: schema.catalogPriceChanges.itemId,
      oldPrice: schema.catalogPriceChanges.oldPriceHt,
      newPrice: schema.catalogPriceChanges.newPriceHt,
      date: schema.catalogPriceChanges.effectiveDate,
      source: schema.catalogPriceChanges.source,
      supplier: schema.suppliers.name,
    })
    .from(schema.catalogPriceChanges)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.catalogPriceChanges.supplierId))
    .where(
      and(
        eq(schema.catalogPriceChanges.organizationId, ctx.organizationId),
        anyUuid(schema.catalogPriceChanges.itemId, itemIds),
        gt(schema.catalogPriceChanges.newPriceHt, "0"),
      ),
    )
    .orderBy(asc(schema.catalogPriceChanges.effectiveDate), asc(schema.catalogPriceChanges.createdAt));
  const before = new Map<string, (typeof rows)[number]>(),
    firstAfter = new Map<string, (typeof rows)[number]>(),
    firstCreated = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.date <= asOf)
      before.set(r.itemId, r); // tri croissant : le dernier vu est le plus récent
    else if (!firstAfter.has(r.itemId)) firstAfter.set(r.itemId, r);
    const f = firstCreated.get(r.itemId);
    if (!f || r.createdAt < f.createdAt) firstCreated.set(r.itemId, r); // premier changement enregistré (ordre de saisie)
  }
  for (const id of itemIds) {
    const b = before.get(id),
      a = firstAfter.get(id);
    if (b) out.set(id, { price: b.newPrice, date: b.date, supplier: b.supplier });
    // Ancien prix à 0 = pas de prix (C03-298).
    else if (
      a &&
      a.source === "manual" &&
      a.oldPrice !== null &&
      new D(a.oldPrice).gt(0) &&
      firstCreated.get(id)?.id === a.id
    )
      out.set(id, { price: a.oldPrice, date: "", supplier: a.supplier });
  }
  return out;
}

export async function accessibleEstablishmentIds(ctx: AccessContext, dbx: DB) {
  return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
}

/**
 * Articles actifs de l'organisation (base des inventaires et des fiches techniques). `keep` : articles à montrer même
 * archivés, par exemple ceux déjà comptés dans un inventaire en cours, dont la valeur sera validée avec le reste.
 */
export async function listItems(ctx: AccessContext, dbx: DB = defaultDb, keep: readonly string[] = []) {
  assertPermission(ctx, "stock.view");
  return dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        or(
          isNull(schema.purchaseItems.archivedAt),
          keep.length ? inArray(schema.purchaseItems.id, [...keep]) : undefined,
        ),
      ),
    )
    .orderBy(asc(schema.purchaseItems.category), asc(ordreNom(schema.purchaseItems.name)));
}

/* ───────────── Inventaires ───────────── */

export async function listInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return [];
  const I = schema.inventories,
    L = schema.inventoryLines,
    P = schema.purchaseItems;
  const shown = and(eq(I.organizationId, ctx.organizationId), inArray(I.establishmentId, establishmentIds));
  // Lignes de tous les inventaires lues une fois, groupées : avant, chaque inventaire les relisait quatre fois (C10-067).
  const totals = dbx
    .select({
      inventoryId: L.inventoryId,
      lines: sql<number>`count(*)::int`.as("lignes"),
      // Chiffrage par groupe (v0.255) : liquide = boissons, solide alimentaire = denrées, le reste = non alimentaire.
      liquide: sql<string | null>`(sum(${L.value}) filter (where ${P.category} = 'beverage'))::text`.as("liquide"),
      solide: sql<string | null>`(sum(${L.value}) filter (where ${P.category} = 'food'))::text`.as("solide"),
      autre: sql<string | null>`(sum(${L.value}) filter (where ${P.category} not in ('beverage', 'food')))::text`.as(
        "autre",
      ),
    })
    .from(L)
    .innerJoin(I, eq(I.id, L.inventoryId))
    .leftJoin(P, eq(P.id, L.itemId))
    .where(shown)
    .groupBy(L.inventoryId)
    .as("chiffrage");
  return dbx
    .select({
      inv: I,
      establishmentName: schema.establishments.name,
      lines: sql<number>`coalesce(${totals.lines}, 0)`,
      liquide: totals.liquide,
      solideAlimentaire: totals.solide,
      solideNonAlimentaire: totals.autre,
    })
    .from(I)
    .innerJoin(schema.establishments, eq(schema.establishments.id, I.establishmentId))
    .leftJoin(totals, eq(totals.inventoryId, I.id))
    .where(shown)
    .orderBy(desc(I.countDate), desc(I.createdAt));
}

/** Nombre d'inventaires commencés et pas encore validés (accueil Achats) : un compte, sans relire leurs lignes. */
export async function countOpenInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return 0;
  const I = schema.inventories;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        inArray(I.establishmentId, establishmentIds),
        ne(I.status, "validated"),
      ),
    );
  return r!.n;
}

export async function createInventory(
  ctx: AccessContext,
  input: { establishmentId: string; countDate: string; label?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const data = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      countDate: isoDate,
      label: z
        .string()
        .trim()
        .max(80)
        .optional()
        .transform((v) => v || null),
    })
    .parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  // Un inventaire validé ne s'annule pas : daté de l'an prochain par erreur, il resterait « le dernier » jusque-là.
  if (data.countDate > parisToday()) throw new StockError("La date de l'inventaire ne peut pas être dans le futur.");
  await assertStockPeriodOpen(dbx, ctx.organizationId, data.establishmentId, data.countDate, (m) => new StockError(m), {
    inventory: true,
  });
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.inventories)
      .values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.create",
      entityType: "inventory",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

async function loadInventory(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [inv] = await dbx
    .select()
    .from(schema.inventories)
    .where(and(eq(schema.inventories.id, id), eq(schema.inventories.organizationId, ctx.organizationId)));
  if (!inv) return null;
  await requireEstablishment(ctx, inv.establishmentId, dbx);
  return inv;
}

/** Verrouille l'inventaire dans la transaction et revérifie qu'il est toujours en brouillon (validation concurrente). */
async function lockDraftInventory(ctx: AccessContext, tx: Tx, id: string, message: string) {
  const [cur] = await tx
    .select({ status: schema.inventories.status })
    .from(schema.inventories)
    .where(and(eq(schema.inventories.id, id), eq(schema.inventories.organizationId, ctx.organizationId)))
    .for("update");
  if (!cur) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (cur.status !== "draft") throw new StockError(message);
}

export async function getInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) return null;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, inv.establishmentId));
  const lines = await dbx
    .select({
      line: schema.inventoryLines,
      name: schema.purchaseItems.name,
      // Validé en fûts avant le passage au litre : « 4 fûts » s'affichait « 4 L » (CMD-328).
      unit: inv.validatedAt
        ? unitWhenSaved(sql`${inv.validatedAt.toISOString()}::timestamptz`)
        : sql<string>`${schema.purchaseItems.unit}`,
      category: schema.purchaseItems.category,
      zone: schema.purchaseItems.storageZone,
    })
    .from(schema.inventoryLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.inventoryLines.itemId))
    .where(and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)))
    .orderBy(asc(schema.purchaseItems.category), asc(schema.purchaseItems.name));
  return { inv, establishmentName: est?.name ?? "", lines };
}

/**
 * Enregistre les quantités comptées d'un brouillon (quantité vide = article non compté). Par défaut, remplace toutes les
 * lignes. `merge` (v0.393, comptage zone par zone à plusieurs) : seuls les articles envoyés changent, les comptages des
 * autres appareils (autre zone) sont gardés.
 */
export async function saveInventoryCounts(
  ctx: AccessContext,
  id: string,
  /** `unit` : unité affichée au moment du comptage ; une page restée ouverte pendant une conversion est refusée. */
  counts: { itemId: string; quantity: string; unit?: string }[],
  dbx: DB = defaultDb,
  opts: { merge?: boolean } = {},
) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (inv.status !== "draft") throw new StockError("Inventaire déjà validé : il ne peut plus être modifié.");
  if (opts.merge && counts.some((c) => !isUuid(c.itemId))) throw new StockError("Article inconnu dans cet inventaire.");
  const filled = counts.filter((c) => c.quantity.trim() !== "");
  const parsed = filled.map((c, i) => {
    const q = qtyStr.safeParse(c.quantity);
    if (!q.success || !isUuid(c.itemId)) throw new StockError(`Ligne ${i + 1} : quantité invalide (ex. 2,5).`);
    return { itemId: c.itemId, quantity: q.data, unit: c.unit };
  });
  if (new Set(parsed.map((p) => p.itemId)).size !== parsed.length)
    throw new StockError("Un article apparaît deux fois.");
  const items = parsed.length
    ? await dbx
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
        )
    : [];
  if (items.length !== parsed.length) throw new StockError("Article inconnu dans cet inventaire.");
  const shownIn = new Map(parsed.map((p) => [p.itemId, p.unit]));
  const moved = items.find((i) => shownIn.get(i.id) && shownIn.get(i.id) !== i.unit);
  if (moved)
    throw new StockError(
      `« ${moved.name} » se compte maintenant en ${moved.unit}, plus en ${shownIn.get(moved.id)} : rechargez la page et recomptez ce produit.`,
    );
  return dbx.transaction(async (tx) => {
    await lockDraftInventory(ctx, tx, id, "Inventaire déjà validé : il ne peut plus être modifié.");
    if (opts.merge) {
      const touched = [...new Set(counts.map((c) => c.itemId))];
      if (touched.length)
        await tx
          .delete(schema.inventoryLines)
          .where(and(eq(schema.inventoryLines.inventoryId, id), inArray(schema.inventoryLines.itemId, touched)));
    } else await tx.delete(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, id));
    if (parsed.length)
      await tx.insert(schema.inventoryLines).values(
        parsed.map((p) => ({
          organizationId: ctx.organizationId,
          inventoryId: id,
          itemId: p.itemId,
          quantity: p.quantity,
        })),
      );
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.inventoryLines)
      .where(eq(schema.inventoryLines.inventoryId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.counts_saved",
      entityType: "inventory",
      entityId: id,
      after: { lines: n, changed: parsed.length, merge: !!opts.merge },
    });
    return n;
  });
}

/** Quantités déjà enregistrées d'un inventaire : l'écran de comptage suit ce que les collègues enregistrent (tour 100). */
export async function inventoryCounts(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) return null;
  const lines = await dbx
    .select({ itemId: schema.inventoryLines.itemId, quantity: schema.inventoryLines.quantity })
    .from(schema.inventoryLines)
    .where(
      and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)),
    );
  return { status: inv.status, lines };
}

/**
 * Comptage renvoyé alors que cette personne vient de valider cet inventaire avec les mêmes quantités (la réponse s'était
 * perdue, chantier appli Commande) : rend le nombre d'articles comptés, ou `null` si la saisie est vraiment différente.
 */
export async function countsAlreadyValidated(
  ctx: AccessContext,
  id: string,
  counts: { itemId: string; quantity: string }[],
  dbx: DB = defaultDb,
): Promise<number | null> {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv || inv.status !== "validated" || inv.validatedBy !== ctx.userId) return null;
  const lines = await dbx
    .select({ itemId: schema.inventoryLines.itemId, quantity: schema.inventoryLines.quantity })
    .from(schema.inventoryLines)
    .where(
      and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)),
    );
  const saved = new Map(lines.map((l) => [l.itemId, l.quantity]));
  const same = counts.every((c) => {
    const kept = saved.get(c.itemId);
    if (c.quantity.trim() === "") return kept === undefined;
    const q = qtyStr.safeParse(c.quantity);
    return kept !== undefined && q.success && new D(kept).eq(q.data);
  });
  return same ? lines.length : null;
}

/** Valide : chaque ligne est valorisée selon la méthode de l'organisation (dernier prix, CUMP ou FIFO) à la date d'inventaire, puis l'inventaire est figé. */
export async function validateInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = await getInventory(ctx, id, dbx);
  if (!data) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (data.inv.status !== "draft") throw new StockError("Inventaire déjà validé.");
  if (data.inv.countDate > parisToday())
    throw new StockError(
      `Cet inventaire est daté du ${frDate(data.inv.countDate)} : il se valide à partir de ce jour. Si la date est fausse, supprimez ce brouillon et recommencez avec la bonne date.`,
    );
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    data.inv.establishmentId,
    data.inv.countDate,
    (m) => new StockError(m),
    { inventory: true },
  );
  if (!data.lines.length) throw new StockError("Aucune quantité saisie.");
  const prices = await lastPricesUnchecked(
    ctx,
    [data.inv.establishmentId],
    data.inv.countDate,
    data.lines.map((l) => l.line.itemId),
    dbx,
    { currentUnit: true },
  );
  // Compté à 0 : rien en stock vaut 0 € quel que soit le prix. Le vider, comme demandé avant, le disait « non compté » (C03-297).
  const missing = data.lines
    .filter((l) => !prices.has(l.line.itemId) && new D(l.line.quantity).gt(0))
    .map((l) => l.name);
  if (missing.length)
    throw new StockError(
      `Prix d'achat inconnu à cette date pour : ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` et ${missing.length - 5} autre${missing.length - 5 > 1 ? "s" : ""}` : ""}. Leur prix vient de la première commande réceptionnée (ou de la fiche du produit) : videz leur quantité (bouton « Vider ces produits » sous le chiffrage) pour valider cet inventaire aujourd'hui, ils seront comptés au prochain.`, // AC-07 : la saisie de facture est réservée à l'administration
    );
  const method = await getValuationMethod(ctx, dbx);
  // Stock de départ du CUMP / FIFO : inventaire validé précédent du même établissement.
  const [prev] =
    method === "dernier_prix"
      ? []
      : await dbx
          .select()
          .from(schema.inventories)
          .where(
            and(
              eq(schema.inventories.organizationId, ctx.organizationId),
              eq(schema.inventories.establishmentId, data.inv.establishmentId),
              eq(schema.inventories.status, "validated"),
              lt(schema.inventories.countDate, data.inv.countDate),
            ),
          )
          .orderBy(desc(schema.inventories.countDate))
          .limit(1);
  const prevLines = new Map(
    prev
      ? (await dbx.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, prev.id))).map(
          (l) => [l.itemId, l],
        )
      : [],
  );
  const lots =
    method === "dernier_prix"
      ? new Map()
      : await stockLotsUnchecked(
          ctx,
          data.inv.establishmentId,
          prev?.countDate ?? null,
          data.inv.countDate,
          data.lines.map((l) => l.line.itemId),
          dbx,
          true,
        );
  // Compté en fûts la fois d'avant, en litres aujourd'hui : l'ancien comptage ne sert pas de stock de départ (CMD-324).
  if (prev)
    for (const c of await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          gt(schema.purchaseItems.unitConvertedAt, prev.validatedAt ?? prev.createdAt),
        ),
      ))
      prevLines.delete(c.id);
  let total = Money.zero();
  try {
    await dbx.transaction(async (tx) => {
      await lockDraftInventory(ctx, tx, id, "Inventaire déjà validé.");
      // Les quantités ont pu être réenregistrées depuis leur lecture : on ne valorise que des lignes inchangées.
      const now = await tx
        .select({ id: schema.inventoryLines.id, quantity: schema.inventoryLines.quantity })
        .from(schema.inventoryLines)
        .where(eq(schema.inventoryLines.inventoryId, id));
      const read = new Map(data.lines.map((l) => [l.line.id, l.line.quantity]));
      if (now.length !== read.size || now.some((l) => read.get(l.id) !== l.quantity))
        throw new StockError(
          "Les quantités de cet inventaire viennent d'être modifiées : rechargez la page puis validez à nouveau.",
        );
      const valued: { id: string; cost: string | null; value: string }[] = [];
      for (const l of data.lines) {
        const last = prices.get(l.line.itemId)?.price ?? null;
        const pl = prevLines.get(l.line.itemId);
        const v = valueStock(method, l.line.quantity, {
          baseline: pl ? { quantity: pl.quantity, unitCost: pl.unitCost } : null,
          lots: lots.get(l.line.itemId) ?? [],
          lastPrice: last,
        });
        const known = v.unitCost ?? (last === null ? null : toDecimal(last));
        const cost = known?.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() ?? null;
        const value = v.value ?? inventoryLineValue(l.line.quantity, last!)!;
        total = total.add(value);
        valued.push({ id: l.line.id, cost, value: value.toFixed() });
      }
      // Une seule requête par paquet de 500 lignes : ligne par ligne, 1 000 produits faisaient 1 000 allers-retours.
      for (let i = 0; i < valued.length; i += 500)
        await tx.execute(sql`UPDATE inventory_lines l SET unit_cost = v.cost::numeric, value = v.value::numeric
          FROM (VALUES ${sql.join(
            valued.slice(i, i + 500).map((v) => sql`(${v.id}, ${v.cost}, ${v.value})`),
            sql`, `,
          )}) AS v(id, cost, value)
          WHERE l.id = v.id::uuid AND l.inventory_id = ${id} AND l.organization_id = ${ctx.organizationId}`);
      await tx
        .update(schema.inventories)
        .set({ status: "validated", totalValue: total.toFixed(), validatedBy: ctx.userId, validatedAt: new Date() })
        .where(and(eq(schema.inventories.id, id), eq(schema.inventories.status, "draft")));
      // Lots à date limite que le stock compté ne couvre plus : clos « écoulé » d'eux-mêmes.
      const closedLots = await closeConsumedLotsUnchecked(
        tx,
        ctx,
        { id, establishmentId: data.inv.establishmentId, countDate: data.inv.countDate },
        new Map(data.lines.map((l) => [l.line.itemId, l.line.quantity])),
      );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "inventory.validate",
        entityType: "inventory",
        entityId: id,
        after: { totalValue: total.toFixed(), lines: data.lines.length, method, closedLots },
      });
    });
  } catch (e) {
    if (isDuplicate(e, "inventories_validated_day_uq"))
      throw new StockError("Un inventaire est déjà validé pour cet établissement à cette date.");
    throw e;
  }
  return total;
}

export async function deleteDraftInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (inv.status !== "draft") throw new StockError("Un inventaire validé ne peut pas être supprimé.");
  await dbx.transaction(async (tx) => {
    await lockDraftInventory(ctx, tx, id, "Un inventaire validé ne peut pas être supprimé.");
    await tx
      .delete(schema.inventories)
      .where(and(eq(schema.inventories.id, id), eq(schema.inventories.status, "draft")));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.delete_draft",
      entityType: "inventory",
      entityId: id,
      before: inv,
    });
  });
}

/**
 * Consommation réelle entre deux inventaires validés du même établissement, par catégorie :
 * stock initial + achats (factures − avoirs, date dans ]début ; fin]) + transferts reçus − transferts envoyés (valeur figée) − stock final.
 */
export async function consumptionBetween(
  ctx: AccessContext,
  openingId: string,
  closingId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  const [a, b] = await allFor(dbx, [() => getInventory(ctx, openingId, dbx), () => getInventory(ctx, closingId, dbx)]);
  if (!a || !b) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (a.inv.status !== "validated" || b.inv.status !== "validated")
    throw new StockError("Les deux inventaires doivent être validés.");
  if (a.inv.establishmentId !== b.inv.establishmentId)
    throw new StockError("Les deux inventaires doivent concerner le même établissement.");
  if (a.inv.countDate >= b.inv.countDate)
    throw new StockError("L'inventaire initial doit précéder l'inventaire final.");
  // CA19-02 : une marchandise entre en stock le jour de la livraison, pas le jour de sa facture. La facture d'une commande
  // livrée compte donc à la date de réception (à son prix), et l'avoir d'un produit jamais arrivé avec elle : une livraison du
  // 29 facturée le 3 du mois suivant disparaissait du premier inventaire et gonflait le suivant. Les autres avoirs (produit
  // rendu, erreur de prix) gardent leur date.
  const stockDate = stockEntryDate();
  const purchases = await dbx
    .select({
      kind: schema.purchaseInvoices.kind,
      // Produit suivi : la catégorie de sa fiche, comme les deux inventaires en face. Celle de la ligne de facture est figée : un
      // produit reclassé depuis avait son stock en boissons et ses achats en alimentaire (CMD-344).
      category: sql<string>`coalesce(${schema.purchaseItems.category}, ${schema.purchaseInvoiceLines.category})`,
      lineHt: schema.purchaseInvoiceLines.lineHt,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseInvoiceLines.itemId))
    .leftJoin(schema.purchaseOrders, deliveredOrderOf())
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, a.inv.establishmentId),
        sql`${stockDate} > ${a.inv.countDate}::date`,
        sql`${stockDate} <= ${b.inv.countDate}::date`,
        isNull(schema.purchaseInvoices.cancelledAt),
        // C19-212 : avoir d'un produit jamais livré (ou facturé en trop), sur une commande sans facture saisie. La réception ne
        // compte que ce qui est arrivé : déduire aussi cet avoir retirerait la même marchandise deux fois.
        sql`NOT (${neverDelivered()} AND ${schema.purchaseInvoices.purchaseOrderId} IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM purchase_invoices f WHERE f.purchase_order_id = ${schema.purchaseInvoices.purchaseOrderId}
            AND f.cancelled_at IS NULL AND f.kind = 'invoice'))`,
      ),
    );
  const cats = new Map<string, { opening: Money; purchases: Money; transfers: Money; closing: Money }>();
  const get = (c: string) => {
    const v = cats.get(c) ?? {
      opening: Money.zero(),
      purchases: Money.zero(),
      transfers: Money.zero(),
      closing: Money.zero(),
    };
    cats.set(c, v);
    return v;
  };
  for (const l of a.lines) get(l.category).opening = get(l.category).opening.add(Money.of(l.line.value ?? "0"));
  for (const l of b.lines) get(l.category).closing = get(l.category).closing.add(Money.of(l.line.value ?? "0"));
  for (const p of purchases)
    get(p.category).purchases = get(p.category).purchases.add(
      p.kind === "credit_note" ? Money.of(p.lineHt).negate() : Money.of(p.lineHt),
    );
  // AC-09 (audit Achats du 18/12/2026) : un restaurant ne saisit pas de factures ; ses achats sont ses réceptions de
  // commande. Une réception sans facture reliée compte au prix livré (une facture issue d'une réception est déjà comptée).
  // Un avoir porte lui aussi le numéro de la commande : il ne remplace pas la facture (C19-211).
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const received = await dbx
    .select({
      name: schema.purchaseItems.name,
      category: schema.purchaseItems.category,
      quantity: OL.receivedQuantity,
      ordered: OL.unitPriceHt,
      price: sql<string>`coalesce(${OL.receivedUnitPriceHt}, ${OL.unitPriceHt})`,
    })
    .from(OL)
    .innerJoin(O, eq(O.id, OL.orderId))
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, OL.itemId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(O.establishmentId, a.inv.establishmentId),
        eq(O.status, "received"),
        gt(O.receivedDate, a.inv.countDate),
        lte(O.receivedDate, b.inv.countDate),
        sql`${OL.receivedQuantity} > 0`,
        sql`NOT EXISTS (SELECT 1 FROM purchase_invoices pi WHERE pi.purchase_order_id = ${O.id} AND pi.cancelled_at IS NULL AND pi.kind = 'invoice')`,
      ),
    );
  // Livré sans prix connu : compté 0 €, donc dit à l'écran (C03-357). Commandé à un prix et livré à 0 € : offert.
  const unpriced = new Set<string>();
  for (const r of received) {
    if (r.quantity && r.price)
      get(r.category).purchases = get(r.category).purchases.add(Money.of(new D(r.quantity).times(r.price)));
    if (new D(r.price ?? 0).isZero() && new D(r.ordered ?? 0).isZero()) unpriced.add(r.name);
  }
  // Transferts entre établissements (FIN-STOCK-008) datés dans ]début ; fin] : entrée +valeur, sortie −valeur, par catégorie du produit.
  const transfers = await transferValuesByCategoryUnchecked(
    ctx,
    [a.inv.establishmentId],
    { from: addDays(a.inv.countDate, 1), to: b.inv.countDate },
    dbx,
  );
  for (const tr of transfers) {
    const c = get(tr.category);
    c.purchases = c.purchases.add(Money.of(tr.amountHt));
    c.transfers = c.transfers.add(Money.of(tr.amountHt));
  }
  const byCategory = [...cats.entries()].map(([category, v]) => ({
    category,
    ...v,
    consumption: consumption(v.opening, v.purchases, v.closing),
  }));
  const sum = (k: "opening" | "purchases" | "transfers" | "closing" | "consumption") =>
    Money.sum(byCategory.map((c) => c[k]));
  return {
    opening: a,
    closing: b,
    byCategory,
    /** Produits livrés sans prix ni facture sur la période : leurs achats manquent à la consommation. */
    unpricedDeliveries: [...unpriced].sort((x, y) => x.localeCompare(y, "fr")),
    total: {
      opening: sum("opening"),
      purchases: sum("purchases"),
      transfers: sum("transfers"),
      closing: sum("closing"),
      consumption: sum("consumption"),
    },
  };
}
