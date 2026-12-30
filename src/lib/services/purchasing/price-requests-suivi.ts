import { ordreNom } from "@/lib/db/contient";
import { and, eq, inArray, sql, desc, asc, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  D,
  type RfqComparison,
  compareRfq,
  type DeliveryFeeMode,
  stockQuantity,
  Money,
  deliveryFee,
  offerUnitPrice,
} from "@/lib/finance";
import { convertQuantity } from "@/lib/finance/stock";
import { writeAudit } from "@/lib/services/core/audit";
import { offerPricesForSuppliers, pickOffer } from "@/lib/services/purchasing/supplier-offers-lecture";
import {
  recordOfferPriceUnchecked,
  syncCatalogFromOfferUnchecked,
} from "@/lib/services/purchasing/supplier-offers-prix";
import { orderPack, amountInCurrentPack } from "@/lib/purchasing/pack-count";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  loadRequest,
  PriceRequestError,
  R,
  RS,
  L,
  RO,
  isoDate,
  type Tx,
} from "@/lib/services/purchasing/price-requests-commun";
import { tenirProduitsUnchecked } from "@/lib/services/purchasing/produits-tenus";

export async function cancelPriceRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "brouillon" && r.status !== "envoyee") throw new PriceRequestError("Cette demande est déjà close.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(R)
      .set({ status: "annulee", updatedAt: new Date() })
      .where(and(eq(R.id, id), inArray(R.status, ["brouillon", "envoyee"])))
      .returning({ id: R.id });
    if (!done) throw new PriceRequestError("Cette demande est déjà close.");
    await tx.update(RS).set({ tokenHash: null }).where(eq(RS.requestId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.cancel",
      entityType: "price_request",
      entityId: id,
      before: { status: r.status },
    });
  });
}

/* ───────── Lecture et comparatif ───────── */

export async function listPriceRequests(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  for (const e of establishmentIds) await requireEstablishment(ctx, e, dbx);
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      r: R,
      establishmentName: schema.establishments.name,
      suppliers: sql<number>`(select count(*)::int from ${RS} where ${RS.requestId} = ${R.id})`,
      answered: sql<number>`(select count(*)::int from ${RS} where ${RS.requestId} = ${R.id} and ${RS.answeredAt} is not null)`,
      lines: sql<number>`(select count(*)::int from ${L} where ${L.requestId} = ${R.id})`,
    })
    .from(R)
    .innerJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
    .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.establishmentId, establishmentIds)))
    .orderBy(desc(R.createdAt))
    .limit(200);
  return rows;
}

export async function getPriceRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, id, dbx);
  const [lines, sups, offers, orders, [est]] = await Promise.all([
    dbx.select().from(L).where(eq(L.requestId, id)).orderBy(asc(L.position)),
    dbx
      .select({ rs: RS, supplier: schema.suppliers })
      .from(RS)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, RS.supplierId))
      .where(eq(RS.requestId, id))
      .orderBy(asc(ordreNom(schema.suppliers.name))),
    dbx.select().from(RO).innerJoin(RS, eq(RS.id, RO.requestSupplierId)).where(eq(RS.requestId, id)),
    dbx
      .select({
        id: schema.purchaseOrders.id,
        supplierId: schema.purchaseOrders.supplierId,
        status: schema.purchaseOrders.status,
        totalHt: schema.purchaseOrders.totalHt,
        number: schema.purchaseOrders.number,
      })
      .from(schema.purchaseOrders)
      .where(
        and(eq(schema.purchaseOrders.organizationId, ctx.organizationId), eq(schema.purchaseOrders.priceRequestId, id)),
      )
      .orderBy(asc(schema.purchaseOrders.createdAt), asc(schema.purchaseOrders.id)),
    dbx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, r.establishmentId)),
  ]);
  const priceOf = new Map<string, Map<string, string | null>>();
  for (const o of offers)
    (
      priceOf.get(o.price_request_suppliers.supplierId) ??
      priceOf.set(o.price_request_suppliers.supplierId, new Map()).get(o.price_request_suppliers.supplierId)!
    ).set(
      o.price_request_offers.lineId,
      // Réponse à 0 € enregistrée avant ce refus : « ne fournit pas », jamais une offre gratuite.
      new D(o.price_request_offers.unitPriceHt ?? 0).gt(0) ? o.price_request_offers.unitPriceHt : null,
    );
  const awarded = new Map(
    offers
      .filter((o) => o.price_request_offers.awarded)
      .map((o) => [o.price_request_offers.lineId, o.price_request_suppliers.supplierId]),
  );
  const comparison: RfqComparison = compareRfq(
    lines.map((l) => ({ id: l.id, amount: l.amount, packSize: l.packSize })),
    sups.map(({ rs, supplier: s }) => ({
      id: rs.supplierId,
      answered: !!rs.answeredAt,
      prices: priceOf.get(rs.supplierId) ?? new Map(),
      fee: {
        mode: s.deliveryFeeMode as DeliveryFeeMode,
        fixed: s.deliveryFeeFixed,
        percent: s.deliveryFeePercent,
        tiers: s.deliveryFeeTiers,
      },
    })),
  );
  return {
    request: r,
    establishmentName: est?.name ?? "",
    lines,
    suppliers: sups,
    prices: priceOf,
    comparison,
    orders,
    awarded,
  };
}

/* ───────── Attribution : bons de commande en brouillon ───────── */

const awardSchema = z.object({
  plan: z.enum(["par_ligne", "un_fournisseur", "manuel"]),
  expectedDate: isoDate,
  choice: z.record(z.string(), z.string()).optional(),
});

/**
 * Crée un bon de commande en brouillon par fournisseur retenu (quantités et prix de la réponse, frais de livraison de sa
 * règle), relié à la demande, et met à jour l'offre de chaque fournisseur ayant répondu (prix par unité de stock,
 * source « demande de prix ») : le comparatif des achats et le prix prérempli des commandes en profitent.
 */
export async function awardPriceRequest(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof awardSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const v = awardSchema.parse(input);
  const data = await getPriceRequest(ctx, id, dbx);
  if (data.request.status !== "envoyee") throw new PriceRequestError("Seule une demande envoyée peut être attribuée.");
  let choice: Map<string, string>;
  if (v.plan === "manuel") choice = new Map(Object.entries(v.choice ?? {}).filter(([, s]) => s));
  else {
    const p = v.plan === "par_ligne" ? data.comparison.perLine : data.comparison.single;
    if (!p)
      throw new PriceRequestError(
        v.plan === "par_ligne" ? "Aucun prix reçu pour l'instant." : "Aucun fournisseur ne propose toutes les lignes.",
      );
    choice = p.choice;
  }
  if (!choice.size) throw new PriceRequestError("Choisissez au moins une ligne à commander.");
  const lineById = new Map(data.lines.map((l) => [l.id, l]));
  for (const [lineId, supplierId] of choice) {
    const p = data.prices.get(supplierId)?.get(lineId);
    if (!lineById.has(lineId) || p === undefined || p === null)
      throw new PriceRequestError("Ligne attribuée à un fournisseur qui n'a pas donné de prix.");
  }
  const bySupplier = new Map<string, string[]>();
  for (const [lineId, supplierId] of choice)
    (bySupplier.get(supplierId) ?? bySupplier.set(supplierId, []).get(supplierId)!).push(lineId);
  const supById = new Map(data.suppliers.map((s) => [s.rs.supplierId, s.supplier]));
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(
          schema.purchaseItems.id,
          data.lines.map((l) => l.itemId),
        ),
      ),
    );
  const itemById = new Map(items.map((i) => [i.id, i]));
  const offerPacks = await offerPricesForSuppliers(ctx, [...bySupplier.keys()], items, dbx);

  return dbx.transaction(async (tx) => {
    // Produits tenus avant leurs offres (C12-365). Passé en litres depuis la lecture : quantités et prix lus ne valent plus.
    const units = await tenirProduitsUnchecked(
      tx,
      ctx.organizationId,
      items.map((i) => i.id),
      true,
    );
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, id)).for("update");
    if (locked?.status !== "envoyee" || items.some((i) => units.get(i.id) !== i.unit))
      throw new PriceRequestError("Cette demande vient de changer : rechargez la page.");
    // Le fournisseur peut corriger ses prix jusqu'à l'attribution : jamais un bon à un prix qu'il vient de changer (C12-382).
    const current = await tx
      .select({ supplierId: RS.supplierId, lineId: RO.lineId, price: RO.unitPriceHt })
      .from(RO)
      .innerJoin(RS, eq(RS.id, RO.requestSupplierId))
      .where(eq(RS.requestId, id));
    const sameRead = (supplierId: string, lineId: string, now: string | null) =>
      new D(data.prices.get(supplierId)?.get(lineId) ?? 0).eq(new D(now ?? 0));
    if (current.some((o) => !sameRead(o.supplierId, o.lineId, o.price)))
      throw new PriceRequestError("Un fournisseur vient de changer ses prix : rechargez la page.");
    const created: string[] = [];
    for (const [supplierId, lineIds] of bySupplier) {
      const s = supById.get(supplierId)!;
      const orderLines = lineIds.map((lineId, i) => {
        const l = lineById.get(lineId)!;
        const it = itemById.get(l.itemId);
        // Quantité demandée, en unité de stock (colis demandés × contenu du colis ce jour-là), puis colis de CE fournisseur
        // (sa mercuriale, sinon la fiche) : 18 bouteilles chez qui livre par 12 font 2 colis, soit 24.
        const pack = it ? orderPack(it, offerPacks.get(supplierId)?.get(it.id)) : { size: null, label: null };
        const packSize = pack.size ? new D(pack.size) : null;
        const packs = amountInCurrentPack({ packs: null, packSize: null, quantity: stockQuantity(l) }, packSize);
        const quantity = packSize ? packs.times(packSize) : packs;
        const unitPrice = new D(data.prices.get(supplierId)!.get(lineId)!);
        return {
          organizationId: ctx.organizationId,
          position: i + 1,
          itemId: l.itemId,
          packs: packSize ? packs.toFixed(4) : null,
          packSize: packSize?.toFixed(4) ?? null,
          packLabel: packSize ? (pack.label ?? "Colis") : null,
          quantity: quantity.toFixed(4),
          unitPriceHt: unitPrice.toFixed(6),
          lineHt: Money.of(quantity.times(unitPrice)).round().toFixed(),
        };
      });
      const linesHt = Money.sum(orderLines.map((l) => Money.of(l.lineHt)));
      const fee = deliveryFee(
        {
          mode: s.deliveryFeeMode as DeliveryFeeMode,
          fixed: s.deliveryFeeFixed,
          percent: s.deliveryFeePercent,
          tiers: s.deliveryFeeTiers,
        },
        linesHt,
      );
      const [o] = await tx
        .insert(schema.purchaseOrders)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.request.establishmentId,
          supplierId,
          expectedDate: v.expectedDate,
          comment: `Suite à la demande de prix ${data.request.number}.`,
          linesHt: linesHt.toFixed(),
          deliveryFeeHt: fee.toFixed(),
          totalHt: linesHt.add(fee).toFixed(),
          priceRequestId: id,
          createdBy: ctx.userId,
        })
        .returning({ id: schema.purchaseOrders.id });
      await tx.insert(schema.purchaseOrderLines).values(orderLines.map((l) => ({ ...l, orderId: o!.id })));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "purchase_order.create",
        entityType: "purchase_order",
        entityId: o!.id,
        after: { priceRequest: data.request.number, lines: orderLines.length, totalHt: linesHt.add(fee).toFixed() },
      });
      const rsId = data.suppliers.find((x) => x.rs.supplierId === supplierId)!.rs.id;
      await tx
        .update(RO)
        .set({ awarded: true })
        .where(and(eq(RO.requestSupplierId, rsId), inArray(RO.lineId, lineIds)));
      created.push(o!.id);
    }
    const offersUpdated = await updateSupplierOffers(tx, ctx, data, itemById, today);
    await tx.update(R).set({ status: "attribuee", awardedAt: new Date(), updatedAt: new Date() }).where(eq(R.id, id));
    await tx.update(RS).set({ tokenHash: null }).where(eq(RS.requestId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.award",
      entityType: "price_request",
      entityId: id,
      after: { plan: v.plan, orders: created.length, offersUpdated },
    });
    return { orders: created, offersUpdated };
  });
}

/**
 * Prix proposés reportés sur l'offre que les commandes utilisent (référence de la fiche, sinon la plus récente), en gardant son
 * conditionnement ; créée s'il n'y en a pas. Le prix catalogue suit si c'est le fournisseur habituel (C03-029 : une deuxième offre
 * sans référence était créée, et la commande suivante repartait à l'ancien prix).
 */
async function updateSupplierOffers(
  tx: Tx,
  ctx: AccessContext,
  data: Awaited<ReturnType<typeof getPriceRequest>>,
  itemById: Map<string, typeof schema.purchaseItems.$inferSelect>,
  today: string,
) {
  const SO = schema.supplierOffers;
  let n = 0;
  for (const [supplierId, prices] of data.prices) {
    for (const l of data.lines) {
      const p = prices.get(l.id);
      const it = itemById.get(l.itemId);
      if (p === undefined || p === null || !it || !(PURCHASE_UNITS as readonly string[]).includes(it.unit)) continue;
      const mine = await tx
        .select()
        .from(SO)
        .where(
          and(
            eq(SO.organizationId, ctx.organizationId),
            eq(SO.itemId, it.id),
            eq(SO.supplierId, supplierId),
            isNull(SO.archivedAt),
          ),
        );
      const visible = mine.filter((o) => !o.hiddenAt);
      const cur = pickOffer(visible.length ? visible : mine, it.supplierRef);
      const unit = cur && offerUnitPrice(cur, it.unit);
      if (cur && unit?.eq(new D(p).toDecimalPlaces(6, D.ROUND_HALF_UP))) continue;
      // Contenu de l'offre gardé (prix du colis = prix unitaire × contenu) ; contenu non convertible : prix pour une unité.
      const price =
        cur && unit
          ? {
              priceHt: new D(p).times(convertQuantity(cur.contentQuantity, cur.contentUnit, it.unit)).toFixed(6),
              contentQuantity: cur.contentQuantity,
              contentUnit: cur.contentUnit,
            }
          : { priceHt: new D(p).toFixed(6), contentQuantity: "1", contentUnit: it.unit };
      const [offer] = cur
        ? await tx
            .update(SO)
            .set({ ...price, priceDate: today, source: "demande_prix", updatedBy: ctx.userId, updatedAt: new Date() })
            .where(eq(SO.id, cur.id))
            .returning()
        : await tx
            .insert(SO)
            .values({
              ...price,
              organizationId: ctx.organizationId,
              itemId: it.id,
              supplierId,
              label: `Demande de prix ${data.request.number}`,
              priceDate: today,
              source: "demande_prix",
              createdBy: ctx.userId,
            })
            .returning();
      await recordOfferPriceUnchecked(tx, ctx, offer!, "demande_prix", cur);
      await syncCatalogFromOfferUnchecked(tx, ctx, offer!);
      n++;
    }
  }
  return n;
}
