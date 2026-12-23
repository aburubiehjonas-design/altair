/**
 * Commandes groupées multi-établissements (v0.166, FIN-PURCH-GROUP).
 * Une seule commande chez un fournisseur pour plusieurs établissements : un bon par établissement (lignes, réception,
 * facture et stock propres à chacun), prérempli seul avec les quantités recommandées (stock cible − stock − en cours) et
 * le prix de l'offre ou le dernier prix connu. Les frais de livraison de la commande unique sont répartis au prorata du
 * montant de chaque établissement (au centime, sans perte). Envoi consolidé : un seul e-mail au fournisseur, adresse de
 * livraison et liste par établissement, puis total par produit. Aucun envoi automatique : e-mail prérempli à transmettre.
 * Droits : voir = purchases.view ; créer, envoyer, annuler = purchases.manage. Tous les établissements du groupe vérifiés.
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import {
  OrderError,
  createOrder,
  deleteDraftOrder,
  orderCatalog,
  rebalanceGroupFeesUnchecked,
  saveOrderDraft,
  sendOrder,
} from "@/lib/services/purchasing/orders";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

const G = schema.purchaseOrderGroups,
  O = schema.purchaseOrders,
  OL = schema.purchaseOrderLines;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const dup = (e: unknown) =>
  /purchase_order_groups_number_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? ""));
export const GROUP_STATUS: Record<string, string> = { draft: "Brouillon", sent: "Envoyée", cancelled: "Annulée" };

export const orderGroupSchema = z.object({
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  expectedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de livraison invalide")
    .refine(isCalendarDay, "Date de livraison invalide"),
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

/** Crée le groupe et un bon en brouillon par établissement, prérempli avec les quantités recommandées. */
export async function createOrderGroup(
  ctx: AccessContext,
  input: OrderGroupInput,
  dbx: DB = defaultDb,
): Promise<{ id: string; prefilled: number }> {
  assertPermission(ctx, "purchases.manage");
  const v = orderGroupSchema.parse(input);
  for (const e of v.establishmentIds) await requireEstablishment(ctx, e, dbx);
  const [g] = await dbx.transaction(async (tx) => {
    const row = await tx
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
      entityId: row[0]!.id,
      after: { supplierId: v.supplierId, establishments: v.establishmentIds.length },
    });
    return row;
  });
  let prefilled = 0;
  try {
    for (const establishmentId of v.establishmentIds) {
      const o = await createOrder(
        ctx,
        { establishmentId, supplierId: v.supplierId, expectedDate: v.expectedDate, comment: v.comment ?? undefined },
        dbx,
      );
      await dbx.update(O).set({ groupId: g!.id }).where(eq(O.id, o.id));
      if (!v.prefill) continue;
      const lines = (await orderCatalog(ctx, o.id, dbx))
        .filter((c) => c.suggested && c.price)
        .map((c) => ({ itemId: c.itemId, amount: c.suggested!.toString(), unitPriceHt: c.price!.price }));
      if (lines.length) {
        await saveOrderDraft(ctx, o.id, { expectedDate: v.expectedDate, comment: v.comment, lines }, dbx);
        prefilled += lines.length;
      }
    }
  } catch (e) {
    // Fournisseur introuvable ou autre refus : le groupe vide est retiré, rien ne reste à moitié créé.
    const left = await dbx.select({ id: O.id }).from(O).where(eq(O.groupId, g!.id));
    for (const o of left) await deleteDraftOrder(ctx, o.id, dbx);
    await dbx.delete(G).where(eq(G.id, g!.id));
    throw e;
  }
  await dbx.transaction((tx) => rebalanceGroupFeesUnchecked(tx, ctx.organizationId, g!.id));
  return { id: g!.id, prefilled };
}

/** Ajoute un établissement à une commande groupée en brouillon. */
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
  const o = await createOrder(
    ctx,
    { establishmentId, supplierId: g.supplierId, expectedDate: g.expectedDate, comment: g.comment ?? undefined },
    dbx,
  );
  await dbx.update(O).set({ groupId: g.id }).where(eq(O.id, o.id));
  return o.id;
}

export async function listOrderGroups(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  for (const e of establishmentIds) await requireEstablishment(ctx, e, dbx);
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      g: G,
      supplierName: schema.suppliers.name,
      orders: sql<number>`count(${O.id})::int`,
      totalHt: sql<string>`coalesce(sum(${O.totalHt}), 0)::text`,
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
  return rows;
}

export async function getOrderGroup(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const { g, children } = await loadGroup(ctx, id, dbx);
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
  const lines = children.length
    ? await dbx
        .select({
          line: OL,
          name: schema.purchaseItems.name,
          unit: schema.purchaseItems.unit,
          supplierRef: schema.purchaseItems.supplierRef,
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
  const estOf = new Map(ests.map((e) => [e.id, e]));
  const orders = children
    .filter((c) => c.status !== "cancelled")
    .map((c) => ({
      order: c,
      establishment: estOf.get(c.establishmentId)!,
      lines: lines.filter((l) => l.line.orderId === c.id),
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
    }
  >();
  for (const l of lines) {
    if (!orders.some((o) => o.order.id === l.line.orderId)) continue;
    const cur = byItem.get(l.line.itemId) ?? {
      name: l.name,
      unit: l.unit,
      supplierRef: l.supplierRef,
      quantity: new D(0),
      packs: l.line.packs ? new D(0) : null,
      packLabel: l.line.packLabel,
      packSize: l.line.packSize,
      lineHt: Money.zero(),
    };
    cur.quantity = cur.quantity.plus(l.line.quantity);
    if (cur.packs && l.line.packs) cur.packs = cur.packs.plus(l.line.packs);
    else cur.packs = null;
    cur.lineHt = cur.lineHt.add(Money.of(l.line.lineHt));
    byItem.set(l.line.itemId, cur);
  }
  const totals = {
    linesHt: Money.sum(orders.map((o) => Money.of(o.order.linesHt))),
    feeHt: Money.sum(orders.map((o) => Money.of(o.order.deliveryFeeHt))),
    totalHt: Money.sum(orders.map((o) => Money.of(o.order.totalHt))),
  };
  return {
    group: g,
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
  const alreadySent = children.filter((c) => c.status !== "draft" && c.status !== "cancelled");
  if (!filled.length && !alreadySent.length)
    throw new OrderError("Ajoutez des produits dans au moins un établissement avant d'envoyer.");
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
        `${pluriel(done, "bon déjà envoyé", "bons déjà envoyés")}, ${pluriel(filled.length - i, "restant")} : ${e instanceof Error ? e.message : "erreur"}. Relancez l'envoi pour terminer.`,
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
      if (!dup(e)) throw e;
    }
  }
  throw new OrderError("Numérotation impossible, réessayez.");
}

/** Annule une commande groupée en brouillon : ses bons en brouillon sont supprimés. */
export async function cancelOrderGroup(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const { g, children } = await loadGroup(ctx, id, dbx);
  if (g.status !== "draft") throw new OrderError("Commande déjà envoyée : annulez chaque bon depuis sa page.");
  for (const c of children.filter((x) => x.status === "draft")) await deleteDraftOrder(ctx, c.id, dbx);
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
}

/** E-mail consolidé au fournisseur : une adresse et une liste par établissement, puis le total par produit. */
export function groupEmailText(
  d: Awaited<ReturnType<typeof getOrderGroup>>,
  orgName: string,
): { subject: string; body: string } {
  const fmt = (v: D | string) => new D(v).toDecimalPlaces(4).toString().replace(".", ",");
  const date = d.group.expectedDate.split("-").reverse().join("/");
  const qty = (
    packs: D | string | null,
    packLabel: string | null,
    packSize: string | null,
    quantity: D | string,
    unit: string,
  ) => (packs ? `${fmt(packs)} ${packLabel ?? "colis"} de ${fmt(packSize!)} ${unit}` : `${fmt(quantity)} ${unit}`);
  const blocks = d.orders.map((o) =>
    [
      `${o.establishment.name}${o.order.number ? ` (commande ${o.order.number})` : ""}`,
      `Livraison : ${[o.establishment.addressLine, [o.establishment.postalCode, o.establishment.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "adresse habituelle"}`,
      ...o.lines.map(
        (l) =>
          `- ${l.name}${l.supplierRef ? ` (réf. ${l.supplierRef})` : ""} : ${qty(l.line.packs, l.line.packLabel, l.line.packSize, l.line.quantity, l.unit)}`,
      ),
      "",
    ].join("\n"),
  );
  return {
    subject:
      `Commande groupée ${d.group.number ?? ""} — ${orgName} — ${d.orders.length} établissements — livraison le ${date}`.replace(
        /\s+/g,
        " ",
      ),
    body: [
      "Bonjour,",
      "",
      `Merci de bien vouloir livrer le ${date} les ${d.orders.length} établissements suivants (une facture par établissement, s'il vous plaît) :`,
      "",
      ...blocks,
      "Total par produit :",
      ...d.items.map((i) => `- ${i.name} : ${qty(i.packs, i.packLabel, i.packSize, i.quantity, i.unit)}`),
      "",
      d.group.comment ? `Commentaire : ${d.group.comment}` : "",
      `Montant estimé : ${d.totals.totalHt.toFixed().replace(".", ",")} € HT, livraison comprise.`,
      "",
      "Cordialement,",
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}
