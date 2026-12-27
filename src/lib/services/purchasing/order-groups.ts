/**
 * Commandes groupées multi-établissements (v0.166, FIN-PURCH-GROUP).
 * Une seule commande chez un fournisseur pour plusieurs établissements : un bon par établissement (lignes, réception,
 * facture et stock propres à chacun), prérempli seul avec les quantités recommandées (stock cible − stock − en cours) et
 * le prix de l'offre ou le dernier prix connu. Les frais de livraison de la commande unique sont répartis au prorata du
 * montant de chaque établissement (au centime, sans perte). Envoi consolidé : un seul e-mail au fournisseur, adresse de
 * livraison et liste par établissement, puis total par produit. Aucun envoi automatique : e-mail prérempli à transmettre.
 * Droits : voir = purchases.view ; créer, envoyer, annuler = purchases.manage. Tous les établissements du groupe vérifiés.
 */
import { pushTo } from "@/lib/cache/memo";
import { unpricedLinesSql } from "@/lib/purchasing/unpriced-sql";
import { isDuplicate, raisonLisible } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import {
  assertFranco,
  assertGroupBudgetUnchecked,
  assertNoArchivedItemUnchecked,
  confirmOrder,
  rescheduleOrder,
  createOrder,
  francoLinesOf,
  holdItemsUnchecked,
  orderCustomerRef,
  rebalanceGroupFeesUnchecked,
  saveOrderDraft,
  sendOrder,
} from "@/lib/services/purchasing/orders";
import { deleteDraftOrder } from "@/lib/services/purchasing/orders-reception";
import { supplierCatalogUnchecked, orderLineRefs } from "@/lib/services/purchasing/orders-lecture";
import { francoOf, francoStatus } from "@/lib/purchasing/franco";
import { lineQuantityText, supplierComment } from "@/lib/purchasing/order-note";
import {
  PRICE_TO_CONFIRM,
  noPriceKnown,
  unpricedInTotal,
  unpricedLines,
  unpricedNote,
} from "@/lib/purchasing/unpriced-note";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { customerRefFor } from "@/lib/services/purchasing/supplier-customer-refs";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closedLineUnit, unitsBeforeChangeUnchecked } from "@/lib/services/purchasing/purchases-commun";
import { isCalendarDay } from "@/lib/format/date-heure";

const G = schema.purchaseOrderGroups,
  O = schema.purchaseOrders,
  OL = schema.purchaseOrderLines;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const GROUP_STATUS: Record<string, string> = {
  draft: "Brouillon",
  sent: "Envoyée",
  confirmed: "Confirmée",
  partial: "Reçue en partie",
  received: "Reçue",
  cancelled: "Annulée",
};
export const groupTone = (status: string) =>
  (({ sent: "warning", partial: "warning", cancelled: "danger", received: "success" }) as const)[status] ?? "neutral";

/**
 * Statut affiché : une commande envoyée avance avec ses bons (non annulés). « Envoyée » restait affiché une fois tout confirmé
 * ou reçu (audit 360°, C12-260).
 */
export function groupStatus(status: string, orders: readonly string[]): string {
  if (status !== "sent") return status;
  if (!orders.length) return "cancelled";
  if (orders.every((o) => o === "received")) return "received";
  if (orders.includes("received")) return "partial";
  return orders.includes("sent") ? "sent" : "confirmed";
}

/**
 * Reliquats encore attendus de bons reçus, reliquats de reliquats compris, par bon d'origine : un reliquat ne porte pas le
 * groupe, et la commande groupée se disait « Reçue » avec de la marchandise en route (CMD-347).
 */
async function waitedBackorders(ctx: AccessContext, orderIds: readonly string[], dbx: DB) {
  const out = new Map<string, { id: string; number: string | null; expectedDate: string }[]>();
  let from = new Map(orderIds.map((id) => [id, id]));
  while (from.size) {
    const next = await dbx
      .select({ id: O.id, number: O.number, expectedDate: O.expectedDate, status: O.status, parent: O.backorderOfId })
      .from(O)
      .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.backorderOfId, [...from.keys()])))
      .orderBy(asc(O.createdAt));
    const roots = new Map<string, string>();
    for (const { status, parent, ...b } of next) {
      const root = from.get(parent!)!;
      roots.set(b.id, root);
      if (status === "sent" || status === "confirmed") pushTo(out, root, b);
    }
    from = roots;
  }
  return out;
}

/** Bon déjà parti (envoyé, confirmé ou reçu). */
const isSent = (status: string) => status !== "draft" && status !== "cancelled";

export const orderGroupSchema = z.object({
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  expectedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de livraison incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de livraison incomplète : choisissez le jour, le mois et l'année."),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  establishmentIds: z
    .array(z.string().uuid("Établissement invalide"))
    .transform((v) => [...new Set(v)])
    .refine((v) => v.length >= 2, "Choisissez au moins deux établissements (pour un seul, faites un bon de commande)."),
  prefill: z.boolean().optional().default(true),
});
export type OrderGroupInput = z.input<typeof orderGroupSchema>;

async function loadGroup(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new OrderError("Commande groupée introuvable.", { code: "introuvable" });
  const [g] = await dbx
    .select()
    .from(G)
    .where(and(eq(G.id, id), eq(G.organizationId, ctx.organizationId)));
  if (!g) throw new OrderError("Commande groupée introuvable.", { code: "introuvable" });
  const children = await dbx
    .select()
    .from(O)
    .where(and(eq(O.groupId, id), eq(O.organizationId, ctx.organizationId)))
    .orderBy(asc(O.createdAt));
  for (const e of new Set(children.map((c) => c.establishmentId))) await requireEstablishment(ctx, e, dbx);
  return { g, children };
}

/** La commande groupée s'ouvre-t-elle pour cette personne ? Non si l'un de ses établissements n'est pas dans son compte. */
export async function canOpenOrderGroup(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<boolean> {
  assertPermission(ctx, "purchases.view");
  try {
    await loadGroup(ctx, id, dbx);
    return true;
  } catch (e) {
    if (e instanceof PermissionDeniedError && e.permission === "establishment") return false;
    throw e;
  }
}

type Prefill = Awaited<ReturnType<typeof supplierCatalogUnchecked>>;

/** Quantités recommandées d'un restaurant, calculées avant la moindre écriture. */
const recommended = async (ctx: AccessContext, o: { supplierId: string; establishmentId: string }, dbx: DB) =>
  (await supplierCatalogUnchecked(ctx, o, dbx)).filter((c) => c.suggested);

/**
 * Préremplit un bon du groupe avec les quantités recommandées. Produit recommandé sans prix connu : gardé à 0 € et signalé
 * dans le commentaire (comme les commandes récurrentes), au lieu de disparaître de la commande sans un mot.
 */
async function prefillOrder(
  ctx: AccessContext,
  order: { id: string; expectedDate: string; comment: string | null },
  wanted: Prefill,
  dbx: DB,
): Promise<number> {
  if (!wanted.length) return 0;
  const note = unpricedNote(wanted.filter((c) => !c.price).map((c) => c.name));
  await saveOrderDraft(
    ctx,
    order.id,
    {
      expectedDate: order.expectedDate,
      comment: `${order.comment ?? ""}${note}`.trim().slice(0, 1000) || null,
      lines: wanted.map((c) => ({
        itemId: c.itemId,
        amount: c.suggested!.toString(),
        unitPriceHt: c.price?.price ?? "0",
        shown: { unit: c.unit, packSize: c.packSize?.toString() ?? null },
      })),
    },
    dbx,
  );
  return wanted.length;
}

/** Crée le groupe et un bon en brouillon par établissement, prérempli avec les quantités recommandées. */
export async function createOrderGroup(
  ctx: AccessContext,
  input: OrderGroupInput,
  dbx: DB = defaultDb,
): Promise<{ id: string; prefilled: number }> {
  assertPermission(ctx, "purchases.manage");
  const v = orderGroupSchema.parse(input);
  for (const e of v.establishmentIds) await requireEstablishment(ctx, e, dbx);
  // Calculé avant d'écrire, et produits tenus avant la première ligne de journal (C12-097) : la commande et « Compter en
  // litres » s'attendaient l'une l'autre, et les autres écritures de l'entreprise attendaient tous les calculs.
  const wanted = new Map<string, Prefill>();
  if (v.prefill)
    for (const establishmentId of v.establishmentIds)
      wanted.set(establishmentId, await recommended(ctx, { supplierId: v.supplierId, establishmentId }, dbx));
  // Tout ou rien (C12-085) : serveur redémarré ou refus au milieu, il restait un groupe sans tous ses restaurants, ou un bon
  // hors du groupe.
  return dbx.transaction(async (tx) => {
    await holdItemsUnchecked(tx, ctx.organizationId, [
      ...new Set([...wanted.values()].flatMap((l) => l.map((c) => c.itemId))),
    ]);
    const [g] = await tx
      .insert(G)
      .values({
        organizationId: ctx.organizationId,
        supplierId: v.supplierId,
        expectedDate: v.expectedDate,
        comment: v.comment,
        createdBy: ctx.userId,
      })
      .returning({ id: G.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order_group.create",
      entityType: "purchase_order_group",
      entityId: g!.id,
      after: { supplierId: v.supplierId, establishments: v.establishmentIds.length },
    });
    let prefilled = 0;
    for (const establishmentId of v.establishmentIds) {
      const o = await createOrder(
        ctx,
        { establishmentId, supplierId: v.supplierId, expectedDate: v.expectedDate, comment: v.comment ?? undefined },
        tx,
      );
      // Dans une transaction, l'heure par défaut est la même pour tous : l'ordre choisi des restaurants se perdrait.
      await tx
        .update(O)
        .set({ groupId: g!.id, createdAt: sql`clock_timestamp()` })
        .where(eq(O.id, o.id));
      prefilled += await prefillOrder(
        ctx,
        { id: o.id, expectedDate: v.expectedDate, comment: v.comment },
        wanted.get(establishmentId) ?? [],
        tx,
      );
    }
    await rebalanceGroupFeesUnchecked(tx, ctx.organizationId, g!.id);
    return { id: g!.id, prefilled };
  });
}

/** Ajoute un établissement à une commande groupée en brouillon, prérempli comme ceux de la création. */
export async function addGroupEstablishment(
  ctx: AccessContext,
  id: string,
  establishmentId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "draft") throw new OrderError("La commande groupée est déjà envoyée.");
  if (children.some((c) => c.establishmentId === establishmentId))
    throw new OrderError("Cet établissement est déjà dans la commande groupée.");
  await requireEstablishment(ctx, establishmentId, dbx);
  const wanted = await recommended(ctx, { supplierId: g.supplierId, establishmentId }, dbx);
  return dbx.transaction(async (tx) => {
    // Double tap : le deuxième attend, puis voit l'établissement déjà ajouté (jamais deux bons pour le même).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`order-group:${g.id}`}))`);
    const [already] = await tx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.groupId, g.id), eq(O.establishmentId, establishmentId)));
    if (already) throw new OrderError("Cet établissement est déjà dans la commande groupée.");
    await holdItemsUnchecked(
      tx,
      ctx.organizationId,
      wanted.map((c) => c.itemId),
    );
    const o = await createOrder(
      ctx,
      { establishmentId, supplierId: g.supplierId, expectedDate: g.expectedDate, comment: g.comment ?? undefined },
      tx,
    );
    await tx.update(O).set({ groupId: g.id }).where(eq(O.id, o.id));
    await prefillOrder(ctx, { id: o.id, expectedDate: g.expectedDate, comment: g.comment }, wanted, tx);
    await rebalanceGroupFeesUnchecked(tx, ctx.organizationId, g.id);
    return o.id;
  });
}

/** Change le jour de livraison d'une commande groupée en brouillon, sur tous ses bons à la fois. */
export async function setOrderGroupDate(ctx: AccessContext, id: string, date: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const expectedDate = orderGroupSchema.shape.expectedDate.parse(date);
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status === "draft" && children.some((c) => isSent(c.status)))
    throw new OrderError("Un bon est déjà envoyé : la date de la commande groupée ne change plus.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(G)
      .set({ expectedDate, updatedAt: new Date() })
      .where(and(eq(G.id, id), eq(G.organizationId, ctx.organizationId), eq(G.status, "draft")))
      .returning({ id: G.id });
    if (!done) throw new OrderError("La commande groupée est déjà envoyée : sa date ne change plus.");
    await tx
      .update(O)
      .set({ expectedDate, updatedAt: new Date() })
      .where(and(eq(O.groupId, id), eq(O.organizationId, ctx.organizationId), eq(O.status, "draft")));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order_group.date",
      entityType: "purchase_order_group",
      entityId: id,
      before: { expectedDate: g.expectedDate },
      after: { expectedDate },
    });
  });
}

/** Le fournisseur livre toute la commande groupée un autre jour : chaque bon encore attendu change de date (CMD-331). */
export async function rescheduleOrderGroup(
  ctx: AccessContext,
  id: string,
  date: string,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "purchases.manage");
  const expectedDate = orderGroupSchema.shape.expectedDate.parse(date);
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "sent") throw new OrderError("Validez d'abord la commande groupée.");
  const waited = children.filter((c) => c.status === "sent" || c.status === "confirmed");
  if (!waited.length) throw new OrderError("Aucun bon n'attend de livraison.");
  const moved = waited.filter((c) => c.expectedDate !== expectedDate);
  if (!moved.length) throw new OrderError("La livraison est déjà prévue ce jour-là : choisissez une autre date.");
  await dbx.transaction(async (tx) => {
    for (const c of moved) await rescheduleOrder(ctx, c.id, expectedDate, tx);
    await tx
      .update(G)
      .set({ expectedDate, updatedAt: new Date() })
      .where(and(eq(G.id, id), eq(G.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order_group.date",
      entityType: "purchase_order_group",
      entityId: id,
      before: { expectedDate: g.expectedDate },
      after: { expectedDate, orders: moved.length },
    });
  });
  return moved.length;
}

/** Le fournisseur a confirmé toute la commande groupée : chaque bon encore « envoyée » passe « confirmée ». */
export async function confirmOrderGroup(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "purchases.manage");
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "sent") throw new OrderError("Validez d'abord la commande groupée.");
  const waiting = children.filter((c) => c.status === "sent");
  if (!waiting.length) throw new OrderError("Aucun bon n'attend de confirmation.");
  await dbx.transaction(async (tx) => {
    for (const c of waiting) await confirmOrder(ctx, c.id, tx);
  });
  return waiting.length;
}

export async function listOrderGroups(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  for (const e of establishmentIds) await requireEstablishment(ctx, e, dbx);
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      g: G,
      supplierName: schema.suppliers.name,
      // Bons annulés après l'envoi : hors du compte et du total, comme sur la fiche de la commande groupée.
      orders: sql<number>`count(${O.id}) filter (where ${O.status} <> 'cancelled')::int`,
      states: sql<string[]>`coalesce(array_agg(${O.status}::text) filter (where ${O.status} <> 'cancelled'), '{}')`,
      received: sql<string[]>`coalesce(array_agg(${O.id}::text) filter (where ${O.status} = 'received'), '{}')`,
      totalHt: sql<string>`coalesce(sum(${O.totalHt}) filter (where ${O.status} <> 'cancelled'), 0)::text`,
      unpriced: sql<number>`coalesce(sum(${unpricedLinesSql()}) filter (where ${O.status} <> 'cancelled'), 0)::int`,
      // Aucun produit dans aucun bon : « Vide » se lit mieux que « 0,00 € » (C03-341).
      empty: sql<boolean>`not coalesce(bool_or(exists (select 1 from ${OL} l where l.order_id = ${O.id})), false)`,
      outside: sql<number>`count(${O.id}) filter (where not (${inArray(O.establishmentId, establishmentIds)}))::int`,
    })
    .from(G)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, G.supplierId))
    .leftJoin(O, eq(O.groupId, G.id))
    .where(eq(G.organizationId, ctx.organizationId))
    .groupBy(G.id, schema.suppliers.name)
    // Seulement les groupes entièrement visibles par l'utilisateur, choisis avant la coupe à 100.
    .having(
      sql`count(${O.id}) > 0 and count(${O.id}) filter (where not (${inArray(O.establishmentId, establishmentIds)})) = 0`,
    )
    .orderBy(desc(G.createdAt))
    .limit(100);
  const waited = await waitedBackorders(
    ctx,
    rows.flatMap((r) => r.received),
    dbx,
  );
  return rows.map(({ received, ...r }) => ({
    ...r,
    status: groupStatus(r.g.status, received.some((id) => waited.has(id)) ? [...r.states, "sent"] : r.states),
  }));
}

/**
 * `awaited` : seulement les bons encore attendus, avec leurs totaux. L'e-mail renvoyé après une première livraison redemandait
 * ce qui était déjà reçu (CMD-348).
 */
export async function getOrderGroup(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  { awaited = false }: { awaited?: boolean } = {},
) {
  assertPermission(ctx, "purchases.view");
  const { g, children: all } = await loadGroup(ctx, id, dbx);
  const children = awaited ? all.filter((c) => c.status === "sent" || c.status === "confirmed") : all;
  const backorders = await waitedBackorders(
    ctx,
    children.filter((c) => c.status === "received").map((c) => c.id),
    dbx,
  );
  const [supplier] = await dbx.select().from(schema.suppliers).where(eq(schema.suppliers.id, g.supplierId));
  const ests = children.length
    ? await dbx
        .select()
        .from(schema.establishments)
        .where(
          inArray(
            schema.establishments.id,
            children.map((c) => c.establishmentId),
          ),
        )
    : [];
  const rawLines = children.length
    ? await dbx
        .select({
          line: OL,
          name: schema.purchaseItems.name,
          unit: schema.purchaseItems.unit,
          supplierRef: schema.purchaseItems.supplierRef,
          defaultSupplierId: schema.purchaseItems.defaultSupplierId,
        })
        .from(OL)
        .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, OL.itemId))
        .where(
          inArray(
            OL.orderId,
            children.map((c) => c.id),
          ),
        )
        .orderBy(asc(OL.position))
    : [];
  // Référence de CE fournisseur (sa mercuriale), jamais celle d'un autre ; numéro client de chaque établissement.
  const refs = await orderLineRefs(ctx, g.supplierId, rawLines, dbx);
  // Bon reçu avant que le produit passe au litre : il garde ses fûts, et le total du groupe les compte en litres (CMD-332).
  const past = await unitsBeforeChangeUnchecked(
    ctx.organizationId,
    rawLines.map((l) => l.line.itemId),
    dbx,
  );
  const orderOf = new Map(children.map((c) => [c.id, c]));
  const lines = rawLines.map(({ defaultSupplierId: _habitual, ...l }) => ({
    ...l,
    unit: ["received", "cancelled"].includes(orderOf.get(l.line.orderId)!.status)
      ? closedLineUnit(orderOf.get(l.line.orderId)!, l.line, l.unit, past.get(l.line.itemId))
      : l.unit,
    currentUnit: l.unit,
    supplierRef: refs.get(l.line.itemId) ?? null,
  }));
  const customerRefs = new Map<string, string | null>();
  for (const c of children)
    customerRefs.set(
      c.id,
      orderCustomerRef(c, await customerRefFor(dbx, ctx.organizationId, c.establishmentId, g.supplierId)),
    );
  const estOf = new Map(ests.map((e) => [e.id, e]));
  const orders = children
    .filter((c) => c.status !== "cancelled")
    .map((c) => ({
      order: c,
      establishment: estOf.get(c.establishmentId)!,
      customerRef: customerRefs.get(c.id) ?? null,
      lines: lines.filter((l) => l.line.orderId === c.id),
      /** Reste de ce bon, encore attendu. */
      backorders: backorders.get(c.id) ?? [],
    }));
  // Total par produit (préparation chez le fournisseur).
  const byItem = new Map<
    string,
    {
      name: string;
      unit: string;
      supplierRef: string | null;
      quantity: D;
      packs: D | null;
      packLabel: string | null;
      packSize: string | null;
      lineHt: Money;
      /** Bons où son prix reste inconnu (compté 0 € dans `lineHt`). */
      unpriced: number;
    }
  >();
  for (const l of lines) {
    if (!orders.some((o) => o.order.id === l.line.orderId)) continue;
    const factor = l.unit === l.currentUnit ? null : past.get(l.line.itemId)!.factor;
    const scaled = (v: string | null) => (factor ? new D(v ?? "1").times(factor).toString() : v);
    const packSize = scaled(l.line.packSize);
    const cur = byItem.get(l.line.itemId) ?? {
      name: l.name,
      unit: l.currentUnit,
      supplierRef: l.supplierRef,
      quantity: new D(0),
      packs: l.line.packs ? new D(0) : null,
      packLabel: l.line.packLabel,
      packSize,
      lineHt: Money.zero(),
      unpriced: 0,
    };
    cur.quantity = cur.quantity.plus(scaled(l.line.quantity)!);
    // Colis de contenances différentes : seul le total en unités est juste (2 cartons de 6 et 1 de 12 ne font pas 3 cartons).
    const samePack = !!l.line.packs && !!cur.packSize && !!packSize && new D(cur.packSize).eq(packSize);
    if (cur.packs && l.line.packs && samePack) cur.packs = cur.packs.plus(l.line.packs);
    else cur.packs = null;
    cur.lineHt = cur.lineHt.add(Money.of(l.line.lineHt));
    cur.unpriced += unpricedLines([l.line], false);
    byItem.set(l.line.itemId, cur);
  }
  const totals = {
    linesHt: Money.sum(orders.map((o) => Money.of(o.order.linesHt))),
    feeHt: Money.sum(orders.map((o) => Money.of(o.order.deliveryFeeHt))),
    totalHt: Money.sum(orders.map((o) => Money.of(o.order.totalHt))),
    unpriced: orders.reduce(
      (n, o) =>
        n +
        unpricedLines(
          o.lines.map((l) => l.line),
          false,
        ),
      0,
    ),
  };
  // Minimum du fournisseur, mesuré sur le groupe entier : affiché pendant la saisie, avant le refus de l'envoi.
  const franco = g.status === "draft" ? francoOf(supplier!) : null;
  return {
    group: g,
    status: groupStatus(g.status, [...orders.map((o) => o.order.status), ...(backorders.size ? ["sent"] : [])]),
    /** Produits à 0 € dans un bon encore en brouillon : le fournisseur recevrait une commande sans prix. */
    unpriced: [
      ...new Set(
        orders
          .filter((o) => o.order.status === "draft")
          .flatMap((o) => o.lines.filter((l) => new D(l.line.unitPriceHt).isZero()).map((l) => l.name)),
      ),
    ],
    franco: franco
      ? francoStatus(
          franco,
          await francoLinesOf(
            dbx,
            orders.map((o) => o.order.id),
          ),
        )
      : null,
    supplier: supplier!,
    orders,
    items: [...byItem.values()].sort((a, b) => a.name.localeCompare(b.name, "fr")),
    totals,
  };
}

/** Envoi consolidé : chaque bon non vide reçoit son numéro BC, les bons vides sont retirés, le groupe reçoit GC-AAAA-NNNN. */
export async function sendOrderGroup(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "draft") throw new OrderError("La commande groupée est déjà envoyée.");
  const drafts = children.filter((c) => c.status === "draft");
  const counts = drafts.length
    ? await dbx
        .select({ orderId: OL.orderId, n: sql<number>`count(*)::int` })
        .from(OL)
        .where(
          inArray(
            OL.orderId,
            drafts.map((c) => c.id),
          ),
        )
        .groupBy(OL.orderId)
    : [];
  const filled = drafts.filter((c) => counts.some((x) => x.orderId === c.id && x.n > 0));
  // Audit ChatGPT OPS-15 (v0.563) : après un envoi interrompu, une relance reprend les bons restants et termine le groupe,
  // même si tous les bons sont déjà partis (avant : « Ajoutez des produits », groupe bloqué en brouillon).
  const alreadySent = children.filter((c) => isSent(c.status));
  if (!filled.length && !alreadySent.length)
    throw new OrderError("Ajoutez des produits dans au moins un établissement avant d'envoyer.");
  // Contrôles avant le premier bon : rien ne part si le groupe entier ne peut pas partir. Minimum du fournisseur vérifié sur
  // le total du groupe (une seule commande chez lui), numéro client exigé vérifié établissement par établissement.
  if (filled.length)
    await assertNoArchivedItemUnchecked(
      dbx,
      filled.map((c) => c.id),
    );
  if (!alreadySent.length)
    await assertFranco(
      dbx,
      g.supplierId,
      Money.sum(filled.map((c) => Money.of(c.linesHt))).toFixed(),
      filled.map((c) => c.id),
      "commande groupée",
    );
  const controls = await purchaseControlForUnchecked(
    ctx,
    filled.map((c) => c.establishmentId),
    dbx,
  );
  for (const c of filled)
    if (
      controls.get(c.establishmentId)?.requireCustomerRef &&
      !(await customerRefFor(dbx, ctx.organizationId, c.establishmentId, g.supplierId))
    ) {
      const e = await requireEstablishment(ctx, c.establishmentId, dbx);
      throw new OrderError(
        `Numéro client manquant chez ce fournisseur pour ${e.name} : ajoutez-le sur la fiche du fournisseur avant d'envoyer la commande groupée.`,
        { code: "refus" },
      );
    }
  // Envoi interrompu : la relance doit pouvoir finir, le budget a été contrôlé avant le premier bon.
  if (!alreadySent.length)
    await assertGroupBudgetUnchecked(
      ctx,
      filled.map((c) => c.id),
      dbx,
    );
  for (const c of drafts.filter((d) => !filled.includes(d))) await deleteDraftOrder(ctx, c.id, dbx);
  // Frais répartis une seule fois, avant le premier envoi (ne pas changer ceux des bons déjà partis).
  if (!alreadySent.length) await dbx.transaction((tx) => rebalanceGroupFeesUnchecked(tx, ctx.organizationId, id));
  for (let i = 0; i < filled.length; i++) {
    try {
      await sendOrder(ctx, filled[i]!.id, dbx, { fromGroup: true });
    } catch (e) {
      const done = alreadySent.length + i;
      if (!done) throw e;
      throw new OrderError(
        `${pluriel(done, "bon déjà envoyé", "bons déjà envoyés")}, ${pluriel(filled.length - i, "restant")} : ${raisonLisible(e, "erreur technique")}. Relancez l'envoi pour terminer.`,
      );
    }
  }
  const year = today.slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await dbx.transaction(async (tx) => {
        const [{ max }] = (await tx
          .select({ max: sql<number>`coalesce(max(substring(${G.number} from 9)::int), 0)` })
          .from(G)
          .where(and(eq(G.organizationId, ctx.organizationId), sql`${G.number} like ${`GC-${year}-%`}`))) as [
          { max: number },
        ];
        const number = `GC-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
        const [done] = await tx
          .update(G)
          .set({ status: "sent", number, sentAt: new Date(), updatedAt: new Date() })
          .where(and(eq(G.id, id), eq(G.status, "draft")))
          .returning({ id: G.id });
        if (!done) throw new OrderError("La commande groupée est déjà envoyée.");
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "purchase_order_group.send",
          entityType: "purchase_order_group",
          entityId: id,
          after: { number, orders: filled.length },
        });
        return number;
      });
    } catch (e) {
      if (!isDuplicate(e, "purchase_order_groups_number_uq")) throw e;
    }
  }
  throw new OrderError("Numérotation impossible, réessayez.");
}

/**
 * Annule une commande groupée en brouillon : ses bons en brouillon sont supprimés. Envoi interrompu : les bons déjà partis
 * restent dus par le fournisseur, la commande groupée est donc terminée avec eux au lieu d'être dite « Annulée » (C03-189).
 * Rend le nombre de bons déjà partis.
 */
export async function cancelOrderGroup(
  ctx: AccessContext,
  id: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "purchases.manage");
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "draft") throw new OrderError("Commande déjà envoyée : annulez chaque bon depuis sa page.");
  for (const c of children.filter((x) => x.status === "draft")) await deleteDraftOrder(ctx, c.id, dbx);
  const kept = children.filter((c) => isSent(c.status)).length;
  if (kept) {
    await sendOrderGroup(ctx, id, today, dbx);
    return kept;
  }
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(G)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(G.id, id), eq(G.status, "draft")))
      .returning({ id: G.id });
    if (!done) throw new OrderError("Commande déjà envoyée : annulez chaque bon depuis sa page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order_group.cancel",
      entityType: "purchase_order_group",
      entityId: id,
    });
  });
  return 0;
}

/** Commentaire écrit sur un bon du groupe, sans celui du groupe (déjà transmis en bas de l'e-mail) ; null s'il ne reste rien. */
function ownComment(comment: string | null, groupComment: string | null): string | null {
  const own = supplierComment(comment),
    shared = supplierComment(groupComment);
  return (own && shared && own.startsWith(shared) ? own.slice(shared.length).trim() : own) || null;
}

/** E-mail consolidé au fournisseur : une adresse et une liste par établissement, puis le total par produit. */
export function groupEmailText(
  d: Awaited<ReturnType<typeof getOrderGroup>>,
  orgName: string,
): { subject: string; body: string } {
  const date = d.group.expectedDate.split("-").reverse().join("/");
  const comment = supplierComment(d.group.comment);
  const blocks = d.orders.map((o) => {
    const own = ownComment(o.order.comment, d.group.comment);
    return [
      `${o.establishment.name}${o.order.number ? ` (commande ${o.order.number})` : ""}`,
      `Livraison : ${[o.establishment.addressLine, [o.establishment.postalCode, o.establishment.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "adresse habituelle"}`,
      ...(o.customerRef ? [`Numéro client : ${o.customerRef}`] : []),
      ...(own ? [`À noter : ${own}`] : []),
      ...o.lines.map(
        (l) => `- ${l.name}${l.supplierRef ? ` (réf. ${l.supplierRef})` : ""} : ${lineQuantityText(l.line, l.unit)}`,
      ),
      "",
    ].join("\n");
  });
  // Un produit commandé par plusieurs établissements ne se compte qu'une fois, sans prix dès qu'un bon n'en a pas (CMD-349).
  const prices = new Map<string, string>();
  for (const { line } of d.orders.flatMap((o) => o.lines))
    if (!prices.has(line.itemId) || new D(line.unitPriceHt).isZero()) prices.set(line.itemId, line.unitPriceHt);
  const without = unpricedInTotal([...prices.values()]);
  return {
    subject:
      `Commande groupée ${d.group.number ?? ""} — ${orgName} — ${pluriel(d.orders.length, "établissement")} — livraison le ${date}`.replace(
        /\s+/g,
        " ",
      ),
    body: [
      "Bonjour,",
      "",
      `Merci de bien vouloir livrer le ${date} ${d.orders.length > 1 ? `les ${d.orders.length} établissements suivants (une facture par établissement, s'il vous plaît)` : "l'établissement suivant"} :`,
      "",
      ...blocks,
      "Total par produit :",
      ...d.items.map((i) => `- ${i.name} : ${lineQuantityText(i, i.unit)}`),
      "",
      comment ? `Commentaire : ${comment}` : "",
      noPriceKnown([...prices.values()])
        ? `Montant : ${PRICE_TO_CONFIRM}.`
        : `Montant estimé : ${d.totals.totalHt.toFixed().replace(".", ",")} € HT, livraison comprise${without ? ` (${without})` : ""}.`,
      "",
      "Cordialement,",
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}
