import { createHash } from "node:crypto";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { anyUuid } from "@/lib/db/uuid-list";
import { eq, and, inArray, isNull, gt, lte, sql, desc, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { addDays, D } from "@/lib/finance";
import { lastTransferPricesUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import { parisToday } from "@/lib/services/purchasing/stock-commun";

/** Fenêtre de la 1re lecture des derniers prix reçus (PERF-01) : au-delà, seuls les articles sans prix récent sont relus. */
const RECENT_PRICE_DAYS = 120;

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
