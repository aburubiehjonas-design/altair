/**
 * « Mon argent » (Finance lot 3, v0.454) : un seul écran pour le CA, la marge, la masse salariale, le coût d'achat
 * (food et liquide), les pertes et le bénéfice avant impôt, comparés aux deux années précédentes, puis détaillés par
 * heure, jour, semaine ou mois. Lecture seule : « finance.view » + « sales.view » (comme le bénéfice), pertes si
 * « stock.view », filtrage organization_id et contrôle de chaque établissement. Aucune écriture, donc aucun audit.
 */
import { and, eq, gte, inArray, isNull, lte, max, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  type OperatingResult,
  costOnSide,
  Money,
  comparisonPeriod,
  wholeMonths,
  moneyCards,
  salesSide,
  yearLabel,
  type RevenueSplit,
  type LossTotal,
  type MoneyCard,
  type Period,
  type ProfitCompareMode,
  type ProfitGranularity,
} from "@/lib/finance";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getTicketMetrics } from "@/lib/services/steering/reporting-ventes";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { priceRiseRecipes } from "@/lib/services/purchasing/price-rise-alerts";
import { ProfitError, getProfitBreakdown, type ProfitBreakdown } from "@/lib/services/finance/profit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { TtlCache } from "@/lib/cache/ttl";
import { logged } from "@/lib/fallback";

export interface MoneyYear {
  label: string;
  period: Period;
  cards: MoneyCard[];
  marketingHt: string | null;
  /** Tout le CA vient du comptable (mois entiers) : aucune vente de caisse n'est attendue. */
  revenueFromBooks: boolean;
  /** Une partie du CA au moins vient du comptable : les mois sans vente de caisse peuvent être couverts. */
  withBooks: boolean;
}
export interface MyMoney {
  period: Period;
  compare: ProfitCompareMode;
  years: MoneyYear[];
  breakdown: ProfitBreakdown | null;
  breakdownError: string | null;
  /** Pertes HT par jour (AAAA-MM-JJ → montant), vide sans le droit « stock.view ». */
  lossesByDay: Map<string, string>;
  canSeeLosses: boolean;
}

/* ───────────── Lot 5 (v0.456) : HACCP, Achats et Marketing en euros ───────────── */

export interface LossReasonRow {
  reason: string;
  label: string;
  amountHt: string | null;
  count: number;
  previousHt: string | null;
}
export interface MarketingYear {
  label: string;
  spendHt: string | null;
  revenueHt: string | null;
  tickets: number | null;
  groupedSales?: boolean;
}
/** Ticket moyen TTC au-delà duquel la caisse envoie des ventes regroupées, pas des tickets (audit F-28). */
export const GROUPED_TICKET_TTC = "300";
export interface DishToReview {
  id: string;
  name: string;
  extraPerPortion: string;
  marginAfter: string | null;
  foodCostAfter: string | null;
  products: string[];
}
export interface MoneyLinks {
  /** Pertes par motif (péremption DLC, casse…), période et même période un an plus tôt ; null sans « stock.view ». */
  losses: LossReasonRow[] | null;
  /** Dépenses marketing (charges ou factures Pennylane de la catégorie Marketing) face au CA et aux tickets, N, N-1, N-2. */
  marketing: MarketingYear[];
  /** Plats dont la marge baisse après une hausse fournisseur (au plus 5) ; null sans « purchases.view » ou « recipes.view ». */
  dishes: DishToReview[] | null;
}

/** Pertes et plats à revoir, chiffrés en euros, pour l'écran « Mon argent ». Lecture seule. */
export async function moneyLinks(
  ctx: AccessContext,
  establishmentIds: string[],
  data: MyMoney,
  today: string,
  dbx: DB = defaultDb,
  /** Plats à revoir déjà demandés par la page, en même temps que les chiffres dont ils ne dépendent pas (C10-099). */
  asked?: Promise<DishToReview[] | null>,
): Promise<MoneyLinks> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const L = schema.stockLosses;
  const byReason = (p: Period) =>
    dbx
      .select({ reason: L.reason, value: sql<string | null>`sum(${L.value})::text`, n: sql<number>`count(*)::int` })
      .from(L)
      .where(
        and(
          eq(L.organizationId, ctx.organizationId),
          inArray(L.establishmentId, establishmentIds),
          gte(L.lossDate, p.from),
          lte(L.lossDate, p.to),
          isNull(L.cancelledAt),
          ne(L.reason, "retour_fournisseur"),
        ),
      )
      .groupBy(L.reason);
  const lossesByReason = async (): Promise<LossReasonRow[] | null> => {
    if (!data.canSeeLosses || !establishmentIds.length) return null;
    const [cur, prev] = await Promise.all([byReason(data.period), byReason(data.years[1]!.period)]);
    const round = (v: string | null | undefined) => (v == null ? null : Money.of(v).round().toFixed());
    return cur
      .map((r) => ({
        reason: r.reason,
        label: LOSS_REASONS.find((x) => x.code === r.reason)?.label ?? r.reason,
        amountHt: round(r.value),
        count: r.n,
        previousHt: round(prev.find((x) => x.reason === r.reason)?.value),
      }))
      .sort(
        (a, b) =>
          (b.amountHt ? Money.of(b.amountHt) : Money.zero()).compare(
            a.amountHt ? Money.of(a.amountHt) : Money.zero(),
          ) || a.label.localeCompare(b.label, "fr"),
      );
  };

  const [losses, tickets, dishes] = await Promise.all([
    lossesByReason(),
    Promise.all(
      data.years.map((y) => getTicketMetrics(ctx, establishmentIds, y.period, dbx).catch(logged("my-money", null))),
    ),
    asked ?? dishesToReview(ctx, today, dbx),
  ]);
  const marketing: MarketingYear[] = data.years.map((y, i) => {
    const t = tickets[i]?.tickets.value;
    const avg = tickets[i]?.averageTicketTtc.value;
    // Audit Finance F-28 : un « ticket » moyen au-delà de 300 € TTC est une vente regroupée (journée, service), pas un ticket.
    const grouped = avg != null && Money.of(avg).compare(Money.of(GROUPED_TICKET_TTC)) > 0;
    return {
      label: y.label,
      spendHt: y.marketingHt,
      revenueHt: y.cards.find((c) => c.key === "revenue")?.amount.value ?? null,
      tickets: t == null || grouped ? null : Number(t),
      groupedSales: grouped,
    };
  });

  return { losses, marketing, dishes };
}

/** Plats dont la marge baisse après une hausse fournisseur (au plus 5) ; null sans « purchases.view » ou « recipes.view ». */
export async function dishesToReview(
  ctx: AccessContext,
  today: string,
  dbx: DB = defaultDb,
): Promise<DishToReview[] | null> {
  if (hasPermission(ctx, "purchases.view") && hasPermission(ctx, "recipes.view")) {
    const alerts = await priceRiseRecipes(ctx, today, dbx);
    const map = new Map<string, DishToReview & { extra: Money }>();
    for (const a of alerts)
      for (const r of a.recipes ?? []) {
        if (!r.isDish) continue;
        const d = map.get(r.id) ?? {
          id: r.id,
          name: r.name,
          extra: Money.zero(),
          extraPerPortion: "0",
          marginAfter: null,
          foodCostAfter: null,
          products: [],
        };
        d.extra = d.extra.add(r.impact.extraPerPortion);
        d.marginAfter = r.impact.marginAfter ? r.impact.marginAfter.round().toFixed() : d.marginAfter;
        d.foodCostAfter = r.impact.foodCostAfter
          ? r.impact.foodCostAfter.toDecimalPlaces(1).toFixed(1)
          : d.foodCostAfter;
        d.products.push(a.row.item.name);
        map.set(r.id, d);
      }
    return [...map.values()]
      .sort((a, b) => b.extra.compare(a.extra))
      .slice(0, 5)
      .map(({ extra, ...d }) => ({ ...d, extraPerPortion: extra.round().toFixed() }));
  }
  return null;
}

/** Période faite de mois calendaires entiers : on compare à date (décembre face à décembre), sinon au même jour de semaine. */
export const isWholeMonths = (p: Period) => wholeMonths(p) > 0;
export const yearCompareMode = (p: Period): ProfitCompareMode => (isWholeMonths(p) ? "same_date" : "same_weekday");

async function lossRows(ctx: AccessContext, establishmentIds: string[], p: Period, dbx: DB) {
  const L = schema.stockLosses;
  return dbx
    .select({
      day: L.lossDate,
      value: sql<string | null>`sum(${L.value})::text`,
      n: sql<number>`count(*)::int`,
      unvalued: sql<number>`count(*) filter (where ${L.value} is null)::int`,
      last: max(L.createdAt),
    })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        inArray(L.establishmentId, establishmentIds),
        gte(L.lossDate, p.from),
        lte(L.lossDate, p.to),
        isNull(L.cancelledAt),
        ne(L.reason, "retour_fournisseur"),
      ),
    )
    .groupBy(L.lossDate)
    .orderBy(L.lossDate);
}

/** Pertes d'une période (interne : l'appelant a vérifié les droits et les établissements). */
export function lossTotalOf(
  rows: readonly { value: string | null; n: number; unvalued: number; last: Date | null }[],
): LossTotal {
  if (!rows.length) return { amountHt: null, count: 0, unvalued: 0, lastAt: null };
  let sum: string | null = null;
  for (const r of rows)
    if (r.value !== null) sum = (sum === null ? Money.of(r.value) : Money.of(sum).add(Money.of(r.value))).toFixed();
  const last = rows
    .map((r) => r.last)
    .filter((d): d is Date => !!d)
    .sort((a, b) => +b - +a)[0];
  return {
    amountHt: sum,
    count: rows.reduce((a, r) => a + r.n, 0),
    unvalued: rows.reduce((a, r) => a + r.unvalued, 0),
    lastAt: last ? new Date(last).toISOString() : null,
  };
}

/** CA HT nourriture et boissons d'après la catégorie des lignes de caisse (interne : droits vérifiés par l'appelant). */
export async function revenueSplit(
  ctx: AccessContext,
  establishmentIds: string[],
  p: Period,
  dbx: DB = defaultDb,
): Promise<RevenueSplit | null> {
  if (!establishmentIds.length) return null;
  const e = schema.salesEntries;
  const rows = await dbx
    .select({ category: e.category, ht: sql<string>`coalesce(sum(${e.amountHt}), 0)::text` })
    .from(e)
    .where(
      and(
        eq(e.organizationId, ctx.organizationId),
        inArray(e.establishmentId, establishmentIds),
        gte(e.businessDate, p.from),
        lte(e.businessDate, p.to),
      ),
    )
    .groupBy(e.category);
  let food = Money.zero(),
    drinks = Money.zero(),
    none = Money.zero();
  for (const r of rows) {
    const side = salesSide(r.category);
    if (side === "drinks") drinks = drinks.add(Money.of(r.ht));
    else if (side === "food") food = food.add(Money.of(r.ht));
    else none = none.add(Money.of(r.ht));
  }
  const total = food.add(drinks).add(none);
  // Au moins 95 % du CA rangé et les deux côtés présents, sinon la part reste sur le CA total (avec la mention).
  if (total.isZero() || food.isZero() || drinks.isZero() || none.mul(20).compare(total) > 0) return null;
  return { foodHt: food.toFixed(), drinksHt: drinks.toFixed() };
}

/**
 * Le même résultat, avec les coûts nourriture et boissons sur leur propre CA (`costOnSide`) : ce que montrent Mon argent,
 * Budget et Résultat. `foodBaseHt` est le CA qui sert de base au coût nourriture (C19-099).
 */
export async function withSideRatios<
  R extends Pick<OperatingResult, "revenueHt" | "chargesByCategory" | "foodCostRatio" | "beverageCostRatio">,
>(
  ctx: AccessContext,
  establishmentIds: string[],
  p: Period,
  r: R,
  dbx: DB = defaultDb,
): Promise<R & { foodBaseHt: string | null; foodOnSide: boolean }> {
  const split = await revenueSplit(ctx, establishmentIds, p, dbx);
  const food = costOnSide(r, split, "food");
  const foodOnSide = split !== null && food !== r.foodCostRatio;
  return {
    ...r,
    foodCostRatio: food,
    beverageCostRatio: costOnSide(r, split, "beverage"),
    foodBaseHt: foodOnSide ? split.foodHt : r.revenueHt.value,
    foodOnSide,
  };
}

const PAST_YEARS = new TtlCache<MoneyYear>(10 * 60 * 1000, 300);

export interface EstablishmentMoney {
  id: string;
  current: MoneyCard[];
  previous: MoneyCard[];
}

/**
 * Les mêmes chiffres que les cartes de « Mon argent », restaurant par restaurant, avec la même période un an plus tôt
 * (audit 360° C19-014). Trois restaurants lus à la fois au plus, pour ne pas prendre toutes les connexions à la base.
 */
export async function establishmentsMoney(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<EstablishmentMoney[]> {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const before = comparisonPeriod(period, yearCompareMode(period))!;
  const noLoss: LossTotal = { amountHt: null, count: 0, unvalued: 0, lastAt: null };
  const cardsOf = async (id: string, p: Period) => {
    const [r, split] = await Promise.all([getOperatingResult(ctx, [id], p, dbx), revenueSplit(ctx, [id], p, dbx)]);
    return moneyCards(r, noLoss, split).filter((c) => c.key !== "losses");
  };
  const out: EstablishmentMoney[] = [];
  for (let i = 0; i < establishmentIds.length; i += 3)
    out.push(
      ...(await Promise.all(
        establishmentIds.slice(i, i + 3).map(async (id) => {
          const [current, previous] = await Promise.all([cardsOf(id, period), cardsOf(id, before)]);
          return { id, current, previous };
        }),
      )),
    );
  return out;
}

export async function myMoney(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { granularity: ProfitGranularity; hourDate?: string | null },
  dbx: DB = defaultDb,
): Promise<MyMoney> {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const compare = yearCompareMode(period);
  const p1 = comparisonPeriod(period, compare)!;
  const p2 = comparisonPeriod(p1, compare)!;
  const canSeeLosses = hasPermission(ctx, "stock.view");
  const noLoss: LossTotal = { amountHt: null, count: 0, unvalued: 0, lastAt: null };

  const yearOf = async (p: Period): Promise<MoneyYear> => {
    const [r, losses, split] = await Promise.all([
      getOperatingResult(ctx, establishmentIds, p, dbx),
      canSeeLosses ? lossRows(ctx, establishmentIds, p, dbx) : null,
      revenueSplit(ctx, establishmentIds, p, dbx),
    ]);
    const cards = moneyCards(r, losses ? lossTotalOf(losses) : noLoss, split);
    const mk = r.chargesByCategory.find((c) => c.category === "marketing");
    return {
      label: yearLabel(p),
      period: p,
      cards: canSeeLosses ? cards : cards.filter((c) => c.key !== "losses"),
      marketingHt: mk ? Money.of(mk.amountHt).round().toFixed() : null,
      revenueFromBooks: r.revenueFromBooks === "all",
      withBooks: r.revenueFromBooks !== null,
    };
  };
  // Audit Finance F-23 : les deux années passées ne bougent presque plus ; gardées 10 minutes (clé : organisation,
  // établissements, période, droit pertes). L'année en cours est toujours recalculée.
  const pastKey = (p: Period) =>
    `${ctx.organizationId}|${[...establishmentIds].sort().join(",")}|${p.from}|${p.to}|${canSeeLosses ? 1 : 0}`;
  const pastYear = async (p: Period) => {
    const hit = PAST_YEARS.get(pastKey(p));
    if (hit) return hit;
    const y = await yearOf(p);
    PAST_YEARS.set(pastKey(p), y);
    return y;
  };
  const [years, breakdown, dayLosses] = await Promise.all([
    Promise.all([yearOf(period), pastYear(p1), pastYear(p2)]),
    getProfitBreakdown(
      ctx,
      establishmentIds,
      period,
      { granularity: opts.granularity, compare, hourDate: opts.hourDate ?? null },
      dbx,
    )
      .then((b) => ({ b, e: null as string | null }))
      .catch((e: unknown) => {
        if (e instanceof ProfitError) return { b: null, e: e.message };
        throw e;
      }),
    canSeeLosses ? lossRows(ctx, establishmentIds, period, dbx) : [],
  ]);
  const lossesByDay = new Map<string, string>();
  for (const r of dayLosses) if (r.value !== null) lossesByDay.set(r.day, Money.of(r.value).round().toFixed());
  return { period, compare, years, breakdown: breakdown.b, breakdownError: breakdown.e, lossesByDay, canSeeLosses };
}
