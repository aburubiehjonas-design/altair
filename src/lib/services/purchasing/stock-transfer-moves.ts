/**
 * Lectures bas niveau des transferts de stock entre établissements (FIN-STOCK-008), partagées par le stock en continu,
 * la valorisation (couches d'entrée CUMP / FIFO), le dernier prix connu et le coût des marchandises.
 * Ne vérifie aucun droit : chaque appelant a déjà vérifié la permission et le périmètre. Transferts annulés exclus.
 */
import { anyUuid } from "@/lib/db/uuid-list";
import { and, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { D, Money, type CogsPurchaseInput, type ExpenseCategory, type Period, type StockLot } from "@/lib/finance";

const t = schema.stockTransfers,
  l = schema.stockTransferLines;

/** Entrées et sorties par transfert d'un établissement dans ]sinceExcl ; toIncl], dernière date (toutes dates ≤ toIncl), couches d'entrée. */
export async function transferMovementsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  sinceExcl: string | null,
  toIncl: string,
  itemIds?: string[],
  dbx: DB = defaultDb,
) {
  const transferIn = new Map<string, D>(),
    transferOut = new Map<string, D>(),
    last = new Map<string, string>(),
    lots = new Map<string, StockLot[]>();
  /** Dernier transfert reçu (toutes dates ≤ toIncl) : début d'un épisode de réapprovisionnement (automatisations, v0.88). */
  const lastIn = new Map<string, string>();
  /** Dernier transfert reçu au plus tard à `sinceExcl`. */
  const lastInBefore = new Map<string, string>();
  if (itemIds && !itemIds.length) return { transferIn, transferOut, last, lots, lastIn, lastInBefore };
  const rows = await dbx
    .select({
      itemId: l.itemId,
      quantity: l.quantity,
      unitCost: l.unitCost,
      date: t.transferDate,
      from: t.fromEstablishmentId,
      to: t.toEstablishmentId,
    })
    .from(l)
    .innerJoin(t, eq(t.id, l.transferId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        isNull(t.cancelledAt),
        lte(t.transferDate, toIncl),
        or(eq(t.fromEstablishmentId, establishmentId), eq(t.toEstablishmentId, establishmentId)),
        itemIds ? anyUuid(l.itemId, itemIds) : undefined,
      ),
    );
  const since = sinceExcl ?? "0001-01-01";
  for (const r of rows) {
    if (!last.has(r.itemId) || last.get(r.itemId)! < r.date) last.set(r.itemId, r.date);
    if (r.to === establishmentId && (!lastIn.has(r.itemId) || lastIn.get(r.itemId)! < r.date))
      lastIn.set(r.itemId, r.date);
    if (r.date <= since) {
      if (r.to === establishmentId && (lastInBefore.get(r.itemId) ?? "") < r.date) lastInBefore.set(r.itemId, r.date);
      continue;
    }
    const m = r.to === establishmentId ? transferIn : transferOut;
    m.set(r.itemId, (m.get(r.itemId) ?? new D(0)).plus(r.quantity));
    if (r.to === establishmentId)
      lots.set(r.itemId, [
        ...(lots.get(r.itemId) ?? []),
        { date: r.date, quantity: r.quantity, unitPrice: r.unitCost },
      ]);
  }
  return { transferIn, transferOut, last, lots, lastIn, lastInBefore };
}

/** Dernière entrée par transfert dans ces établissements, au plus tard à `asOf` : coût unitaire de transfert (dernier prix de l'établissement d'arrivée). */
export async function lastTransferPricesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string | null,
  itemIds: string[] | undefined,
  dbx: DB = defaultDb,
) {
  const out = new Map<string, { price: string; date: string; supplier: string }>();
  if (!establishmentIds.length || (itemIds && !itemIds.length)) return out;
  const src = alias(schema.establishments, "transfer_source");
  const rows = await dbx
    .select({ itemId: l.itemId, price: l.unitCost, date: t.transferDate, from: src.name, createdAt: t.createdAt })
    .from(l)
    .innerJoin(t, eq(t.id, l.transferId))
    .innerJoin(src, eq(src.id, t.fromEstablishmentId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        isNull(t.cancelledAt),
        inArray(t.toEstablishmentId, establishmentIds),
        gt(l.unitCost, "0"),
        asOf ? lte(t.transferDate, asOf) : undefined,
        itemIds ? anyUuid(l.itemId, itemIds) : undefined,
      ),
    )
    .orderBy(sql`${t.transferDate} desc`, sql`${t.createdAt} desc`);
  for (const r of rows)
    if (!out.has(r.itemId)) out.set(r.itemId, { price: r.price, date: r.date, supplier: `Transfert depuis ${r.from}` });
  return out;
}

/**
 * Valeurs signées des transferts par établissement et par catégorie du produit (CMV, FIN-STOCK-008) : sortie = −valeur
 * dans l'établissement de départ, entrée = +valeur dans celui d'arrivée, datées du jour du transfert. Un transfert entre deux
 * établissements du périmètre a une somme nulle : aucun double comptage.
 */
export async function transferValuesByCategoryUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<CogsPurchaseInput[]> {
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      id: t.id,
      number: t.number,
      date: t.transferDate,
      from: t.fromEstablishmentId,
      to: t.toEstablishmentId,
      category: schema.purchaseItems.category,
      value: sql<string>`sum(${l.value})::text`,
    })
    .from(l)
    .innerJoin(t, eq(t.id, l.transferId))
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, l.itemId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        isNull(t.cancelledAt),
        gte(t.transferDate, period.from),
        lte(t.transferDate, period.to),
        or(inArray(t.fromEstablishmentId, establishmentIds), inArray(t.toEstablishmentId, establishmentIds)),
      ),
    )
    .groupBy(t.id, t.number, t.transferDate, t.fromEstablishmentId, t.toEstablishmentId, schema.purchaseItems.category);
  const out: CogsPurchaseInput[] = [];
  for (const r of rows) {
    const v = Money.of(r.value);
    const base = {
      invoiceId: `transfert:${r.id}`,
      category: r.category as ExpenseCategory,
      date: r.date,
      supplier: `Transfert ${r.number}`,
      status: "estimated" as const,
      source: "transfer" as const,
    };
    if (establishmentIds.includes(r.from))
      out.push({ ...base, establishmentId: r.from, amountHt: v.negate().toStorage() });
    if (establishmentIds.includes(r.to)) out.push({ ...base, establishmentId: r.to, amountHt: v.toStorage() });
  }
  return out;
}
