/**
 * ALTAIR Stocks : inventaires physiques datés, valorisés au dernier prix d'achat connu à la date d'inventaire,
 * et consommation réelle entre deux inventaires validés. ALTAIR Menus : fiches techniques et coût matière.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { YIELD_UNIT_CODES } from "@/lib/db/value-lists";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  MAX_RECIPE_DEPTH,
  Money,
  addDays,
  PORTION_UNIT,
  consumption,
  conversionIssue,
  conversionIssueMessage,
  resolveItemContent,
  costRecipeGraph,
  costShares,
  createsCycle,
  inventoryLineValue,
  parseVatRate,
  recipeDepth,
  subRecipeUnits,
  toDecimal,
  valueStock,
  type GraphRecipe,
  type RecipeVersionInput,
} from "@/lib/finance";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import {
  lastTransferPricesUnchecked,
  transferValuesByCategoryUnchecked,
} from "@/lib/services/purchasing/stock-transfer-moves";
import { mergeAllergens, normalizeAllergens } from "@/lib/recipes/allergens";
import { writeAudit } from "@/lib/services/core/audit";
import { productionList } from "@/lib/recipes/production";
import { assertRecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import { closeConsumedLotsUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";

export class StockError extends Error {}
const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
/** Fenêtre de la 1re lecture des derniers prix reçus (PERF-01) : au-delà, seuls les articles sans prix récent sont relus. */
const RECENT_PRICE_DAYS = 120;
const frDate = (iso: string) => iso.split("-").reverse().join("/");
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ");
const qtyStr = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s ]/g, "").replace(",", "."))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Quantité invalide (ex. 2,5)");

export type PriceSource = "facture" | "reception" | "catalogue" | "transfert" | "pennylane";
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
  opts: { preferNewerCatalog?: boolean; excludeTransfers?: boolean } = {},
) {
  /** supplierId : fournisseur du prix retenu (null pour un transfert ou un prix catalogue sans fournisseur), ajout v0.88. */
  const out = new Map<
    string,
    { price: string; date: string; supplier: string; source: PriceSource; supplierId?: string | null }
  >();
  if (!establishmentIds.length || (itemIds && !itemIds.length)) return out;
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
        asOf ? lte(schema.purchaseInvoices.invoiceDate, asOf) : undefined,
        itemIds
          ? inArray(schema.purchaseInvoiceLines.itemId, itemIds)
          : sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
      ),
    )
    .orderBy(
      schema.purchaseInvoiceLines.itemId,
      desc(schema.purchaseInvoices.invoiceDate),
      desc(schema.purchaseInvoiceLines.createdAt),
    );
  for (const r of rows)
    if (r.itemId && !out.has(r.itemId))
      out.set(r.itemId, {
        price: r.price,
        date: r.date,
        supplier: r.supplier,
        source: "facture",
        supplierId: r.supplierId,
      });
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
          // Comme la boucle d'avant : seule une ligne avec prix et date compte comme dernier prix.
          sql`${schema.purchaseOrderLines.receivedUnitPriceHt} IS NOT NULL`,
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
  const since = addDays(asOf ?? parisToday(), -RECENT_PRICE_DAYS);
  const recent = await receptions([
    sql`${schema.purchaseOrders.receivedDate} >= ${since}::date`,
    itemIds ? inArray(schema.purchaseOrderLines.itemId, itemIds) : undefined,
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
          inArray(schema.purchaseOrderLines.itemId, older),
        ])),
      ]
    : recent;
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
        asOf ? lte(P.invoiceDate, asOf) : undefined,
        itemIds ? inArray(P.itemId, itemIds) : undefined,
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
  if (!opts.excludeTransfers) {
    for (const [id, tr] of await lastTransferPricesUnchecked(ctx, establishmentIds, asOf, itemIds, dbx)) {
      const cur = out.get(id);
      if (!cur || cur.date < tr.date) out.set(id, { ...tr, source: "transfert", supplierId: null });
    }
  }
  const catalog = await dbx
    .select({
      id: schema.purchaseItems.id,
      price: schema.purchaseItems.catalogPriceHt,
      date: schema.purchaseItems.catalogPriceDate,
      supplier: schema.suppliers.name,
      supplierId: schema.purchaseItems.defaultSupplierId,
      createdAt: schema.purchaseItems.createdAt,
    })
    .from(schema.purchaseItems)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseItems.defaultSupplierId))
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        sql`${schema.purchaseItems.catalogPriceHt} IS NOT NULL`,
        itemIds ? inArray(schema.purchaseItems.id, itemIds) : undefined,
      ),
    );
  // La fiche produit ne garde que le dernier prix catalogue : pour une date passée, on relit l'historique des changements.
  const history = asOf
    ? await catalogPricesAsOf(
        ctx,
        asOf,
        catalog.filter((c) => c.date && c.date > asOf).map((c) => c.id),
        dbx,
      )
    : new Map<string, { price: string; date: string; supplier: string | null }>();
  for (const c of catalog) {
    let cand: { price: string; date: string; supplier: string | null } | undefined;
    if (!asOf || (c.date ?? "0001-01-01") <= asOf) cand = { price: c.price!, date: c.date ?? "", supplier: c.supplier };
    else {
      const h = history.get(c.id);
      // Ancien prix d'un changement manuel postérieur : retenu seulement si le produit existait déjà à cette date.
      if (h && (h.date || parisDate(c.createdAt) <= asOf)) cand = h;
    }
    if (!cand) continue;
    const cur = out.get(c.id);
    // À date égale, le prix catalogue l'emporte : une mercuriale appliquée le jour d'une réception est le prix du jour.
    if (!cur || (opts.preferNewerCatalog && cand.date && cand.date >= cur.date))
      out.set(c.id, {
        price: cand.price,
        date: cand.date,
        supplier: cand.supplier ?? "Prix catalogue",
        source: "catalogue",
        supplierId: c.supplierId,
      });
  }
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
        inArray(schema.catalogPriceChanges.itemId, itemIds),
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
    else if (a && a.source === "manual" && a.oldPrice !== null && firstCreated.get(id)?.id === a.id)
      out.set(id, { price: a.oldPrice, date: "", supplier: a.supplier });
  }
  return out;
}

async function accessibleEstablishmentIds(ctx: AccessContext, dbx: DB) {
  return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
}

/** Articles actifs de l'organisation (base des inventaires et des fiches techniques). */
export async function listItems(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  return dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.category), asc(sql`lower(${schema.purchaseItems.name})`));
}

/* ───────────── Inventaires ───────────── */

export async function listInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      inv: schema.inventories,
      establishmentName: schema.establishments.name,
      lines: sql<number>`(select count(*)::int from inventory_lines l where l.inventory_id = ${schema.inventories.id})`,
      // Chiffrage par groupe (v0.255) : liquide = boissons, solide alimentaire = denrées, le reste = non alimentaire.
      liquide: sql<
        string | null
      >`(select sum(l.value)::text from inventory_lines l join purchase_items i on i.id = l.item_id where l.inventory_id = ${schema.inventories.id} and i.category = 'beverage')`,
      solideAlimentaire: sql<
        string | null
      >`(select sum(l.value)::text from inventory_lines l join purchase_items i on i.id = l.item_id where l.inventory_id = ${schema.inventories.id} and i.category = 'food')`,
      solideNonAlimentaire: sql<
        string | null
      >`(select sum(l.value)::text from inventory_lines l join purchase_items i on i.id = l.item_id where l.inventory_id = ${schema.inventories.id} and i.category not in ('beverage', 'food'))`,
    })
    .from(schema.inventories)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.inventories.establishmentId))
    .where(
      and(
        eq(schema.inventories.organizationId, ctx.organizationId),
        inArray(schema.inventories.establishmentId, establishmentIds),
      ),
    )
    .orderBy(desc(schema.inventories.countDate), desc(schema.inventories.createdAt));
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
  if (!cur) throw new StockError("Inventaire introuvable.");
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
      unit: schema.purchaseItems.unit,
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
  counts: { itemId: string; quantity: string }[],
  dbx: DB = defaultDb,
  opts: { merge?: boolean } = {},
) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.");
  if (inv.status !== "draft") throw new StockError("Inventaire déjà validé : il ne peut plus être modifié.");
  if (opts.merge && counts.some((c) => !isUuid(c.itemId))) throw new StockError("Article inconnu dans cet inventaire.");
  const filled = counts.filter((c) => c.quantity.trim() !== "");
  const parsed = filled.map((c, i) => {
    const q = qtyStr.safeParse(c.quantity);
    if (!q.success || !isUuid(c.itemId)) throw new StockError(`Ligne ${i + 1} : quantité invalide (ex. 2,5).`);
    return { itemId: c.itemId, quantity: q.data };
  });
  if (new Set(parsed.map((p) => p.itemId)).size !== parsed.length)
    throw new StockError("Un article apparaît deux fois.");
  const items = parsed.length
    ? await dbx
        .select({ id: schema.purchaseItems.id })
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

/** Valide : chaque ligne est valorisée selon la méthode de l'organisation (dernier prix, CUMP ou FIFO) à la date d'inventaire, puis l'inventaire est figé. */
export async function validateInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = await getInventory(ctx, id, dbx);
  if (!data) throw new StockError("Inventaire introuvable.");
  if (data.inv.status !== "draft") throw new StockError("Inventaire déjà validé.");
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
  );
  const missing = data.lines.filter((l) => !prices.has(l.line.itemId)).map((l) => l.name);
  if (missing.length)
    throw new StockError(
      `Prix d'achat inconnu à cette date pour : ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}. Leur prix vient de la première commande réceptionnée (ou de la fiche du produit) : videz leur quantité pour valider cet inventaire aujourd'hui, ils seront comptés au prochain.`, // AC-07 : la saisie de facture est réservée à l'administration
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
        );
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
      for (const l of data.lines) {
        const last = prices.get(l.line.itemId)!.price;
        const pl = prevLines.get(l.line.itemId);
        const v = valueStock(method, l.line.quantity, {
          baseline: pl ? { quantity: pl.quantity, unitCost: pl.unitCost } : null,
          lots: lots.get(l.line.itemId) ?? [],
          lastPrice: last,
        });
        const cost = (v.unitCost ?? toDecimal(last)).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed();
        const value = v.value ?? inventoryLineValue(l.line.quantity, last)!;
        total = total.add(value);
        await tx
          .update(schema.inventoryLines)
          .set({ unitCost: cost, value: value.toFixed() })
          .where(eq(schema.inventoryLines.id, l.line.id));
      }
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
    if (/inventories_validated_day_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
      throw new StockError("Un inventaire est déjà validé pour cet établissement à cette date.");
    throw e;
  }
  return total;
}

export async function deleteDraftInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.");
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
  const [a, b] = await Promise.all([getInventory(ctx, openingId, dbx), getInventory(ctx, closingId, dbx)]);
  if (!a || !b) throw new StockError("Inventaire introuvable.");
  if (a.inv.status !== "validated" || b.inv.status !== "validated")
    throw new StockError("Les deux inventaires doivent être validés.");
  if (a.inv.establishmentId !== b.inv.establishmentId)
    throw new StockError("Les deux inventaires doivent concerner le même établissement.");
  if (a.inv.countDate >= b.inv.countDate)
    throw new StockError("L'inventaire initial doit précéder l'inventaire final.");
  const purchases = await dbx
    .select({
      kind: schema.purchaseInvoices.kind,
      category: schema.purchaseInvoiceLines.category,
      lineHt: schema.purchaseInvoiceLines.lineHt,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, a.inv.establishmentId),
        gt(schema.purchaseInvoices.invoiceDate, a.inv.countDate),
        lte(schema.purchaseInvoices.invoiceDate, b.inv.countDate),
        isNull(schema.purchaseInvoices.cancelledAt),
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
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const received = await dbx
    .select({
      category: schema.purchaseItems.category,
      quantity: OL.receivedQuantity,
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
        sql`NOT EXISTS (SELECT 1 FROM purchase_invoices pi WHERE pi.purchase_order_id = ${O.id} AND pi.cancelled_at IS NULL)`,
      ),
    );
  for (const r of received)
    if (r.quantity && r.price)
      get(r.category).purchases = get(r.category).purchases.add(Money.of(new D(r.quantity).times(r.price)));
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
    total: {
      opening: sum("opening"),
      purchases: sum("purchases"),
      transfers: sum("transfers"),
      closing: sum("closing"),
      consumption: sum("consumption"),
    },
  };
}

/* ───────────── Fiches techniques ───────────── */

export const COURSES = [
  { code: "entree", label: "Entrée" },
  { code: "plat", label: "Plat" },
  { code: "dessert", label: "Dessert" },
  { code: "boisson", label: "Boisson" },
  { code: "accompagnement", label: "Accompagnement" },
  { code: "preparation", label: "Préparation de base" },
] as const;

const allergenList = z
  .array(z.string())
  .max(14)
  .optional()
  .default([])
  .transform((v) => normalizeAllergens(v));

export const recipeSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    course: z.enum(COURSES.map((c) => c.code) as [string, ...string[]]),
    /** Catégorie de la carte (v0.221) ; vide = rangée automatiquement d'après le nom. Absente = inchangée. */
    categoryId: z.string().uuid().nullable().optional(),
    portions: z
      .string()
      .trim()
      .transform((v) => v.replace(",", "."))
      .refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number.parseFloat(v) > 0, "Nombre de portions invalide"),
    sellingPriceTtc: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v.replace(/[\s €]/g, "").replace(",", ".") : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Prix de vente invalide (ex. 18,50)"),
    vatRate: z.string().trim().default("0.10"),
    method: z
      .string()
      .trim()
      .max(5000)
      .optional()
      .nullable()
      .transform((v) => v || null),
    yieldQuantity: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v.replace(/\s/g, "").replace(",", ".") : null))
      .refine((v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)), "Rendement invalide (ex. 2,5)"),
    yieldUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .pipe(z.enum(YIELD_UNIT_CODES, { message: "Unité de rendement invalide" }).nullable()),
    steps: z
      .array(z.string().trim().max(1000))
      .max(50, "50 étapes au maximum")
      .optional()
      .default([])
      .transform((v) => v.filter(Boolean)),
    targetMarginPct: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v.replace(/[\s%]/g, "").replace(",", ".") : null))
      .refine((v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v), "Marge minimum invalide (entre 0 et 99 %)"),
    allergens: allergenList,
    allergenTraces: allergenList,
    /** Date d'effet d'une nouvelle composition (K-115) ; vide = aujourd'hui. Ignorée si la composition ne change pas. */
    effectiveFrom: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date d'effet au format AAAA-MM-JJ"),
    lines: z
      .array(
        z
          .object({
            itemId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            subRecipeId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            quantity: qtyStr,
            unit: z.string().min(1),
            /** Perte de préparation en % (vide = aucune) : la quantité saisie est alors nette. */
            wastePct: z
              .string()
              .optional()
              .nullable()
              .transform((v) => (v ? v.replace(/[\s%]/g, "").replace(",", ".") : null))
              .refine(
                (v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v),
                "Perte de préparation invalide (de 0 à 99 %)",
              )
              .transform((v) => (v === null || Number(v) === 0 ? null : v)),
          })
          .refine((l) => (l.itemId === null) !== (l.subRecipeId === null), "Ingrédient obligatoire"),
      )
      .max(100, "100 ingrédients au maximum"),
  })
  .refine((r) => (r.yieldQuantity === null) === (r.yieldUnit === null), {
    message: "Rendement : indiquez la quantité et l'unité",
    path: ["yieldQuantity"],
  })
  .refine((r) => r.yieldUnit === null || ["kg", "g", "L", "cl", "pièce"].includes(r.yieldUnit), {
    message: "Unité de rendement invalide",
    path: ["yieldUnit"],
  });
export type RecipeInput = z.input<typeof recipeSchema>;
type RecipeLineData = z.output<typeof recipeSchema>["lines"][number];

/**
 * Toutes les fiches de l'organisation avec leurs lignes (base du calcul des sous-recettes).
 * Ne vérifie aucun droit : l'appelant vérifie le droit (recipes.view ou stock.view). Filtre organization_id conservé.
 */
export async function loadRecipeGraphUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  const recipes = await dbx.select().from(schema.recipes).where(eq(schema.recipes.organizationId, ctx.organizationId));
  const lines = recipes.length
    ? await dbx
        .select()
        .from(schema.recipeLines)
        .where(eq(schema.recipeLines.organizationId, ctx.organizationId))
        .orderBy(asc(schema.recipeLines.position))
    : [];
  // HACCP-10 : lignes regroupées en une passe (plus de filtre par fiche, coût linéaire).
  const byRecipe = new Map<string, (typeof lines)[number][]>();
  for (const l of lines) {
    const list = byRecipe.get(l.recipeId);
    if (list) list.push(l);
    else byRecipe.set(l.recipeId, [l]);
  }
  return recipes.map((r) => ({ recipe: r, lines: byRecipe.get(r.id) ?? [] }));
}
const loadRecipeGraph = loadRecipeGraphUnchecked;

/**
 * Graphe des fiches (format GraphRecipe) et unités de stock des produits, pour l'éclatement des ventes (FIN-STOCK-004).
 * Ne vérifie aucun droit : l'appelant vérifie le droit. Fiches archivées comprises (une correspondance peut y pointer).
 */
/** Colonnes utiles pour ramener une quantité de fiche à l'unité d'achat (contenance comprise, lue dans le nom au besoin). */
const ITEM_UNIT_COLS = {
  id: schema.purchaseItems.id,
  name: schema.purchaseItems.name,
  unit: schema.purchaseItems.unit,
  netQuantity: schema.purchaseItems.netQuantity,
  netUnit: schema.purchaseItems.netUnit,
};

export async function recipeGraphMaps(ctx: AccessContext, dbx: DB = defaultDb) {
  const [graph, versions] = await Promise.all([
    loadRecipeGraphUnchecked(ctx, dbx),
    loadRecipeVersionsUnchecked(ctx, dbx),
  ]);
  const items = await dbx
    .select(ITEM_UNIT_COLS)
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.organizationId, ctx.organizationId));
  return {
    graph: new Map(graph.map((g) => [g.recipe.id, { ...g.recipe, lines: g.lines } as GraphRecipe])),
    recipes: new Map(graph.map((g) => [g.recipe.id, g.recipe])),
    items: new Map(items.map((i) => [i.id, { unit: i.unit, content: resolveItemContent(i) }])),
    versions,
  };
}

/** Versions des fiches de l'organisation (K-115), par fiche. Ne vérifie aucun droit : l'appelant le fait. */
export async function loadRecipeVersionsUnchecked(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<Map<string, RecipeVersionInput[]>> {
  const V = schema.recipeVersions;
  const rows = await dbx
    .select()
    .from(V)
    .where(eq(V.organizationId, ctx.organizationId))
    .orderBy(asc(V.recipeId), asc(V.version));
  const out = new Map<string, RecipeVersionInput[]>();
  for (const r of rows) {
    const xs = out.get(r.recipeId) ?? [];
    xs.push({
      recipeId: r.recipeId,
      version: r.version,
      effectiveFrom: r.effectiveFrom,
      portions: r.portions,
      yieldQuantity: r.yieldQuantity,
      yieldUnit: r.yieldUnit,
      lines: r.lines,
    });
    out.set(r.recipeId, xs);
  }
  return out;
}

/** Composition comparable (portions, rendement, lignes dans l'ordre, quantités normalisées). */
const compositionKey = (c: {
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  lines: readonly {
    itemId: string | null;
    subRecipeId: string | null;
    quantity: string;
    unit: string;
    wastePct?: string | null;
  }[];
}) =>
  JSON.stringify([
    new D(c.portions).toString(),
    c.yieldQuantity ? new D(c.yieldQuantity).toString() : null,
    c.yieldUnit,
    c.lines.map((l) => [
      l.itemId,
      l.subRecipeId,
      new D(l.quantity).toString(),
      l.unit,
      ...(l.wastePct ? [new D(l.wastePct).toString()] : []),
    ]),
  ]);

/** Historique des versions d'une fiche, de la plus récente à la plus ancienne. */
export async function recipeVersionHistory(ctx: AccessContext, recipeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(recipeId)) return [];
  const V = schema.recipeVersions;
  return dbx
    .select({
      id: V.id,
      version: V.version,
      effectiveFrom: V.effectiveFrom,
      portions: V.portions,
      lineCount: sql<number>`jsonb_array_length(${V.lines})::int`,
      createdAt: V.createdAt,
      createdBy: schema.users.displayName,
    })
    .from(V)
    .leftJoin(schema.users, eq(schema.users.id, V.createdBy))
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.recipeId, recipeId)))
    .orderBy(desc(V.version));
}

async function validateRecipeLines(ctx: AccessContext, recipeId: string | null, lines: RecipeLineData[], dbx: DB) {
  if (!lines.length) return;
  const itemIds = lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
  const items = itemIds.length
    ? await dbx
        .select(ITEM_UNIT_COLS)
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const graph = lines.some((l) => l.subRecipeId) ? await loadRecipeGraph(ctx, dbx) : [];
  const recipesById = new Map(graph.map((g) => [g.recipe.id, g.recipe]));
  const plain = graph.map((g) => ({ id: g.recipe.id, lines: g.lines }));
  if (recipeId) {
    const me = plain.find((g) => g.id === recipeId);
    if (me) me.lines = lines.map((l) => ({ ...l, recipeId })) as typeof me.lines;
  }
  lines.forEach((l, i) => {
    if (toDecimal(l.quantity, "quantité").lte(0)) throw new StockError(`Ingrédient ${i + 1} : quantité nulle.`);
    if (l.itemId) {
      const it = byId.get(l.itemId);
      if (!it) throw new StockError(`Ingrédient ${i + 1} inconnu.`);
      const issue = conversionIssue(l.unit, it.unit, resolveItemContent(it));
      if (issue) throw new StockError(conversionIssueMessage(issue, it.name, it.unit, l.unit));
      return;
    }
    const sub = recipesById.get(l.subRecipeId!);
    if (!sub) throw new StockError(`Ingrédient ${i + 1} : préparation inconnue.`);
    if (recipeId && createsCycle(plain, recipeId, sub.id))
      throw new StockError(
        `« ${sub.name} » utilise déjà cette fiche : une préparation ne peut pas s'utiliser elle-même.`,
      );
    if (!subRecipeUnits(sub).includes(l.unit))
      throw new StockError(
        `« ${sub.name} » s'utilise en ${subRecipeUnits(sub).join(", ")} : unité ${l.unit} impossible.`,
      );
    if (recipeDepth(plain, sub.id) >= MAX_RECIPE_DEPTH)
      throw new StockError(
        `« ${sub.name} » contient trop de niveaux de préparations (${MAX_RECIPE_DEPTH} au maximum).`,
      );
  });
}

export async function saveRecipe(ctx: AccessContext, id: string | null, input: RecipeInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  const data = recipeSchema.parse(input);
  const vat = parseVatRate(data.vatRate);
  let before: typeof schema.recipes.$inferSelect | undefined;
  if (id) {
    if (!isUuid(id)) throw new StockError("Fiche introuvable.");
    [before] = await dbx
      .select()
      .from(schema.recipes)
      .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
    if (!before) throw new StockError("Fiche introuvable.");
  }
  await validateRecipeLines(ctx, id, data.lines, dbx);
  if (data.categoryId) await assertRecipeCategory(ctx, data.categoryId, dbx);
  if (id && before && before.yieldUnit !== data.yieldUnit) {
    // Les fiches qui utilisent celle-ci au poids/volume doivent rester cohérentes.
    const users = await dbx
      .select({ unit: schema.recipeLines.unit, name: schema.recipes.name })
      .from(schema.recipeLines)
      .innerJoin(schema.recipes, eq(schema.recipes.id, schema.recipeLines.recipeId))
      .where(eq(schema.recipeLines.subRecipeId, id));
    const ok = subRecipeUnits({ yieldQuantity: data.yieldQuantity, yieldUnit: data.yieldUnit });
    const broken = users.find((u) => !ok.includes(u.unit));
    if (broken)
      throw new StockError(
        `« ${broken.name} » utilise cette préparation en ${broken.unit} : gardez une unité de rendement compatible.`,
      );
  }
  const values = {
    name: data.name,
    course: data.course,
    portions: data.portions,
    sellingPriceTtc: data.sellingPriceTtc,
    vatRate: vat.toFixed(4),
    method: data.method,
    yieldQuantity: data.yieldQuantity,
    yieldUnit: data.yieldUnit,
    steps: data.steps,
    targetMarginPct: data.targetMarginPct,
    allergens: data.allergens,
    allergenTraces: data.allergenTraces,
    updatedAt: new Date(),
    ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
  };
  const day = parisToday();
  if (data.effectiveFrom && data.effectiveFrom > day)
    throw new StockError("La date d'effet ne peut pas être dans le futur.");
  const composition = {
    portions: data.portions,
    yieldQuantity: data.yieldQuantity,
    yieldUnit: data.yieldUnit,
    lines: data.lines.map((l) => ({
      itemId: l.itemId,
      subRecipeId: l.subRecipeId,
      quantity: l.quantity,
      unit: l.unit,
      ...(l.wastePct ? { wastePct: l.wastePct } : {}),
    })),
  };
  try {
    return await dbx.transaction(async (tx) => {
      const V = schema.recipeVersions;
      const oldLines = id
        ? await tx
            .select()
            .from(schema.recipeLines)
            .where(eq(schema.recipeLines.recipeId, id))
            .orderBy(asc(schema.recipeLines.position))
        : [];
      const [row] = id
        ? await tx
            .update(schema.recipes)
            .set(values)
            .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)))
            .returning()
        : await tx
            .insert(schema.recipes)
            .values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId })
            .returning();
      await tx.delete(schema.recipeLines).where(eq(schema.recipeLines.recipeId, row!.id));
      if (data.lines.length)
        await tx.insert(schema.recipeLines).values(
          data.lines.map((l, i) => ({
            organizationId: ctx.organizationId,
            recipeId: row!.id,
            position: i + 1,
            ...l,
          })),
        );
      // Versions (K-115) : la composition précédente reste appliquée aux ventes antérieures à la date d'effet.
      let version: { version: number; effectiveFrom: string | null } | null = null;
      if (!id) {
        await tx.insert(V).values({
          organizationId: ctx.organizationId,
          recipeId: row!.id,
          version: 1,
          effectiveFrom: null,
          ...composition,
          createdBy: ctx.userId,
        });
        version = { version: 1, effectiveFrom: null };
      } else {
        let [last] = await tx
          .select()
          .from(V)
          .where(and(eq(V.organizationId, ctx.organizationId), eq(V.recipeId, id)))
          .orderBy(desc(V.version))
          .limit(1)
          .for("update");
        if (!last) {
          // Fiche sans historique (créée hors formulaire) : sa composition d'avant devient la version d'origine.
          [last] = await tx
            .insert(V)
            .values({
              organizationId: ctx.organizationId,
              recipeId: id,
              version: 1,
              effectiveFrom: null,
              portions: before!.portions,
              yieldQuantity: before!.yieldQuantity,
              yieldUnit: before!.yieldUnit,
              lines: oldLines.map((l) => ({
                itemId: l.itemId,
                subRecipeId: l.subRecipeId,
                quantity: l.quantity,
                unit: l.unit,
                ...(l.wastePct ? { wastePct: l.wastePct } : {}),
              })),
              createdBy: before!.createdBy,
            })
            .returning();
        }
        if (compositionKey(last!) !== compositionKey(composition)) {
          const from = data.effectiveFrom ?? day;
          if (last!.effectiveFrom && from < last!.effectiveFrom)
            throw new StockError(
              `Date d'effet : le ${frDate(last!.effectiveFrom)} au plus tôt (version ${last!.version} en vigueur depuis cette date).`,
            );
          if (last!.effectiveFrom === from) {
            await tx
              .update(V)
              .set({ ...composition, createdBy: ctx.userId, createdAt: new Date() })
              .where(eq(V.id, last!.id));
            version = { version: last!.version, effectiveFrom: from };
          } else {
            await tx.insert(V).values({
              organizationId: ctx.organizationId,
              recipeId: id,
              version: last!.version + 1,
              effectiveFrom: from,
              ...composition,
              createdBy: ctx.userId,
            });
            version = { version: last!.version + 1, effectiveFrom: from };
          }
        }
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: id ? "recipe.update" : "recipe.create",
        entityType: "recipe",
        entityId: row!.id,
        before,
        after: { ...row, lines: data.lines, version },
      });
      return row!;
    });
  } catch (e) {
    if (/recipes_org_name_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
      throw new StockError("Une fiche technique porte déjà ce nom.");
    throw e;
  }
}

/** Duplique une fiche (lignes, étapes, allergènes ajoutés) sous un nouveau nom libre. */
export async function duplicateRecipe(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(id)) throw new StockError("Fiche introuvable.");
  const [r] = await dbx
    .select()
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
  if (!r) throw new StockError("Fiche introuvable.");
  const lines = await dbx
    .select()
    .from(schema.recipeLines)
    .where(eq(schema.recipeLines.recipeId, id))
    .orderBy(asc(schema.recipeLines.position));
  const taken = new Set(
    (
      await dbx
        .select({ name: schema.recipes.name })
        .from(schema.recipes)
        .where(eq(schema.recipes.organizationId, ctx.organizationId))
    ).map((x) => x.name.toLowerCase()),
  );
  let name = `${r.name} (copie)`.slice(0, 120);
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${r.name} (copie ${n})`.slice(0, 120);
  return dbx.transaction(async (tx) => {
    const { id: _id, createdAt: _c, archivedAt: _a, createdBy: _b, updatedAt: _u, name: _n, ...rest } = r;
    const [row] = await tx
      .insert(schema.recipes)
      .values({ ...rest, name, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    if (lines.length)
      await tx.insert(schema.recipeLines).values(
        lines.map((l) => ({
          organizationId: ctx.organizationId,
          recipeId: row!.id,
          position: l.position,
          itemId: l.itemId,
          subRecipeId: l.subRecipeId,
          quantity: l.quantity,
          unit: l.unit,
          wastePct: l.wastePct,
        })),
      );
    await tx.insert(schema.recipeVersions).values({
      organizationId: ctx.organizationId,
      recipeId: row!.id,
      version: 1,
      effectiveFrom: null,
      portions: r.portions,
      yieldQuantity: r.yieldQuantity,
      yieldUnit: r.yieldUnit,
      lines: lines.map((l) => ({
        itemId: l.itemId,
        subRecipeId: l.subRecipeId,
        quantity: l.quantity,
        unit: l.unit,
        ...(l.wastePct ? { wastePct: l.wastePct } : {}),
      })),
      createdBy: ctx.userId,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe.duplicate",
      entityType: "recipe",
      entityId: row!.id,
      after: { from: id, name },
    });
    return row!;
  });
}

export async function setRecipeArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(id)) throw new StockError("Fiche introuvable.");
  const r = await dbx
    .update(schema.recipes)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)))
    .returning({ id: schema.recipes.id });
  if (!r.length) throw new StockError("Fiche introuvable.");
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: archived ? "recipe.archive" : "recipe.restore",
    entityType: "recipe",
    entityId: id,
  });
}

type RecipeRow = typeof schema.recipes.$inferSelect;
type PriceInfo = { price: string; date: string; supplier: string; source: PriceSource };
export type RecipeLineView = {
  line: typeof schema.recipeLines.$inferSelect;
  /** Produit acheté ou préparation (sous-recette). */
  kind: "item" | "recipe";
  name: string;
  /** Unité d'achat du produit, ou unité de base de la préparation (portion / rendement). */
  itemUnit: string;
  price: PriceInfo | null;
  allergens: { contains: string[]; traces: string[] };
};

/**
 * Prix actuels des produits (même règle que le coût des fiches) : base du coût d'une version de fiche (K-115).
 * Ne vérifie aucun droit : l'appelant le fait.
 */
export async function recipeCostItemsUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  const items = await dbx
    .select(ITEM_UNIT_COLS)
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.organizationId, ctx.organizationId));
  const prices = items.length
    ? await lastPricesUnchecked(
        ctx,
        await accessibleEstablishmentIds(ctx, dbx),
        null,
        items.map((i) => i.id),
        dbx,
        { preferNewerCatalog: true, excludeTransfers: true },
      )
    : new Map();
  return new Map(
    items.map((i) => [i.id, { unit: i.unit, content: resolveItemContent(i), price: prices.get(i.id)?.price ?? null }]),
  );
}

/**
 * Prix des articles connus à une date (FIN-014) : dernier prix d'achat (facture, réception, Pennylane) daté au plus tard
 * ce jour-là. Un article encore jamais acheté à cette date prend son prix actuel, compté dans `fallback` pour le signaler.
 */
export async function recipeCostItemsAtUnchecked(
  ctx: AccessContext,
  asOf: string,
  current: Awaited<ReturnType<typeof recipeCostItemsUnchecked>>,
  dbx: DB = defaultDb,
) {
  const ids = [...current.keys()];
  const prices = ids.length
    ? await lastPricesUnchecked(ctx, await accessibleEstablishmentIds(ctx, dbx), asOf, ids, dbx, {
        excludeTransfers: true,
      })
    : new Map();
  const fallback = new Set<string>();
  const items = new Map(
    [...current].map(([id, it]) => {
      const p = prices.get(id)?.price ?? null;
      if (p === null && it.price !== null) fallback.add(id);
      return [id, { unit: it.unit, content: it.content, price: p ?? it.price }];
    }),
  );
  return { items, fallback };
}

/** Calcule coûts et allergènes des fiches demandées, sous-recettes comprises. */
async function costRecipes(ctx: AccessContext, wanted: RecipeRow[], dbx: DB) {
  if (!wanted.length) return [];
  const graph = await loadRecipeGraph(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select()
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const prices = await lastPricesUnchecked(ctx, await accessibleEstablishmentIds(ctx, dbx), null, itemIds, dbx, {
    preferNewerCatalog: true,
    excludeTransfers: true,
  });
  const costs = costRecipeGraph(
    graph.map((g) => ({ ...g.recipe, lines: g.lines })),
    new Map(
      items.map((i) => [
        i.id,
        { unit: i.unit, content: resolveItemContent(i), price: prices.get(i.id)?.price ?? null },
      ]),
    ),
  );
  const recipesById = new Map(graph.map((g) => [g.recipe.id, g]));

  // Allergènes : ceux des produits, des préparations (récursif) et ceux ajoutés à la fiche.
  const allergenMemo = new Map<string, { contains: string[]; traces: string[] }>();
  const allergensOf = (rid: string, seen: Set<string> = new Set()): { contains: string[]; traces: string[] } => {
    const memo = allergenMemo.get(rid);
    if (memo) return memo;
    const g = recipesById.get(rid);
    if (!g || seen.has(rid)) return { contains: [], traces: [] };
    const next = new Set(seen).add(rid);
    const merged = mergeAllergens([
      { contains: g.recipe.allergens, traces: g.recipe.allergenTraces },
      ...g.lines.map((l) =>
        l.itemId
          ? {
              contains: itemsById.get(l.itemId)?.allergens ?? [],
              traces: itemsById.get(l.itemId)?.allergenTraces ?? [],
            }
          : allergensOf(l.subRecipeId!, next),
      ),
    ]);
    allergenMemo.set(rid, merged);
    return merged;
  };

  return wanted.map((r) => {
    const own = recipesById.get(r.id)?.lines ?? [];
    const lines: RecipeLineView[] = own.map((l) => {
      if (l.itemId) {
        const it = itemsById.get(l.itemId);
        return {
          line: l,
          kind: "item",
          name: it?.name ?? "Produit inconnu",
          itemUnit: it?.unit ?? l.unit,
          price: prices.get(l.itemId) ?? null,
          allergens: { contains: it?.allergens ?? [], traces: it?.allergenTraces ?? [] },
        };
      }
      const sub = recipesById.get(l.subRecipeId!)?.recipe;
      return {
        line: l,
        kind: "recipe",
        name: sub?.name ?? "Préparation inconnue",
        itemUnit: l.unit === PORTION_UNIT ? PORTION_UNIT : (sub?.yieldUnit ?? l.unit),
        price: null,
        allergens: allergensOf(l.subRecipeId!),
      };
    });
    const cost = costs.get(r.id)!;
    const usedBy = graph
      .filter((g) => g.lines.some((l) => l.subRecipeId === r.id))
      .map((g) => ({ id: g.recipe.id, name: g.recipe.name }));
    return { recipe: r, lines, cost, shares: costShares(cost.lineCosts), allergens: allergensOf(r.id), usedBy };
  });
}

export async function listRecipes(ctx: AccessContext, opts: { includeArchived?: boolean } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const rows = await dbx
    .select()
    .from(schema.recipes)
    .where(
      and(
        eq(schema.recipes.organizationId, ctx.organizationId),
        opts.includeArchived ? undefined : isNull(schema.recipes.archivedAt),
      ),
    )
    .orderBy(asc(schema.recipes.course), asc(sql`lower(${schema.recipes.name})`));
  return costRecipes(ctx, rows, dbx);
}

export async function getRecipe(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(id)) return null;
  const [r] = await dbx
    .select()
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
  return r ? (await costRecipes(ctx, [r], dbx))[0]! : null;
}

/** Marge brute minimum par défaut quand une fiche n'en précise pas (soit un food cost de 30 %). */
export const DEFAULT_TARGET_MARGIN_PCT = "70";

/** Seuil indicatif de coût matière au-delà duquel une fiche est signalée (en % du prix de vente HT). */
export const FOOD_COST_ALERT_PCT = new D(32);

/** Articles proposables comme ingrédients, avec leur dernier prix connu (tous établissements accessibles). */
export async function recipeItemOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const items = await listItems(ctx, dbx);
  const prices = await lastPricesUnchecked(
    ctx,
    await accessibleEstablishmentIds(ctx, dbx),
    null,
    items.map((i) => i.id),
    dbx,
    { preferNewerCatalog: true, excludeTransfers: true },
  );
  return items.map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unit,
    content: resolveItemContent(i),
    price: prices.get(i.id)?.price ?? null,
    allergens: i.allergens,
    allergenTraces: i.allergenTraces,
  }));
}

/** Préparations proposables comme sous-recettes : coût par unité de base, unités possibles. */
export async function subRecipeOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const all = await listRecipes(ctx, {}, dbx);
  return all.map((r) => ({
    id: r.recipe.id,
    name: r.recipe.name,
    course: r.recipe.course,
    units: subRecipeUnits(r.recipe),
    portions: r.recipe.portions,
    yieldQuantity: r.recipe.yieldQuantity,
    yieldUnit: r.recipe.yieldUnit,
    totalCost: r.cost.totalCost?.amount.toString() ?? null,
    /** Fiches qui utilisent déjà celle-ci (pour éviter de proposer une boucle). */
    subIds: r.lines.filter((l) => l.kind === "recipe").map((l) => l.line.subRecipeId!),
    allergens: r.allergens.contains,
    allergenTraces: r.allergens.traces,
  }));
}

/**
 * Carte vendue (fiches non archivées avec un prix de vente, hors préparations de base) et allergènes calculés depuis les
 * produits et sous-recettes. Sert au préremplissage des affiches clients (prix, allergènes).
 * Ne vérifie aucun droit : l'appelant le fait (compliance.view).
 */
export async function soldMenuUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({
          id: schema.purchaseItems.id,
          allergens: schema.purchaseItems.allergens,
          traces: schema.purchaseItems.allergenTraces,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const byId = new Map(graph.map((g) => [g.recipe.id, g]));
  const memo = new Map<string, { contains: string[]; traces: string[] }>();
  const allergensOf = (rid: string, seen: Set<string> = new Set()): { contains: string[]; traces: string[] } => {
    const m = memo.get(rid);
    if (m) return m;
    const g = byId.get(rid);
    if (!g || seen.has(rid)) return { contains: [], traces: [] };
    const next = new Set(seen).add(rid);
    const merged = mergeAllergens([
      { contains: g.recipe.allergens, traces: g.recipe.allergenTraces },
      ...g.lines.map((l) =>
        l.itemId
          ? { contains: itemsById.get(l.itemId)?.allergens ?? [], traces: itemsById.get(l.itemId)?.traces ?? [] }
          : l.subRecipeId
            ? allergensOf(l.subRecipeId, next)
            : { contains: [], traces: [] },
      ),
    ]);
    memo.set(rid, merged);
    return merged;
  };
  const order = new Map<string, number>(COURSES.map((c, i) => [c.code, i]));
  return graph
    .filter((g) => !g.recipe.archivedAt && g.recipe.sellingPriceTtc !== null && g.recipe.course !== "preparation")
    .map((g) => ({
      name: g.recipe.name,
      course: g.recipe.course,
      courseLabel: COURSES.find((c) => c.code === g.recipe.course)?.label ?? g.recipe.course,
      priceTtc: g.recipe.sellingPriceTtc!,
      allergens: allergensOf(g.recipe.id),
    }))
    .sort((a, b) => (order.get(a.course) ?? 99) - (order.get(b.course) ?? 99) || a.name.localeCompare(b.name, "fr"));
}

/**
 * Mise en place (audit 60 métiers A-45, v0.562) : plats vendus de la carte et calcul des préparations et produits pour
 * les couverts prévus saisis par le chef. Lecture seule, aucune écriture.
 */
export async function productionPlan(
  ctx: AccessContext,
  plan: { recipeId: string; servings: number }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.view");
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const dishes = graph
    .filter((g) => !g.recipe.archivedAt && g.recipe.sellingPriceTtc !== null && g.recipe.course !== "preparation")
    .map((g) => ({ id: g.recipe.id, name: g.recipe.name, course: g.recipe.course, portions: g.recipe.portions }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const sold = new Set(dishes.map((d) => d.id));
  const result = productionList(
    graph.map((g) => ({
      id: g.recipe.id,
      name: g.recipe.name,
      portions: g.recipe.portions,
      yieldQuantity: g.recipe.yieldQuantity,
      yieldUnit: g.recipe.yieldUnit,
    })),
    graph.flatMap((g) => g.lines),
    items,
    plan.filter((p) => sold.has(p.recipeId)).slice(0, 300),
  );
  return { dishes, result };
}
