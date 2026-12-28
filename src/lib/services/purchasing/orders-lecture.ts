import { ordreNom } from "@/lib/db/contient";
import { unpricedLinesSql } from "@/lib/purchasing/unpriced-sql";
import { reusableComment } from "@/lib/purchasing/order-note";
import { archivedNote, isUnpriced, unpricedNote } from "@/lib/purchasing/unpriced-note";
import { trouveMots } from "@/lib/format/sans-accent";
import { orderPack, amountInCurrentPack } from "@/lib/purchasing/pack-count";
import {
  dayAdd,
  MAX_COVERAGE_DAYS,
  stillComingFrom,
  hasRhythm,
  isDeliverable,
  earliestDelivery,
} from "@/lib/purchasing/order-day";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { todayParis } from "@/lib/web/scope";
import { francoOf, francoStatus } from "@/lib/purchasing/franco";
import {
  closedLineUnit,
  unitsBeforeChangeUnchecked,
  type UnitChange,
} from "@/lib/services/purchasing/purchases-commun";
import { customerRefFor } from "@/lib/services/purchasing/supplier-customer-refs";
import { z } from "zod";
import { sql, eq, and, isNotNull, isNull, inArray, desc, asc, gte, ne } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, packsFor } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers";
import { type PriceSource } from "@/lib/services/purchasing/stock";
import {
  today,
  isUuid,
  type OrderStatus,
  loadOrder,
  mustLoad,
  isoDate,
  OrderError,
} from "@/lib/services/purchasing/orders-commun";
import {
  francoLinesOf,
  orderCustomerRef,
  holdItemsUnchecked,
  createOrder,
  orderPacksUnchecked,
  saveOrderDraft,
} from "@/lib/services/purchasing/orders";
import { dateFr } from "@/lib/format/premier-du-mois";

/* ───────────── Lecture ───────────── */

/** Jours où le restaurant est noté fermé (congés, travaux), pour prévenir quand une livraison y tombe (C03-311). */
export async function closedDeliveryDays(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const period = { from: today, to: dayAdd(today, MAX_COVERAGE_DAYS) };
  return (await enteredClosuresUnchecked(ctx, [establishmentId], period, dbx)).map((c) => c.date);
}

export async function listOrders(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { status?: string; supplierId?: string; byDate?: boolean; limit?: number; q?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const t = today();
  const filter = and(
    eq(schema.purchaseOrders.organizationId, ctx.organizationId),
    inArray(schema.purchaseOrders.establishmentId, establishmentIds),
    opts.status === "ouvertes"
      ? inArray(schema.purchaseOrders.status, ["draft", "sent", "confirmed"])
      : opts.status === "a_recevoir"
        ? inArray(schema.purchaseOrders.status, ["sent", "confirmed"])
        : opts.status === "bon"
          ? hasNotePhoto()
          : opts.status
            ? eq(schema.purchaseOrders.status, opts.status)
            : undefined,
    opts.supplierId && isUuid(opts.supplierId) ? eq(schema.purchaseOrders.supplierId, opts.supplierId) : undefined,
  );
  const recent = desc(sql`coalesce(${schema.purchaseOrders.orderedAt}, ${schema.purchaseOrders.createdAt})`);
  // Recherche : quatre colonnes légères pour trouver, puis seulement les commandes affichées (C03-256).
  let found: string[] | null = null;
  if (opts.q?.trim()) {
    const light = await dbx
      .select({
        id: schema.purchaseOrders.id,
        supplier: schema.suppliers.name,
        number: schema.purchaseOrders.number,
        note: schema.purchaseOrders.deliveryNoteNumber,
      })
      .from(schema.purchaseOrders)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
      .where(filter)
      .orderBy(recent);
    found = light
      .filter((o) => trouveMots(`${o.supplier} ${o.number ?? ""} ${o.note ?? ""}`, opts.q!))
      .slice(0, opts.limit && opts.limit > 0 ? opts.limit : undefined)
      .map((o) => o.id);
    if (!found.length) return [];
  }
  const query = dbx
    .select({
      order: schema.purchaseOrders,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      invoiceId: schema.purchaseInvoices.id,
      lineCount: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${schema.purchaseOrders.id})`,
      unpriced: unpricedLinesSql(),
    })
    .from(schema.purchaseOrders)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseOrders.establishmentId))
    .leftJoin(
      schema.purchaseInvoices,
      and(
        eq(schema.purchaseInvoices.purchaseOrderId, schema.purchaseOrders.id),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
      ),
    )
    .where(found ? and(filter, inArray(schema.purchaseOrders.id, found)) : filter)
    .orderBy(
      ...(opts.byDate
        ? // Historique (v0.196) : de la plus récente à la plus ancienne, date de commande (ou de création pour un brouillon).
          [recent]
        : [
            sql`case ${schema.purchaseOrders.status} when 'draft' then 0 when 'sent' then 1 when 'confirmed' then 1 else 2 end`,
            desc(schema.purchaseOrders.expectedDate),
            desc(schema.purchaseOrders.createdAt),
          ]),
    )
    .$dynamic();
  // Historique long (12 mois, 20 restaurants) : la page n'affiche que les plus récentes, le reste à la demande.
  const rows = await (opts.limit && opts.limit > 0 ? query.limit(opts.limit) : query);
  return rows.map((r) => ({
    ...r,
    late: (r.order.status === "sent" || r.order.status === "confirmed") && r.order.expectedDate < t,
    daysLate: Math.max(0, Math.round((Date.parse(t) - Date.parse(r.order.expectedDate)) / 86_400_000)),
  }));
}

const hasNotePhoto = () =>
  sql`exists (select 1 from ${schema.deliveryNoteScans} n where n.order_id = ${schema.purchaseOrders.id} and n.organization_id = ${schema.purchaseOrders.organizationId})`;

/** Commandes dont le bon de livraison a été photographié ou joint : onglet « Bons en photo » de l'historique (tour 96). */
export async function ordersWithNotePhoto(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return new Set();
  const O = schema.purchaseOrders;
  const rows = await dbx
    .select({ id: O.id })
    .from(O)
    .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.establishmentId, establishmentIds), hasNotePhoto()));
  return new Set(rows.map((r) => r.id));
}

/** Nombre de commandes par statut (onglets de l'historique). */
export async function orderCounts(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<Record<OrderStatus, number>> {
  assertPermission(ctx, "purchases.view");
  const out: Record<OrderStatus, number> = { draft: 0, sent: 0, confirmed: 0, received: 0, cancelled: 0 };
  if (!establishmentIds.length) return out;
  const O = schema.purchaseOrders;
  const rows = await dbx
    .select({ status: O.status, n: sql<number>`count(*)::int` })
    .from(O)
    .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.establishmentId, establishmentIds)))
    .groupBy(O.status);
  for (const r of rows) out[r.status as OrderStatus] = r.n;
  return out;
}

/**
 * Brouillons à finir pour l'accueil Achats (Jonas 19/12/2026 : « pourquoi 1 brouillon, j'ai rien »). Le compteur de
 * l'accueil ne compte plus que les brouillons qui ont au moins une ligne : un bon ouvert puis abandonné sans produit
 * (« Nouvelle commande » puis retour) n'est pas une commande en cours. Chaque brouillon a son lien direct, car la tuile
 * Commander ouvre le catalogue, où les brouillons ne se voient pas. Les bons d'une commande groupée restent dans l'onglet
 * Brouillons de l'historique.
 */
export async function draftsToFinish(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<{ id: string; supplierName: string; establishmentId: string; lines: number }[]> {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const O = schema.purchaseOrders;
  const L = schema.purchaseOrderLines;
  const lines = sql<number>`(SELECT count(*)::int FROM ${L} WHERE ${L.orderId} = ${O.id})`;
  const rows = await dbx
    .select({ id: O.id, supplierName: schema.suppliers.name, establishmentId: O.establishmentId, lines })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, establishmentIds),
        eq(O.status, "draft"),
        isNull(O.groupId),
        isNull(schema.suppliers.archivedAt),
      ),
    )
    .orderBy(desc(O.updatedAt));
  return rows.filter((r) => r.lines > 0);
}

/**
 * Référence à écrire sur un bon pour CE fournisseur : celle de sa mercuriale, sinon celle de la fiche produit si la fiche
 * désigne ce fournisseur (ou aucun). Jamais la référence d'un autre fournisseur : il préparerait un autre article.
 */
export async function orderLineRefs(
  ctx: AccessContext,
  supplierId: string,
  lines: readonly {
    line: { itemId: string };
    unit: string;
    supplierRef: string | null;
    defaultSupplierId: string | null;
  }[],
  dbx: DB = defaultDb,
): Promise<Map<string, string | null>> {
  const offers = await offerPricesFor(
    ctx,
    supplierId,
    lines.map((l) => ({ id: l.line.itemId, unit: l.unit, supplierRef: l.supplierRef })),
    dbx,
  );
  const keyOf = (itemId: string, ref: string) => `${itemId}|${ref.trim().toLowerCase()}`;
  // Fiche sans fournisseur : sa référence peut venir d'un ancien, dont l'offre a été retirée depuis (CMD-342).
  const orphans = lines.filter((l) => l.supplierRef && !l.defaultSupplierId && !offers.get(l.line.itemId)?.supplierRef);
  const O = schema.supplierOffers;
  const elsewhere = new Set(
    orphans.length
      ? (
          await dbx
            .select({ itemId: O.itemId, ref: O.supplierRef })
            .from(O)
            .where(
              and(
                eq(O.organizationId, ctx.organizationId),
                ne(O.supplierId, supplierId),
                isNotNull(O.supplierRef),
                inArray(O.itemId, [...new Set(orphans.map((l) => l.line.itemId))]),
              ),
            )
        ).map((o) => keyOf(o.itemId, o.ref!))
      : [],
  );
  const sheetRef = (l: (typeof lines)[number]) =>
    l.defaultSupplierId === supplierId ||
    (!l.defaultSupplierId && l.supplierRef && !elsewhere.has(keyOf(l.line.itemId, l.supplierRef)))
      ? l.supplierRef
      : null;
  return new Map(lines.map((l) => [l.line.itemId, offers.get(l.line.itemId)?.supplierRef || sheetRef(l)]));
}

export async function getOrder(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, id, dbx);
  if (!o) return null;
  const [sup] = await dbx.select().from(schema.suppliers).where(eq(schema.suppliers.id, o.supplierId));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, o.establishmentId));
  const rawLines = await dbx
    .select({
      line: schema.purchaseOrderLines,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
      family: schema.purchaseItems.family,
      supplierRef: schema.purchaseItems.supplierRef,
      defaultSupplierId: schema.purchaseItems.defaultSupplierId,
      vatRate: schema.purchaseItems.vatRate,
      archivedAt: schema.purchaseItems.archivedAt,
      convertedAt: schema.purchaseItems.unitConvertedAt,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, id))
    .orderBy(asc(schema.purchaseOrderLines.position));
  // Bon clos avant que le produit passe au litre : « 3 fûts à 51 € » s'affichait « 3 L à 51 € / L » (CMD-325).
  const past = ["received", "cancelled"].includes(o.status)
    ? await unitsBeforeChangeUnchecked(
        ctx.organizationId,
        rawLines.flatMap((l) => (l.convertedAt && l.line.createdAt < l.convertedAt ? [l.line.itemId] : [])),
        dbx,
      )
    : new Map<string, UnitChange>();
  const refs = await orderLineRefs(ctx, o.supplierId, rawLines, dbx);
  const lines = rawLines.map(({ defaultSupplierId: _habitual, convertedAt: _converted, ...l }) => ({
    ...l,
    unit: closedLineUnit(o, l.line, l.unit, past.get(l.line.itemId)),
    supplierRef: refs.get(l.line.itemId) ?? null,
  }));
  const [invoice] = await dbx
    .select({ id: schema.purchaseInvoices.id, number: schema.purchaseInvoices.invoiceNumber })
    .from(schema.purchaseInvoices)
    .where(
      and(
        eq(schema.purchaseInvoices.purchaseOrderId, id),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
      ),
    );
  const franco = francoOf(sup!);
  const francoState =
    franco && o.status === "draft" && !o.groupId ? francoStatus(franco, await francoLinesOf(dbx, id)) : null;
  const belowMinimum = francoState ? !francoState.ok : false;
  const currentRef = await customerRefFor(dbx, ctx.organizationId, o.establishmentId, o.supplierId);
  const customerRef = orderCustomerRef(o, currentRef);
  return {
    order: o,
    supplier: sup!,
    establishmentName: est?.name ?? "",
    customerRef,
    /** Numéro de l'établissement changé depuis l'envoi : le bon garde celui qui a été transmis (affiché pour contrôle). */
    customerRefChanged: o.sentCustomerRef !== null && o.status !== "draft" && (currentRef ?? "") !== o.sentCustomerRef,
    currentCustomerRef: currentRef,
    lines,
    invoice: invoice ?? null,
    belowMinimum,
    franco,
    francoReached: francoState?.reached.toString() ?? null,
    late: (o.status === "sent" || o.status === "confirmed") && o.expectedDate < today(),
  };
}

/** Source du prix prérempli d'une ligne de commande : offre du fournisseur (K-122), sinon dernier prix connu. */
export type OrderPriceSource = PriceSource | "offre";
export interface OrderLinePrice {
  price: string;
  date: string | null;
  supplier: string;
  source: OrderPriceSource;
  supplierId?: string | null;
  /** Offre retenue (source « offre ») : libellé, référence, nombre d'offres actives du fournisseur pour ce produit. */
  offer?: { id: string; label: string | null; supplierRef: string | null; count: number };
}

/**
 * Produits proposés pour une commande : ceux dont ce fournisseur est le fournisseur habituel, déjà acheté chez lui ou qui ont
 * une offre active chez lui, avec stock, quantité en cours de livraison (autres commandes ouvertes) et quantité recommandée
 * (stock cible − stock − en cours, en colis).
 * Prix prérempli (K-122, FIN-PURCH-006) : offre active de CE fournisseur convertie par unité de stock, sinon dernier prix connu
 * (facture, réception, transfert, tous fournisseurs), sinon prix catalogue. `lastPrice` garde le dernier prix connu à part.
 */
export async function orderCatalog(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, orderId, dbx, ["draft"]);
  return supplierCatalogUnchecked(ctx, o, dbx);
}

/** Même catalogue avant que le bon existe : calculé avant d'écrire, il ne retient pas le journal de l'entreprise (C12-097). */
export async function supplierCatalogUnchecked(
  ctx: AccessContext,
  o: { id?: string; supplierId: string; establishmentId: string },
  dbx: DB = defaultDb,
  /** Aussi les produits masqués dans la mercuriale : seulement pour lire le prix d'un produit déjà choisi. */
  withHidden = false,
) {
  const bought = await dbx
    .selectDistinct({ itemId: schema.purchaseInvoiceLines.itemId })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.supplierId, o.supplierId),
        isNull(schema.purchaseInvoices.cancelledAt),
        sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
      ),
    );
  const boughtIds = new Set(bought.map((b) => b.itemId!));
  const levels = await stockLevels(ctx, o.establishmentId, {}, dbx);
  const open = await dbx
    .select({ itemId: schema.purchaseOrderLines.itemId, quantity: schema.purchaseOrderLines.quantity })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.establishmentId, o.establishmentId),
        inArray(schema.purchaseOrders.status, ["sent", "confirmed"]),
        gte(schema.purchaseOrders.expectedDate, stillComingFrom(today())),
        o.id ? ne(schema.purchaseOrders.id, o.id) : undefined,
      ),
    );
  const incoming = new Map<string, D>();
  for (const r of open) incoming.set(r.itemId, (incoming.get(r.itemId) ?? new D(0)).plus(r.quantity));
  const [sup] = await dbx
    .select({ name: schema.suppliers.name })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, o.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  const offers = await offerPricesFor(
    ctx,
    o.supplierId,
    levels.map((r) => ({ id: r.item.id, unit: r.item.unit, supplierRef: r.item.supplierRef })),
    dbx,
  );
  // Masqué dans la mercuriale de ce fournisseur : plus proposé ni prérempli, il reste à ajouter à la main (C03-315).
  const shown = withHidden ? levels : levels.filter((r) => !offers.get(r.item.id)?.hidden);
  return shown
    .filter((r) => r.item.defaultSupplierId === o.supplierId || boughtIds.has(r.item.id) || offers.has(r.item.id))
    .map((r) => {
      const inc = incoming.get(r.item.id) ?? new D(0);
      const off = offers.get(r.item.id);
      // Conditionnement de CE fournisseur s'il a le sien (v0.225), sinon celui de la fiche produit, sinon le pack du nom.
      const pack = orderPack(r.item, off);
      const packSize = pack.size ? new D(pack.size) : null;
      const need =
        r.levelQuantity !== null && r.targetStock ? D.max(r.targetStock.minus(r.levelQuantity).minus(inc), 0) : null;
      const price: OrderLinePrice | null = off?.price
        ? {
            price: off.price,
            date: off.priceDate,
            supplier: sup?.name ?? "",
            source: "offre",
            supplierId: o.supplierId,
            offer: { id: off.offerId, label: off.label, supplierRef: off.supplierRef, count: off.count },
          }
        : r.price;
      return {
        itemId: r.item.id,
        name: r.item.name,
        unit: r.item.unit,
        netQuantity: r.item.netQuantity,
        netUnit: r.item.netUnit,
        family: r.item.family,
        supplierRef: r.item.supplierRef,
        packLabel: pack.label,
        packSize,
        stock: r.quantity,
        incoming: inc,
        status: r.status,
        price,
        lastPrice: r.price,
        /** Recommandation en colis (ou en unité de stock sans conditionnement). */
        suggested: need && need.gt(0) ? packsFor(need, packSize) : null,
      };
    });
}

/**
 * « Commander à nouveau » : nouveau brouillon chez le même fournisseur avec les produits et quantités commandés
 * d'une commande précédente, au prix de l'offre active du fournisseur, sinon aux derniers prix connus (sinon au prix de la
 * commande d'origine). Produits archivés ignorés.
 */
/**
 * Date de livraison d'une commande faite à la main (AC-05, audit Achats du 18/12/2026, v0.588) : comme au panier (v0.260),
 * jamais une date passée ni un jour où le fournisseur ne peut pas livrer (jours de livraison, délai, heure limite).
 * Appelée par les formulaires (création, envoi, « Commander à nouveau ») ; le service garde les dates libres pour l'historique.
 */
export async function assertDeliveryDate(
  ctx: AccessContext,
  supplierId: string,
  date: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "purchases.view");
  // Fournisseur vide : le refus nomme le champ, au lieu d'une « erreur technique » (C11-118).
  z.string().uuid("Fournisseur obligatoire").parse(supplierId);
  const d = isoDate.parse(date);
  const today = todayParis(now);
  if (d < today) throw new OrderError("La date de livraison est passée : choisissez aujourd'hui ou plus tard.");
  const [s] = await dbx
    .select({
      name: schema.suppliers.name,
      deliveryDays: schema.suppliers.deliveryDays,
      cutoff: schema.suppliers.orderCutoff,
      leadTimeDays: schema.suppliers.leadTimeDays,
    })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!s || !hasRhythm(s)) return;
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  if (isDeliverable(d, today, hhmm, s)) return;
  const first = earliestDelivery(today, hhmm, s);
  const fr = (iso: string) =>
    dateFr({
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(`${iso}T12:00:00Z`));
  throw new OrderError(
    `${s.name} ne peut pas livrer le ${fr(d)}${first ? ` : première livraison possible le ${fr(first)}` : ""}.`,
  );
}

export async function reorderOrder(ctx: AccessContext, sourceId: string, expectedDate: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const src = await mustLoad(ctx, sourceId, dbx, ["sent", "confirmed", "received", "cancelled"]);
  const date = isoDate.parse(expectedDate);
  if (date < today()) throw new OrderError("La date de livraison souhaitée est déjà passée.");
  return dbx.transaction(async (tx) => {
    const t = tx;
    const L = schema.purchaseOrderLines;
    const ofSource = eq(L.orderId, src.id);
    const ids = (await tx.select({ id: L.itemId }).from(L).where(ofSource)).map((r) => r.id);
    await holdItemsUnchecked(tx, ctx.organizationId, ids);
    const srcLines = await tx
      .select({ line: L, item: schema.purchaseItems })
      .from(L)
      .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
      .where(ofSource)
      .orderBy(asc(L.position));
    const kept = srcLines.filter((r) => !r.item.archivedAt);
    const written = reusableComment(src.comment);
    if (!kept.length) throw new OrderError("Aucun produit de cette commande n'est encore actif.");
    const catalog = await supplierCatalogUnchecked(
      ctx,
      { supplierId: src.supplierId, establishmentId: src.establishmentId },
      t,
      true,
    );
    const created = await createOrder(
      ctx,
      {
        establishmentId: src.establishmentId,
        supplierId: src.supplierId,
        expectedDate: date,
        comment: written ?? undefined,
        // Même poste (cuisine, bar…) que la commande d'origine : son budget est le bon.
        costCenter: src.costCenter,
      },
      t,
    );
    const prices = new Map(catalog.map((c) => [c.itemId, c.price?.price ?? null]));
    const packs = await orderPacksUnchecked(
      ctx,
      src.supplierId,
      kept.map((r) => r.item),
      t,
    );
    const lines = kept.map(({ line: l, item }) => {
      const packSize = packs.get(item.id) ?? null;
      // Bon clos avant que le produit passe au litre (C03-077) : 3 fûts restent 3 fûts, c'est le nombre de colis qui compte.
      const oldUnit =
        !!item.unitConvertedAt &&
        ["received", "cancelled"].includes(src.status) &&
        src.updatedAt < item.unitConvertedAt;
      const amount = oldUnit
        ? new D(l.packs ?? new D(l.quantity).div(l.packSize ?? 1))
        : amountInCurrentPack(l, packSize);
      const price = prices.get(item.id) ?? l.unitPriceHt;
      return { itemId: item.id, amount: amount.toFixed(4), unitPriceHt: new D(price).toFixed(6) };
    });
    const notes =
      archivedNote(srcLines.filter((r) => r.item.archivedAt).map((r) => r.item.name)) +
      unpricedNote(kept.filter((_, k) => isUnpriced(lines[k]!.unitPriceHt)).map((r) => r.item.name));
    // Un commentaire déjà très long passe avant nos notes : coupées, elles partiraient chez le fournisseur.
    const full = `${written ?? ""}${notes}`.trim();
    await saveOrderDraft(
      ctx,
      created.id,
      { expectedDate: date, comment: full.length <= 1000 ? full : written, lines },
      t,
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.reorder",
      entityType: "purchase_order",
      entityId: created.id,
      after: { sourceId: src.id, lines: lines.length, skipped: srcLines.length - kept.length },
    });
    return { id: created.id, lines: lines.length, skipped: srcLines.length - kept.length };
  });
}

/**
 * Produits de l'organisation qui ne sont pas dans le catalogue du fournisseur (ajout manuel à une commande).
 * Avec `supplierId`, le prix de l'offre active de ce fournisseur l'emporte sur le prix catalogue (K-122) ; les produits ayant
 * une offre chez lui sont déjà dans `orderCatalog`, ce cas reste donc rare.
 */
export async function otherOrderableItems(
  ctx: AccessContext,
  exclude: string[],
  dbx: DB = defaultDb,
  supplierId?: string,
) {
  assertPermission(ctx, "purchases.manage");
  const rows = await dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      netQuantity: schema.purchaseItems.netQuantity,
      netUnit: schema.purchaseItems.netUnit,
      packSize: schema.purchaseItems.packSize,
      packLabel: schema.purchaseItems.packLabel,
      catalogPriceHt: schema.purchaseItems.catalogPriceHt,
      supplierRef: schema.purchaseItems.supplierRef,
      defaultSupplierId: schema.purchaseItems.defaultSupplierId,
    })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        isNull(schema.purchaseItems.archivedAt),
        exclude.length
          ? sql`${schema.purchaseItems.id} NOT IN (${sql.join(
              exclude.map((e) => sql`${e}`),
              sql`, `,
            )})`
          : undefined,
      ),
    )
    .orderBy(asc(ordreNom(schema.purchaseItems.name)));
  const offers: Awaited<ReturnType<typeof offerPricesFor>> = supplierId
    ? await offerPricesFor(ctx, supplierId, rows, dbx)
    : new Map();
  return rows.map((r) => {
    const off = offers.get(r.id);
    const pack = orderPack(r, off);
    const packed = { ...r, packSize: pack.size, packLabel: pack.label };
    return off?.price
      ? {
          ...packed,
          price: off.price,
          priceSource: "offre" as const,
          priceDate: off.priceDate,
        }
      : {
          ...packed,
          price: r.catalogPriceHt,
          priceSource: r.catalogPriceHt ? ("catalogue" as const) : null,
          priceDate: null,
        };
  });
}

/** Commandes en retard de réception (accueil, alertes). */
export async function lateOrders(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  return (await listOrders(ctx, establishmentIds, { status: "ouvertes" }, dbx)).filter((r) => r.late);
}
