/**
 * « Mon argent » (Finance lot 3, v0.454) : un seul écran pour le CA, la marge, la masse salariale, le coût d'achat
 * (food et liquide), les pertes et le bénéfice avant impôt, comparés aux deux années précédentes, puis détaillés par
 * heure, jour, semaine ou mois. Lecture seule : « finance.view » + « sales.view » (comme le bénéfice), pertes si
 * « stock.view », filtrage organization_id et contrôle de chaque établissement. Aucune écriture, donc aucun audit.
 */
import { and, eq, gte, inArray, isNull, lte, max, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, comparisonPeriod, moneyCards, yearLabel, type LossTotal, type MoneyCard, type Period, type ProfitCompareMode, type ProfitGranularity } from "@/lib/finance";
import { getOperatingResult } from "./reporting";
import { ProfitError, getProfitBreakdown, type ProfitBreakdown } from "./profit";
import { requireEstablishment } from "./scope";

export interface MoneyYear { label: string; period: Period; cards: MoneyCard[] }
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

/** Période faite de mois calendaires entiers : on compare à date (décembre face à décembre), sinon au même jour de semaine. */
export const isWholeMonths = (p: Period) => p.from.endsWith("-01") && addDays(p.to, 1).endsWith("-01");
export const yearCompareMode = (p: Period): ProfitCompareMode => (isWholeMonths(p) ? "same_date" : "same_weekday");

async function lossRows(ctx: AccessContext, establishmentIds: string[], p: Period, dbx: DB) {
  const L = schema.stockLosses;
  return dbx.select({ day: L.lossDate, value: sql<string | null>`sum(${L.value})::text`, n: sql<number>`count(*)::int`, unvalued: sql<number>`count(*) filter (where ${L.value} is null)::int`, last: max(L.createdAt) })
    .from(L)
    .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.establishmentId, establishmentIds), gte(L.lossDate, p.from), lte(L.lossDate, p.to), isNull(L.cancelledAt), ne(L.reason, "retour_fournisseur")))
    .groupBy(L.lossDate);
}

/** Pertes d'une période (interne : l'appelant a vérifié les droits et les établissements). */
export function lossTotalOf(rows: readonly { value: string | null; n: number; unvalued: number; last: Date | null }[]): LossTotal {
  if (!rows.length) return { amountHt: null, count: 0, unvalued: 0, lastAt: null };
  let sum: string | null = null;
  for (const r of rows) if (r.value !== null) sum = (sum === null ? Money.of(r.value) : Money.of(sum).add(Money.of(r.value))).toFixed();
  const last = rows.map((r) => r.last).filter((d): d is Date => !!d).sort((a, b) => +b - +a)[0];
  return { amountHt: sum, count: rows.reduce((a, r) => a + r.n, 0), unvalued: rows.reduce((a, r) => a + r.unvalued, 0), lastAt: last ? new Date(last).toISOString() : null };
}

export async function myMoney(
  ctx: AccessContext, establishmentIds: string[], period: Period,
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
    const [r, losses] = await Promise.all([getOperatingResult(ctx, establishmentIds, p, dbx), canSeeLosses ? lossRows(ctx, establishmentIds, p, dbx) : null]);
    const cards = moneyCards(r, losses ? lossTotalOf(losses) : noLoss);
    return { label: yearLabel(p), period: p, cards: canSeeLosses ? cards : cards.filter((c) => c.key !== "losses") };
  };
  const [years, breakdown, dayLosses] = await Promise.all([
    Promise.all([period, p1, p2].map(yearOf)),
    getProfitBreakdown(ctx, establishmentIds, period, { granularity: opts.granularity, compare, hourDate: opts.hourDate ?? null }, dbx)
      .then((b) => ({ b, e: null as string | null }))
      .catch((e: unknown) => { if (e instanceof ProfitError) return { b: null, e: e.message }; throw e; }),
    canSeeLosses ? lossRows(ctx, establishmentIds, period, dbx) : [],
  ]);
  const lossesByDay = new Map<string, string>();
  for (const r of dayLosses) if (r.value !== null) lossesByDay.set(r.day, Money.of(r.value).round().toFixed());
  return { period, compare, years, breakdown: breakdown.b, breakdownError: breakdown.e, lossesByDay, canSeeLosses };
}
