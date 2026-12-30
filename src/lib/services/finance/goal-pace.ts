/**
 * Part d'un objectif mensuel attendue à une date (C19-267) : la même répartition qu'Administratif › Objectif, d'après les
 * ventes de chaque jour de la semaine sur 8 semaines, les fermetures et les événements saisis. Budget, l'objectif de l'année
 * et IA.LTAIR comptaient chaque jour pareil : un restaurant fermé le lundi y était en retard et en avance dans Objectif.
 * Interne : le droit est vérifié par l'appelant ; chaque restaurant est contrôlé ici.
 */
import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import {
  HISTORY_DAYS,
  daysBetween,
  historyEnd,
  CLOSED,
  monthWeights,
  weekdayProfile,
  type CalendarNote,
  type DaySales,
} from "@/lib/administratif/objectives";
import type { AccessContext } from "@/lib/auth/permissions";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { allFor } from "@/lib/db/concurrency";
import { db, schema, type DB } from "@/lib/db/pool";
import { D, addDays, weakestStatus, type DataStatus } from "@/lib/finance";
import { departmentOf, notableDatesOn, publicHolidayOn } from "@/lib/forecast/calendar";
import { requireEstablishment } from "@/lib/services/core/scope";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { ensureSchoolCalendar } from "@/lib/services/steering/public-data";

const S = schema.salesEntries;

/** Ventes d'un restaurant additionnées par jour : relues seulement quand une de ses ventes a changé (C10-145). */
export async function dailySales(
  ctx: AccessContext,
  estId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<readonly DaySales[]> {
  const org = ctx.organizationId;
  if (dbx !== db) return readDailySales(org, estId, from, to, dbx);
  return KEPT_SALES.lire(
    `${org}|${estId}|${from}|${to}`,
    () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: [estId], jours: { from, to } }]),
    () => readDailySales(org, estId, from, to, dbx),
  );
}
const KEPT_SALES = new LectureGardee<readonly DaySales[]>((v) => v.length);

async function readDailySales(org: string, estId: string, from: string, to: string, dbx: DB): Promise<DaySales[]> {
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
      and(eq(S.organizationId, org), eq(S.establishmentId, estId), gte(S.businessDate, from), lte(S.businessDate, to)),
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

export type Est = Awaited<ReturnType<typeof requireEstablishment>>;
/** Fermetures, fêtes et événements d'un restaurant, jour par jour. */
export async function calendarNotes(ctx: AccessContext, est: Est, from: string, to: string, dbx: DB) {
  const E = schema.forecastEvents;
  const [, events, noted, withRest] = await allFor(dbx, [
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
    // C07-292 : jour de repos hebdomadaire compris, comme le budget du planning ; seul un congé est écrit « Fermé ».
    () => enteredClosuresUnchecked(ctx, [est.id], { from, to }, dbx, true),
  ]);
  const announced = new Set(noted.map((c) => c.date)),
    closed = new Set(withRest.map((c) => c.date));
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
            ...(announced.has(date) ? [CLOSED] : []),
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

export interface GoalPace {
  /** Part de l'objectif du mois attendue à la date, de 0 à 1, par restaurant. */
  shares: Map<string, D>;
  /** Jours après cette date où au moins un des restaurants est ouvert. */
  openDaysLeft: number;
}
/** Part de l'objectif du mois attendue jusqu'à `through` compris (la veille du 1er : 0). */
export async function goalPace(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  month: string,
  through: string,
  today: string,
  dbx: DB,
): Promise<GoalPace> {
  const start = `${month}-01`,
    end = historyEnd(start, today);
  const read = await Promise.all(
    establishmentIds.map(async (id) => {
      const est = await requireEstablishment(ctx, id, dbx);
      const [history, notes] = await allFor(dbx, [
        () => dailySales(ctx, id, addDays(end, -HISTORY_DAYS), addDays(end, -1), dbx),
        () => calendarNotes(ctx, est, start, addDays(start, 30), dbx),
      ]);
      return { id, days: monthWeights(month, weekdayProfile(history), notes) };
    }),
  );
  const sum = (days: readonly { weight: D }[]) => days.reduce((a, d) => a.plus(d.weight), new D(0));
  return {
    shares: new Map(read.map((r) => [r.id, sum(r.days.filter((d) => d.date <= through)).div(sum(r.days))])),
    openDaysLeft: new Set(read.flatMap((r) => r.days.filter((d) => d.date > through && !d.closed).map((d) => d.date)))
      .size,
  };
}
