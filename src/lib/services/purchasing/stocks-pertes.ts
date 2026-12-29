import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { unitWhenSaved } from "@/lib/services/purchasing/purchases-commun";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { lossUnits, PACK_UNIT, lossQuantityInStock } from "@/lib/purchasing/loss-units";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { and, eq, isNull, inArray, sql, lte, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { serviceDay } from "@/lib/team/clock";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { closeLotsForLossUnchecked, reopenLotsForLossUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { motifSaisi } from "@/lib/format/motif";
import { isoDate, LOSS_REASONS, optText, today, ProductError, isUuid } from "@/lib/services/purchasing/products-commun";
import { uniteChangeeUnchecked } from "@/lib/services/purchasing/stock-commun";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";

/* ───────────── Pertes ───────────── */

export const lossSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  itemId: z.string().uuid("Produit obligatoire"),
  lossDate: isoDate,
  quantity: z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .refine(pasTropGrand, tropGrand("Quantité"))
    .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Quantité invalide (ex. 1,5)"),
  unit: z.string().min(1),
  /** « colis de 6 » lu à l'écran : une perte gardée sans réseau peut partir après un changement de colis (tour 71). */
  packShown: z.string().max(200).optional(),
  reason: z.enum(LOSS_REASONS.map((r) => r.code) as [string, ...string[]], { message: "Motif obligatoire" }),
  comment: optText(300),
});
export type LossInput = z.input<typeof lossSchema>;

export async function recordLoss(ctx: AccessContext, input: LossInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = lossSchema.parse(input);
  if (data.lossDate > today()) throw new ProductError("La date de la perte ne peut pas être dans le futur.");
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, data.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  // AC-16 (audit Achats du 18/12/2026) : pas de perte dans un mois clos ; « 4 cl » d'une bouteille ou « 1 colis » acceptés.
  await assertStockPeriodOpen(dbx, ctx.organizationId, data.establishmentId, data.lossDate, (m) => new ProductError(m));
  const pack = lossUnits(item).find((u) => u.value === PACK_UNIT)?.label;
  if (data.unit === PACK_UNIT && data.unit !== item.unit && data.packShown && data.packShown !== pack)
    throw new ProductError(
      `Le colis de « ${item.name} » a changé depuis la saisie (${data.packShown}${pack ? `, maintenant ${pack}` : ""}). Déclarez de nouveau cette perte.`,
      { code: "conflit" },
    );
  let inStock: D;
  try {
    inStock = lossQuantityInStock(data.quantity, data.unit, item);
  } catch (e) {
    throw new ProductError((e as Error).message);
  }
  const quantity = inStock.toDecimalPlaces(4, D.ROUND_HALF_UP);
  if (quantity.lte(0)) throw new ProductError("Quantité trop petite.");
  const priceOn = async (day: string) =>
    (await lastPricesUnchecked(ctx, [data.establishmentId], day, [item.id], dbx, { currentUnit: true })).get(item.id);
  // Après minuit, la perte porte la date de la soirée en cours : un prix entré depuis minuit la chiffre quand même.
  const tonight = data.lossDate < today() && data.lossDate === serviceDay(new Date());
  const price = (await priceOn(data.lossDate)) ?? (tonight ? await priceOn(today()) : undefined);
  const value = price ? Money.of(quantity.times(price.price)).round() : null;
  // Plus que le stock connu : enregistré quand même (le comptage peut être en retard), mais signalé (« 100 » pour « 10 »).
  const known = (
    await stockLevels(ctx, data.establishmentId, { asOf: data.lossDate, includeArchived: true }, dbx)
  ).find((r) => r.item.id === item.id)?.quantity;
  const beyondStock = known && known.lt(quantity) ? { known, quantity, unit: item.unit } : null;
  const countedOn = await countCovering(ctx, data.establishmentId, data.lossDate, dbx);
  return dbx.transaction(async (tx) => {
    const moved = await uniteChangeeUnchecked(tx, ctx.organizationId, new Map([[item.id, item.unit]]));
    if (moved)
      throw new ProductError(
        `« ${moved.name} » se compte maintenant en ${moved.unit}, plus en ${item.unit} : déclarez de nouveau cette perte.`,
        { code: "conflit" },
      );
    const [row] = await tx
      .insert(schema.stockLosses)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        itemId: item.id,
        lossDate: data.lossDate,
        quantity: quantity.toFixed(4),
        reason: data.reason,
        comment: data.comment,
        unitCost: price?.price ?? null,
        value: value?.toFixed() ?? null,
        createdBy: ctx.userId,
      })
      .returning();
    // Perte « péremption » : les lots périmés qu'elle solde sont clos d'eux-mêmes (Stocks › Dates limites).
    const closedLots = data.reason === "peremption" ? await closeLotsForLossUnchecked(tx, ctx, row!) : [];
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loss.create",
      entityType: "stock_loss",
      entityId: row!.id,
      after: { ...row, closedLots },
    });
    return Object.assign(row!, { closedLots, beyondStock, countedOn });
  });
}

/** Annule une perte. `countedOn` : inventaire qui compte déjà ce jour-là, le stock affiché ne remonte donc pas (C03-313). */
export async function cancelLoss(
  ctx: AccessContext,
  id: string,
  reason: string,
  dbx: DB = defaultDb,
): Promise<{ countedOn: string | null }> {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ProductError("Perte introuvable.", { code: "introuvable" });
  const why = motifSaisi(reason);
  if (why.length < 3) throw new ProductError("Indiquez le motif de l'annulation.");
  const [loss] = await dbx
    .select()
    .from(schema.stockLosses)
    .where(and(eq(schema.stockLosses.id, id), eq(schema.stockLosses.organizationId, ctx.organizationId)));
  if (!loss) throw new ProductError("Perte introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, loss.establishmentId, dbx);
  if (loss.cancelledAt) throw new ProductError("Perte déjà annulée.");
  await assertStockPeriodOpen(dbx, ctx.organizationId, loss.establishmentId, loss.lossDate, (m) => new ProductError(m));
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.stockLosses)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.stockLosses.id, id), isNull(schema.stockLosses.cancelledAt)))
      .returning({ id: schema.stockLosses.id });
    if (!done) throw new ProductError("Perte déjà annulée.");
    const reopenedLots = await reopenLotsForLossUnchecked(tx, ctx, id);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loss.cancel",
      entityType: "stock_loss",
      entityId: id,
      before: loss,
      after: { reason: why, reopenedLots },
    });
  });
  return { countedOn: await countCovering(ctx, loss.establishmentId, loss.lossDate, dbx) };
}

export async function listLosses(
  ctx: AccessContext,
  establishmentIds: string[],
  period: { from: string; to: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length)
    return {
      rows: [],
      total: Money.zero(),
      unvalued: 0,
      byReason: [] as { reason: string; value: Money; count: number }[],
    };
  const rows = await dbx
    .select({
      loss: schema.stockLosses,
      name: schema.purchaseItems.name,
      unit: unitWhenSaved(schema.stockLosses.createdAt),
      establishmentName: schema.establishments.name,
    })
    .from(schema.stockLosses)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.stockLosses.itemId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.stockLosses.establishmentId))
    .where(
      and(
        eq(schema.stockLosses.organizationId, ctx.organizationId),
        inArray(schema.stockLosses.establishmentId, establishmentIds),
        sql`${schema.stockLosses.lossDate} >= ${period.from}`,
        lte(schema.stockLosses.lossDate, period.to),
      ),
    )
    .orderBy(desc(schema.stockLosses.lossDate), desc(schema.stockLosses.createdAt));
  const active = rows.filter((r) => !r.loss.cancelledAt);
  const byReason = LOSS_REASONS.map((r) => {
    const own = active.filter((a) => a.loss.reason === r.code);
    return {
      reason: r.code,
      count: own.length,
      value: Money.sum(own.map((a) => (a.loss.value ? Money.of(a.loss.value) : Money.zero()))),
    };
  }).filter((r) => r.count);
  return {
    rows,
    total: Money.sum(active.map((a) => (a.loss.value ? Money.of(a.loss.value) : Money.zero()))),
    unvalued: active.filter((a) => !a.loss.value).length,
    byReason,
  };
}
