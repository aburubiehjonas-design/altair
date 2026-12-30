/**
 * Bandeau du planning (v0.134, FIN-PAYROLL-009 à 011) : lecture des shifts de la semaine, des contrats, des paramètres
 * de masse salariale et des ventes budgétées, puis calcul par `computeShiftCostStrip`. Recalculé à chaque affichage :
 * toute modification d'un shift (qui rafraîchit la page) met le bandeau à jour.
 *
 * Ventes budgétées d'un jour, sans saisie obligatoire (FIN-PAYROLL-011) : 1) saisie du jour ; 2) sinon CA prévu de la
 * semaine (moins les jours saisis) réparti au prorata des ventes du même jour de semaine N-1, à parts égales à défaut ;
 * 3) sinon prévision ALTAIR du jour (FIN-FORECAST-001, avec « finance.view ») ; 4) sinon budget CA du mois ÷ nombre de
 * jours d'ouverture du mois ; 5) sinon ventes réelles du même jour de semaine N-1 (J-364). Un jour de fermeture (habituel ou
 * noté) n'attend aucune vente : il ne prend rien de la semaine ni du mois (C19-198).
 */
import { internChargedRate } from "@/lib/team/internships";
import { todayParis } from "@/lib/web/scope";
import { cache } from "react";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { and, eq, gte, inArray, isNotNull, lt, lte, desc, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import {
  D,
  Money,
  allocate,
  averageHourlyRate,
  computeShiftCostStrip,
  type AverageRate,
  type DayBudget,
  type StripCell,
} from "@/lib/finance";
import { weekdayOf } from "@/lib/finance/forecast";
import { closedWeekdays } from "@/lib/home/figures";
import { workRegime } from "@/lib/team/heures-legales";
import { isActiveOn } from "@/lib/team/hr";
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import {
  addDays,
  hourlyRateWithMethod,
  mondayOf,
  realWorkedMinutes,
  weekDates,
  workedMinutes,
} from "@/lib/team/planning";
import {
  CASES_OBJECTIFS,
  CHAMP_OBJECTIF,
  objectifEnVigueur,
  type CaseObjectif,
  type ChampObjectif,
} from "@/lib/finance/planning-objectives";
import { heuresAilleurs } from "@/lib/services/team/planning-strip-ailleurs";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { mapLimit } from "@/lib/db/concurrency";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";
import { sansFichiers } from "@/lib/db/sans-fichiers";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");

/** Coût d'un jour, d'une semaine ou d'un mois : réservé à la paie ou à la finance (C13-008, C13-112). */
const withoutCost = <C extends StripCell>(cell: C): C => ({
  ...cell,
  cost: null,
  extraCost: null,
  costPct: null,
  overCostPct: false,
  overCost: false,
});

function hideCosts<S extends { days: StripCell[]; week: StripCell }>(
  ctx: AccessContext,
  strip: S,
): S & { laborSeen: boolean } {
  const laborSeen = seesLaborCost(ctx);
  if (laborSeen) return { ...strip, laborSeen };
  return { ...strip, laborSeen, week: withoutCost(strip.week), days: strip.days.map(withoutCost) };
}

export async function planningCostStrip(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  return hideCosts(ctx, await fullCostStrip(ctx, establishmentId, anyDate, dbx));
}

async function fullCostStrip(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB) {
  const b = await stripBase(ctx, establishmentId, anyDate, dbx);
  const { monday, sunday, days, dayRows, week, months, lastYear } = b;
  const shut = await closedDays(ctx, establishmentId, monday, sunday, dbx);
  // Prévision ALTAIR (module Prévisions) : seulement pour les rôles qui voient la finance et les ventes.
  const forecast = new Map<string, string>();
  if (canReadResult(ctx) && (!week?.salesForecastHt || dayRows.length < 7)) {
    const f = await calendarForecast(ctx, [establishmentId], { from: monday, to: sunday }, dbx, todayParis());
    for (const d of f.days) {
      if (d.closed) shut.add(d.date);
      else if (d.revenue.value !== null) {
        forecast.set(d.date, d.revenue.value);
        shut.delete(d.date);
      }
    }
  }
  const target = (k: "targetWeeklySalesHt" | "targetMonthlySalesHt") => objectifEnVigueur(b.params, k);
  const budgets = resolveBudgets(
    days,
    dayRows,
    week?.salesForecastHt ?? target("targetWeeklySalesHt"),
    withMonthTarget(months, target("targetMonthlySalesHt"), days),
    new Map(lastYear.map((x) => [addDays(x.date, 364), new D(x.ht)])),
    forecast,
    shut,
  );
  const shifts = b.shifts.map((x) => ({
    id: x.id,
    employeeId: x.employeeId!,
    date: x.date,
    startTime: x.startTime,
    minutes: workedMinutes(x),
  }));
  return {
    ...(await finish(b, shifts, budgets, null, dbx)),
    weekSalesInput: week?.salesForecastHt ? new D(week.salesForecastHt).toFixed(2) : null,
    dayInputs: Object.fromEntries(dayRows.map((r) => [r.date, new D(r.salesHt).toFixed(2)])),
  };
}

/**
 * Vue « Réel » du panneau du planning (v0.361) : ventes réelles HT importées de la caisse (jamais modifiées ici), heures
 * réellement travaillées (shift validé, sinon pointage du jour pour les rôles qui voient la pointeuse) et coût estimé
 * de ces heures (même moteur que le prévu). Les jours à venir (après `today`) n'ont pas de réel : `future` = true.
 */
export async function planningRealStrip(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: { today: string; clocked: ReadonlyMap<string, { minutes: number | null }> | null },
  dbx: DB = defaultDb,
) {
  return hideCosts(ctx, await fullRealStrip(ctx, establishmentId, anyDate, opts, dbx));
}

async function fullRealStrip(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: { today: string; clocked: ReadonlyMap<string, { minutes: number | null }> | null },
  dbx: DB,
) {
  const b = await stripBase(ctx, establishmentId, anyDate, dbx);
  const { days, org, canSales, monday, sunday } = b;
  const se = schema.salesEntries;
  const sales = canSales
    ? await dbx
        .select({ date: se.businessDate, ht: sql<string>`sum(${se.amountHt})` })
        .from(se)
        .where(
          and(
            eq(se.organizationId, org),
            eq(se.establishmentId, establishmentId),
            gte(se.businessDate, monday),
            lte(se.businessDate, sunday),
          ),
        )
        .groupBy(se.businessDate)
    : [];
  const budgets = new Map<string, DayBudget>();
  for (const r of sales)
    if (r.date <= opts.today) budgets.set(r.date, { value: new D(r.ht).toFixed(2), source: "reel" });
  const shifts: { id: string; employeeId: string; date: string; startTime: string; minutes: number }[] = [];
  const keys = new Set<string>();
  for (const x of b.shifts) {
    if (x.date > opts.today) continue;
    const k = `${x.employeeId}|${x.date}`;
    const sameDay = b.shifts.filter((y) => y.employeeId === x.employeeId && y.date === x.date);
    // Coupure validée à moitié : le pointage couvre tous les services du jour, il passe avant, comme dans la paie (C02-091).
    const clockedAll = !sameDay.every((y) => y.validatedAt) && (opts.clocked?.get(k)?.minutes ?? 0) > 0;
    if (!clockedAll && sameDay.some((y) => y.validatedAt)) {
      // Jour validé : heures validées de chaque shift (absent = 0).
      if (x.validatedAt)
        shifts.push({
          id: x.id,
          employeeId: x.employeeId!,
          date: x.date,
          startTime: x.startTime,
          minutes: realWorkedMinutes(x) ?? 0,
        });
      keys.add(k);
    }
  }
  // Jours non validés : heures pointées (une entrée par salarié et par jour), y compris un salarié pointé sans shift prévu.
  for (const [k, v] of opts.clocked ?? []) {
    const [employeeId, date] = k.split("|") as [string, string];
    if (keys.has(k) || date > opts.today || !days.includes(date) || v.minutes === null) continue;
    const first =
      b.shifts
        .filter((y) => y.employeeId === employeeId && y.date === date)
        .map((y) => y.startTime)
        .sort()[0] ?? "00:00";
    shifts.push({ id: `pointage-${k}`, employeeId, date, startTime: first, minutes: v.minutes });
  }
  // Totaux de la semaine sur les jours passés et aujourd'hui seulement (ventes et heures des mêmes jours).
  // Jour sans vente ni heure (fermeture) : laissé de côté, sinon il rendait la semaine entière « Donnée manquante » (C02-092).
  const past = days.filter((d) => d <= opts.today && (budgets.has(d) || shifts.some((x) => x.date === d)));
  const empty = {
    budget: null,
    plannedMinutes: 0,
    maxMinutes: null,
    extraMinutes: 0,
    productivity: null,
    cost: null,
    loaded: false,
    extraCost: null,
    costPct: null,
    missingRateMinutes: 0,
    overHours: false,
    underProductivity: false,
    overCostPct: false,
  };
  if (!past.length) {
    const base = await finish(b, [], new Map(), opts.today, dbx); // semaine sans aucun réel : seulement les objectifs
    return { ...base, week: { ...empty }, days: days.map((d) => ({ ...empty, date: d, future: d > opts.today })) };
  }
  const r = await finish({ ...b, days: past }, shifts, budgets, opts.today, dbx);
  return {
    ...r,
    days: days.map((d) => ({ ...(r.days.find((x) => x.date === d) ?? { ...empty, date: d }), future: d > opts.today })),
  };
}

/** Lue une seule fois par page : le prévu et le réel partent des mêmes lignes (C10-053). */
const stripBase = cache(loadStripBase);

async function loadStripBase(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const org = ctx.organizationId;
  const canSales = hasPermission(ctx, "sales.view");
  const s = schema.shifts,
    p = schema.payrollParameters,
    se = schema.salesEntries;
  const monthStart = `${monday.slice(0, 7)}-01`,
    monthEnd = `${sunday.slice(0, 7)}-01`;
  const [shifts, params, dayRows, [week], months, lastYear] = await Promise.all([
    dbx
      .select()
      .from(s)
      .where(
        and(
          eq(s.organizationId, org),
          eq(s.establishmentId, establishmentId),
          isNotNull(s.employeeId),
          expectedShift(),
          gte(s.date, monday),
          lte(s.date, sunday),
        ),
      ),
    dbx
      .select()
      .from(p)
      .where(and(eq(p.organizationId, org), eq(p.establishmentId, establishmentId), lte(p.effectiveFrom, sunday)))
      .orderBy(desc(p.effectiveFrom)),
    dbx
      .select()
      .from(schema.planningDayBudgets)
      .where(
        and(
          eq(schema.planningDayBudgets.organizationId, org),
          eq(schema.planningDayBudgets.establishmentId, establishmentId),
          gte(schema.planningDayBudgets.date, monday),
          lte(schema.planningDayBudgets.date, sunday),
        ),
      ),
    dbx
      .select(sansFichiers(schema.planningWeeks))
      .from(schema.planningWeeks)
      .where(
        and(
          eq(schema.planningWeeks.organizationId, org),
          eq(schema.planningWeeks.establishmentId, establishmentId),
          eq(schema.planningWeeks.weekStart, monday),
        ),
      ),
    dbx
      .select()
      .from(schema.monthlyBudgets)
      .where(
        and(
          eq(schema.monthlyBudgets.organizationId, org),
          eq(schema.monthlyBudgets.establishmentId, establishmentId),
          inArray(schema.monthlyBudgets.month, [...new Set([monthStart, monthEnd])]),
        ),
      ),
    canSales
      ? dbx
          .select({ date: se.businessDate, ht: sql<string>`sum(${se.amountHt})` })
          .from(se)
          .where(
            and(
              eq(se.organizationId, org),
              eq(se.establishmentId, establishmentId),
              gte(se.businessDate, addDays(monday, -364)),
              lte(se.businessDate, addDays(sunday, -364)),
            ),
          )
          .groupBy(se.businessDate)
      : Promise.resolve([] as { date: string; ht: string }[]),
  ]);
  return { establishmentId, monday, sunday, days, org, canSales, shifts, params, dayRows, week, months, lastYear, ctx };
}

async function finish(
  b: Awaited<ReturnType<typeof loadStripBase>>,
  shifts: { id: string; employeeId: string; date: string; startTime: string; minutes: number }[],
  budgets: Map<string, DayBudget>,
  realUntil: string | null,
  dbx: DB,
) {
  const { ctx, establishmentId, org, sunday, params, days, monday } = b;
  const ids = [...new Set(shifts.map((x) => x.employeeId))];
  const contracts = ids.length
    ? await dbx
        .select()
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.organizationId, org),
            inArray(schema.employeeContracts.employeeId, ids),
            lte(schema.employeeContracts.startDate, sunday),
          ),
        )
    : [];
  // Contrat retenu pour la semaine : celui en vigueur le dernier jour où le salarié est planifié (avenant le plus récent).
  const employees = ids.map((id) => {
    const dates = [...new Set(shifts.filter((x) => x.employeeId === id).map((x) => x.date))].sort();
    const contractOn = (day: string) =>
      contracts
        .filter((c) => c.employeeId === id && isActiveOn(c, day))
        .sort((a, c) => (a.startDate < c.startDate ? -1 : 1))
        .at(-1) ?? null;
    const k = contractOn(dates.at(-1)!);
    const r = hourlyRateWithMethod(k);
    // Taux : celui du contrat du jour de chaque service (C12-166).
    const rateByDay = Object.fromEntries(
      dates.flatMap((day) => {
        const c = contractOn(day);
        return c && c.id !== k?.id ? [[day, hourlyRateWithMethod(c)?.rate.toFixed() ?? null]] : [];
      }),
    );
    const weeklyOf = (c: typeof k) =>
      c && c.kind !== "extra" && c.weeklyHours ? new D(c.weeklyHours).times(60).toDecimalPlaces(0).toNumber() : null;
    return {
      id,
      rate: r ? r.rate.toFixed() : null,
      rateByDay,
      // Seuil des heures majorées : durée de chaque jour quand un avenant commence en cours de semaine, comme la paie (C19-323).
      weeklyMinutes: mixedWeekMinutes(weekDates(monday).map((day) => weeklyOf(contractOn(day)))) ?? weeklyOf(k),
      flatRate: workRegime(k) !== "heures",
      internCharged: internChargedRate(k, r ? r.rate.toFixed() : null, dates.at(-1)!),
    };
  });
  const minProd = objectifEnVigueur(params, "minProductivityHt");
  const maxHours = objectifEnVigueur(params, "maxWeeklyHours");
  const maxCost = objectifEnVigueur(params, "maxWeeklyCost");
  const maxMonthHours = objectifEnVigueur(params, "maxMonthlyHours");
  const maxMonthCost = objectifEnVigueur(params, "maxMonthlyCost");
  const period: "semaine" | "mois" =
    params.find((v) => v.objectivePeriod !== null)?.objectivePeriod === "mois" ? "mois" : "semaine";
  const maxPct = (await laborAlertThresholds(ctx, [establishmentId], sunday, dbx)).get(establishmentId)?.pct ?? null;
  const elsewhere = await heuresAilleurs(ctx, establishmentId, monday, ids, realUntil, dbx);
  const strip = computeShiftCostStrip({
    elsewhere,
    days,
    establishmentId,
    budgets,
    minProductivity: minProd,
    maxCostPct: maxPct,
    maxWeekCost: maxCost,
    maxWeekMinutes: maxHours ? new D(maxHours).times(60).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber() : null,
    shifts,
    employees,
    versions: params.map((v) => ({
      establishmentId: v.establishmentId,
      effectiveFrom: v.effectiveFrom,
      employerChargePct: v.employerChargePct,
      sourceNote: v.sourceNote,
    })),
  });
  return {
    ...strip,
    monday,
    minProductivity: minProd,
    maxCostPct: maxPct,
    maxWeeklyHours: maxHours,
    maxWeeklyCost: maxCost,
    maxMonthlyHours: maxMonthHours,
    maxMonthlyCost: maxMonthCost,
    objectivePeriod: period,
  };
}

/**
 * Jours de fermeture des mois que touche la semaine : fermetures notées (Réservations, HACCP) et jour de repos habituel, lu
 * dans HACCP › Heures et jours (« Jours fixes ») ou, sans ce réglage, sur les six dernières semaines de vente avant cette
 * semaine (même règle que l'accueil, `closedWeekdays`). C07-197 : un restaurant passé de fermé le dimanche à fermé le lundi
 * gardait un budget à zéro le dimanche pendant six semaines.
 */
async function closedDays(ctx: AccessContext, establishmentId: string, monday: string, sunday: string, dbx: DB) {
  const se = schema.salesEntries;
  const [y, m] = sunday.split("-").map(Number) as [number, number];
  const period = { from: `${monday.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  const h = schema.haccpDaySettings;
  const [sold, noted, [fixed]] = await Promise.all([
    dbx
      .selectDistinct({ date: se.businessDate })
      .from(se)
      .where(
        and(
          eq(se.organizationId, ctx.organizationId),
          eq(se.establishmentId, establishmentId),
          lt(se.businessDate, monday),
        ),
      )
      .orderBy(desc(se.businessDate))
      .limit(42),
    enteredClosuresUnchecked(ctx, [establishmentId], period, dbx, true),
    dbx
      .select({ closed: h.closedWeekdays })
      .from(h)
      .where(and(eq(h.organizationId, ctx.organizationId), eq(h.establishmentId, establishmentId))),
  ]);
  const out = new Set(noted.map((c) => c.date));
  if (Array.isArray(fixed?.closed) || !sold[0]) return out;
  const rest = closedWeekdays(
    sold.map((r) => ({ establishmentId, date: r.date, amountHt: "0", covers: null, status: "real_unvalidated" })),
    establishmentId,
    addDays(sold[0].date, 1),
  );
  for (let d = period.from; d <= period.to; d = addDays(d, 1)) if (rest.has(weekdayOf(d))) out.add(d);
  return out;
}

/** CA visé du mois (objectif, v0.408) : sert de budget du mois quand aucun budget mensuel n'est saisi. */
function withMonthTarget(months: { month: string; revenueHt: string | null }[], target: string | null, days: string[]) {
  if (!target) return months;
  const keys = [...new Set(days.map((d) => `${d.slice(0, 7)}-01`))];
  return keys.map((k) => {
    const m = months.find((x) => x.month === k);
    return m?.revenueHt ? m : { month: k, revenueHt: target };
  });
}

function resolveBudgets(
  days: string[],
  dayRows: { date: string; salesHt: string }[],
  weekForecast: D | string | null,
  months: { month: string; revenueHt: string | null }[],
  lastYear: Map<string, D>,
  forecast: ReadonlyMap<string, string>,
  shut: ReadonlySet<string>,
): Map<string, DayBudget> {
  const out = new Map<string, DayBudget>();
  for (const r of dayRows) out.set(r.date, { value: new D(r.salesHt).toFixed(2), source: "jour" });
  const free = days.filter((d) => !out.has(d));
  const open = free.filter((d) => !shut.has(d));
  // Un montant tapé pour une semaine entièrement fermée est gardé : il se répartit sur tous ses jours.
  const rest = open.length || weekForecast === null ? open : free;
  for (const d of free) if (!rest.includes(d)) out.set(d, { value: "0.00", source: "ferme" });
  if (!rest.length) return out;
  if (weekForecast !== null) {
    const set = dayRows.reduce((t, r) => t.plus(r.salesHt), new D(0));
    const remaining = new D(weekForecast).minus(set);
    if (remaining.gte(0)) {
      const weights = rest.every((d) => lastYear.get(d)?.gt(0))
        ? rest.map((d) => lastYear.get(d)!)
        : rest.map(() => new D(1));
      allocate(Money.of(remaining), weights).forEach((m, i) =>
        out.set(rest[i]!, { value: m.toFixed(), source: "semaine" }),
      );
      return out;
    }
  }
  for (const d of rest) {
    if (forecast.has(d)) {
      out.set(d, { value: new D(forecast.get(d)!).toFixed(2), source: "prevision" });
      continue;
    }
    const m = months.find((x) => x.month === `${d.slice(0, 7)}-01`);
    if (m?.revenueHt) {
      const [y, mo] = d.split("-").map(Number) as [number, number];
      const all = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const n = all - [...shut].filter((x) => x.startsWith(d.slice(0, 7))).length || all;
      out.set(d, { value: Money.of(new D(m.revenueHt).div(n)).round().toFixed(), source: "mois" });
    } else if (lastYear.get(d)?.gt(0))
      out.set(d, { value: Money.of(lastYear.get(d)!).round().toFixed(), source: "n-1" });
  }
  return out;
}

const dayValue = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? typedNumber(v) : null))
  .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Montant invalide (ex. 7000 ou 7 000,50)");

/**
 * Ventes budgétées des jours de la semaine (facultatif) : une valeur vide efface la saisie du jour (le budget reprend
 * alors la semaine, le mois ou N-1) ; un jour absent de `values` n'est pas touché (C02-140). Droit « team.manage » (comme le budget de la semaine), audit `planning.day_budgets`.
 */
export async function saveDayBudgets(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  values: Record<string, string | null | undefined>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const days = weekDates(mondayOf(isoDate.parse(anyDate)));
  // Le planning renvoyait toute la semaine telle qu'il l'affichait : deux cases remplies vite, ou deux personnes, s'effaçaient.
  const given = days.filter((d) => values[d] !== undefined);
  if (!given.length) return;
  const parsed = given.map((d) => ({ date: d, value: dayValue.parse(values[d]) }));
  const t = schema.planningDayBudgets;
  await dbx.transaction(async (tx) => {
    const before = await tx
      .select()
      .from(t)
      .where(
        and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), inArray(t.date, days)),
      );
    for (const x of parsed) {
      if (x.value === null)
        await tx
          .delete(t)
          .where(
            and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), eq(t.date, x.date)),
          );
      else
        await tx
          .insert(t)
          .values({
            organizationId: ctx.organizationId,
            establishmentId,
            date: x.date,
            salesHt: x.value,
            updatedBy: ctx.userId,
          })
          .onConflictDoUpdate({
            target: [t.establishmentId, t.date],
            set: { salesHt: x.value, updatedBy: ctx.userId, updatedAt: new Date() },
          });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.day_budgets",
      entityType: "establishment",
      entityId: establishmentId,
      before: Object.fromEntries(before.map((b) => [b.date, b.salesHt])),
      after: Object.fromEntries(parsed.map((x) => [x.date, x.value])),
    });
  });
}

const objectiveNum = (label: string, re: RegExp, example: string) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? heuresSaisies(typedNumber(v, "€%/h")) : null))
    .refine((v) => v === null || (re.test(v) && new D(v).gt(0)), `${label} : nombre positif (ex. ${example})`);
const objectivesSchema = z.object({
  maxCostPct: objectiveNum("Masse salariale max", /^\d{1,3}(\.\d{1,2})?$/, "25").refine(
    (v) => v === null || !/^\d{1,3}(\.\d{1,2})?$/.test(v) || new D(v).lte(100),
    "Masse salariale max : 100 % au plus",
  ),
  minProductivityHt: objectiveNum("Productivité minimale", /^\d{1,8}(\.\d{1,2})?$/, "60"),
  maxWeeklyHours: objectiveNum("Heures max de la semaine", /^\d{1,5}(\.\d{1,2})?$/, "600"),
  maxWeeklyCost: objectiveNum("Coût max de la semaine", /^\d{1,9}(\.\d{1,2})?$/, "9000"),
  weekSalesHt: objectiveNum("Ventes de la semaine", /^\d{1,9}(\.\d{1,2})?$/, "35000"),
  maxMonthlyHours: objectiveNum("Heures max du mois", /^\d{1,6}(\.\d{1,2})?$/, "480"),
  maxMonthlyCost: objectiveNum("Coût max du mois", /^\d{1,10}(\.\d{1,2})?$/, "36000"),
  objectivePeriod: z
    .enum(["semaine", "mois"])
    .optional()
    .nullable()
    .transform((v) => v ?? null),
  targetWeeklySalesHt: objectiveNum("CA visé de la semaine", /^\d{1,9}(\.\d{1,2})?$/, "15000"),
  targetMonthlySalesHt: objectiveNum("CA visé du mois", /^\d{1,10}(\.\d{1,2})?$/, "100000"),
});

/** Objectifs qu'un envoi peut fixer, sans les ventes prévues de la semaine, rangées à part. */
const OBJECTIFS_SAISIS = [
  "maxCostPct",
  "minProductivityHt",
  "maxWeeklyHours",
  "maxWeeklyCost",
  "maxMonthlyHours",
  "maxMonthlyCost",
  "objectivePeriod",
  "targetWeeklySalesHt",
  "targetMonthlySalesHt",
] as const;

/**
 * Objectifs du planning (v0.361), modifiables depuis le panneau sous la grille : masse salariale max en % des ventes,
 * productivité minimale (€ HT par heure) et heures max de la semaine. Écrits dans les paramètres de masse salariale
 * de l'établissement, en vigueur à partir du lundi de la semaine affichée (les semaines passées gardent leurs objectifs).
 * Un champ vide garde l'objectif en vigueur ; `retirer` nomme ceux qui ne valent plus à partir de cette semaine. Droit « team.manage » (ceux qui font le planning), audit `planning.objectives`.
 */
export async function savePlanningObjectives(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  input: z.input<typeof objectivesSchema>,
  dbx: DB = defaultDb,
  retirer: readonly CaseObjectif[] = [],
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(anyDate));
  const data = objectivesSchema.parse(input);
  // Un objectif fixé et retiré dans le même envoi est fixé.
  const retires = new Set<string>(retirer.filter((k) => !data[k]).map((k) => CHAMP_OBJECTIF[k]));
  const p = schema.payrollParameters;
  return dbx.transaction(async (tx) => {
    // Deux objectifs changés en même temps : l'un après l'autre, chacun relit la version de l'autre (C07-091).
    await unSeulGeste(tx, `objectifs:${establishmentId}`);
    const [before] = await tx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, establishmentId),
          eq(p.effectiveFrom, from),
        ),
      );
    const fixes = {
      laborAlertPct: data.maxCostPct ?? before?.laborAlertPct ?? null,
      minProductivityHt: data.minProductivityHt ?? before?.minProductivityHt ?? null,
      maxWeeklyHours: data.maxWeeklyHours ?? before?.maxWeeklyHours ?? null,
      maxWeeklyCost: data.maxWeeklyCost ?? before?.maxWeeklyCost ?? null,
      maxMonthlyHours: data.maxMonthlyHours ?? before?.maxMonthlyHours ?? null,
      maxMonthlyCost: data.maxMonthlyCost ?? before?.maxMonthlyCost ?? null,
      objectivePeriod: data.objectivePeriod ?? before?.objectivePeriod ?? null,
      targetWeeklySalesHt: data.targetWeeklySalesHt ?? before?.targetWeeklySalesHt ?? null,
      targetMonthlySalesHt: data.targetMonthlySalesHt ?? before?.targetMonthlySalesHt ?? null,
    };
    for (const k of Object.values(CHAMP_OBJECTIF)) if (retires.has(k)) fixes[k] = null;
    const values = {
      ...fixes,
      clearedObjectives: Object.values(CHAMP_OBJECTIF).filter(
        (k) => fixes[k] === null && (retires.has(k) || before?.clearedObjectives.includes(k)),
      ),
    };
    // Ventes prévues de la semaine (v0.375) : réparties sur les jours non saisis ; les heures budgétées de la semaine sont gardées.
    if (data.weekSalesHt) {
      const w = schema.planningWeeks;
      await tx
        .insert(w)
        .values({
          organizationId: ctx.organizationId,
          establishmentId,
          weekStart: from,
          salesForecastHt: data.weekSalesHt,
        })
        .onConflictDoUpdate({ target: [w.establishmentId, w.weekStart], set: { salesForecastHt: data.weekSalesHt } });
    }
    const changed = OBJECTIFS_SAISIS.some((k) => data[k]) || retires.size > 0;
    if (!changed) {
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "planning.objectives",
        entityType: "establishment",
        entityId: establishmentId,
        after: { weekStart: from, weekSalesHt: data.weekSalesHt },
      });
      return before ?? null;
    }
    const [after] = before
      ? await tx
          .update(p)
          .set({ ...values, createdBy: ctx.userId })
          .where(eq(p.id, before.id))
          .returning()
      : await tx
          .insert(p)
          .values({
            ...values,
            organizationId: ctx.organizationId,
            establishmentId,
            effectiveFrom: from,
            createdBy: ctx.userId,
            sourceNote: "Objectifs fixés depuis le planning",
          })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.objectives",
      entityType: "payroll_parameters",
      entityId: after!.id,
      before: before ?? null,
      after,
    });
    return after!;
  });
}

/**
 * RH › Objectifs (v0.375) : objectifs du planning en vigueur à une date et leur historique (une ligne par changement).
 * Chaque objectif reste valable les semaines suivantes tant qu'il n'est pas changé.
 */
export async function planningObjectives(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.payrollParameters;
  const rows = await dbx
    .select()
    .from(p)
    .where(and(eq(p.organizationId, ctx.organizationId), eq(p.establishmentId, establishmentId)))
    .orderBy(desc(p.effectiveFrom));
  const enVigueur = rows.filter((r) => r.effectiveFrom <= today);
  const pick = (k: ChampObjectif) => objectifEnVigueur(enVigueur, k);
  const current = {
    maxCostPct: pick("laborAlertPct"),
    minProductivityHt: pick("minProductivityHt"),
    maxWeeklyHours: pick("maxWeeklyHours"),
    maxWeeklyCost: pick("maxWeeklyCost"),
    maxMonthlyHours: pick("maxMonthlyHours"),
    maxMonthlyCost: pick("maxMonthlyCost"),
    objectivePeriod: (enVigueur.find((r) => r.objectivePeriod !== null)?.objectivePeriod === "mois"
      ? "mois"
      : "semaine") as "semaine" | "mois",
    targetWeeklySalesHt: pick("targetWeeklySalesHt"),
    targetMonthlySalesHt: pick("targetMonthlySalesHt"),
  };
  const history = rows
    .filter(
      (r) =>
        r.laborAlertPct !== null ||
        r.minProductivityHt !== null ||
        r.maxWeeklyHours !== null ||
        r.maxWeeklyCost !== null ||
        r.maxMonthlyHours !== null ||
        r.maxMonthlyCost !== null ||
        r.objectivePeriod !== null ||
        r.targetWeeklySalesHt !== null ||
        r.targetMonthlySalesHt !== null ||
        r.clearedObjectives.length > 0,
    )
    .map((r) => ({
      effectiveFrom: r.effectiveFrom,
      maxCostPct: r.laborAlertPct,
      minProductivityHt: r.minProductivityHt,
      maxWeeklyHours: r.maxWeeklyHours,
      maxWeeklyCost: r.maxWeeklyCost,
      maxMonthlyHours: r.maxMonthlyHours,
      maxMonthlyCost: r.maxMonthlyCost,
      objectivePeriod: r.objectivePeriod,
      targetWeeklySalesHt: r.targetWeeklySalesHt,
      targetMonthlySalesHt: r.targetMonthlySalesHt,
      /** Objectifs retirés à cette date (cases du formulaire). */
      retires: CASES_OBJECTIFS.filter((k) => r.clearedObjectives.includes(CHAMP_OBJECTIF[k])),
    }));
  // Coût horaire moyen chargé de l'équipe aujourd'hui (contrats en cours de l'établissement, dernier avenant), pour remplir
  // heures max et productivité à partir du CA visé et du %. Taux de salaire : seulement pour « team.sensitive » ou « finance.view ».
  let rate: AverageRate | null = null;
  if (hasPermission(ctx, "team.sensitive") || hasPermission(ctx, "finance.view")) {
    const c = schema.employeeContracts,
      e = schema.employees;
    const list = await dbx
      .select({
        employeeId: c.employeeId,
        startDate: c.startDate,
        endDate: c.endDate,
        hourlyRateGross: c.hourlyRateGross,
        monthlyGross: c.monthlyGross,
        weeklyHours: c.weeklyHours,
        kind: c.kind,
      })
      .from(c)
      .innerJoin(e, eq(e.id, c.employeeId))
      .where(
        and(
          eq(c.organizationId, ctx.organizationId),
          eq(e.organizationId, ctx.organizationId),
          eq(e.establishmentId, establishmentId),
          lte(c.startDate, today),
        ),
      );
    const latest = new Map<string, (typeof list)[number]>();
    for (const k of list.filter((x) => isActiveOn(x, today))) {
      const b = latest.get(k.employeeId);
      if (!b || b.startDate < k.startDate) latest.set(k.employeeId, k);
    }
    const contracts = [...latest.values()].flatMap((k) => {
      const r = hourlyRateWithMethod(k);
      return r ? [{ rate: r.rate.toFixed(), weeklyHours: k.kind !== "extra" ? k.weeklyHours : null }] : [];
    });
    rate = averageHourlyRate(contracts, enVigueur.find((r) => r.employerChargePct !== null)?.employerChargePct ?? null);
  }
  return { current, history, rate };
}

/**
 * Totaux du mois civil (v0.375, objectifs « mois ») : somme des jours du mois des semaines qui le couvrent, avec le
 * même moteur (majorations calculées semaine par semaine). Mois retenu = celui du jeudi de la semaine affichée.
 * Budget : ventes budgétées ; Réel : ventes de la caisse et heures validées ou pointées, jusqu'à aujourd'hui.
 */
export async function planningMonthTotals(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: {
    mode: "budget" | "reel";
    today: string;
    clockedFor?: (monday: string) => Promise<ReadonlyMap<string, { minutes: number | null }> | null>;
  },
  dbx: DB = defaultDb,
) {
  const month = addDays(mondayOf(isoDate.parse(anyDate)), 3).slice(0, 7);
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const mondays: string[] = [];
  for (let mon = mondayOf(first); mon <= last; mon = addDays(mon, 7)) mondays.push(mon);
  // Semaines indépendantes : trois à la fois au lieu d'une (lot 10), sans prendre toutes les connexions à la base.
  const weeks = await mapLimit(dbx, mondays, 3, async (mon) =>
    opts.mode === "budget"
      ? fullCostStrip(ctx, establishmentId, mon, dbx)
      : fullRealStrip(
          ctx,
          establishmentId,
          mon,
          { today: opts.today, clocked: opts.clockedFor ? await opts.clockedFor(mon) : null },
          dbx,
        ),
  );
  const p = await fullCostStrip(ctx, establishmentId, anyDate, dbx); // objectifs en vigueur la semaine affichée
  const cells = weeks
    .flatMap((w): (StripCell & { date: string })[] => w.days)
    .filter((d) => d.date >= first && d.date <= last)
    // Réel : ni les jours à venir, ni les jours de fermeture sans vente ni heure (C02-092).
    .filter((d) => opts.mode === "budget" || (d.date <= opts.today && (d.budget || d.plannedMinutes > 0)));
  const minutes = cells.reduce((n, c) => n + c.plannedMinutes, 0);
  const extra = cells.reduce((n, c) => n + c.extraMinutes, 0);
  const budgets = cells.map((c) => c.budget);
  const budget =
    cells.length && budgets.every(Boolean) ? Money.sum(budgets.map((b) => Money.of(b!.value))).toFixed() : null;
  const worked = cells.filter((c) => c.plannedMinutes > 0);
  const costOk = worked.length > 0 && worked.every((c) => c.cost !== null);
  const cost = costOk ? Money.sum(worked.map((c) => Money.of(c.cost!))).toFixed() : null;
  const extraCost = cells.some((c) => c.extraCost)
    ? Money.sum(cells.filter((c) => c.extraCost).map((c) => Money.of(c.extraCost!))).toFixed()
    : null;
  const productivity =
    budget && minutes > 0 ? new D(budget).div(minutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null;
  const costPct =
    cost && budget && new D(budget).gt(0)
      ? new D(cost).times(100).div(budget).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
      : null;
  const fromProd =
    budget && p.minProductivity
      ? new D(budget).div(p.minProductivity).times(60).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber()
      : null;
  const cap = p.maxMonthlyHours
    ? new D(p.maxMonthlyHours).times(60).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber()
    : null;
  const maxMinutes = fromProd !== null && cap !== null ? Math.min(fromProd, cap) : (fromProd ?? cap);
  const cell: StripCell = {
    budget: budget ? { value: budget, source: opts.mode === "reel" ? "reel" : "jour" } : null,
    plannedMinutes: minutes,
    maxMinutes,
    extraMinutes: extra,
    productivity,
    cost,
    loaded: costOk && worked.every((c) => c.loaded),
    extraCost,
    costPct,
    missingRateMinutes: cells.reduce((n, c) => n + c.missingRateMinutes, 0),
    overHours: maxMinutes !== null && minutes > maxMinutes,
    underProductivity: !!(productivity && p.minProductivity && new D(productivity).lt(p.minProductivity)),
    overCostPct: !!(costPct && p.maxCostPct && new D(costPct).gt(p.maxCostPct)),
    overCost: !!(cost && p.maxMonthlyCost && new D(cost).gt(p.maxMonthlyCost)),
  };
  return { month, cell: seesLaborCost(ctx) ? cell : withoutCost(cell) };
}
