/**
 * Questions stratégiques (FIN-STRATEGY-001 à 003) : lecture seule, droit « finance.view », filtrage par organisation et
 * contrôle de chaque établissement. Base = résultat opérationnel estimé des 3 derniers mois complets.
 */
import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, simulateHire, simulateProfitGoal, simulateSecondSite, type HireInput, type SecondSiteInput, type StrategyBase } from "@/lib/finance";
import { getOperatingResult } from "./reporting";
import { getOrganization } from "./structure";
import { requireEstablishment } from "./scope";

export const STRATEGY_MONTHS = 3;

/** Les 3 derniers mois complets avant `today`. */
export function strategyPeriod(today: string) {
  const to = addDays(`${today.slice(0, 7)}-01`, -1);
  const d = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - (STRATEGY_MONTHS - 1));
  return { from: d.toISOString().slice(0, 10), to };
}

export async function strategyBase(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb): Promise<StrategyBase> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const period = strategyPeriod(today);
  const p = schema.payrollParameters;
  const [r, org, params] = await Promise.all([
    getOperatingResult(ctx, establishmentIds, period, dbx),
    getOrganization(ctx, dbx),
    establishmentIds.length
      ? dbx.select({ est: p.establishmentId, pct: p.employerChargePct }).from(p)
        .where(and(eq(p.organizationId, ctx.organizationId), inArray(p.establishmentId, establishmentIds), lte(p.effectiveFrom, period.to))).orderBy(desc(p.effectiveFrom))
      : [],
  ]);
  // Taux de charges : le plus récent renseigné (un seul établissement en pratique ; en groupe, le premier trouvé, signalé à l'écran).
  const pct = params.find((x) => x.pct !== null)?.pct ?? null;
  return {
    period, months: STRATEGY_MONTHS, revenueHt: r.revenueHt.value, covers: r.covers.value === null ? null : Number(r.covers.value), revenueStatus: r.revenueHt.status,
    chargesByCategory: r.chargesByCategory.map((c) => ({ category: c.category, amountHt: c.amountHt })), employerChargePct: pct,
    lastSyncAt: r.revenueHt.lastSyncAt, isDemo: org?.isDemo ?? false,
  };
}

export async function strategySimulations(ctx: AccessContext, establishmentIds: string[], today: string, input: { hire?: HireInput; site?: SecondSiteInput; goal?: string | null }, dbx: DB = defaultDb) {
  const base = await strategyBase(ctx, establishmentIds, today, dbx);
  return { base, hire: simulateHire(base, input.hire ?? {}), site: simulateSecondSite(base, input.site ?? {}), goal: simulateProfitGoal(base, input.goal ?? null) };
}
