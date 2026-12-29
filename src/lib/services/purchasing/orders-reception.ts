import { deNom } from "@/lib/format/lieu";
import { normalizeDays, deliveryFor } from "@/lib/purchasing/order-day";
import { parisDate } from "@/lib/team/clock";
import { addDays } from "@/lib/reservations/rules";
import { eq, sql, and, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { receptionExpirySchema, insertReceptionLotsUnchecked } from "@/lib/services/haccp/stock-expiry";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  isoDate,
  num,
  mustLoad,
  today,
  OrderError,
  lockOrder,
  loadOrder,
  type Tx,
  type Order,
} from "@/lib/services/purchasing/orders-commun";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { orderHref, rebalanceGroupFeesUnchecked, tellCancelled } from "@/lib/services/purchasing/orders";
import { tenirProduitsUnchecked } from "@/lib/services/purchasing/produits-tenus";

export const receptionSchema = z.object({
  receivedDate: isoDate,
  receivedTime: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure au format HH:MM"),
  deliveryNoteNumber: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => v || null),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  lines: z.array(
    z.object({
      lineId: z.string().uuid(),
      /** Quantité commandée affichée : différente de celle du bon si le produit a changé d'unité pendant la réception. */
      orderedQuantity: z.string().max(30).optional(),
      receivedQuantity: num("Quantité reçue", 4),
      receivedUnitPriceHt: num("Prix reçu", 6),
      note: z
        .string()
        .trim()
        .max(200)
        .optional()
        .nullable()
        .transform((v) => v || null),
      /** Date limite du lot reçu (DLC ou DDM), facultative : alimente l'alerte de péremption. */
      expiry: receptionExpirySchema.optional(),
    }),
  ),
  /**
   * Réception partielle (V2 §6) : le manquant arrivera plus tard. ALTAIR crée un reliquat (nouveau bon déjà « envoyée »,
   * rattaché à celui-ci) pour les quantités non livrées ; elles restent « en livraison » dans le stock et les commandes du jour.
   */
  backorder: z.boolean().optional().default(false),
  backorderDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || isCalendarDay(v),
      "Date du reliquat incomplète : choisissez le jour, le mois et l'année.",
    ),
});
export type ReceptionInput = z.input<typeof receptionSchema>;

/** Un bon peut être saisi après coup, des mois après sa livraison ; à près d'un an d'écart, c'est l'année qui est fausse. */
const MAX_DAYS_BEFORE_ORDER = 300;

/**
 * Lot sans date limite, noté par une personne sans accès au registre HACCP (C01-386) : il reste écrit sur la commande.
 * Les autres le retrouvent à la traçabilité ou au registre des réceptions, et un lot daté dans les dates limites du stock.
 */
const noteWithLot = (
  g: { note: string | null; expiry?: { expiresOn: string | null; lotNumber: string | null } },
  keep: boolean,
) =>
  keep && g.expiry?.lotNumber && !g.expiry.expiresOn
    ? [g.note, `Lot ${g.expiry.lotNumber}`].filter(Boolean).join(" · ")
    : g.note;

/** Réception : quantités et prix réellement livrés (0 = manquant). La commande est ensuite figée et entre dans le stock. */
export async function receiveOrder(ctx: AccessContext, id: string, input: ReceptionInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const order = await mustLoad(ctx, id, dbx, ["sent", "confirmed"]);
  const data = receptionSchema.parse(input);
  if (data.receivedDate > today()) throw new OrderError("La date de réception ne peut pas être dans le futur.");
  // Une année ou un mois tapé de travers rangerait les quantités et les prix reçus dans une période déjà passée.
  const ordered = parisDate(order.orderedAt ?? order.createdAt);
  if (data.receivedDate < addDays(ordered, -MAX_DAYS_BEFORE_ORDER))
    throw new OrderError(
      `La commande date du ${ordered.split("-").reverse().join("/")} : vérifiez la date de réception (${data.receivedDate.split("-").reverse().join("/")}).`,
    );
  // Audit ChatGPT OPS-12 (v0.563) : une réception antidatée dans un mois clos ne recalcule plus la consommation figée.
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    order.establishmentId,
    data.receivedDate,
    (m) => new OrderError(m),
  );
  // Dans l'ordre du bon : le reliquat et les lots listaient les produits au hasard de la base (C03-260).
  const lines = await dbx
    .select()
    .from(schema.purchaseOrderLines)
    .where(eq(schema.purchaseOrderLines.orderId, id))
    .orderBy(asc(schema.purchaseOrderLines.position));
  const given = new Map(data.lines.map((l) => [l.lineId, l]));
  if (lines.some((l) => !given.has(l.id)) || data.lines.length !== lines.length)
    throw new OrderError("Renseignez chaque ligne de la commande.");
  for (const l of data.lines) {
    const d = l.expiry?.expiresOn;
    // Audit ChatGPT OPS-08 (v0.563) : seule une DLC passée bloque. Une DDM passée n'est pas un danger en soi : la
    // réception passe et la date reste notée sur le lot (le PMS ou le fournisseur peut exiger plus strict).
    if (d && d < data.receivedDate && l.expiry?.kind !== "ddm" && new D(l.receivedQuantity).gt(0))
      throw new OrderError(
        `Date limite du ${d.split("-").reverse().join("/")} déjà passée à la réception : refusez le produit (quantité 0) ou corrigez la date.`,
      );
  }
  let total = Money.zero();
  await dbx.transaction(async (tx) => {
    // Produits tenus avant le bon : le passage en litres prend le produit, puis les lignes des commandes (C12-365).
    await tenirProduitsUnchecked(
      tx,
      ctx.organizationId,
      lines.map((l) => l.itemId),
    );
    const status = await lockOrder(tx, ctx, id, ["sent", "confirmed"]);
    // Relu sous le verrou du bon : « 3 fûts » reçus après un passage en litres s'enregistraient « 3 L » (appli Commande, tour 55).
    const current = await tx
      .select({ id: schema.purchaseOrderLines.id, quantity: schema.purchaseOrderLines.quantity })
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, id));
    if (
      current.some((l) => {
        const seen = given.get(l.id)?.orderedQuantity;
        return !!seen && !(/^\d+(\.\d+)?$/.test(seen) && new D(seen).eq(l.quantity));
      })
    )
      throw new OrderError(
        "Un produit de cette commande a changé d'unité pendant votre saisie : rechargez la page, puis vérifiez les quantités et les prix.",
      );
    for (const l of lines) {
      const g = given.get(l.id)!;
      const ht = Money.of(new D(g.receivedQuantity).times(g.receivedUnitPriceHt)).round();
      total = total.add(ht);
      await tx
        .update(schema.purchaseOrderLines)
        .set({
          receivedQuantity: new D(g.receivedQuantity).toFixed(4),
          receivedUnitPriceHt: new D(g.receivedUnitPriceHt).toFixed(6),
          receivedLineHt: ht.toFixed(),
          receptionNote: noteWithLot(g, new D(g.receivedQuantity).gt(0) && !hasPermission(ctx, "haccp.record")),
        })
        .where(eq(schema.purchaseOrderLines.id, l.id));
    }
    await tx
      .update(schema.purchaseOrders)
      .set({
        status: "received",
        receivedDate: data.receivedDate,
        receivedTime: data.receivedTime,
        deliveryNoteNumber: data.deliveryNoteNumber,
        receptionComment: data.comment,
        receivedHt: total.toFixed(),
        receivedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(eq(schema.purchaseOrders.id, id));
    const lots = await insertReceptionLotsUnchecked(
      tx,
      ctx,
      order.establishmentId,
      data.receivedDate,
      lines.map((l) => {
        const g = given.get(l.id)!;
        return {
          orderLineId: l.id,
          itemId: l.itemId,
          quantity: g.receivedQuantity,
          expiry: g.expiry ?? { expiresOn: null, kind: "dlc", lotNumber: null },
        };
      }),
    );
    const backorder = data.backorder
      ? await createBackorderUnchecked(tx, ctx, order, lines, given, data.receivedDate, data.backorderDate)
      : null;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.receive",
      entityType: "purchase_order",
      entityId: id,
      before: { status },
      after: {
        receivedHt: total.toFixed(),
        deliveryNoteNumber: data.deliveryNoteNumber,
        expiryLots: lots.map((x) => x.id),
        backorder,
      },
    });
  });
  return total;
}

/** Inventaire validé qui couvre déjà le jour de réception de cette commande (voir countCovering), ou null. */
export async function receptionCountedOn(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<string | null> {
  const o = await mustLoad(ctx, id, dbx, ["received"]);
  return o.receivedDate ? countCovering(ctx, o.establishmentId, o.receivedDate, dbx) : null;
}

/** Aucun inventaire validé dans ce restaurant : le stock reste inconnu, l'écran ne dit pas « le stock est à jour ». */
export async function receptionNeverCounted(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<boolean> {
  const o = await mustLoad(ctx, id, dbx, ["received"]);
  return (await countCovering(ctx, o.establishmentId, "1900-01-01", dbx)) === null;
}

/**
 * Réception renvoyée après une réponse perdue (Wi-Fi sans Internet, chantier appli Commande du 23/12/2026) : la même
 * personne, la même date et les mêmes quantités et prix reçus. Vrai : elle est déjà enregistrée, ce n'est pas un refus.
 */
export async function receptionAlreadySaved(
  ctx: AccessContext,
  id: string,
  input: Pick<ReceptionInput, "receivedDate" | "lines">,
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPermission(ctx, "purchases.manage");
  const o = await loadOrder(ctx, id, dbx);
  if (!o || o.status !== "received" || o.receivedBy !== ctx.userId || o.receivedDate !== input.receivedDate)
    return false;
  const lines = await dbx.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
  const same = (a: string | null, b: string) => {
    const n = b.trim().replace(",", ".");
    return a !== null && /^\d+(\.\d+)?$/.test(n) && new D(a).minus(n).abs().lt("0.0001");
  };
  return (
    lines.length === input.lines.length &&
    lines.every((l) => {
      const g = input.lines.find((x) => x.lineId === l.id);
      return !!g && same(l.receivedQuantity, g.receivedQuantity) && same(l.receivedUnitPriceHt, g.receivedUnitPriceHt);
    })
  );
}

/** Quantité restant à livrer par ligne (commandé − reçu), seulement les lignes avec un manquant. */
export function missingQuantities<L extends { id: string; quantity: string }>(
  lines: readonly L[],
  received: ReadonlyMap<string, { receivedQuantity: string }>,
) {
  return lines
    .map((l) => ({ line: l, rest: new D(l.quantity).minus(received.get(l.id)?.receivedQuantity ?? "0") }))
    .filter((x) => x.rest.gt(0));
}

/** Prochain numéro BC-AAAA-NNNN, sous verrou transactionnel de l'organisation (deux reliquats simultanés ne se télescopent pas). */
async function nextOrderNumberUnchecked(tx: Tx, organizationId: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`altair:po-number:${organizationId}`}))`);
  const year = today().slice(0, 4);
  const [{ max }] = (await tx
    .select({ max: sql<number>`coalesce(max(substring(${schema.purchaseOrders.number} from 9)::int), 0)` })
    .from(schema.purchaseOrders)
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, organizationId),
        sql`${schema.purchaseOrders.number} ~ ${`^BC-${year}-[0-9]+$`}`,
      ),
    )) as [{ max: number }];
  return `BC-${year}-${String(max + 1).padStart(4, "0")}`;
}

/** Sans date choisie, le reste arrive au prochain jour de livraison du fournisseur (le lendemain s'il n'a pas de jours). */
async function nextDeliveryAfterUnchecked(tx: Tx, ctx: AccessContext, supplierId: string, day: string) {
  const [s] = await tx
    .select({ deliveryDays: schema.suppliers.deliveryDays })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  const rhythm = { deliveryDays: normalizeDays(s?.deliveryDays), cutoff: null, leadTimeDays: 1 };
  return deliveryFor(day, rhythm) ?? addDays(day, 1);
}

/**
 * Reliquat : nouveau bon « envoyée » chez le même fournisseur, au prix commandé, pour ce qui n'a pas été livré. Il ne repart
 * pas chez le fournisseur (c'est le reste de la même commande) ; il porte son propre numéro pour la réception et la facture.
 */
async function createBackorderUnchecked(
  tx: Tx,
  ctx: AccessContext,
  order: Order,
  lines: (typeof schema.purchaseOrderLines.$inferSelect)[],
  given: Map<string, { receivedQuantity: string }>,
  receivedDate: string,
  wanted: string | null,
) {
  const rest = missingQuantities(lines, given);
  if (!rest.length) return null;
  if (wanted && wanted < receivedDate)
    throw new OrderError("La date de livraison du reliquat ne peut pas précéder la réception.");
  const number = await nextOrderNumberUnchecked(tx, ctx.organizationId);
  // Réception saisie des jours après : la livraison calculée serait déjà passée, et le reliquat « en retard » dès sa création.
  let expectedDate = wanted ?? (await nextDeliveryAfterUnchecked(tx, ctx, order.supplierId, receivedDate));
  if (!wanted && expectedDate < today())
    expectedDate = await nextDeliveryAfterUnchecked(tx, ctx, order.supplierId, today());
  const rows = rest.map(({ line: l, rest: q }, i) => {
    const packSize = l.packSize ? new D(l.packSize) : null;
    const packs = packSize && q.div(packSize).isInteger() ? q.div(packSize) : null;
    return {
      organizationId: ctx.organizationId,
      position: i + 1,
      itemId: l.itemId,
      packs: packs ? packs.toFixed(4) : null,
      packSize: packs ? l.packSize : null,
      packLabel: packs ? l.packLabel : null,
      quantity: q.toFixed(4),
      unitPriceHt: l.unitPriceHt,
      lineHt: Money.of(q.times(l.unitPriceHt)).round().toFixed(),
    };
  });
  const linesHt = Money.sum(rows.map((r) => Money.of(r.lineHt)));
  // Rien n'est arrivé : les frais de livraison, pas encore dus sur la commande d'origine, suivent le reliquat (C03-186).
  const nothing = lines.every((l) => new D(given.get(l.id)?.receivedQuantity ?? "0").isZero());
  const fee = nothing ? Money.of(order.deliveryFeeHt) : Money.zero();
  const [bo] = await tx
    .insert(schema.purchaseOrders)
    .values({
      organizationId: ctx.organizationId,
      establishmentId: order.establishmentId,
      supplierId: order.supplierId,
      number,
      status: "sent",
      expectedDate,
      comment: `Reliquat ${deNom(order.number ?? "la commande")} (reste non livré le ${receivedDate.split("-").reverse().join("/")}).`,
      linesHt: linesHt.toFixed(),
      deliveryFeeHt: fee.toFixed(),
      totalHt: linesHt.add(fee).toFixed(),
      orderedAt: order.orderedAt ?? new Date(),
      backorderOfId: order.id,
      // Même poste (budget cuisine, bar…) et même numéro client que la commande d'origine (C03-006).
      costCenter: order.costCenter,
      sentCustomerRef: order.sentCustomerRef,
      createdBy: ctx.userId,
    })
    .returning({ id: schema.purchaseOrders.id });
  await tx.insert(schema.purchaseOrderLines).values(rows.map((r) => ({ ...r, orderId: bo!.id })));
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "purchase_order.backorder",
    entityType: "purchase_order",
    entityId: bo!.id,
    after: { backorderOf: order.id, number, lines: rows.length, linesHt: linesHt.toFixed(), expectedDate },
  });
  return { id: bo!.id, number };
}

/** Reliquats d'une commande et commande d'origine d'un reliquat (fiche de la commande). */
export async function backorderLinks(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, id, dbx);
  if (!o) return { parent: null, children: [] };
  const O = schema.purchaseOrders;
  const cols = { id: O.id, number: O.number, status: O.status, expectedDate: O.expectedDate };
  const [parent] = o.backorderOfId
    ? await dbx
        .select(cols)
        .from(O)
        .where(and(eq(O.id, o.backorderOfId), eq(O.organizationId, ctx.organizationId)))
    : [];
  const children = await dbx
    .select(cols)
    .from(O)
    .where(and(eq(O.backorderOfId, o.id), eq(O.organizationId, ctx.organizationId)))
    .orderBy(asc(O.createdAt));
  return { parent: parent ?? null, children };
}

export async function deleteDraftOrder(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  await dbx.transaction(async (tx) => {
    await lockOrder(tx, ctx, id, ["draft"]);
    await tx.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
    if (o.groupId) await rebalanceGroupFeesUnchecked(tx, ctx.organizationId, o.groupId);
    // Le bon n'existe plus : l'alerte « à valider » menait à une page introuvable (C03-309).
    await settleNotifications(tx, ctx.organizationId, { kinds: ["commande_a_valider"], href: orderHref(id) });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.delete_draft",
      entityType: "purchase_order",
      entityId: id,
      before: o,
    });
    await tellCancelled(ctx, o, "Elle a été supprimée avant d'être validée.", tx, true);
  });
}
