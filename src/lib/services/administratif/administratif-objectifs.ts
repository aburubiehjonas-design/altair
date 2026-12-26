/**
 * Administratif › Objectif et analyses (v0.805). Un seul chiffre est tapé, l'objectif du mois (la même ligne que Finance › Budget) ;
 * tout le reste vient des ventes de caisse importées, du planning, des contrats et du calendrier. Rien n'est saisi deux fois.
 * Droits : « sales.view ». Masse salariale en % : « finance.view » en plus ; montants de salaires : « team.sensitive » en plus.
 */
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, addDays, comparisonPeriod, weakestStatus, type DataStatus } from "@/lib/finance";
import { objectifEnVigueur } from "@/lib/finance/planning-objectives";
import { departmentOf, notableDatesOn, publicHolidayOn, schoolHolidayOn, schoolZoneOf } from "@/lib/forecast/calendar";
import {
  HISTORY_DAYS,
  MONTH_KEY,
  amountInput,
  averageCover,
  coversFor,
  daysBetween,
  growth,
  historyEnd,
  hoursFor,
  isoWeekday,
  monthInsights,
  monthPeriod,
  shiftMonth,
  slotGrid,
  spreadGoal,
  totalsOf,
  weekInsights,
  weekdayProfile,
  weeksOfMonth,
  type CalendarNote,
  type DayGoal,
  type DaySales,
  shareOf,
} from "@/lib/administratif/objectives";
import { mondayOf } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { ensureSchoolCalendar } from "@/lib/services/steering/public-data";
import { getOperatingResult, lastSalesImport } from "@/lib/services/steering/reporting";
import { getOrganization } from "@/lib/services/account/structure";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { planningObjectives, saveDayBudgets } from "@/lib/services/team/planning-strip";
import { saveSalesGoal } from "@/lib/services/finance/budget";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { DomainError } from "@/lib/errors";

export class ObjectiveError extends DomainError {}
const S = schema.salesEntries;

export type GoalSource = "tape" | "budget" | "rh";
export interface Goal {
  ttc: string;
  ht: string;
  /** Couverts tapés pour le mois, sinon calculés avec le couvert moyen des 8 semaines d'avant. */
  covers: number | null;
  coversTyped: boolean;
  average: string | null;
  source: GoalSource;
}
interface MonthData {
  month: string;
  goal: Goal | null;
  /** Un objectif HT existe, mais aucune vente ne donne la part de TVA pour l'afficher en TTC. */
  goalWithoutVat: boolean;
  /** Le poids des jours vient des ventes ; sinon les jours comptent tous pareil. */
  profileKnown: boolean;
  /** Part HT d'un euro TTC. */
  htRatio: D | null;
  /** Couvert moyen des 8 semaines avant le mois. */
  recentAverage: string | null;
  days: DayGoal[];
}

const total = (rows: readonly DaySales[], k: "ttc" | "ht") => rows.reduce((a, r) => a.plus(r[k]), new D(0));
const averageOf = (rows: readonly DaySales[]) =>
  rows.length && rows.every((r) => r.covers !== null)
    ? averageCover(
        total(rows, "ttc").toFixed(2),
        rows.reduce((a, r) => a + r.covers!, 0),
      )
    : null;

async function dailySales(ctx: AccessContext, estId: string, from: string, to: string, dbx: DB): Promise<DaySales[]> {
  const rows = await dbx
    .select({
      date: S.businessDate,
      ttc: sql<string>`sum(${S.amountTtc})::text`,
      ht: sql<string>`sum(${S.amountHt})::text`,
      covers: sql<string | null>`CASE WHEN bool_and(${S.covers} IS NOT NULL) THEN sum(${S.covers})::text END`,
      statuses: sql<DataStatus[]>`array_agg(distinct ${S.dataStatus}::text)`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, estId),
        gte(S.businessDate, from),
        lte(S.businessDate, to),
      ),
    )
    .groupBy(S.businessDate);
  return rows.map((r) => ({
    date: r.date,
    ttc: r.ttc,
    ht: r.ht,
    covers: r.covers === null ? null : Number(r.covers),
    status: weakestStatus(r.statuses),
  }));
}

/** Dernier jour de vente importé avant aujourd'hui : la journée en cours n'est jamais comparée à son objectif. */
async function lastSoldDay(ctx: AccessContext, estId: string, today: string, dbx: DB): Promise<string | null> {
  const [r] = await dbx
    .select({ d: max(S.businessDate) })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, estId), lt(S.businessDate, today)));
  return r?.d ?? null;
}

type Est = Awaited<ReturnType<typeof requireEstablishment>>;
async function calendarNotes(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  const E = schema.forecastEvents;
  const [, events, closures] = await allFor(dbx, [
    () => ensureSchoolCalendar(dbx),
    () =>
      dbx
        .select()
        .from(E)
        .where(
          and(
            eq(E.organizationId, ctx.organizationId),
            lte(E.fromDay, to),
            gte(E.toDay, from),
            or(isNull(E.establishmentId), eq(E.establishmentId, est.id)),
          ),
        )
        .orderBy(asc(E.fromDay)),
    // C19-134 : fermetures des Réservations et de HACCP ; un congé noté dans HACCP gardait son objectif.
    () => enteredClosuresUnchecked(ctx, [est.id], { from, to }, dbx),
  ]);
  const closed = new Set(closures.map((c) => c.date));
  const department = departmentOf(est.postalCode);
  return new Map<string, CalendarNote>(
    daysBetween(from, to).map((date) => {
      const own = events.filter((e) => e.fromDay <= date && e.toDay >= date);
      const holiday = publicHolidayOn(date, department);
      return [
        date,
        {
          date,
          closed: closed.has(date),
          labels: [
            ...(closed.has(date) ? ["Fermé"] : []),
            ...(holiday ? [holiday] : []),
            ...notableDatesOn(date).filter((l) => !l.startsWith("Passage à l'heure")),
            ...own.map((e) => e.label),
          ],
          impacts: own.flatMap((e) => (e.impactPct === null ? [] : [e.impactPct])),
        },
      ];
    }),
  );
}

/** Objectifs et ventes, jour par jour, des mois demandés (consécutifs, du plus ancien au plus récent). */
async function loadMonths(ctx: AccessContext, est: Est, months: string[], today: string, dbx: DB) {
  const from = `${months[0]!}-01`,
    to = monthPeriod(months[months.length - 1]!).to;
  const B = schema.monthlyBudgets,
    P = schema.payrollParameters;
  const [sales, through, notes, budgets, targets] = await allFor(dbx, [
    () => dailySales(ctx, est.id, addDays(historyEnd(from, today), -HISTORY_DAYS), to, dbx),
    () => lastSoldDay(ctx, est.id, today, dbx),
    () => calendarNotes(ctx, est, from, to, dbx),
    () =>
      dbx
        .select({ month: B.month, revenueHt: B.revenueHt, revenueTtc: B.revenueTtc, covers: B.covers })
        .from(B)
        .where(
          and(
            eq(B.organizationId, ctx.organizationId),
            eq(B.establishmentId, est.id),
            inArray(
              B.month,
              months.map((m) => `${m}-01`),
            ),
          ),
        ),
    () =>
      dbx
        .select({
          from: P.effectiveFrom,
          targetMonthlySalesHt: P.targetMonthlySalesHt,
          clearedObjectives: P.clearedObjectives,
        })
        .from(P)
        .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id)))
        .orderBy(desc(P.effectiveFrom)),
  ]);
  const byDay = new Map(sales.map((s) => [s.date, s]));
  const data = months.map((month): MonthData => {
    const p = monthPeriod(month);
    const end = historyEnd(p.from, today);
    const history = sales.filter((s) => s.date >= addDays(end, -HISTORY_DAYS) && s.date < end);
    const own = sales.filter((s) => s.date >= p.from && s.date <= p.to && s.date < today);
    const b = budgets.find((x) => x.month === p.from);
    const measured = [history, own].find((r) => total(r, "ttc").gt(0));
    const typed = b?.revenueTtc && b.revenueHt && new D(b.revenueTtc).gt(0) ? b : null;
    const htRatio = typed
      ? new D(typed.revenueHt!).div(typed.revenueTtc!)
      : measured
        ? total(measured, "ht").div(total(measured, "ttc"))
        : null;
    // Sans objectif saisi pour ce mois, le CA visé dans RH › Objectifs du planning sert (la version en vigueur à la fin du mois).
    const target = objectifEnVigueur(
      targets.filter((x) => x.from <= p.to),
      "targetMonthlySalesHt",
    );
    const ht = b?.revenueHt && new D(b.revenueHt).gt(0) ? b.revenueHt : target;
    const recentAverage = averageOf(history);
    let goal: Goal | null = null;
    if (ht && htRatio?.gt(0)) {
      const ttc = typed ? new D(typed.revenueTtc!).toFixed(2) : new D(ht).div(htRatio).toFixed(2);
      const average = b?.covers ? averageCover(ttc, b.covers) : recentAverage;
      goal = {
        ttc,
        ht: new D(ht).toFixed(2),
        covers: b?.covers ?? coversFor(ttc, average),
        coversTyped: !!b?.covers,
        average,
        source: typed ? "tape" : ht === target && !b?.revenueHt ? "rh" : "budget",
      };
    }
    const profile = weekdayProfile(history);
    const spread = spreadGoal(month, goal?.ttc ?? null, profile, notes);
    return {
      month,
      goal,
      goalWithoutVat: !!ht && !goal,
      profileKnown: profile.known,
      htRatio,
      recentAverage,
      days: [...spread].map(([date, x]) => {
        const s = through !== null && date <= through ? byDay.get(date) : undefined;
        return { date, ...x, sales: s?.ttc ?? null, salesHt: s?.ht ?? null, covers: s?.covers ?? null };
      }),
    };
  });
  return { data, through, sales };
}

/** D'où viennent les ventes affichées : statut le plus faible, dernier jour et dernier import. */
async function provenance(ctx: AccessContext, est: Est, rows: readonly DaySales[], through: string | null, dbx: DB) {
  const [org, lastImport] = await allFor(dbx, [
    () => getOrganization(ctx, dbx),
    () => lastSalesImport(ctx, [est.id], dbx),
  ]);
  return {
    status: rows.length ? weakestStatus(rows.map((r) => r.status)) : ("missing" as DataStatus),
    through,
    lastImport,
    isDemo: org?.isDemo ?? false,
  };
}

const seesPayroll = (ctx: AccessContext) => hasPermission(ctx, "finance.view");
const seesWages = (ctx: AccessContext) => seesPayroll(ctx) && hasPermission(ctx, "team.sensitive");

/** Masse salariale à ne pas dépasser (RH › Objectifs, sinon Finance › Budget) et coût horaire moyen chargé. */
async function payrollLimits(ctx: AccessContext, est: Est, on: string, dbx: DB) {
  if (!seesPayroll(ctx)) return null;
  const [limit, plan] = await allFor(dbx, [
    () => laborAlertThresholds(ctx, [est.id], on, dbx),
    () => (hasPermission(ctx, "team.view") ? planningObjectives(ctx, est.id, on, dbx) : null),
  ]);
  return { maxPct: limit.get(est.id)?.pct ?? null, hourly: plan?.rate?.loaded ?? null };
}

/** Part de chaque heure de caisse sur les 8 semaines avant le mois. */
async function hourlySales(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  const rows = await dbx
    .select({
      weekday: sql<number>`extract(isodow from ${S.businessDate})::int`,
      hour: sql<number>`extract(hour from ${S.soldTime})::int`,
      ttc: sql<string>`sum(${S.amountTtc})::text`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, est.id),
        gte(S.businessDate, from),
        lte(S.businessDate, to),
        sql`${S.soldTime} IS NOT NULL`,
      ),
    )
    .groupBy(sql`1`, sql`2`);
  return rows;
}

const checkMonth = (month: string) => {
  if (!MONTH_KEY.test(month)) throw new ObjectiveError("Mois invalide.");
};
const upTo = (days: readonly DayGoal[], through: string | null) =>
  through === null ? [] : days.filter((d) => d.date <= through);

/** Notes de calendrier d'une semaine : dates importantes, événements, vacances scolaires. */
function weekNotes(days: readonly DayGoal[], est: Est) {
  const zone = schoolZoneOf(est.postalCode);
  const school = new Set(days.flatMap((d) => (zone ? (schoolHolidayOn(d.date, zone) ?? []) : [])));
  const seen = new Set<string>();
  const dated = days.flatMap((d) =>
    d.labels.flatMap((label) => {
      if (seen.has(label)) return [];
      seen.add(label);
      return [{ date: d.date as string | null, label }];
    }),
  );
  return [...dated, ...[...school].map((label) => ({ date: null, label }))];
}

/** Objectif du mois seul (accueil Administratif) : même calcul que `objectiveMonth`, sans heures ni masse salariale. */
export async function monthGoal(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  checkMonth(month);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return (await loadMonths(ctx, est, [month], today, dbx)).data[0]!.goal;
}

/** Onglet Objectif : le mois, la semaine type, les créneaux, les semaines et les heures de planning. */
export async function objectiveMonth(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  checkMonth(month);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const p = monthPeriod(month);
  const before = shiftMonth(month, -1);
  const end = historyEnd(p.from, today);
  const [{ data, through, sales }, limits, hourly] = await allFor(dbx, [
    () => loadMonths(ctx, est, [before, month], today, dbx),
    () => payrollLimits(ctx, est, today > p.to ? p.to : today, dbx),
    () => hourlySales(ctx, est, addDays(end, -HISTORY_DAYS), addDays(end, -1), dbx),
  ]);
  const m = data[1]!;
  const weeks = weeksOfMonth(month);
  // Semaine montrée : celle d'aujourd'hui si elle est entière dans le mois, sinon la semaine entière la plus proche.
  const full = weeks.filter((w) => daysBetween(w.from, w.to).length === 7);
  const shown = [...full].reverse().find((w) => w.from <= today) ?? full[0]!;
  const week = m.days.filter((d) => d.date >= shown.from && d.date <= shown.to);
  const done = totalsOf(upTo(m.days, through));
  let cumulated = new D(0);
  const rest = m.goal && done.sales !== null ? new D(m.goal.ttc).minus(done.sales) : null;
  const daysLeft = m.days.filter((d) => (through === null || d.date > through) && !d.closed).length;
  const hours = (goal: string | null) =>
    goal !== null && m.htRatio && limits?.maxPct ? hoursFor(goal, m.htRatio, limits.maxPct, limits.hourly) : null;
  return {
    establishment: est.name,
    month,
    goal: m.goal,
    goalWithoutVat: m.goalWithoutVat,
    profileKnown: m.profileKnown,
    canConvert: m.htRatio !== null,
    recentAverage: m.recentAverage,
    openDays: m.days.filter((d) => !d.closed).length,
    previousAverage: averageCover(
      totalsOf(upTo(data[0]!.days, through)).sales,
      totalsOf(upTo(data[0]!.days, through)).covers,
    ),
    week,
    slots: slotGrid(week, hourly),
    weeks: weeks.map((w) => {
      const days = m.days.filter((d) => d.date >= w.from && d.date <= w.to);
      const goal = totalsOf(days).goal;
      if (goal !== null) cumulated = cumulated.plus(goal);
      return {
        ...w,
        goal,
        cumulated: goal === null ? null : cumulated.toFixed(2),
        done: totalsOf(upTo(days, through)),
        state: through === null || w.from > through ? "a_venir" : w.to > through ? "en_cours" : "finie",
        notes: weekNotes(days, est),
      };
    }),
    done,
    rest: rest === null ? null : rest.toFixed(2),
    restPerDay: rest !== null && daysLeft && rest.gt(0) ? rest.div(daysLeft).toFixed(2) : null,
    daysLeft,
    maxPct: limits?.maxPct ?? null,
    wages: seesWages(ctx),
    hourly: seesWages(ctx) ? (limits?.hourly ?? null) : null,
    monthHours: hours(m.goal?.ttc ?? null),
    weekHours: week.map((d) => ({
      date: d.date,
      closed: d.closed,
      ...(hours(d.goal) ?? { salesHt: null, budget: null, hours: null }),
    })),
    source: await provenance(ctx, est, sales, through, dbx),
  };
}
export type ObjectiveMonth = Awaited<ReturnType<typeof objectiveMonth>>;

async function payrollActual(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  if (!seesPayroll(ctx)) return null;
  const r = await getOperatingResult(ctx, [est.id], { from, to }, dbx);
  const detail = r.payrollMethod.detail.find((x) => x.establishmentId === est.id);
  const minutes = detail && !detail.confidential ? Object.values(detail.hours).reduce((a, n) => a + n, 0) : 0;
  return {
    pct: r.laborCostRatio.value,
    status: r.laborCostRatio.status,
    amount: seesWages(ctx) ? r.payrollChargesHt.value : null,
    minutes: minutes || null,
    salesPerHour:
      minutes && r.revenueHt.value !== null ? new D(r.revenueHt.value).times(60).div(minutes).toFixed(2) : null,
  };
}

/** Onglet Semaine : la semaine du lundi au dimanche face à son objectif, et le mois à cette date. */
export async function weekReview(
  ctx: AccessContext,
  establishmentId: string,
  anyDay: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(anyDay),
    to = addDays(from, 6);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const [{ data, through, sales }, limits] = await allFor(dbx, [
    () => loadMonths(ctx, est, months, today, dbx),
    () => payrollLimits(ctx, est, to, dbx),
  ]);
  const week = data.flatMap((m) => m.days).filter((d) => d.date >= from && d.date <= to);
  const until = through !== null && through < to ? through : to;
  const known = through === null ? [] : week.filter((d) => d.date <= until);
  const totals = totalsOf(known);
  // Semaine à cheval sur deux mois : le mois montré est celui du dernier jour connu, pas un mois qui n'a pas commencé.
  const anchor = known.length ? until : today >= from && today <= to ? today : to;
  const m = data.find((x) => x.month === anchor.slice(0, 7))!;
  const aims = data.flatMap((x) => {
    const days = known.filter((d) => d.date.startsWith(x.month));
    return days.length ? [{ month: x.month, goal: totalsOf(days).goal, average: x.goal?.average ?? null }] : [];
  });
  const monthDone = totalsOf(upTo(m.days, through === null ? null : until));
  // Chaque jour se compare au couvert moyen visé de son propre mois.
  const planned = aims.map((x) => coversFor(x.goal, x.average));
  const goalCovers =
    planned.length && planned.every((n) => n !== null) ? planned.reduce<number>((a, n) => a + n!, 0) : null;
  const goalAverage = aims.length > 1 ? averageCover(totals.goal, goalCovers) : (m.goal?.average ?? null);
  const payroll = known.length ? await payrollActual(ctx, est, from, until, dbx) : null;
  const left = m.days.filter((d) => d.date > until && !d.closed).length;
  const rest = m.goal && monthDone.sales !== null ? new D(m.goal.ttc).minus(monthDone.sales) : null;
  return {
    establishment: est.name,
    from,
    to,
    /** Dernier jour compris dans les chiffres ; null : aucune vente importée. */
    until: known.length ? until : null,
    partial: known.length < 7,
    days: week.map((d) => ({ ...d, known: known.includes(d) })),
    totals,
    average: averageCover(totals.sales, totals.covers),
    goalAverage,
    goalCovers,
    /** Premier mois de la semaine qui n'a pas d'objectif, cité à l'écran. */
    withoutGoal: aims.find((x) => x.goal === null)?.month ?? null,
    payroll,
    maxPct: limits?.maxPct ?? null,
    insights: known.length ? weekInsights(known, monthDone, m.month, until) : [],
    month: m.month,
    monthGoal: m.goal?.ttc ?? null,
    monthWeeks: weeksOfMonth(m.month).map((w) => {
      const days = m.days.filter((d) => d.date >= w.from && d.date <= w.to);
      return {
        ...w,
        goal: totalsOf(days).goal,
        done: totalsOf(days.filter((d) => through !== null && d.date <= until)),
        state: through === null || w.from > until ? "a_venir" : w.to > until ? "en_cours" : "finie",
        shown: w.from <= to && w.to >= from,
      };
    }),
    rest: rest === null ? null : rest.toFixed(2),
    restPerDay: rest !== null && left && rest.gt(0) ? rest.div(left).toFixed(2) : null,
    daysLeft: left,
    /** Le reste à faire se compte à partir du lendemain des dernières ventes reçues (C19-136). */
    restFrom: addDays(until, 1),
    /** Semaine ancienne : des ventes plus récentes sont connues, ou le mois est fini. Le reste se lit au passé (C05-075). */
    restPast: (through !== null && through > until) || today > monthPeriod(m.month).to,
    source: await provenance(ctx, est, sales, through, dbx),
  };
}
export type WeekReview = Awaited<ReturnType<typeof weekReview>>;

/** Écart toléré, en jours de vente, entre deux mois que l'on compare. */
const SAME_DAYS = 4;
/** Ventes TTC un an avant (mois entier, sinon mêmes jours de semaine comme Finance, C19-135) : ventes importées, sinon l'historique mensuel importé ; null si incomplet. */
async function yearBefore(ctx: AccessContext, est: Est, month: string, until: string, soldDays: number, dbx: DB) {
  const back = shiftMonth(month, -12);
  const period = { from: `${month}-01`, to: until };
  const last = comparisonPeriod(period, yearCompareMode(period))!;
  const rows = await dailySales(ctx, est.id, last.from, last.to, dbx);
  // Un mois à moitié importé ferait croire à une forte hausse : il faut presque autant de jours de vente.
  if (rows.length && rows.length + SAME_DAYS >= soldDays) return total(rows, "ttc").toFixed(2);
  if (until < monthPeriod(month).to) return null;
  const H = schema.salesMonthHistory;
  const [h] = await dbx
    .select({ ttc: H.amountTtc })
    .from(H)
    .where(
      and(
        eq(H.organizationId, ctx.organizationId),
        eq(H.establishmentId, est.id),
        eq(H.kind, "total"),
        eq(H.month, `${back}-01`),
      ),
    );
  return h?.ttc ? new D(h.ttc).toFixed(2) : null;
}

const TOP_CATEGORIES = 6;
async function categories(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  const rows = await dbx
    .select({ label: S.category, ttc: sql<string>`sum(${S.amountTtc})::text` })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, est.id),
        gte(S.businessDate, from),
        lte(S.businessDate, to),
      ),
    )
    .groupBy(S.category);
  const sorted = rows
    .map((r) => ({ label: r.label?.trim() || "Sans catégorie", ttc: new D(r.ttc) }))
    .filter((r) => r.ttc.gt(0))
    .sort((a, b) => b.ttc.cmp(a.ttc));
  const sum = sorted.reduce((a, r) => a.plus(r.ttc), new D(0));
  const others = sorted.slice(TOP_CATEGORIES);
  return [
    ...sorted.slice(0, TOP_CATEGORIES),
    ...(others.length ? [{ label: "Autres", ttc: others.reduce((a, r) => a.plus(r.ttc), new D(0)) }] : []),
  ].map((r) => ({ label: r.label, ttc: r.ttc.toFixed(2), share: shareOf(r.ttc.toFixed(2), sum.toFixed(2))! }));
}

/** Avis cinq étoiles, plannings signés et note moyenne du QCM du mois ; null : rien à compter ou droit manquant. */
async function teamFacts(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  const V = schema.reviews,
    R = schema.planningSignatureRequests,
    G = schema.planningSignatures,
    Q = schema.salesQuizzes,
    A = schema.salesQuizAnswers;
  const [reviews, plannings, quiz] = await allFor(dbx, [
    () =>
      hasPermission(ctx, "reviews.view")
        ? dbx
            .select({
              all: sql<number>`count(*)::int`,
              five: sql<number>`count(*) FILTER (WHERE ${V.rating} = 5)::int`,
            })
            .from(V)
            .where(
              and(
                eq(V.organizationId, ctx.organizationId),
                eq(V.establishmentId, est.id),
                gte(V.reviewedOn, from),
                lte(V.reviewedOn, to),
              ),
            )
        : [],
    () =>
      hasPermission(ctx, "team.view")
        ? dbx
            .select({ sent: sql<number>`count(*)::int`, signed: sql<number>`count(${G.id})::int` })
            .from(R)
            .leftJoin(G, and(eq(G.employeeId, R.employeeId), eq(G.period, R.period), eq(G.weekStart, R.periodStart)))
            .where(
              and(
                eq(R.organizationId, ctx.organizationId),
                eq(R.establishmentId, est.id),
                gte(R.periodStart, from),
                lte(R.periodStart, to),
              ),
            )
        : [],
    () =>
      hasPermission(ctx, "team.manage")
        ? dbx
            .select({ mark: sql<string | null>`round(avg(${A.correct}::numeric * 20 / ${A.total}), 1)::text` })
            .from(A)
            .innerJoin(Q, eq(Q.id, A.quizId))
            .where(
              and(
                eq(A.organizationId, ctx.organizationId),
                eq(Q.establishmentId, est.id),
                gte(Q.day, from),
                lte(Q.day, to),
              ),
            )
        : [],
  ]);
  return {
    reviews: reviews[0]?.all ? reviews[0] : null,
    plannings: plannings[0]?.sent ? plannings[0] : null,
    quiz: quiz[0]?.mark ?? null,
  };
}

/** Onglet Bilan : un mois face à son objectif, pourquoi, et le lien entre le mois d'avant et le mois d'après. */
export async function monthReview(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  checkMonth(month);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const p = monthPeriod(month);
  const months = [-2, -1, 0, 1].map((n) => shiftMonth(month, n));
  const { data, through, sales } = await loadMonths(ctx, est, months, today, dbx);
  const m = data[2]!;
  const until = through === null || through < p.from ? null : through < p.to ? through : p.to;
  const known = upTo(m.days, until);
  const totals = totalsOf(known);
  const sold = known.filter((d) => d.sales !== null).length;
  const [before, payroll, limits, cats, team, source] = await allFor(dbx, [
    () => (until && sold ? yearBefore(ctx, est, month, until, sold, dbx) : null),
    () => (until && sold ? payrollActual(ctx, est, p.from, until, dbx) : null),
    () => payrollLimits(ctx, est, p.to < today ? p.to : today, dbx),
    () => (until && sold ? categories(ctx, est, p.from, until, dbx) : []),
    () => teamFacts(ctx, est, p.from, p.to, dbx),
    () => provenance(ctx, est, sales, through, dbx),
  ]);
  const average = averageCover(totals.sales, totals.covers);
  const goalAverage = m.goal?.average ?? null;
  const goalCovers = coversFor(totals.goal, goalAverage);
  const weeks = weeksOfMonth(month).map((w) => ({
    ...w,
    totals: totalsOf(known.filter((d) => d.date >= w.from && d.date <= w.to)),
  }));
  const history = data.map((x) => {
    const t = totalsOf(upTo(x.days, through));
    return {
      month: x.month,
      goal: x.goal?.ttc ?? null,
      sales: t.sales,
      /** Mois pas fini : le jour où s'arrêtent les ventes. */
      until: t.sales !== null && through! < monthPeriod(x.month).to ? through : null,
    };
  });
  // Premier mois d'import commencé en cours de route : le comparer au mois entier annoncerait une fausse hausse.
  const firstSale = sales.reduce<string | null>((a, x) => (a === null || x.date < a ? x.date : a), null);
  const previousSold = data[1]!.days.filter((d) => d.sales !== null).length;
  const previousFrom =
    firstSale && firstSale.startsWith(months[1]!) && previousSold + SAME_DAYS < sold ? firstSale : null;
  return {
    establishment: est.name,
    month,
    until: sold ? until : null,
    partial: until !== p.to,
    goal: m.goal,
    totals,
    pctGap: totals.pct === null ? null : new D(totals.pct).minus(100).toFixed(1),
    average,
    goalAverage,
    goalCovers,
    yearBefore: before,
    yearGrowth: growth(totals.sales, before),
    payroll,
    maxPct: limits?.maxPct ?? null,
    weeks,
    insights: sold ? monthInsights({ totals, average, goalAverage, goalCovers, weeks }) : [],
    history,
    previousGrowth: until === p.to && !previousFrom ? growth(totals.sales, history[1]!.sales) : null,
    /** Premier jour de vente du mois d'avant quand il est trop incomplet pour être comparé. */
    previousFrom,
    nextGrowth: until === p.to ? growth(history[3]!.goal, totals.sales) : null,
    categories: cats,
    team,
    source,
  };
}
export type MonthReview = Awaited<ReturnType<typeof monthReview>>;

const goalSchema = z.object({
  month: z.string().regex(MONTH_KEY, "Mois invalide."),
  revenueTtc: z.string(),
  revenueHt: z.string().optional(),
  covers: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s\u202f\u00a0]/g, ""))
    .refine((v) => /^\d{0,6}$/.test(v), "Couverts : un nombre entier.")
    .transform((v) => (v === "" || Number(v) === 0 ? null : Number(v))),
});
/** Enregistre l'objectif tapé en TTC. Le HT se déduit de la TVA des ventes ; sans vente importée, il est demandé. */
export async function saveObjective(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof goalSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  assertPermission(ctx, "sales.view");
  const v = goalSchema.parse(input);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!v.revenueTtc.trim()) {
    await saveSalesGoal(ctx, { establishmentId: est.id, month: v.month, goal: null }, dbx);
    return;
  }
  const revenueTtc = amountInput(v.revenueTtc);
  if (!revenueTtc) throw new ObjectiveError("Tapez un montant, par exemple 132 000.");
  let revenueHt = v.revenueHt?.trim() ? amountInput(v.revenueHt) : null;
  if (v.revenueHt?.trim() && !revenueHt) throw new ObjectiveError("Montant HT invalide.");
  if (!revenueHt) {
    const from = `${v.month}-01`;
    const start = addDays(historyEnd(from, today), -HISTORY_DAYS);
    const rows = await dailySales(ctx, est.id, start, monthPeriod(v.month).to, dbx);
    const known = rows.filter((r) => r.date < today);
    const ttc = total(known, "ttc");
    if (!ttc.gt(0))
      throw new ObjectiveError("Aucune vente importée pour connaître votre TVA : tapez aussi l'objectif hors taxes.");
    revenueHt = new D(revenueTtc).times(total(known, "ht")).div(ttc).toFixed(2);
  }
  if (new D(revenueHt).gt(revenueTtc)) throw new ObjectiveError("Le montant HT dépasse le montant TTC.");
  await saveSalesGoal(
    ctx,
    { establishmentId: est.id, month: v.month, goal: { revenueTtc, revenueHt, covers: v.covers } },
    dbx,
  );
}

/** Ventes HT visées de la semaine reportées dans le planning (« Ventes budgétées ») : le panneau du bas suit l'objectif. */
export async function goalToPlanning(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(monday),
    to = addDays(from, 6);
  const { data } = await loadMonths(ctx, est, [...new Set([from.slice(0, 7), to.slice(0, 7)])], today, dbx);
  const values = Object.fromEntries(
    data.flatMap((m) =>
      m.days
        .filter((d) => d.date >= from && d.date <= to && d.goal !== null && m.htRatio)
        .map((d) => [d.date, new D(d.goal!).times(m.htRatio!).toFixed(2)]),
    ),
  );
  if (Object.keys(values).length < 7) throw new ObjectiveError("Fixez d'abord l'objectif du mois.");
  await saveDayBudgets(ctx, est.id, from, values, dbx);
}

/** Le jour de la semaine qui porte le plus de l'objectif, pour la légende de l'écran et du PDF. */
export const strongestDays = (days: readonly { date: string; goal: string | null }[]) =>
  days
    .filter((d): d is { date: string; goal: string } => d.goal !== null)
    .sort((a, b) => new D(b.goal).cmp(a.goal))
    .slice(0, 2)
    .sort((a, b) => isoWeekday(a.date) - isoWeekday(b.date));
