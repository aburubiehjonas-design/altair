/**
 * Commandes du jour (v0.171, FIN-PURCH-010) : quels fournisseurs commander aujourd'hui (jours de livraison, heure limite,
 * délai) et quelles quantités (consommation prévue = ventes prévues × fiches techniques, stock, déjà en commande, colis).
 * Lecture seule : sert les quantités proposées de Commander (order-catalog.ts), qui prépare le bon.
 */
import { ordreNom } from "@/lib/db/contient";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import {
  coverageDays,
  dayAdd,
  forecastConsumption,
  itemNeed,
  MAX_COVERAGE_DAYS,
  normalizeDays,
  orderDayPlan,
  stillComingFrom,
  weekdayRevenue,
  type ItemNeed,
  type OrderDayPlan,
} from "@/lib/purchasing/order-day";
import { requireEstablishment } from "@/lib/services/core/scope";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { orderPack } from "@/lib/purchasing/pack-count";
import { stockLevels, type StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { offerPricesForSuppliers, type OfferPrice } from "@/lib/services/purchasing/supplier-offers-lecture";
import { computeTheoreticalUnchecked } from "@/lib/services/purchasing/sales-recipes";

/** Fenêtre de ventes qui sert de base à la prévision de consommation. */
export const ORDER_FORECAST_WINDOW_DAYS = 28;

export interface PlanLine {
  itemId: string;
  name: string;
  unit: string;
  packLabel: string | null;
  packSize: string | null;
  stock: string | null;
  incoming: string;
  consumption: string | null;
  minStock: string | null;
  targetStock: string | null;
  need: ItemNeed;
  unitPriceHt: string | null;
  amountHt: Money | null;
}
export interface SupplierPlan {
  supplier: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    minOrderHt: string | null;
    cutoff: string | null;
    leadTimeDays: number | null;
    deliveryDays: number[];
  };
  plan: OrderDayPlan;
  /** Jours couverts par la commande (consommation prévue). */
  coverage: string[];
  lines: PlanLine[];
  /** Montant estimé des lignes à commander (null si un prix manque). */
  totalHt: Money | null;
  belowMinimum: boolean;
  /** Jours de livraison non renseignés : le rappel suppose une livraison tous les jours. */
  rhythmMissing: boolean;
  /** Brouillon déjà préparé pour cette livraison. */
  draftId: string | null;
}

const hhmmParis = (now: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
const todayParis = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
const fx = (d: D | null) => (d === null ? null : d.toDecimalPlaces(4).toString());

/**
 * Plan du jour d'un établissement : un bloc par fournisseur actif ayant au moins un produit dont il est le fournisseur habituel.
 * Ordre : à commander aujourd'hui (heure limite la plus proche d'abord), heure passée, puis les autres par prochain jour de commande.
 */
export async function orderPlan(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
  /** Niveaux de stock déjà lus par l'appelant pour le même jour (Commander, v0.572) : évite de tout relire une seconde fois. */
  pre?: { levels?: StockRow[]; offers?: Map<string, Map<string, OfferPrice>> },
): Promise<{
  today: string;
  time: string;
  suppliers: SupplierPlan[];
  forecastBasis: { from: string; to: string; revenueDays: number; hasConsumption: boolean };
}> {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = todayParis(now),
    time = hhmmParis(now);
  const from = dayAdd(today, -ORDER_FORECAST_WINDOW_DAYS),
    to = dayAdd(today, -1);
  const S = schema.salesEntries,
    O = schema.purchaseOrders,
    L = schema.purchaseOrderLines;
  const [suppliers, levels, revenue, closures, open, drafts] = await Promise.all([
    dbx
      .select()
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)))
      .orderBy(asc(ordreNom(schema.suppliers.name))),
    pre?.levels ?? stockLevels(ctx, establishmentId, { asOf: today }, dbx),
    dbx
      .select({ date: sql<string>`${S.businessDate}::text`, amountHt: sql<string>`sum(${S.amountHt})::text` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, establishmentId),
          gte(S.businessDate, from),
          lte(S.businessDate, to),
        ),
      )
      .groupBy(S.businessDate),
    // C19-134 : un congé noté dans HACCP ferme aussi ces jours, sinon on commandait pour un restaurant fermé.
    enteredClosuresUnchecked(ctx, [establishmentId], { from: today, to: dayAdd(today, MAX_COVERAGE_DAYS) }, dbx, true),
    dbx
      .select({ itemId: L.itemId, quantity: L.quantity, expectedDate: O.expectedDate })
      .from(L)
      .innerJoin(O, eq(O.id, L.orderId))
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.establishmentId, establishmentId),
          inArray(O.status, ["sent", "confirmed"]),
          gte(O.expectedDate, stillComingFrom(today)),
        ),
      ),
    dbx
      .select({ id: O.id, supplierId: O.supplierId, expectedDate: O.expectedDate })
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.establishmentId, establishmentId),
          eq(O.status, "draft"),
          gte(O.expectedDate, today),
        ),
      )
      .orderBy(O.expectedDate, O.createdAt, O.id),
  ]);
  let byItem: Map<string, D> | null = null;
  try {
    byItem = (await computeTheoreticalUnchecked(ctx, [establishmentId], from, to, dbx)).theoretical.byItem;
  } catch (e) {
    console.error("[commandes du jour] consommation théorique", e);
  }
  const windowRevenue = revenue.reduce((s, r) => s.plus(r.amountHt), new D(0));
  const byWeekday = weekdayRevenue(revenue);
  const closed = new Set(closures.map((c) => c.date));
  const incoming = new Map<string, D>();
  for (const r of open) incoming.set(r.itemId, (incoming.get(r.itemId) ?? new D(0)).plus(r.quantity));

  const planned = levels.filter((r) => r.item.defaultSupplierId);
  const offers =
    pre?.offers ??
    (await offerPricesForSuppliers(
      ctx,
      [...new Set(planned.map((r) => r.item.defaultSupplierId!))],
      planned.map((r) => ({ id: r.item.id, unit: r.item.unit, supplierRef: r.item.supplierRef })),
      dbx,
    ));

  const out: SupplierPlan[] = [];
  for (const s of suppliers) {
    const rows = levels.filter((r) => r.item.defaultSupplierId === s.id);
    if (!rows.length) continue;
    const deliveryDays = normalizeDays(s.deliveryDays);
    const plan = orderDayPlan(today, time, { deliveryDays, cutoff: s.orderCutoff, leadTimeDays: s.leadTimeDays });
    const coverage = coverageDays(today, plan);
    // Livraisons déjà commandées qui arrivent pendant les jours couverts : les seules à déduire de la prévision (C03-191).
    const inTime = new Map<string, D>();
    for (const r of open)
      if (String(r.expectedDate) <= coverage.at(-1)!)
        inTime.set(r.itemId, (inTime.get(r.itemId) ?? new D(0)).plus(r.quantity));
    const lines: PlanLine[] = rows
      .map((r) => {
        const used = byItem?.get(r.item.id) ?? null;
        const consumption =
          used && used.gt(0) ? forecastConsumption(used, windowRevenue, coverage, byWeekday, closed) : null;
        const inc = incoming.get(r.item.id) ?? new D(0);
        // Colis et prix de CE fournisseur (C03-007) : le dernier prix payé peut venir d'un autre fournisseur.
        const offer = offers.get(s.id)?.get(r.item.id);
        const pack = orderPack(r.item, offer);
        const packSize = pack.size ? new D(pack.size) : null;
        const need = itemNeed({
          consumption,
          stock: r.levelQuantity,
          incoming: inc,
          incomingInTime: inTime.get(r.item.id) ?? new D(0),
          minStock: r.minStock,
          targetStock: r.targetStock,
          packSize,
        });
        const price = offer?.price ?? r.price?.price ?? r.item.catalogPriceHt ?? null;
        const qty = need.packs ? (packSize ? need.packs.times(packSize) : need.packs) : null;
        return {
          itemId: r.item.id,
          name: r.item.name,
          unit: r.item.unit,
          packLabel: pack.label,
          packSize: pack.size,
          stock: fx(r.levelQuantity),
          incoming: fx(inc)!,
          consumption: fx(consumption),
          minStock: fx(r.minStock),
          targetStock: fx(r.targetStock),
          need,
          unitPriceHt: price,
          amountHt: qty && price ? Money.of(qty.times(price)).round() : null,
        };
      })
      .sort((a, b) => Number(!a.need.packs) - Number(!b.need.packs) || a.name.localeCompare(b.name, "fr"));
    const toOrder = lines.filter((l) => l.need.packs);
    const totalHt =
      toOrder.length && toOrder.every((l) => l.amountHt)
        ? Money.sum(toOrder.map((l) => l.amountHt!))
        : toOrder.length
          ? null
          : Money.zero();
    out.push({
      supplier: {
        id: s.id,
        name: s.name,
        email: s.email,
        phone: s.phone,
        minOrderHt: s.minOrderHt,
        cutoff: s.orderCutoff,
        leadTimeDays: s.leadTimeDays,
        deliveryDays,
      },
      plan,
      coverage,
      lines,
      totalHt,
      belowMinimum: !!(s.minOrderHt && totalHt && !totalHt.isZero() && totalHt.compare(Money.of(s.minOrderHt)) < 0),
      rhythmMissing: !deliveryDays.length,
      draftId:
        drafts.find((d) => d.supplierId === s.id && (!plan.delivery || String(d.expectedDate) === plan.delivery))?.id ??
        null,
    });
  }
  const rank = (p: SupplierPlan) => (p.plan.status === "a_commander" ? 0 : p.plan.status === "heure_passee" ? 1 : 2);
  out.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.plan.cutoff ?? "99").localeCompare(b.plan.cutoff ?? "99") ||
      (a.plan.nextOrderDay ?? "9").localeCompare(b.plan.nextOrderDay ?? "9") ||
      a.supplier.name.localeCompare(b.supplier.name, "fr"),
  );
  return {
    today,
    time,
    suppliers: out,
    forecastBasis: { from, to, revenueDays: revenue.length, hasConsumption: !!byItem?.size },
  };
}

// Rappel du matin « à commander » supprimé (AC-13, audit Achats du 18/12/2026) : Jonas ne veut plus aucun rappel de commande
// (décision du 15/12/2026). Ne pas le réintroduire.
