/**
 * Questions stratégiques (FIN-STRATEGY-001 à 003) : lecture seule, droit « finance.view », filtrage par organisation et
 * contrôle de chaque établissement. Base = résultat opérationnel estimé des 3 derniers mois complets.
 */
import { souffleur } from "@/lib/web/souffleur";
import { and, desc, eq, inArray, lte, min } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, type Period, type StrategyBase } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { goodsHt } from "@/lib/finance/purchases-check";
import { monthsShortOfPurchases } from "@/lib/services/finance/purchases-short";
import { loadOperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { operatingResultFromInputs, readyInputs } from "@/lib/services/steering/reporting-resultat";
import { getOrganization } from "@/lib/services/account/structure";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { requireEstablishment } from "@/lib/services/core/scope";

export const STRATEGY_MONTHS = 3;

/** Les 3 derniers mois complets avant `today`. */
export function strategyPeriod(today: string) {
  const to = addDays(`${today.slice(0, 7)}-01`, -1);
  const d = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - (STRATEGY_MONTHS - 1));
  return { from: d.toISOString().slice(0, 10), to };
}

/**
 * Restaurant ouvert (ou relié) depuis moins de 3 mois : la moyenne ne se divise que par les mois écoulés depuis la première
 * vente. Un premier mois commencé après le 7 est écarté, sauf s'il est le seul.
 */
export function sinceFirstSale(p: Period, firstSale: string | null): { period: Period; months: number } {
  if (!firstSale || firstSale <= p.from || firstSale > p.to) return { period: p, months: STRATEGY_MONTHS };
  let from = `${firstSale.slice(0, 7)}-01`;
  const next = addMonthsClamped(from, 1);
  if (Number(firstSale.slice(8, 10)) > 7 && next <= p.to) from = next;
  let months = 1;
  while (addMonthsClamped(from, months) <= p.to) months++;
  return { period: { from, to: p.to }, months };
}

/** Mois pleins d'une période (du 1er du premier au dernier jour du dernier). */
function monthsOf(p: Period): Period[] {
  const out: Period[] = [];
  for (let from = p.from; from <= p.to; from = addMonthsClamped(from, 1))
    out.push({ from, to: addDays(addMonthsClamped(from, 1), -1) });
  return out;
}

/**
 * C19-090 : un premier ou un dernier mois sans chiffre d'affaires connu (ventes pas encore importées, mois pas encore saisi
 * par le comptable) sort de la moyenne : ses charges sans ses ventes feraient croire à un restaurant en perte. Un mois vide
 * entre deux mois connus reste compté (fermeture). Aucun mois connu : base inchangée, « Donnée manquante ».
 */
export function knownEdges(ms: readonly (Period & { known: boolean })[]) {
  const a = ms.findIndex((m) => m.known);
  const b = ms.findLastIndex((m) => m.known);
  const kept = a < 0 ? ms : ms.slice(a, b + 1);
  return {
    period: { from: kept[0]!.from, to: kept.at(-1)!.to },
    months: kept.length,
    missingMonths: ms.filter((m) => !kept.includes(m)).map((m) => m.from.slice(0, 7)),
  };
}

export async function strategyBase(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<StrategyBase> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const full = strategyPeriod(today);
  const e = schema.salesEntries;
  const [first] = establishmentIds.length
    ? await dbx
        .select({ day: min(e.businessDate) })
        .from(e)
        .where(and(eq(e.organizationId, ctx.organizationId), inArray(e.establishmentId, establishmentIds)))
    : [];
  // Chiffre d'affaires de chaque mois plein (caisse, sinon comptable).
  const inputs = await loadOperatingInputs(ctx, establishmentIds, full, dbx);
  await readyInputs(inputs, establishmentIds);
  const known: (Period & { known: boolean })[] = [];
  const souffler = souffleur();
  for (const m of monthsOf(full)) {
    await souffler();
    const v = operatingResultFromInputs(inputs, m, establishmentIds, false).revenueHt.value;
    known.push({ ...m, known: v !== null && !Money.of(v).isZero() });
  }
  const till = sinceFirstSale(full, first?.day ?? null);
  // Caisse branchée récemment, mais mois entiers d'avant connus par le comptable : ils restent dans la moyenne.
  const shortened = till.months < STRATEGY_MONTHS && !known.some((m) => m.known && m.to < first!.day!);
  const { period, months, missingMonths } = knownEdges(
    shortened ? known.filter((m) => m.from >= till.period.from) : known,
  );
  const p = schema.payrollParameters;
  const [r, org, params, sales] = await Promise.all([
    operatingResultFromInputs(inputs, period, establishmentIds, false),
    getOrganization(ctx, dbx),
    establishmentIds.length
      ? dbx
          .select({ est: p.establishmentId, pct: p.employerChargePct })
          .from(p)
          .where(
            and(
              eq(p.organizationId, ctx.organizationId),
              inArray(p.establishmentId, establishmentIds),
              lte(p.effectiveFrom, period.to),
            ),
          )
          .orderBy(desc(p.effectiveFrom))
      : [],
    salesArrivals(ctx, establishmentIds, period, today, dbx),
  ]);
  // C19-121 : sans salaires, loyer ou achats, « Puis-je embaucher ? » répondait oui sur un résultat trop beau, sans le dire.
  const goods = (x: typeof r) => ({ purchasesHt: goodsHt(x.chargesByCategory), revenueHt: x.revenueHt.value });
  const total = goods(r);
  const has = (category: string) => r.chargesByCategory.some((c) => c.category === category);
  const gaps = {
    payroll: !has("payroll"),
    rent: !has("rent"),
    goods: total.purchasesHt === null,
    shortMonths: await monthsShortOfPurchases(inputs, establishmentIds, monthsOf(period)),
  };
  // Taux de charges : le plus récent renseigné (un seul établissement en pratique ; en groupe, le premier trouvé, signalé à l'écran).
  const pct = params.find((x) => x.pct !== null)?.pct ?? null;
  return {
    period,
    months,
    salesStart: shortened ? first!.day : null,
    missingMonths,
    gaps,
    sales: r.revenueFromBooks === "all" ? { late: [], holes: [] } : sales,
    revenueHt: r.revenueHt.value,
    covers: r.covers.value === null ? null : Number(r.covers.value),
    revenueStatus: r.revenueHt.status,
    chargesByCategory: r.chargesByCategory.map((c) => ({ category: c.category, amountHt: c.amountHt })),
    employerChargePct: pct,
    lastSyncAt: r.revenueHt.lastSyncAt,
    isDemo: org?.isDemo ?? false,
  };
}
