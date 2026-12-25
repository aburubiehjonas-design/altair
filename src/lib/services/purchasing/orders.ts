/**
 * Bons de commande fournisseurs et réceptions (lot 3 bis, étape 2).
 * Cycle : brouillon → envoyée → confirmée (facultatif) → reçue, ou annulée. Reçue ou annulée = figée (triggers).
 * Envoi au fournisseur : seulement quand la personne valide la commande (v0.196), par la boîte d'envoi de l'organisation
 * (Réglages › E-mails) à l'adresse de la fiche fournisseur ; sinon e-mail prérempli ou bon imprimable.
 */
import { unitCount } from "@/lib/format/quantite";
import { aLieu } from "@/lib/format/lieu";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { amountInCurrentPack, orderPack } from "@/lib/purchasing/pack-count";
import { lineQuantityText, supplierComment } from "@/lib/purchasing/order-note";
import {
  deliveryFor,
  earliestDelivery,
  hasRhythm,
  isDeliverable,
  normalizeDays,
  stillComingFrom,
} from "@/lib/purchasing/order-day";
import { todayParis } from "@/lib/web/scope";
import { orderPdfFileName } from "@/lib/purchasing/order-pdf-link";
import { parisDate } from "@/lib/team/clock";
import { addDays } from "@/lib/reservations/rules";
import { francoAmount, francoOf, francoStatus, type FrancoLine } from "@/lib/purchasing/franco";
import { orderVat } from "@/lib/purchasing/product-vat";
import { customerRefFor } from "@/lib/services/purchasing/supplier-customer-refs";
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  Money,
  formatEUR,
  allocate,
  convertQuantity,
  deliveryFee,
  packsFor,
  receptionLineControl,
  type DeliveryFeeMode,
  type ReceptionLineControl,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { insertReceptionLotsUnchecked, receptionExpirySchema } from "@/lib/services/haccp/stock-expiry";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers";
import type { PriceSource } from "@/lib/services/purchasing/stock";
import { teamMailConfig, enqueueMailId, mailQuotaLeft, mailLimitReached } from "@/lib/services/core/mail";
import { orderMailboxes } from "@/lib/services/purchasing/purchases";
import { renderOrderPdf, type OrderPdfData } from "@/lib/purchasing/order-pdf";
import { COST_CENTERS, COST_CENTER_LABELS, guessCostCenter } from "@/lib/purchasing/cost-centers";
import { approvalCheckUnchecked } from "@/lib/services/purchasing/purchase-budgets";
import { dispatchNotification, membersWith, settleNotifications } from "@/lib/services/core/notification-center";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class OrderError extends DomainError {}
/** La commande dépasse le budget de la semaine de son poste et la personne n'a pas le droit de valider (v0.401). */
export class ApprovalRequiredError extends OrderError {}
const costCenterField = z.enum(COST_CENTERS, { message: "Poste inconnu : cuisine, bar, salle ou entretien." });
export type OrderStatus = "draft" | "sent" | "confirmed" | "received" | "cancelled";
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Brouillon",
  sent: "Envoyée",
  confirmed: "Confirmée",
  received: "Reçue",
  cancelled: "Annulée",
};

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const num = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);

type Supplier = typeof schema.suppliers.$inferSelect;
export const feeRule = (s: Supplier) => ({
  mode: s.deliveryFeeMode as DeliveryFeeMode,
  fixed: s.deliveryFeeFixed,
  percent: s.deliveryFeePercent,
  tiers: s.deliveryFeeTiers,
});

async function loadOrder(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [o] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!o) return null;
  await requireEstablishment(ctx, o.establishmentId, dbx);
  return o;
}
async function mustLoad(ctx: AccessContext, id: string, dbx: DB, allowed: OrderStatus[]) {
  const o = await loadOrder(ctx, id, dbx);
  if (!o) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!allowed.includes(o.status as OrderStatus))
    throw new OrderError(
      `Action impossible : commande ${ORDER_STATUS_LABELS[o.status as OrderStatus].toLowerCase()}.${
        // Deux personnes sur la même livraison : la seconde doit savoir que rien n'est compté deux fois, et quoi faire.
        o.status === "received"
          ? " La réception a déjà été enregistrée, sans doute depuis un autre appareil. Rechargez la page pour voir les quantités retenues."
          : ""
      }`,
    );
  return o;
}

/**
 * Verrouille la commande dans la transaction et revérifie son statut : le contrôle fait par mustLoad
 * avant la transaction peut être périmé (double clic, deux onglets). Sans ce verrou, un deuxième envoi
 * renumérotait la commande, ou un brouillon remplaçait les lignes d'une commande déjà envoyée.
 */
async function lockOrder(tx: Tx, ctx: AccessContext, id: string, allowed: OrderStatus[]) {
  const [row] = await tx
    .select({ status: schema.purchaseOrders.status })
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)))
    .for("update");
  if (!row) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!allowed.includes(row.status as OrderStatus)) {
    throw new OrderError(
      `La commande vient d'être modifiée (${ORDER_STATUS_LABELS[row.status as OrderStatus].toLowerCase()}) : rechargez la page.`,
    );
  }
  return row.status as OrderStatus;
}

export async function createOrder(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    supplierId: string;
    expectedDate: string;
    comment?: string;
    costCenter?: string | null;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const data = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      supplierId: z.string().uuid("Fournisseur obligatoire"),
      expectedDate: isoDate,
      comment: z
        .string()
        .trim()
        .max(1000)
        .optional()
        .transform((v) => v || null),
      costCenter: z
        .union([costCenterField, z.literal(""), z.null()])
        .optional()
        .transform((v) => v || null),
    })
    .parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [sup] = await dbx
    .select()
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, data.supplierId),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.archivedAt),
      ),
    );
  if (!sup) throw new OrderError("Fournisseur introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.purchaseOrders)
      .values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.create",
      entityType: "purchase_order",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export const orderLinesSchema = z.object({
  expectedDate: isoDate,
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid("Produit invalide"),
        /** Colis si le produit a un conditionnement, sinon quantité en unité de stock. */
        amount: num("Quantité", 4),
        unitPriceHt: num("Prix unitaire HT", 6),
        /** Unité et colis affichés pendant la saisie : une page restée ouverte pendant leur changement est refusée. */
        shown: z.object({ unit: z.string().max(40), packSize: z.string().max(30).nullable() }).optional(),
      }),
    )
    .max(300, "300 lignes au maximum"),
  /** Poste qui commande (v0.401) ; absent = inchangé. */
  costCenter: z
    .union([costCenterField, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
export type OrderLinesInput = z.input<typeof orderLinesSchema>;

/** Taille du colis de commande par produit chez ce fournisseur (règle `orderPack`), null = à l'unité. Ne vérifie aucun droit. */
export async function orderPacksUnchecked(
  ctx: AccessContext,
  supplierId: string,
  items: {
    id: string;
    name: string;
    unit: string;
    supplierRef: string | null;
    packSize: string | null;
    packLabel: string | null;
  }[],
  dbx: DB = defaultDb,
): Promise<Map<string, D | null>> {
  const offers = await offerPricesFor(ctx, supplierId, items, dbx);
  return new Map(
    items.map((i) => {
      const size = orderPack(i, offers.get(i.id)).size;
      return [i.id, size ? new D(size) : null];
    }),
  );
}

/**
 * Ce que contient le brouillon enregistré et que la version envoyée changerait (appli Commande, deux personnes sur la même
 * commande) : une phrase, vide si les quantités sont les mêmes. Quantités dans l'unité de commande (colis, sinon unité).
 */
export async function orderDraftDifferences(
  ctx: AccessContext,
  id: string,
  input: OrderLinesInput,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "purchases.manage");
  await mustLoad(ctx, id, dbx, ["draft"]);
  const data = orderLinesSchema.parse(input);
  const L = schema.purchaseOrderLines;
  const saved = await dbx
    .select({ itemId: L.itemId, packs: L.packs, quantity: L.quantity, name: schema.purchaseItems.name })
    .from(L)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
    .where(and(eq(L.orderId, id), eq(L.organizationId, ctx.organizationId)))
    .orderBy(asc(L.position));
  const mine = new Map(data.lines.map((l) => [l.itemId, new D(l.amount)]));
  const show = (d: InstanceType<typeof D>) => d.toString().replace(".", ",");
  const diffs = saved.flatMap((l) => {
    const theirs = new D(l.packs ?? l.quantity);
    const own = mine.get(l.itemId) ?? new D(0);
    return own.eq(theirs)
      ? []
      : [`${l.name}\u00a0: ${show(theirs)} (vous\u00a0: ${own.isZero() ? "rien" : show(own)})`];
  });
  const known = new Set(saved.map((l) => l.itemId));
  const added = data.lines.filter((l) => !known.has(l.itemId) && new D(l.amount).gt(0)).length;
  const parts: string[] = [];
  if (diffs.length)
    parts.push(
      `Dans sa version : ${diffs.slice(0, 5).join(", ")}${diffs.length > 5 ? ` et ${diffs.length - 5} autres` : ""}.`,
    );
  if (added === 1) parts.push("Un de vos produits n'y est pas.");
  else if (added) parts.push(`${added} de vos produits n'y sont pas.`);
  return parts.join(" ");
}

/** Enregistre le brouillon : remplace toutes les lignes (quantité 0 = ligne retirée) et recalcule les montants. */
export async function saveOrderDraft(ctx: AccessContext, id: string, input: OrderLinesInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  const data = orderLinesSchema.parse(input);
  const kept = data.lines.filter((l) => new D(l.amount).gt(0));
  if (new Set(kept.map((l) => l.itemId)).size !== kept.length) throw new OrderError("Un produit apparaît deux fois.");
  return dbx.transaction((tx) => writeDraftLines(ctx, o, data, kept, tx));
}

/**
 * Produits tenus dans leur unité jusqu'à la fin de la transaction, à prendre AVANT la première ligne de journal : le journal
 * est réservé au premier qui y écrit, et « Compter en litres » tient le produit puis attend le journal (C12-097).
 */
export async function holdItemsUnchecked(tx: Tx, organizationId: string, ids: string[]) {
  if (!ids.length) return [];
  const I = schema.purchaseItems;
  return tx
    .select()
    .from(I)
    .where(and(eq(I.organizationId, organizationId), inArray(I.id, ids)))
    .orderBy(asc(I.id))
    .for("key share");
}

async function writeDraftLines(
  ctx: AccessContext,
  o: typeof schema.purchaseOrders.$inferSelect,
  data: z.output<typeof orderLinesSchema>,
  kept: z.output<typeof orderLinesSchema>["lines"],
  tx: Tx,
) {
  const id = o.id;
  // Lus une fois tenus : une conversion en litres finie pendant l'attente laissait « 3 fûts » devenir « 3 L ».
  const items = await holdItemsUnchecked(
    tx,
    ctx.organizationId,
    kept.map((l) => l.itemId),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  // Conditionnement propre au fournisseur du bon (v0.225) : il prime sur celui de la fiche produit.
  const offerPacks = items.length
    ? await offerPricesFor(
        ctx,
        o.supplierId,
        items.map((i) => ({ id: i.id, unit: i.unit, supplierRef: i.supplierRef })),
        tx,
      )
    : new Map<string, never>();
  const lines = kept.map((l, i) => {
    const it = byId.get(l.itemId);
    if (!it) throw new OrderError(`Ligne ${i + 1} : produit inconnu.`);
    const pack = orderPack(it, offerPacks.get(it.id));
    const packSize = pack.size ? new D(pack.size) : null;
    // « 3 fûts à 51 € » enregistrés après un passage en litres devenaient 90 L à 51 € le litre (appli Commande, tour 55).
    if (l.shown && (l.shown.unit !== it.unit || !new D(l.shown.packSize ?? 1).eq(packSize ?? 1)))
      throw new OrderError(
        `« ${it.name} » a changé d'unité ou de colis pendant votre saisie : rechargez la page, puis vérifiez sa quantité et son prix.`,
      );
    const packLabel = pack.label ?? "Colis";
    const quantity = packSize ? new D(l.amount).times(packSize) : new D(l.amount);
    const lineHt = Money.of(quantity.times(l.unitPriceHt)).round();
    return {
      organizationId: ctx.organizationId,
      orderId: id,
      position: i + 1,
      itemId: it.id,
      packs: packSize ? new D(l.amount).toFixed(4) : null,
      packSize: packSize ? packSize.toFixed(4) : null,
      packLabel: packSize ? packLabel : null,
      quantity: quantity.toFixed(4),
      unitPriceHt: new D(l.unitPriceHt).toFixed(6),
      lineHt: lineHt.toFixed(),
    };
  });
  const [sup] = await tx.select().from(schema.suppliers).where(eq(schema.suppliers.id, o.supplierId));
  const linesHt = Money.sum(lines.map((l) => Money.of(l.lineHt)));
  let fee = lines.length ? deliveryFee(feeRule(sup!), linesHt) : Money.zero();
  await lockOrder(tx, ctx, id, ["draft"]);
  await tx.delete(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
  if (lines.length) await tx.insert(schema.purchaseOrderLines).values(lines);
  // Commande groupée : la date de livraison est celle du groupe, les frais sont répartis ensuite sur tous ses bons.
  await tx
    .update(schema.purchaseOrders)
    .set({
      expectedDate: o.groupId ? o.expectedDate : data.expectedDate,
      comment: data.comment,
      ...(data.costCenter !== undefined ? { costCenter: data.costCenter } : {}),
      linesHt: linesHt.toFixed(),
      deliveryFeeHt: fee.toFixed(),
      totalHt: linesHt.add(fee).toFixed(),
      updatedAt: new Date(),
    })
    .where(eq(schema.purchaseOrders.id, id));
  if (o.groupId) fee = (await rebalanceGroupFeesUnchecked(tx, ctx.organizationId, o.groupId)).get(id) ?? Money.zero();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "purchase_order.save",
    entityType: "purchase_order",
    entityId: id,
    after: { lines: lines.length, totalHt: linesHt.add(fee).toFixed() },
  });
  return { lines: lines.length, linesHt, fee };
}

/**
 * Commande groupée (v0.166) : frais de livraison de la commande unique (règle du fournisseur sur le total des bons en
 * brouillon), répartis au centime près au prorata du montant de chaque bon. Appelée dans la transaction de l'écriture.
 * Envoi interrompu : la règle porte sur le total du groupe, et les bons déjà partis gardent leur part ; les brouillons ne
 * se partagent que le reste, sinon la livraison unique serait comptée deux fois (C03-188).
 */
export async function rebalanceGroupFeesUnchecked(
  tx: Tx | DB,
  organizationId: string,
  groupId: string,
): Promise<Map<string, Money>> {
  const [g] = await tx
    .select({ supplierId: schema.purchaseOrderGroups.supplierId })
    .from(schema.purchaseOrderGroups)
    .where(
      and(eq(schema.purchaseOrderGroups.id, groupId), eq(schema.purchaseOrderGroups.organizationId, organizationId)),
    );
  const out = new Map<string, Money>();
  if (!g) return out;
  const [sup] = await tx.select().from(schema.suppliers).where(eq(schema.suppliers.id, g.supplierId));
  const live = await tx
    .select({
      id: schema.purchaseOrders.id,
      status: schema.purchaseOrders.status,
      linesHt: schema.purchaseOrders.linesHt,
      feeHt: schema.purchaseOrders.deliveryFeeHt,
    })
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.groupId, groupId), ne(schema.purchaseOrders.status, "cancelled")))
    .orderBy(asc(schema.purchaseOrders.createdAt));
  const children = live.filter((c) => c.status === "draft");
  const gone = live.filter((c) => c.status !== "draft");
  const total = Money.sum(children.map((c) => Money.of(c.linesHt)));
  const rest = total.isZero()
    ? Money.zero()
    : deliveryFee(feeRule(sup!), total.add(Money.sum(gone.map((c) => Money.of(c.linesHt))))).sub(
        Money.sum(gone.map((c) => Money.of(c.feeHt))),
      );
  const fee = rest.isNegative() ? Money.zero() : rest;
  const shares = total.isZero()
    ? children.map(() => Money.zero())
    : allocate(
        fee,
        children.map((c) => c.linesHt),
      );
  for (const [i, c] of children.entries()) {
    out.set(c.id, shares[i]!);
    await tx
      .update(schema.purchaseOrders)
      .set({ deliveryFeeHt: shares[i]!.toFixed(), totalHt: Money.of(c.linesHt).add(shares[i]!).toFixed() })
      .where(eq(schema.purchaseOrders.id, c.id));
  }
  return out;
}

/** Envoi : attribue le numéro BC-AAAA-NNNN. L'envoi effectif au fournisseur reste à faire par l'utilisateur. */
/** Refuse l'envoi d'une commande dont les produits HT n'atteignent pas le franco (minimum de commande) du fournisseur. */
export async function assertFranco(
  dbx: DB,
  supplierId: string,
  linesHt: string,
  orderId: string | readonly string[],
  what = "commande",
) {
  const [sup] = await dbx
    .select({
      name: schema.suppliers.name,
      minOrderHt: schema.suppliers.minOrderHt,
      minOrderQuantity: schema.suppliers.minOrderQuantity,
      minOrderUnit: schema.suppliers.minOrderUnit,
    })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.id, supplierId));
  const franco = sup ? francoOf(sup) : null;
  if (!franco) return;
  if (franco.unit === "eur") {
    const ht = Money.of(linesHt),
      min = Money.of(franco.min);
    if (ht.compare(min) >= 0) return;
    throw new OrderError(
      `Franco non atteint chez ${sup!.name} : minimum ${formatEUR(min)} HT, ${what} ${formatEUR(ht)} HT (encore ${formatEUR(min.sub(ht))}). La commande reste en brouillon.`,
    );
  }
  // Franco en bouteilles ou en litres (v0.429) : compté sur les produits du bon, dans l'unité du fournisseur.
  const st = francoStatus(franco, await francoLinesOf(dbx, orderId));
  if (st.ok) return;
  throw new OrderError(
    `Franco non atteint chez ${sup!.name} : minimum ${francoAmount(franco.unit, franco.min)}, ${what} ${francoAmount(franco.unit, st.reached)} (encore ${francoAmount(franco.unit, st.missing)}). La commande reste en brouillon.`,
  );
}

/** Lignes d'un bon (ou de tous les bons d'une commande groupée) pour le calcul du franco (quantité en unités de stock, unité et contenance du produit). */
export async function francoLinesOf(dbx: DB, orderId: string | readonly string[]): Promise<FrancoLine[]> {
  const rows = await dbx
    .select({
      qty: schema.purchaseOrderLines.quantity,
      ht: schema.purchaseOrderLines.lineHt,
      unit: schema.purchaseItems.unit,
      netQuantity: schema.purchaseItems.netQuantity,
      netUnit: schema.purchaseItems.netUnit,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(inArray(schema.purchaseOrderLines.orderId, typeof orderId === "string" ? [orderId] : [...orderId]));
  return rows.map((r) => ({
    item: { unit: r.unit, netQuantity: r.netQuantity, netUnit: r.netUnit },
    stockQty: r.qty,
    ht: r.ht,
  }));
}

/**
 * Budget du poste, relu au moment d'envoyer : deux commandes parties ensemble passaient chacune sous le budget et le dépassaient à
 * elles deux. La seconde attend la première, puis la compte.
 */
async function assertBudgetUnchecked(tx: Tx, ctx: AccessContext, id: string) {
  const O = schema.purchaseOrders;
  const [o] = await tx
    .select({ establishmentId: O.establishmentId, costCenter: O.costCenter, totalHt: O.totalHt })
    .from(O)
    .where(and(eq(O.id, id), eq(O.organizationId, ctx.organizationId)));
  if (!o) return;
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`altair:budget:${o.establishmentId}:${o.costCenter ?? ""}`}))`,
  );
  const over = await approvalCheckUnchecked(ctx, o, new Date(), tx);
  if (over)
    throw new ApprovalRequiredError(
      `Budget ${COST_CENTER_LABELS[over.costCenter].toLowerCase()} de la semaine dépassé de ${formatEUR(over.over)} (${formatEUR(over.spent.add(over.total))} pour ${formatEUR(over.budget)}) : la commande doit être validée par un responsable.`,
    );
}

export async function sendOrder(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  opts: { fromGroup?: boolean; approved?: boolean } = {},
) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (o.groupId && !opts.fromGroup)
    throw new OrderError(
      "Ce bon fait partie d'une commande groupée : envoyez-la depuis la commande groupée (un seul envoi au fournisseur).",
    );
  // Brouillon resté ouvert alors que le fournisseur a été archivé depuis (audit du 23/12, tour 40) : rien ne part chez lui.
  const [sup] = await dbx
    .select({ name: schema.suppliers.name, archivedAt: schema.suppliers.archivedAt })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, o.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (sup?.archivedAt)
    throw new OrderError(`${sup.name} est archivé : restaurez ce fournisseur avant de lui envoyer une commande.`);
  const [{ n }] = (await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.purchaseOrderLines)
    .where(eq(schema.purchaseOrderLines.orderId, id))) as [{ n: number }];
  if (!n) throw new OrderError("Ajoutez au moins un produit avant d'envoyer la commande.");
  // Franco (v0.296, demande du porteur du 09/12/2026 : « impossible de commander si pas franco effectué au minimum ») :
  // une commande sous le minimum du fournisseur reste en brouillon. Commande groupée : minimum vérifié sur le groupe.
  // Le groupe est contrôlé en une fois par sendOrderGroup, avant le premier bon.
  if (!o.groupId) await assertFranco(dbx, o.supplierId, o.linesHt, o.id);
  // Budget du poste (v0.401) : au-delà, la commande attend la validation d'un responsable (sauf commande groupée, préparée par la direction).
  if (!o.costCenter) o.costCenter = await assignCostCenterUnchecked(ctx, id, dbx);
  // Envoi sans numéro client bloqué si l'établissement l'a choisi (audit Achats du 20/12/2026, lot 2) ; sinon avertissement seul.
  const requireRef = (await purchaseControlForUnchecked(ctx, [o.establishmentId], dbx)).get(
    o.establishmentId,
  )!.requireCustomerRef;
  const year = today().slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ max }] = (await dbx
      .select({ max: sql<number>`coalesce(max(substring(${schema.purchaseOrders.number} from 9)::int), 0)` })
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
          sql`${schema.purchaseOrders.number} like ${`BC-${year}-%`}`,
        ),
      )) as [{ max: number }];
    const number = `BC-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
    try {
      await dbx.transaction(async (tx) => {
        await lockOrder(tx, ctx, id, ["draft"]);
        if (!opts.fromGroup && !opts.approved) await assertBudgetUnchecked(tx, ctx, id);
        const [{ k }] = (await tx
          .select({ k: sql<number>`count(*)::int` })
          .from(schema.purchaseOrderLines)
          .where(eq(schema.purchaseOrderLines.orderId, id))) as [{ k: number }];
        if (!k) throw new OrderError("Ajoutez au moins un produit avant d'envoyer la commande.");
        // Numéro client de l'établissement figé sur le bon (audit Achats du 20/12/2026, NC-01) : "" = envoyé sans numéro.
        const customerRef = (await customerRefFor(tx, ctx.organizationId, o.establishmentId, o.supplierId)) ?? "";
        if (requireRef && !customerRef)
          throw new OrderError(
            "Numéro client manquant chez ce fournisseur : ajoutez-le sur la fiche du fournisseur avant d'envoyer la commande.",
            { code: "refus" },
          );
        await tx
          .update(schema.purchaseOrders)
          .set({ status: "sent", number, orderedAt: new Date(), sentCustomerRef: customerRef, updatedAt: new Date() })
          .where(eq(schema.purchaseOrders.id, id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "purchase_order.send",
          entityType: "purchase_order",
          entityId: id,
          before: { status: o.status },
          after: { status: "sent", number, customerRef: customerRef || null },
        });
      });
      return number;
    } catch (e) {
      if (!/purchase_orders_number_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
        throw e;
    }
  }
  throw new OrderError("Numérotation impossible, réessayez.");
}

/**
 * Numéro client à imprimer sur un bon : celui figé à l'envoi pour un bon déjà parti (null si envoyé sans numéro), sinon celui
 * de l'établissement aujourd'hui (brouillon, ou bon envoyé avant la v0.644 qui ne gardait pas le numéro). Jamais celui d'un
 * autre établissement.
 */
export function orderCustomerRef(
  o: { status: string; sentCustomerRef: string | null },
  current: string | null,
): string | null {
  if (o.status !== "draft" && o.sentCustomerRef !== null) return o.sentCustomerRef || null;
  return current;
}

/** Poste deviné d'après les familles des produits du bon (boissons → bar…), enregistré sur le bon. Sans contrôle de droits. */
async function assignCostCenterUnchecked(ctx: AccessContext, id: string, dbx: DB) {
  const rows = await dbx
    .select({ family: schema.purchaseItems.family, ht: schema.purchaseOrderLines.lineHt })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, id));
  const c = guessCostCenter(rows.map((r) => ({ family: r.family, amountHt: Money.of(r.ht) })));
  await dbx
    .update(schema.purchaseOrders)
    .set({ costCenter: c })
    .where(
      and(
        eq(schema.purchaseOrders.id, id),
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        isNull(schema.purchaseOrders.costCenter),
      ),
    );
  return c;
}

/**
 * Notifications de validation (lot 3 de l'audit Achats, A-19) : « commande à valider » aux personnes qui peuvent valider dans
 * l'établissement, puis « commande validée / refusée » à la personne qui l'a passée. Cloche et téléphone selon les préférences.
 */
async function notifyApproval(
  ctx: AccessContext,
  o: typeof schema.purchaseOrders.$inferSelect,
  kind: "commande_a_valider" | "commande_validee" | "commande_refusee",
  to: string[],
  detail: string | null,
  dbx: DB,
) {
  const ids = to.filter((u) => u !== ctx.userId);
  if (!ids.length) return;
  const [sup] = await dbx
    .select({ name: schema.suppliers.name })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.id, o.supplierId));
  const name = sup?.name ?? "fournisseur";
  const total = `${Money.of(o.totalHt).toFixed().replace(".", ",")} € HT`;
  const title =
    kind === "commande_a_valider"
      ? `Commande à valider : ${name} (${total})`
      : kind === "commande_validee"
        ? `Commande ${name} validée et envoyée`
        : `Commande ${name} refusée`;
  await dispatchNotification(dbx, ctx.organizationId, ids, {
    category: "achats",
    kind,
    title,
    body: detail,
    establishmentId: o.establishmentId,
    href: `/achats/commandes/${o.id}`,
  });
}

/** Met une commande en attente de validation (brouillon marqué « à valider »). Sans effet si elle l'est déjà. */
export async function requestApproval(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (o.approvalRequestedAt) return;
  await dbx.transaction(async (tx) => {
    await lockOrder(tx, ctx, id, ["draft"]);
    await tx
      .update(schema.purchaseOrders)
      .set({
        approvalRequestedAt: new Date(),
        approvalRequestedBy: ctx.userId,
        rejectedAt: null,
        rejectedBy: null,
        rejectReason: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.purchaseOrders.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.request_approval",
      entityType: "purchase_order",
      entityId: id,
      after: { costCenter: o.costCenter, totalHt: o.totalHt, reason },
    });
  });
  const approvers = await membersWith(dbx, ctx.organizationId, "purchases.approve", o.establishmentId, ctx.userId);
  await notifyApproval(ctx, o, "commande_a_valider", approvers, reason, dbx);
}

/**
 * Envoi demandé par l'écran (panier, brouillon, appli COMMANDE) : la commande part si elle tient dans le budget de son poste
 * (ou si la personne peut valider) ; sinon elle devient « à valider » et ne part pas chez le fournisseur.
 */
export async function sendOrRequestApproval(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
): Promise<{ sent: true; number: string } | { sent: false; reason: string }> {
  try {
    return { sent: true, number: await sendOrder(ctx, id, dbx) };
  } catch (e) {
    if (!(e instanceof ApprovalRequiredError)) throw e;
    await requestApproval(ctx, id, e.message, dbx);
    return { sent: false, reason: e.message };
  }
}

/** Validation en un clic (v0.401) : la commande à valider part chez le fournisseur, comme un envoi normal. */
export async function approveOrder(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.approve");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (!o.approvalRequestedAt) throw new OrderError("Cette commande n'attend pas de validation.");
  const number = await sendOrder(ctx, id, dbx, { approved: true });
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.purchaseOrders)
      .set({ approvedAt: new Date(), approvedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(schema.purchaseOrders.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.approve",
      entityType: "purchase_order",
      entityId: id,
      after: { number, totalHt: o.totalHt, costCenter: o.costCenter },
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["commande_a_valider"],
      href: `/achats/commandes/${id}`,
    });
  });
  if (o.approvalRequestedBy)
    await notifyApproval(ctx, o, "commande_validee", [o.approvalRequestedBy], `Bon ${number}.`, dbx);
  return number;
}

/** Refus : la commande redevient un brouillon modifiable, avec le motif affiché à la personne qui l'a passée. */
export async function rejectOrder(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.approve");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (!o.approvalRequestedAt) throw new OrderError("Cette commande n'attend pas de validation.");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new OrderError("Indiquez le motif du refus.");
  await dbx.transaction(async (tx) => {
    await lockOrder(tx, ctx, id, ["draft"]);
    await tx
      .update(schema.purchaseOrders)
      .set({
        approvalRequestedAt: null,
        approvalRequestedBy: null,
        rejectedAt: new Date(),
        rejectedBy: ctx.userId,
        rejectReason: why.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(eq(schema.purchaseOrders.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.reject",
      entityType: "purchase_order",
      entityId: id,
      after: { reason: why },
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["commande_a_valider"],
      href: `/achats/commandes/${id}`,
    });
  });
  if (o.approvalRequestedBy)
    await notifyApproval(ctx, o, "commande_refusee", [o.approvalRequestedBy], `Motif : ${why.slice(0, 300)}`, dbx);
}

export async function confirmOrder(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await mustLoad(ctx, id, dbx, ["sent"]);
  await dbx.transaction(async (tx) => {
    await lockOrder(tx, ctx, id, ["sent"]);
    await tx
      .update(schema.purchaseOrders)
      .set({ status: "confirmed", confirmedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.purchaseOrders.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.confirm",
      entityType: "purchase_order",
      entityId: id,
    });
  });
}

export async function cancelOrder(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await mustLoad(ctx, id, dbx, ["draft", "sent", "confirmed"]);
  const why = motifSaisi(reason);
  if (why.length < 3) throw new OrderError("Indiquez le motif de l'annulation.");
  await dbx.transaction(async (tx) => {
    const status = await lockOrder(tx, ctx, id, ["draft", "sent", "confirmed"]);
    await tx
      .update(schema.purchaseOrders)
      .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: why.slice(0, 300), updatedAt: new Date() })
      .where(eq(schema.purchaseOrders.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.cancel",
      entityType: "purchase_order",
      entityId: id,
      before: { status },
      after: { reason: why },
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["commande_a_valider"],
      href: `/achats/commandes/${id}`,
    });
  });
}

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
  const lines = await dbx.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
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
          receptionNote: g.note,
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
      comment: `Reliquat de ${order.number ?? "la commande"} (reste non livré le ${receivedDate.split("-").reverse().join("/")}).`,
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
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.delete_draft",
      entityType: "purchase_order",
      entityId: id,
      before: o,
    });
  });
}

/* ───────────── Lecture ───────────── */

export async function listOrders(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { status?: string; supplierId?: string; byDate?: boolean; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const t = today();
  const query = dbx
    .select({
      order: schema.purchaseOrders,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      invoiceId: schema.purchaseInvoices.id,
      lineCount: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${schema.purchaseOrders.id})`,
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
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        inArray(schema.purchaseOrders.establishmentId, establishmentIds),
        opts.status === "ouvertes"
          ? inArray(schema.purchaseOrders.status, ["draft", "sent", "confirmed"])
          : opts.status === "a_recevoir"
            ? inArray(schema.purchaseOrders.status, ["sent", "confirmed"])
            : opts.status
              ? eq(schema.purchaseOrders.status, opts.status)
              : undefined,
        opts.supplierId && isUuid(opts.supplierId) ? eq(schema.purchaseOrders.supplierId, opts.supplierId) : undefined,
      ),
    )
    .orderBy(
      ...(opts.byDate
        ? // Historique (v0.196) : de la plus récente à la plus ancienne, date de commande (ou de création pour un brouillon).
          [desc(sql`coalesce(${schema.purchaseOrders.orderedAt}, ${schema.purchaseOrders.createdAt})`)]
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
  return new Map(
    lines.map((l) => [
      l.line.itemId,
      offers.get(l.line.itemId)?.supplierRef ||
        (!l.defaultSupplierId || l.defaultSupplierId === supplierId ? l.supplierRef : null),
    ]),
  );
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
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, id))
    .orderBy(asc(schema.purchaseOrderLines.position));
  const refs = await orderLineRefs(ctx, o.supplierId, rawLines, dbx);
  const lines = rawLines.map(({ defaultSupplierId: _habitual, ...l }) => ({
    ...l,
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
  return levels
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
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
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
    if (!kept.length) throw new OrderError("Aucun produit de cette commande n'est encore actif.");
    const catalog = await supplierCatalogUnchecked(
      ctx,
      { supplierId: src.supplierId, establishmentId: src.establishmentId },
      t,
    );
    const created = await createOrder(
      ctx,
      {
        establishmentId: src.establishmentId,
        supplierId: src.supplierId,
        expectedDate: date,
        comment: src.comment ?? undefined,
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
    await saveOrderDraft(ctx, created.id, { expectedDate: date, comment: src.comment, lines }, t);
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
    .orderBy(asc(sql`lower(${schema.purchaseItems.name})`));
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

/** Texte du bon pour un e-mail prérempli (mailto) : l'utilisateur l'envoie depuis sa messagerie. */
export function orderEmailText(
  o: NonNullable<Awaited<ReturnType<typeof getOrder>>>,
  orgName: string,
): { subject: string; body: string } {
  const lines = o.lines.map(
    (l) => `- ${l.name}${l.supplierRef ? ` (réf. ${l.supplierRef})` : ""} : ${lineQuantityText(l.line, l.unit)}`,
  );
  const comment = supplierComment(o.order.comment);
  const date = o.order.expectedDate.split("-").reverse().join("/");
  return {
    subject: `Commande ${o.order.number ?? ""} — ${orgName} — livraison le ${date}`.replace(/\s+/g, " "),
    body: [
      `Bonjour,`,
      ``,
      `Merci de bien vouloir nous livrer le ${date} ${aLieu(o.establishmentName)} :`,
      ``,
      ...lines,
      ``,
      o.customerRef ? `Notre numéro client : ${o.customerRef}` : "",
      comment ? `Commentaire : ${comment}` : "",
      `Montant estimé : ${Money.of(o.order.totalHt).toFixed().replace(".", ",")} € HT.`,
      ``,
      `Cordialement,`,
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}

export type OrderEmailResult =
  | { emailed: true; to: string; attached?: boolean }
  | { emailed: false; reason: "sans_adresse" | "sans_boite" | "adresse_invalide" | "limite_envoi" | "erreur" };

/**
 * Envoie le bon validé au fournisseur (v0.196) : e-mail mis en file par la boîte d'envoi de l'organisation, à l'adresse de la
 * fiche fournisseur. Appelée seulement quand la personne valide la commande en demandant l'envoi. Sans adresse ou sans boîte
 * active : rien ne part, la page propose l'e-mail prérempli. La commande reste « envoyée » (en attente de réception).
 */
export async function emailOrderToSupplier(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<OrderEmailResult> {
  assertPermission(ctx, "purchases.manage");
  const data = await getOrder(ctx, id, dbx);
  if (!data) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!["sent", "confirmed"].includes(data.order.status) || !data.order.number)
    throw new OrderError("Validez la commande avant de l'envoyer au fournisseur.");
  // Boîte « commandes » du fournisseur (une à cinq adresses), à défaut l'e-mail de sa fiche (v0.216).
  const to = orderMailboxes(data.supplier);
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  const cfg = await teamMailConfig(ctx.organizationId, dbx);
  // Boîte ALTAIR de secours au bout de sa limite (AC-02) : le dire, plutôt que « pas de boîte » ou « adresse invalide ».
  if (!cfg)
    return {
      emailed: false,
      reason: (await mailLimitReached(ctx.organizationId, dbx)) ? "limite_envoi" : "sans_boite",
    };
  const mail = orderEmailText(data, orgName);
  const signed = `${mail.body}\n${cfg.senderName || data.establishmentName}\n\nLe bon de commande est joint en PDF.`;
  // Bon de commande PDF joint (v0.216) ; s'il ne peut être produit, l'e-mail part quand même avec le détail dans le texte.
  const pdf = await orderPdfBytes(ctx, data, orgName, dbx).catch((e) => {
    console.error("[commande] PDF", e);
    return null;
  });
  return dbx.transaction(async (tx) => {
    const [att] = pdf
      ? await tx
          .insert(schema.emailAttachments)
          .values({
            organizationId: ctx.organizationId,
            fileName: orderPdfFileName({
              number: data.order.number,
              supplier: data.supplier.name,
              orderedOn: parisDate(data.order.orderedAt ?? data.order.createdAt),
            }),
            content: Buffer.from(pdf),
            size: pdf.length,
          })
          .returning({ id: schema.emailAttachments.id })
      : [];
    const sent: string[] = [],
      outboxIds: string[] = [];
    for (const addr of to) {
      const outboxId = await enqueueMailId(
        tx,
        ctx.organizationId,
        {
          kind: "commande_fournisseur",
          to: addr,
          subject: mail.subject,
          text: att ? signed : `${mail.body}\n${cfg.senderName || data.establishmentName}`,
          attachmentId: att?.id ?? null,
        },
        cfg,
      );
      if (outboxId) {
        sent.push(addr);
        outboxIds.push(outboxId);
      }
    }
    if (!sent.length)
      return {
        emailed: false as const,
        reason: (await mailQuotaLeft(ctx.organizationId, cfg, tx))
          ? ("adresse_invalide" as const)
          : ("limite_envoi" as const),
      };
    const joined = sent.join(", ").slice(0, 300);
    // Identifiants en file gardés sur la commande (AC-02) : son état réel (parti, échec) se lit ensuite dans la file d'envoi.
    await tx
      .update(schema.purchaseOrders)
      .set({ emailedTo: joined, emailedAt: new Date(), emailOutboxIds: outboxIds, updatedAt: new Date() })
      .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.email",
      entityType: "purchase_order",
      entityId: id,
      after: { to: sent, number: data.order.number, pdf: !!att },
    });
    return { emailed: true as const, to: joined, attached: !!att };
  });
}

/** « Société Alpha SAS » : la forme juridique n'est ajoutée que si le nom ne la porte pas déjà (« Alpha SAS SAS », audit 24/12). */
export function legalTitle(name: string | null | undefined, form: string | null | undefined): string {
  const n = name?.trim() ?? "",
    f = form?.trim() ?? "";
  const words = (v: string) =>
    ` ${v
      .toLowerCase()
      .replace(/\./g, "")
      .replace(/[^a-z0-9à-ÿ]+/g, " ")
      .trim()} `;
  return !n || !f || words(n).includes(words(f)) ? n || "" : `${n} ${f}`;
}

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

/** Contenu du bon PDF d'une commande validée : l'établissement est l'adresse de livraison, montants du bon tels qu'enregistrés. */
async function orderPdfBytes(ctx: AccessContext, data: LoadedOrder, orgName: string, dbx: DB): Promise<Uint8Array> {
  const [est] = await dbx
    .select({
      name: schema.establishments.name,
      addressLine: schema.establishments.addressLine,
      postalCode: schema.establishments.postalCode,
      city: schema.establishments.city,
      legalName: schema.companies.legalName,
      legalForm: schema.companies.legalForm,
      siren: schema.companies.siren,
      vatNumber: schema.companies.vatNumber,
      hr: schema.companies.hrSettings,
    })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(
        eq(schema.establishments.id, data.order.establishmentId),
        eq(schema.establishments.organizationId, ctx.organizationId),
      ),
    );
  const s = data.supplier,
    o = data.order;
  const fee = new D(o.totalHt).minus(o.linesHt);
  const present = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x && !!x.trim());
  const estAddress = present([est?.addressLine, [est?.postalCode, est?.city].filter(Boolean).join(" ")]);
  const orderMail = (s.orderEmail || s.email || "")
    .split(/[,;\s]+/)
    .filter(Boolean)
    .join(", ");
  const pdf: OrderPdfData = {
    number: o.number ?? "Brouillon",
    orderedOn: parisDate(o.orderedAt ?? o.createdAt),
    deliveryOn: o.expectedDate,
    supplier: {
      name: s.name,
      lines: present([s.addressLine, [s.postalCode, s.city].filter(Boolean).join(" "), orderMail, s.phone]),
    },
    delivery: { name: est?.name ?? data.establishmentName, lines: present([...estAddress, orgName]) },
    // Facturé à : la société de l'établissement (raison sociale, siège déclaré sinon adresse de l'établissement, SIREN, TVA).
    billing: {
      name: legalTitle(est?.legalName, est?.legalForm) || orgName,
      lines: present([
        ...(est?.hr?.registeredAddress ? [est.hr.registeredAddress] : estAddress),
        est?.siren ? `SIREN ${est.siren}` : null,
        est?.vatNumber ? `TVA ${est.vatNumber}` : null,
      ]),
    },
    // Numéro client de l'établissement qui commande (v0.296) ; absent = « À communiquer », jamais celui d'un autre établissement.
    // Bon déjà envoyé : le numéro figé à l'envoi (audit Achats du 20/12/2026, NC-01), pour se réimprimer à l'identique.
    customerRef:
      orderCustomerRef(o, await customerRefFor(dbx, ctx.organizationId, o.establishmentId, s.id)) ?? "À communiquer",
    lines: data.lines.map((l) => {
      const packs = l.line.packs && l.line.packSize && new D(l.line.packs).gt(0);
      return {
        name: l.name,
        ref: l.supplierRef,
        quantity: packs ? l.line.packs! : l.line.quantity,
        packaging: packs ? `${l.line.packLabel ?? "Colis"} de ${unitCount(l.line.packSize!, l.unit)}` : null,
        billedQuantity: l.line.quantity,
        billedUnit: l.unit,
        unitPriceHt: l.line.unitPriceHt,
        lineHt: l.line.lineHt,
      };
    }),
    linesHt: o.linesHt,
    deliveryFeeHt: fee.gt(0) ? fee.toFixed(2) : null,
    totalHt: o.totalHt,
    comment: supplierComment(o.comment),
    issuer: orgName,
    vat: (() => {
      const v = orderVat(
        data.lines.map((l) => ({ lineHt: l.line.lineHt, vatRate: l.vatRate })),
        data.order.deliveryFeeHt,
      );
      return { missing: v.missing, rates: v.rates.map((r) => ({ label: r.label, vat: r.vat.toFixed() })) };
    })(),
  };
  return renderOrderPdf(pdf);
}

/** Bon de commande en PDF à télécharger depuis la commande (v0.216). */
export async function orderPdf(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; bytes: Uint8Array } | null> {
  assertPermission(ctx, "purchases.view");
  const data = await getOrder(ctx, id, dbx);
  if (!data) return null;
  const bytes = await orderPdfBytes(ctx, data, orgName, dbx);
  // Nom demandé par le porteur (14/12/2026) : numéro du bon + fournisseur + date de commande (jour de Paris).
  return {
    fileName: orderPdfFileName({
      number: data.order.number,
      supplier: data.supplier.name,
      orderedOn: parisDate(data.order.orderedAt ?? data.order.createdAt),
    }),
    bytes,
  };
}

/* ───────────── Contrôle de réception (FIN-PURCH-007) ───────────── */

/** Fenêtre des alertes « Écart de réception » : commandes reçues depuis au plus ce nombre de jours. */
export const RECEPTION_ALERT_DAYS = 30;

export interface ReceptionControlLine {
  lineId: string;
  itemId: string;
  label: string;
  unit: string;
  ordered: D;
  received: D;
  /** Arrivé ensuite avec un reliquat et couvert par la facture de cette commande (0 sinon). */
  receivedLater: D;
  orderedUnitPrice: D;
  receivedUnitPrice: D | null;
  /** Σ des lignes des factures non annulées liées à la commande (même produit), en unité de stock ; null = Donnée manquante. */
  invoiced: D | null;
  invoicedReason: string | null;
  invoicedUnitPrice: D | null;
  control: ReceptionLineControl;
}

type Order = typeof schema.purchaseOrders.$inferSelect;

/**
 * Reliquats d'une commande (audit 360° Achats, tour 13) : un reliquat non annulé porte le manquant, qui ne se réclame donc pas
 * sur la commande d'origine ; ce qui est arrivé ensuite, sans facture à part, est couvert par la facture d'origine.
 */
async function backorderCover(ctx: AccessContext, orderId: string, dbx: DB) {
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines;
  const arrived = new Map<string, D>();
  const seen: string[] = [];
  for (let from = [orderId]; from.length;) {
    const next = await dbx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.backorderOfId, from), ne(O.status, "cancelled")));
    from = next.map((x) => x.id).filter((id) => !seen.includes(id));
    seen.push(...from);
  }
  if (seen.length) {
    const rows = await dbx
      .select({ itemId: L.itemId, quantity: L.receivedQuantity })
      .from(L)
      .innerJoin(O, eq(O.id, L.orderId))
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          inArray(O.id, seen),
          eq(O.status, "received"),
          sql`NOT EXISTS (SELECT 1 FROM purchase_invoices pi WHERE pi.purchase_order_id = ${O.id} AND pi.cancelled_at IS NULL AND pi.kind = 'invoice')`,
        ),
      );
    for (const x of rows) arrived.set(x.itemId, (arrived.get(x.itemId) ?? new D(0)).plus(x.quantity ?? "0"));
  }
  return { exists: seen.length > 0, arrived };
}

/** Contrôle commandé / reçu / facturé d'une commande reçue. Ne vérifie aucun droit : l'appelant a chargé la commande dans son périmètre. */
export async function receptionControlUnchecked(ctx: AccessContext, o: Order, dbx: DB = defaultDb) {
  const control = (await purchaseControlForUnchecked(ctx, [o.establishmentId], dbx)).get(o.establishmentId)!;
  const lines = await dbx
    .select({ line: schema.purchaseOrderLines, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(
      and(
        eq(schema.purchaseOrderLines.orderId, o.id),
        eq(schema.purchaseOrderLines.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.purchaseOrderLines.position));
  const invLines = await dbx
    .select({
      itemId: schema.purchaseInvoiceLines.itemId,
      quantity: schema.purchaseInvoiceLines.quantity,
      unit: schema.purchaseInvoiceLines.unit,
      lineHt: schema.purchaseInvoiceLines.lineHt,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.purchaseOrderId, o.id),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
      ),
    );
  const hasInvoice = invLines.length > 0;
  const later = await backorderCover(ctx, o.id, dbx);
  const out: ReceptionControlLine[] = lines.map(({ line: l, name, unit }) => {
    let invoiced: D | null = null,
      reason: string | null = hasInvoice ? null : "aucune facture liée à la commande",
      amount = Money.zero();
    if (hasInvoice) {
      invoiced = new D(0);
      for (const il of invLines.filter((x) => x.itemId === l.itemId)) {
        try {
          invoiced = invoiced!.plus(convertQuantity(il.quantity, il.unit, unit));
          amount = amount.add(Money.of(il.lineHt));
        } catch {
          invoiced = null;
          reason = `unité incompatible : ${il.unit} ↔ ${unit}`;
          break;
        }
      }
    }
    const ordered = new D(l.quantity),
      received = new D(l.receivedQuantity ?? "0");
    // Seule la part facturée au-delà de la première livraison compte : une facture des 8 kg livrés d'abord reste juste.
    const receivedLater = invoiced
      ? D.min(later.arrived.get(l.itemId) ?? 0, D.max(0, invoiced.minus(received)))
      : new D(0);
    return {
      lineId: l.id,
      itemId: l.itemId,
      label: name,
      unit,
      ordered,
      received,
      receivedLater,
      orderedUnitPrice: new D(l.unitPriceHt),
      receivedUnitPrice: l.receivedUnitPriceHt ? new D(l.receivedUnitPriceHt) : null,
      invoiced,
      invoicedReason: reason,
      invoicedUnitPrice:
        invoiced && invoiced.gt(0) ? amount.amount.div(invoiced).toDecimalPlaces(6, D.ROUND_HALF_UP) : null,
      control: receptionLineControl({
        ordered,
        received,
        receivedLater,
        invoiced,
        tolerancePct: control.receptionTolerancePct,
      }),
    };
  });
  const status = out.some((l) => l.control.status === "ecart")
    ? "ecart"
    : out.some((l) => l.control.status === "donnee_manquante")
      ? "donnee_manquante"
      : "ok";
  return {
    lines: out,
    hasInvoice,
    /** Le manquant est attendu ou arrivé avec un reliquat : il ne se réclame pas. */
    hasBackorder: later.exists,
    tolerancePct: control.receptionTolerancePct,
    toleranceOrigin: control.origin.receptionTolerancePct,
    status: status as "ok" | "ecart" | "donnee_manquante",
  };
}

/** Contrôle de réception d'une commande reçue (null si la commande n'est pas reçue). */
export async function receptionControl(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o || o.status !== "received") return null;
  return { order: o, ...(await receptionControlUnchecked(ctx, o, dbx)) };
}

/** Commandes reçues depuis `since` avec au moins une ligne hors tolérance et aucune demande d'avoir ouverte, envoyée ou acceptée. */
export async function receptionGaps(
  ctx: AccessContext,
  establishmentIds: string[],
  since: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const orders = await dbx
    .select({
      order: schema.purchaseOrders,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
    })
    .from(schema.purchaseOrders)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseOrders.establishmentId))
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        inArray(schema.purchaseOrders.establishmentId, scope),
        eq(schema.purchaseOrders.status, "received"),
        sql`${schema.purchaseOrders.receivedDate} >= ${since}`,
        sql`NOT EXISTS (SELECT 1 FROM credit_requests cr WHERE cr.purchase_order_id = ${schema.purchaseOrders.id} AND cr.status IN ('open', 'sent', 'partial', 'accepted'))`,
      ),
    )
    .orderBy(desc(schema.purchaseOrders.receivedDate));
  const out = [];
  for (const r of orders) {
    const c = await receptionControlUnchecked(ctx, r.order, dbx);
    // Manquant suivi par un reliquat : rien à réclamer, donc pas d'alerte (sauf quantité facturée en trop).
    const gaps = c.lines.filter(
      (l) => l.control.status === "ecart" && (!c.hasBackorder || l.control.invoicedOutside || l.received.gt(l.ordered)),
    );
    if (gaps.length) out.push({ ...r, tolerancePct: c.tolerancePct, lines: gaps });
  }
  return out;
}
