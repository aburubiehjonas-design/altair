/**
 * Bons de commande fournisseurs et réceptions (lot 3 bis, étape 2).
 * Cycle : brouillon → envoyée → confirmée (facultatif) → reçue, ou annulée. Reçue ou annulée = figée (triggers).
 * Envoi au fournisseur : seulement quand la personne valide la commande (v0.196), par la boîte d'envoi de l'organisation
 * (Réglages › E-mails) à l'adresse de la fiche fournisseur ; sinon e-mail prérempli ou bon imprimable.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { isDuplicate } from "@/lib/errors";
import { orderMailboxes } from "@/lib/purchasing/order-mailboxes";
import { orderPack } from "@/lib/purchasing/pack-count";
import { francoOf, francoStatus, francoAmount, type FrancoLine } from "@/lib/purchasing/franco";
import { customerRefFor } from "@/lib/services/purchasing/supplier-customer-refs";
import { and, eq, isNull, isNotNull, asc, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, Money, deliveryFee, allocate, formatEUR } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { requireEstablishment } from "@/lib/services/core/scope";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers-lecture";
import { COST_CENTER_LABELS, guessCostCenter } from "@/lib/purchasing/cost-centers";
import { approvalCheckUnchecked } from "@/lib/services/purchasing/purchase-budgets";
import { parisDate } from "@/lib/team/clock";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { motifSaisi } from "@/lib/format/motif";
import {
  isoDate,
  costCenterField,
  OrderError,
  num,
  mustLoad,
  type Tx,
  feeRule,
  lockOrder,
  archivedItemsText,
  ApprovalRequiredError,
  today,
} from "@/lib/services/purchasing/orders-commun";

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
    if (!(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.supplierId)))
      throw new OrderError("Fournisseur introuvable.", { code: "introuvable" });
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
  return dbx.transaction(async (tx) => {
    const saved = await writeDraftLines(ctx, o, data, kept, tx);
    // Commande à valider changée entre-temps : l'alerte des responsables annonçait encore l'ancien montant (C03-309).
    const totalHt = saved.linesHt.add(saved.fee);
    if (o.approvalRequestedAt && !totalHt.sub(Money.of(o.totalHt)).isZero()) {
      await settleNotifications(tx, ctx.organizationId, { kinds: ["commande_a_valider"], href: orderHref(id) });
      const approvers = await membersWith(tx, ctx.organizationId, "purchases.approve", o.establishmentId, ctx.userId);
      const detail = `Montant modifié : ${formatEUR(Money.of(o.totalHt))} avant.`;
      await notifyApproval(ctx, { ...o, totalHt: totalHt.toFixed() }, "commande_a_valider", approvers, detail, tx);
    }
    return saved;
  });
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
  const before = data.costCenter === undefined ? await guessedCostCenter(tx, id) : null;
  await tx.delete(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
  if (lines.length) await tx.insert(schema.purchaseOrderLines).values(lines);
  // Un envoi refusé gardait le poste deviné sur les produits d'alors : le vin remplacé par des légumes restait compté au bar
  // (C12-398). Le poste suit les produits tant qu'il est celui que les produits donnaient ; choisi autrement, il reste.
  if (before)
    await tx
      .update(schema.purchaseOrders)
      .set({ costCenter: await guessedCostCenter(tx, id) })
      .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.costCenter, before)));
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

/**
 * Frais de livraison des bons en brouillon, remis à la règle actuelle du fournisseur (C03-305) : gardés de l'enregistrement, ils
 * restaient dans la liste, le PDF et le bon envoyé alors que la page du bon montrait déjà les nouveaux. `orderId` : ce bon seul.
 */
export async function refreshDraftFeesUnchecked(
  tx: Tx | DB,
  organizationId: string,
  supplierId: string,
  orderId?: string,
): Promise<number> {
  const O = schema.purchaseOrders;
  const [sup] = await tx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.organizationId, organizationId)));
  if (!sup) return 0;
  const drafts = await tx
    .select({ id: O.id, groupId: O.groupId, linesHt: O.linesHt, feeHt: O.deliveryFeeHt })
    .from(O)
    .where(
      and(
        eq(O.organizationId, organizationId),
        eq(O.supplierId, supplierId),
        eq(O.status, "draft"),
        orderId ? eq(O.id, orderId) : undefined,
      ),
    )
    .orderBy(asc(O.id))
    .for("update");
  let changed = 0;
  for (const o of drafts) {
    if (o.groupId) continue;
    const lines = Money.of(o.linesHt);
    const fee = lines.isZero() ? Money.zero() : deliveryFee(feeRule(sup), lines);
    if (fee.compare(Money.of(o.feeHt)) === 0) continue;
    await tx
      .update(O)
      .set({ deliveryFeeHt: fee.toFixed(), totalHt: lines.add(fee).toFixed() })
      .where(eq(O.id, o.id));
    changed++;
  }
  for (const g of new Set(drafts.flatMap((o) => o.groupId ?? [])))
    await rebalanceGroupFeesUnchecked(tx, organizationId, g);
  return changed;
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
 * Produit archivé alors qu'il restait sur un brouillon ou une commande à valider : il ne part pas chez le fournisseur, comme
 * dans les commandes récurrentes (C03-306). Commande groupée : contrôlé sur tous ses bons, avant le premier envoi.
 */
export async function assertNoArchivedItemUnchecked(dbx: DB | Tx, orderIds: readonly string[]) {
  const rows = await dbx
    .selectDistinct({ name: schema.purchaseItems.name })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(and(inArray(schema.purchaseOrderLines.orderId, [...orderIds]), isNotNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  if (rows.length) throw new OrderError(archivedItemsText(rows.map((r) => r.name)));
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

/** Budget de chaque restaurant d'une commande groupée, avant le premier bon : une personne qui ne peut pas valider ne le dépasse pas. */
export async function assertGroupBudgetUnchecked(ctx: AccessContext, orderIds: readonly string[], dbx: DB) {
  const O = schema.purchaseOrders;
  for (const id of orderIds) {
    const [o] = await dbx
      .select({
        establishmentId: O.establishmentId,
        costCenter: O.costCenter,
        totalHt: O.totalHt,
        name: schema.establishments.name,
      })
      .from(O)
      .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
      .where(and(eq(O.id, id), eq(O.organizationId, ctx.organizationId)));
    if (!o) continue;
    const costCenter = o.costCenter ?? (await assignCostCenterUnchecked(ctx, id, dbx));
    const over = await approvalCheckUnchecked(ctx, { ...o, costCenter }, new Date(), dbx);
    if (over)
      throw new OrderError(
        `${o.name} : budget ${COST_CENTER_LABELS[over.costCenter].toLowerCase()} de la semaine dépassé de ${formatEUR(over.over)}. Réduisez son bon, ou demandez à un responsable d'envoyer la commande groupée. Rien n'est parti.`,
        { code: "refus" },
      );
  }
}

export async function sendOrder(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  opts: { fromGroup?: boolean; approved?: boolean; seenTotalHt?: string } = {},
) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (o.groupId && !opts.fromGroup)
    throw new OrderError(
      "Ce bon fait partie d'une commande groupée : envoyez-la depuis la commande groupée (un seul envoi au fournisseur).",
    );
  // Brouillon resté ouvert alors que le fournisseur a été archivé depuis (audit du 23/12, tour 40) : rien ne part chez lui.
  const [sup] = await dbx
    .select({
      name: schema.suppliers.name,
      archivedAt: schema.suppliers.archivedAt,
      deletedAt: schema.suppliers.deletedAt,
    })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, o.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  // Supprimé : il ne se restaure pas, le conseil de le restaurer menait à un refus (C03-308).
  if (sup?.deletedAt) throw new OrderError(`${sup.name} : ce fournisseur n'existe plus, supprimez ce brouillon.`);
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
  if (!o.groupId) {
    await assertNoArchivedItemUnchecked(dbx, [o.id]);
    await assertFranco(dbx, o.supplierId, o.linesHt, o.id);
  }
  // Budget du poste (v0.401) : au-delà, la commande attend la validation d'un responsable (commande groupée : contrôlé avant le premier bon).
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
        if (opts.seenTotalHt) await assertSeenTotalUnchecked(tx, id, opts.seenTotalHt);
        if (!opts.fromGroup) await refreshDraftFeesUnchecked(tx, ctx.organizationId, o.supplierId, id);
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
          .set({
            status: "sent",
            number,
            orderedAt: new Date(),
            sentCustomerRef: customerRef,
            updatedAt: new Date(),
            // Écrit avec l'envoi : une coupure juste après laissait une commande partie sans dire qui l'a validée (C13-226).
            ...(opts.approved ? { approvedAt: new Date(), approvedBy: ctx.userId } : {}),
          })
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
        if (opts.approved)
          await writeAudit(tx, {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            action: "purchase_order.approve",
            entityType: "purchase_order",
            entityId: id,
            after: { number, totalHt: o.totalHt, costCenter: o.costCenter },
          });
        await settleNotifications(tx, ctx.organizationId, { kinds: ["commande_a_valider"], href: orderHref(id) });
        // Envoyée depuis le bon par un responsable, sans passer par « Valider » : la personne qui attendait l'apprend aussi.
        if (o.approvalRequestedAt && o.approvalRequestedBy)
          await notifyApproval(ctx, o, "commande_validee", [o.approvalRequestedBy], `Bon ${number}.`, tx);
      });
      return number;
    } catch (e) {
      if (!isDuplicate(e, "purchase_orders_number_uq")) throw e;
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

/** Poste que donnent les produits du bon ; null sans produit. */
async function guessedCostCenter(dbx: DB | Tx, id: string) {
  const rows = await dbx
    .select({ family: schema.purchaseItems.family, ht: schema.purchaseOrderLines.lineHt })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, id))
    .orderBy(asc(schema.purchaseOrderLines.position));
  return rows.length ? guessCostCenter(rows.map((r) => ({ family: r.family, amountHt: Money.of(r.ht) }))) : null;
}

/** Poste deviné d'après les familles des produits du bon (boissons → bar…), enregistré sur le bon. Sans contrôle de droits. */
async function assignCostCenterUnchecked(ctx: AccessContext, id: string, dbx: DB) {
  const c = (await guessedCostCenter(dbx, id)) ?? "cuisine";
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
/** Lien d'un bon dans ses alertes : sert à les envoyer et à les retirer. */
export const orderHref = (id: string) => `/achats/commandes/${id}`;

async function assertSeenTotalUnchecked(tx: Tx, id: string, seen: string) {
  const [o] = await tx
    .select({ totalHt: schema.purchaseOrders.totalHt })
    .from(schema.purchaseOrders)
    .where(eq(schema.purchaseOrders.id, id));
  if (/^\d+(\.\d+)?$/.test(seen) && Money.of(o!.totalHt).sub(Money.of(seen)).isZero()) return;
  throw new OrderError(
    `Cette commande vient d'être modifiée : elle est maintenant à ${formatEUR(Money.of(o!.totalHt))} HT. Relisez-la avant de la valider.`,
    { code: "conflit" },
  );
}

async function notifyApproval(
  ctx: AccessContext,
  o: typeof schema.purchaseOrders.$inferSelect,
  kind: "commande_a_valider" | "commande_validee" | "commande_refusee" | "commande_annulee",
  to: string[],
  detail: string | null,
  dbx: Tx,
  /** Bon supprimé : sa page n'existe plus, le lien ouvre la liste. */
  deleted = false,
) {
  const ids = to.filter((u) => u !== ctx.userId);
  if (!ids.length) return;
  const [sup] = await dbx
    .select({ name: schema.suppliers.name, email: schema.suppliers.email, orderEmail: schema.suppliers.orderEmail })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.id, o.supplierId));
  const name = sup?.name ?? "fournisseur";
  const total = `${formatEUR(Money.of(o.totalHt))} HT`;
  const title =
    kind === "commande_a_valider"
      ? `Commande à valider : ${name} (${total})`
      : kind === "commande_validee"
        ? `Commande ${name} validée`
        : `Commande ${name} ${kind === "commande_refusee" ? "refusée" : "annulée"}`;
  await dispatchNotification(dbx, ctx.organizationId, ids, {
    category: "achats",
    kind,
    title,
    // Sans adresse, aucun e-mail n'est parti : la personne qui a passé la commande doit le savoir (C03-329).
    body:
      kind === "commande_validee" && !(sup && orderMailboxes(sup).length)
        ? `${detail ?? ""} Ce fournisseur n'a pas d'adresse e-mail : transmettez-lui le bon.`.trim()
        : detail,
    establishmentId: o.establishmentId,
    // Son auteur a pu changer de restaurant depuis (C07-229).
    stillAt: o.establishmentId,
    href: deleted ? "/achats/commandes" : orderHref(o.id),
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
    // D'un seul tenant (C16-214) : « à valider » enregistré sans l'alerte, la commande attendait sans que personne ne le sache,
    // et la redemander ne faisait rien.
    const approvers = await membersWith(tx, ctx.organizationId, "purchases.approve", o.establishmentId, ctx.userId);
    await notifyApproval(ctx, o, "commande_a_valider", approvers, reason, tx);
  });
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
export async function approveOrder(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  /** Montant affiché au responsable : modifiée depuis, la commande est à relire avant de partir (C03-309). */
  seenTotalHt?: string,
) {
  assertPermission(ctx, "purchases.approve");
  const o = await mustLoad(ctx, id, dbx, ["draft"]);
  if (!o.approvalRequestedAt) throw new OrderError("Cette commande n'attend pas de validation.");
  return sendOrder(ctx, id, dbx, { approved: true, seenTotalHt });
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
      href: orderHref(id),
    });
    if (o.approvalRequestedBy)
      await notifyApproval(ctx, o, "commande_refusee", [o.approvalRequestedBy], `Motif : ${why.slice(0, 300)}`, tx);
  });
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

/**
 * Le fournisseur livre un autre jour : la commande partie attend à la nouvelle date, sans retard annoncé à tort (CMD-326).
 * Aucun e-mail ne part. La ponctualité du fournisseur reste jugée sur la première date (`supplierRatings`).
 */
export async function rescheduleOrder(ctx: AccessContext, id: string, date: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const expectedDate = isoDate.parse(date);
  if (expectedDate < today())
    throw new OrderError("La date de livraison est passée : choisissez aujourd'hui ou plus tard.");
  await mustLoad(ctx, id, dbx, ["sent", "confirmed"]);
  await dbx.transaction(async (tx) => {
    await lockOrder(tx, ctx, id, ["sent", "confirmed"]);
    const mine = and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId));
    const [before] = await tx
      .select({ expectedDate: schema.purchaseOrders.expectedDate })
      .from(schema.purchaseOrders)
      .where(mine);
    if (before!.expectedDate === expectedDate)
      throw new OrderError("La livraison est déjà prévue ce jour-là : choisissez une autre date.");
    await tx
      .update(schema.purchaseOrders)
      // Les alertes « aujourd'hui » et « en retard » repartent de la nouvelle date.
      .set({ expectedDate, deliveryDueAlertAt: null, deliveryLateAlertAt: null, updatedAt: new Date() })
      .where(mine);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.reschedule",
      entityType: "purchase_order",
      entityId: id,
      before: { expectedDate: before!.expectedDate },
      after: { expectedDate },
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["livraison_du_jour", "livraison_en_retard"],
      href: orderHref(id),
    });
  });
}

export async function cancelOrder(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await mustLoad(ctx, id, dbx, ["draft", "sent", "confirmed"]);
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
      href: orderHref(id),
    });
    await tellCancelled(ctx, { ...o, status }, `Motif : ${why.slice(0, 300)}`, tx);
  });
}

/**
 * Commande annulée ou supprimée par un collègue (C16-260) : la personne qui l'attend l'apprend, sinon elle compte sur une
 * livraison qui ne viendra pas. Celle qui demandait la validation, ou celle qui l'a passée quand elle était partie chez le
 * fournisseur. Rien pour un brouillon jamais envoyé, ni pour une livraison dont le jour est passé (rangement).
 */
export async function tellCancelled(
  ctx: AccessContext,
  o: typeof schema.purchaseOrders.$inferSelect,
  detail: string,
  tx: Tx,
  deleted = false,
) {
  const waiting = o.status === "draft" ? (o.approvalRequestedAt ? o.approvalRequestedBy : null) : o.createdBy;
  if (!waiting || waiting === ctx.userId) return;
  if (o.status !== "draft" && o.expectedDate && o.expectedDate < parisDate(new Date())) return;
  const team = await membersWith(tx, ctx.organizationId, "purchases.manage", o.establishmentId, ctx.userId);
  if (!team.includes(waiting)) return;
  await notifyApproval(ctx, o, "commande_annulee", [waiting], detail, tx, deleted);
}
