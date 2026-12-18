/**
 * Commandes du jour (v0.171, FIN-PURCH-010) : quels fournisseurs commander aujourd'hui (jours de livraison, heure limite,
 * délai) et quelles quantités (consommation prévue = ventes prévues × fiches techniques, stock, déjà en commande, colis).
 * Rappel du matin dans la cloche (et par e-mail ou sur le téléphone selon les préférences) pour les acheteurs.
 * Aucun envoi au fournisseur : « Préparer le bon » crée un brouillon que la personne relit puis envoie elle-même.
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import {
  coverageDays,
  dayAdd,
  forecastConsumption,
  itemNeed,
  normalizeDays,
  orderDayPlan,
  weekdayRevenue,
  type ItemNeed,
  type OrderDayPlan,
} from "@/lib/purchasing/order-day";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { stockLevels, type StockRow } from "@/lib/services/purchasing/products";
import { computeTheoreticalUnchecked } from "@/lib/services/purchasing/sales-recipes";
import { createOrder, saveOrderDraft, OrderError } from "@/lib/services/purchasing/orders";
import { dispatchNotification, membersWith } from "@/lib/services/core/notification-center";
import { loadAccessContext } from "@/lib/services/core/access";

/** Fenêtre de ventes qui sert de base à la prévision de consommation. */
export const ORDER_FORECAST_WINDOW_DAYS = 28;
/** Heure de Paris à partir de laquelle part le rappel du matin. */
export const ORDER_REMINDER_HOUR = 7;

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
  pre?: { levels?: StockRow[] },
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
    X = schema.reservationExceptions,
    O = schema.purchaseOrders,
    L = schema.purchaseOrderLines;
  const [suppliers, levels, revenue, closures, open, drafts] = await Promise.all([
    dbx
      .select()
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)))
      .orderBy(asc(sql`lower(${schema.suppliers.name})`)),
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
    dbx
      .select({ day: X.day })
      .from(X)
      .where(
        and(
          eq(X.organizationId, ctx.organizationId),
          eq(X.establishmentId, establishmentId),
          gte(X.day, today),
          lte(X.day, dayAdd(today, 28)),
          eq(X.closed, true),
          isNull(X.serviceId),
        ),
      ),
    dbx
      .select({ itemId: L.itemId, quantity: L.quantity })
      .from(L)
      .innerJoin(O, eq(O.id, L.orderId))
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.establishmentId, establishmentId),
          inArray(O.status, ["sent", "confirmed"]),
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
      ),
  ]);
  let byItem: Map<string, D> | null = null;
  try {
    byItem = (await computeTheoreticalUnchecked(ctx, [establishmentId], from, to, dbx)).theoretical.byItem;
  } catch (e) {
    console.error("[commandes du jour] consommation théorique", e);
  }
  const windowRevenue = revenue.reduce((s, r) => s.plus(r.amountHt), new D(0));
  const byWeekday = weekdayRevenue(revenue);
  const closed = new Set(closures.map((c) => String(c.day)));
  const incoming = new Map<string, D>();
  for (const r of open) incoming.set(r.itemId, (incoming.get(r.itemId) ?? new D(0)).plus(r.quantity));

  const out: SupplierPlan[] = [];
  for (const s of suppliers) {
    const rows = levels.filter((r) => r.item.defaultSupplierId === s.id);
    if (!rows.length) continue;
    const deliveryDays = normalizeDays(s.deliveryDays);
    const plan = orderDayPlan(today, time, { deliveryDays, cutoff: s.orderCutoff, leadTimeDays: s.leadTimeDays });
    const coverage = coverageDays(today, plan);
    const lines: PlanLine[] = rows
      .map((r) => {
        const used = byItem?.get(r.item.id) ?? null;
        const consumption =
          used && used.gt(0) ? forecastConsumption(used, windowRevenue, coverage, byWeekday, closed) : null;
        const inc = incoming.get(r.item.id) ?? new D(0);
        const packSize = r.item.packSize ? new D(r.item.packSize) : null;
        const need = itemNeed({
          consumption,
          stock: r.levelQuantity,
          incoming: inc,
          minStock: r.minStock,
          targetStock: r.targetStock,
          packSize,
        });
        const price = r.price?.price ?? r.item.catalogPriceHt ?? null;
        const qty = need.packs ? (packSize ? need.packs.times(packSize) : need.packs) : null;
        return {
          itemId: r.item.id,
          name: r.item.name,
          unit: r.item.unit,
          packLabel: r.item.packLabel,
          packSize: r.item.packSize,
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

/**
 * « Préparer le bon » : brouillon chez ce fournisseur pour la livraison visée, avec les quantités proposées (colis) et le
 * dernier prix connu. Rien n'est envoyé : la personne relit, ajuste puis envoie.
 */
export async function prepareOrderFromPlan(
  ctx: AccessContext,
  establishmentId: string,
  supplierId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const p = (await orderPlan(ctx, establishmentId, now, dbx)).suppliers.find((x) => x.supplier.id === supplierId);
  if (!p) throw new OrderError("Fournisseur introuvable ou sans produit habituel dans cet établissement.");
  if (p.draftId) return { id: p.draftId, lines: null };
  const lines = p.lines
    .filter((l) => l.need.packs)
    .map((l) => ({
      itemId: l.itemId,
      amount: l.need.packs!.toFixed(4),
      unitPriceHt: new D(l.unitPriceHt ?? "0").toFixed(6),
    }));
  if (!lines.length) throw new OrderError("Rien à commander chez ce fournisseur d'après le stock et la prévision.");
  const expectedDate = p.plan.delivery ?? dayAdd(todayParis(now), Math.max(1, p.supplier.leadTimeDays ?? 1));
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const o = await createOrder(
      ctx,
      {
        establishmentId,
        supplierId,
        expectedDate,
        comment: "Préparée depuis « Commandes du jour » (quantités proposées par ALTAIR, à vérifier).",
      },
      t,
    );
    await saveOrderDraft(ctx, o.id, { expectedDate, comment: o.comment, lines }, t);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.from_plan",
      entityType: "purchase_order",
      entityId: o.id,
      after: { supplierId, lines: lines.length, coverage: p.coverage.length },
    });
    return { id: o.id, lines: lines.length };
  });
}

const frDay = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

/**
 * Passe du planificateur (à partir de 7 h, heure de Paris) : pour chaque établissement, une notification « à commander
 * aujourd'hui » aux personnes qui gèrent les achats, une fois par jour. Rien si aucun fournisseur n'est à commander.
 * Organisations de démonstration exclues.
 */
export async function runOrderReminders(now = new Date(), dbx: DB = defaultDb): Promise<{ sent: number }> {
  const hour = Number(hhmmParis(now).slice(0, 2));
  if (hour < ORDER_REMINDER_HOUR || hour >= 20) return { sent: 0 };
  const today = todayParis(now);
  const R = schema.supplierOrderReminders;
  // Établissements ayant au moins un fournisseur avec des jours de livraison (sinon le rappel n'a pas de sens).
  const ests = await dbx
    .selectDistinct({
      id: schema.establishments.id,
      name: schema.establishments.name,
      organizationId: schema.establishments.organizationId,
    })
    .from(schema.establishments)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .innerJoin(
      schema.suppliers,
      and(
        eq(schema.suppliers.organizationId, schema.establishments.organizationId),
        isNull(schema.suppliers.archivedAt),
        sql`cardinality(${schema.suppliers.deliveryDays}) > 0`,
      ),
    )
    .leftJoin(R, and(eq(R.establishmentId, schema.establishments.id), eq(R.day, today)))
    .where(and(eq(schema.organizations.isDemo, false), isNull(R.id)));
  let sent = 0;
  for (const e of ests) {
    try {
      const users = await membersWith(dbx, e.organizationId, "purchases.manage", e.id);
      let plan: SupplierPlan[] | null = null;
      for (const u of users) {
        const ctx = await loadAccessContext(u, e.organizationId, dbx);
        if (!ctx) continue;
        try {
          plan = (await orderPlan(ctx, e.id, now, dbx)).suppliers;
          break;
        } catch {
          /* droit stock manquant : essayer la personne suivante */
        }
      }
      const due = (plan ?? []).filter(
        (p) => p.plan.status === "a_commander" && !p.rhythmMissing && p.lines.some((l) => l.need.packs),
      );
      await dbx.transaction(async (tx) => {
        const [row] = await tx
          .insert(R)
          .values({ organizationId: e.organizationId, establishmentId: e.id, day: today, suppliers: due.length })
          .onConflictDoNothing()
          .returning({ id: R.id });
        if (!row || !due.length || !users.length) return;
        const names = due.map(
          (p) =>
            `${p.supplier.name}${p.plan.cutoff ? ` avant ${p.plan.cutoff.replace(":", " h ")}` : ""}${p.plan.delivery ? ` (livré le ${frDay(p.plan.delivery)})` : ""}`,
        );
        await dispatchNotification(tx, e.organizationId, users, {
          category: "commandes",
          kind: "commandes_du_jour",
          title: `${due.length} fournisseur${due.length > 1 ? "s" : ""} à commander aujourd'hui · ${e.name}`,
          body:
            names.slice(0, 6).join(" · ") +
            (names.length > 6 ? ` · et ${names.length - 6} autre(s)` : "") +
            ". Quantités proposées selon vos ventes prévues et vos fiches techniques.",
          href: `/achats/catalogue?e=${e.id}`,
        });
        sent++;
      });
    } catch (err) {
      console.error("[commandes du jour] rappel", e.id, err);
    }
  }
  return { sent };
}
