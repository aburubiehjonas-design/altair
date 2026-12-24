/**
 * Questions stratégiques (FIN-STRATEGY-001 à 003) : lecture seule, droit « finance.view », filtrage par organisation et
 * contrôle de chaque établissement. Base = résultat opérationnel estimé des 3 derniers mois complets.
 */
import { and, desc, eq, inArray, lte, min } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, type Period, type StrategyBase } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getOrganization } from "@/lib/services/account/structure";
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
  const { period, months } = sinceFirstSale(full, first?.day ?? null);
  const p = schema.payrollParameters;
  const [r, org, params] = await Promise.all([
    getOperatingResult(ctx, establishmentIds, period, dbx),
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
  ]);
  // Taux de charges : le plus récent renseigné (un seul établissement en pratique ; en groupe, le premier trouvé, signalé à l'écran).
  const pct = params.find((x) => x.pct !== null)?.pct ?? null;
  return {
    period,
    months,
    salesStart: months < STRATEGY_MONTHS ? first!.day : null,
    revenueHt: r.revenueHt.value,
    covers: r.covers.value === null ? null : Number(r.covers.value),
    revenueStatus: r.revenueHt.status,
    chargesByCategory: r.chargesByCategory.map((c) => ({ category: c.category, amountHt: c.amountHt })),
    employerChargePct: pct,
    lastSyncAt: r.revenueHt.lastSyncAt,
    isDemo: org?.isDemo ?? false,
  };
}
