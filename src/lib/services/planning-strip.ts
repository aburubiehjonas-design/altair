/**
 * Bandeau du planning (v0.134, FIN-PAYROLL-009 à 011) : lecture des shifts de la semaine, des contrats, des paramètres
 * de masse salariale et des ventes budgétées, puis calcul par `computeShiftCostStrip`. Recalculé à chaque affichage :
 * toute modification d'un shift (qui rafraîchit la page) met le bandeau à jour.
 *
 * Ventes budgétées d'un jour, sans saisie obligatoire (FIN-PAYROLL-011) : 1) saisie du jour ; 2) sinon CA prévu de la
 * semaine (moins les jours saisis) réparti au prorata des ventes du même jour de semaine N-1, à parts égales à défaut ;
 * 3) sinon prévision ALTAIR du jour (FIN-FORECAST-001, avec « finance.view ») ; 4) sinon budget CA du mois ÷ nombre de
 * jours du mois ; 5) sinon ventes réelles du même jour de semaine N-1 (J-364).
 */
import { and, eq, gte, inArray, isNotNull, lte, desc, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, allocate, computeShiftCostStrip, type DayBudget } from "@/lib/finance";
import { isActiveOn } from "@/lib/team/hr";
import { addDays, hourlyRateWithMethod, mondayOf, weekDates, workedMinutes } from "@/lib/team/planning";
import { laborAlertThresholds } from "./payroll-cost";
import { revenueForecast } from "./forecast";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");

export async function planningCostStrip(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)), sunday = addDays(monday, 6), days = weekDates(monday);
  const org = ctx.organizationId;
  const canSales = hasPermission(ctx.role, "sales.view");
  const s = schema.shifts, p = schema.payrollParameters, se = schema.salesEntries;
  const monthStart = `${monday.slice(0, 7)}-01`, monthEnd = `${sunday.slice(0, 7)}-01`;
  const [shifts, params, dayRows, [week], months, lastYear] = await Promise.all([
    dbx.select().from(s).where(and(eq(s.organizationId, org), eq(s.establishmentId, establishmentId), isNotNull(s.employeeId), gte(s.date, monday), lte(s.date, sunday))),
    dbx.select().from(p).where(and(eq(p.organizationId, org), eq(p.establishmentId, establishmentId), lte(p.effectiveFrom, sunday))).orderBy(desc(p.effectiveFrom)),
    dbx.select().from(schema.planningDayBudgets).where(and(eq(schema.planningDayBudgets.organizationId, org), eq(schema.planningDayBudgets.establishmentId, establishmentId),
      gte(schema.planningDayBudgets.date, monday), lte(schema.planningDayBudgets.date, sunday))),
    dbx.select().from(schema.planningWeeks).where(and(eq(schema.planningWeeks.organizationId, org), eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday))),
    dbx.select().from(schema.monthlyBudgets).where(and(eq(schema.monthlyBudgets.organizationId, org), eq(schema.monthlyBudgets.establishmentId, establishmentId),
      inArray(schema.monthlyBudgets.month, [...new Set([monthStart, monthEnd])]))),
    canSales
      ? dbx.select({ date: se.businessDate, ht: sql<string>`sum(${se.amountHt})` }).from(se).where(and(eq(se.organizationId, org), eq(se.establishmentId, establishmentId),
        gte(se.businessDate, addDays(monday, -364)), lte(se.businessDate, addDays(sunday, -364)))).groupBy(se.businessDate)
      : Promise.resolve([] as { date: string; ht: string }[]),
  ]);
  const ids = [...new Set(shifts.map((x) => x.employeeId!))];
  const contracts = ids.length ? await dbx.select().from(schema.employeeContracts)
    .where(and(eq(schema.employeeContracts.organizationId, org), inArray(schema.employeeContracts.employeeId, ids), lte(schema.employeeContracts.startDate, sunday))) : [];

  // Contrat retenu pour la semaine : celui en vigueur le dernier jour où le salarié est planifié (avenant le plus récent).
  const employees = ids.map((id) => {
    const last = shifts.filter((x) => x.employeeId === id).map((x) => x.date).sort().at(-1)!;
    const k = contracts.filter((c) => c.employeeId === id && isActiveOn(c, last)).sort((a, b) => (a.startDate < b.startDate ? -1 : 1)).at(-1) ?? null;
    const r = hourlyRateWithMethod(k);
    return { id, rate: r ? r.rate.toFixed() : null, weeklyMinutes: k && k.kind !== "extra" && k.weeklyHours ? new D(k.weeklyHours).times(60).toDecimalPlaces(0).toNumber() : null };
  });

  // Prévision ALTAIR (module Prévisions) : seulement pour les rôles qui voient la finance et les ventes.
  const forecast = new Map<string, string>();
  if (hasPermission(ctx.role, "finance.view") && canSales && (!week?.salesForecastHt || dayRows.length < 7)) {
    const f = await revenueForecast(ctx, [establishmentId], { from: monday, to: sunday }, dbx);
    for (const d of f.days) if (d.revenue.value !== null && !d.closed) forecast.set(d.date, d.revenue.value);
  }
  const budgets = resolveBudgets(days, dayRows, week?.salesForecastHt ?? null, months, new Map(lastYear.map((x) => [addDays(x.date, 364), new D(x.ht)])), forecast);
  const minProd = params.find((v) => v.minProductivityHt !== null)?.minProductivityHt ?? null;
  const maxPct = (await laborAlertThresholds(ctx, [establishmentId], sunday, dbx)).get(establishmentId)?.pct ?? null;
  const strip = computeShiftCostStrip({
    days, establishmentId, budgets, minProductivity: minProd, maxCostPct: maxPct,
    shifts: shifts.map((x) => ({ id: x.id, employeeId: x.employeeId!, date: x.date, startTime: x.startTime, minutes: workedMinutes(x) })),
    employees,
    versions: params.map((v) => ({ establishmentId: v.establishmentId, effectiveFrom: v.effectiveFrom, employerChargePct: v.employerChargePct, sourceNote: v.sourceNote })),
  });
  return { ...strip, monday, minProductivity: minProd, maxCostPct: maxPct, dayInputs: Object.fromEntries(dayRows.map((r) => [r.date, new D(r.salesHt).toFixed(2)])) };
}

function resolveBudgets(days: string[], dayRows: { date: string; salesHt: string }[], weekForecast: D | string | null,
  months: { month: string; revenueHt: string | null }[], lastYear: Map<string, D>, forecast: Map<string, string> = new Map()): Map<string, DayBudget> {
  const out = new Map<string, DayBudget>();
  for (const r of dayRows) out.set(r.date, { value: new D(r.salesHt).toFixed(2), source: "jour" });
  const rest = days.filter((d) => !out.has(d));
  if (!rest.length) return out;
  if (weekForecast !== null) {
    const set = dayRows.reduce((t, r) => t.plus(r.salesHt), new D(0));
    const remaining = new D(weekForecast).minus(set);
    if (remaining.gte(0)) {
      const weights = rest.every((d) => lastYear.get(d)?.gt(0)) ? rest.map((d) => lastYear.get(d)!) : rest.map(() => new D(1));
      allocate(Money.of(remaining), weights).forEach((m, i) => out.set(rest[i]!, { value: m.toFixed(), source: "semaine" }));
      return out;
    }
  }
  for (const d of rest) {
    if (forecast.has(d)) { out.set(d, { value: new D(forecast.get(d)!).toFixed(2), source: "prevision" }); continue; }
    const m = months.find((x) => x.month === `${d.slice(0, 7)}-01`);
    if (m?.revenueHt) {
      const [y, mo] = d.split("-").map(Number) as [number, number];
      const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      out.set(d, { value: Money.of(new D(m.revenueHt).div(n)).round().toFixed(), source: "mois" });
    } else if (lastYear.get(d)?.gt(0)) out.set(d, { value: Money.of(lastYear.get(d)!).round().toFixed(), source: "n-1" });
  }
  return out;
}

const dayValue = z.string().trim().optional().nullable().transform((v) => (v ? v.replace(/[\s €]/g, "").replace(",", ".") : null))
  .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Montant invalide (ex. 7000 ou 7 000,50)");

/**
 * Ventes budgétées des jours de la semaine (facultatif) : une valeur vide efface la saisie du jour (le budget reprend
 * alors la semaine, le mois ou N-1). Droit « team.manage » (comme le budget de la semaine), audit `planning.day_budgets`.
 */
export async function saveDayBudgets(ctx: AccessContext, establishmentId: string, anyDate: string, values: Record<string, string | null | undefined>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const days = weekDates(mondayOf(isoDate.parse(anyDate)));
  const parsed = days.map((d) => ({ date: d, value: dayValue.parse(values[d]) }));
  const t = schema.planningDayBudgets;
  await dbx.transaction(async (tx) => {
    const before = await tx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), inArray(t.date, days)));
    for (const x of parsed) {
      if (x.value === null) await tx.delete(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), eq(t.date, x.date)));
      else await tx.insert(t).values({ organizationId: ctx.organizationId, establishmentId, date: x.date, salesHt: x.value, updatedBy: ctx.userId })
        .onConflictDoUpdate({ target: [t.establishmentId, t.date], set: { salesHt: x.value, updatedBy: ctx.userId, updatedAt: new Date() } });
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "planning.day_budgets", entityType: "establishment", entityId: establishmentId,
      before: Object.fromEntries(before.map((b) => [b.date, b.salesHt])), after: Object.fromEntries(parsed.map((x) => [x.date, x.value])) });
  });
}
