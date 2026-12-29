/**
 * Prévisions (cahier des charges §18) : CA prévu jour par jour, seuil de rentabilité et simulateur « et si ».
 * Lecture seule (aucune écriture, donc aucun journal d'audit) ; droit « finance.view », filtrage par organisation et
 * contrôle de chaque établissement. Les réservations ne sont lues qu'en couverts agrégés par jour (aucune donnée client).
 * Règles FIN-FORECAST-001 à 004 (docs/regles/FINANCIAL_RULES.md §19, ADR dans DECISIONS.md).
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { LectureGardee, empreinteDe, figer } from "@/lib/cache/empreinte";
import { allFor } from "@/lib/db/concurrency";
import { and, eq, gte, inArray, isNotNull, isNull, lte, max, min, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  FORECAST_MAX_DAYS,
  computeBreakEven,
  computeRevenueForecast,
  daysInPeriod,
  historyWindow,
  recentSales,
  recentWindow,
  simulate,
  type DailyActual,
  type DataStatus,
  type Period,
  type ReservedDay,
  type SimulationLevers,
} from "@/lib/finance";
import { goodsHt, purchasesGap } from "@/lib/finance/purchases-check";
import {
  lateStarts,
  missingSales,
  salesHoles,
  silentRestaurants,
  type LateSales,
  type SalesHole,
  type SalesStart,
} from "@/lib/home/late-sales";
import { comparisonPeriod } from "@/lib/finance/profit";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { getOperatingResult, goodsAndRevenue } from "@/lib/services/steering/reporting";
import { booksOf } from "@/lib/services/steering/reporting-entrees";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { getOrganization } from "@/lib/services/account/structure";
import { addDays } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { fermeturesPassees } from "@/lib/services/haccp/reglages-passes";
import { openFromSettings } from "@/lib/haccp/opening";
import { DomainError } from "@/lib/errors";

export class ForecastError extends DomainError {}

/** Statuts de réservation qui comptent pour la prévision (annulées et non-venues exclues). */
export const FORECAST_RESERVATION_STATUSES = ["en_attente", "confirmee", "arrivee", "terminee"] as const;

async function checkScope(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
}

/** CA HT et couverts par établissement et par jour (couverts null si une ligne du jour n'en a pas). */
export async function dailyActuals(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<readonly DailyActual[]> {
  await checkScope(ctx, establishmentIds, dbx);
  if (!establishmentIds.length) return [];
  const read = () => dailyRows(ctx.organizationId, establishmentIds, period, dbx);
  const rows =
    dbx === defaultDb
      ? await KEPT_DAILY.lire(
          `${ctx.organizationId}|${[...establishmentIds].sort().join(",")}|${period.from}|${period.to}`,
          () =>
            empreinteDe(dbx, [
              { suivie: "sales_entries", org: ctx.organizationId, scopes: establishmentIds, jours: period },
            ]),
          read,
        )
      : await read();
  // Mêmes lignes gardées, même liste rendue : les effets du calendrier mesurés dessus resservent (C10-095).
  const kept = ACTUALS.get(rows);
  if (kept) return kept;
  const statusRank = ["real_validated", "real_unvalidated", "provisional", "estimated", "forecast", "missing"];
  const actuals = rows.map((r) => ({
    establishmentId: r.establishmentId,
    date: String(r.date),
    amountHt: r.amountHt,
    covers: r.missingCovers !== "0" || r.covers === null ? null : Number(r.covers),
    status: ([...r.statuses].sort((a, b) => statusRank.indexOf(b) - statusRank.indexOf(a))[0] ??
      "missing") as DataStatus,
  }));
  if (Object.isFrozen(rows)) ACTUALS.set(rows, figer(actuals));
  return actuals;
}
const ACTUALS = new WeakMap<object, readonly DailyActual[]>();

/** Ventes additionnées par jour : relues seulement quand une vente de ces établissements a changé (vitesse, tour 29). */
const KEPT_DAILY = new LectureGardee<Awaited<ReturnType<typeof dailyRows>>>((v) => v.length);
async function dailyRows(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const s = schema.salesEntries;
  return dbx
    .select({
      establishmentId: s.establishmentId,
      date: s.businessDate,
      amountHt: sql<string>`sum(${s.amountHt})::text`,
      covers: sql<string>`sum(${s.covers})::text`,
      missingCovers: sql<string>`count(*) filter (where ${s.covers} is null)::text`,
      statuses: sql<string[]>`array_agg(distinct ${s.dataStatus}::text)`,
    })
    .from(s)
    .where(
      and(
        eq(s.organizationId, org),
        inArray(s.establishmentId, establishmentIds),
        gte(s.businessDate, period.from),
        lte(s.businessDate, period.to),
      ),
    )
    .groupBy(s.establishmentId, s.businessDate);
}

/** Fenêtre lue pour trouver la dernière vente et les jours de fermeture habituels. */
const LATE_SALES_DAYS = 92;
const HABIT_DAYS = 42;
/**
 * Restaurants dont les ventes s'arrêtent avant la fin d'une période (C19-124, C19-125) : jours clos seulement, fermetures
 * habituelles, fériées ou notées écartées.
 */
export async function lateSalesOn(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  today: string,
  dbx: DB = defaultDb,
): Promise<LateSales[]> {
  return (await salesArrivals(ctx, establishmentIds, period, today, dbx)).late;
}

/** La même lecture avec le seul droit de voir les ventes : pages et réponses de ventes, sans accès à la finance (C19-177). */
export async function lateSalesSeen(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  today: string,
): Promise<LateSales[]> {
  if (!hasPermission(ctx, "sales.view") || !establishmentIds.length) return [];
  const yesterday = addDays(today, -1);
  const closed = { from: period.from, to: period.to < yesterday ? period.to : yesterday };
  if (closed.to < closed.from) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id);
  const totals = await listSalesTotals(ctx, establishmentIds, {
    from: addDays(closed.to, -LATE_SALES_DAYS),
    to: yesterday,
  });
  const rows = totals.map((r) => ({
    establishmentId: r.establishmentId,
    date: r.businessDate,
    amountHt: r.amountHt,
    covers: r.covers,
    status: r.dataStatus,
  }));
  // Rien en retard sans même compter les fermetures notées : pas de seconde lecture.
  if (!missingSales(rows, establishmentIds, closed, []).length) return [];
  const noted = await enteredClosuresUnchecked(ctx, establishmentIds, closed, defaultDb, true);
  return missingSales(rows, establishmentIds, closed, noted);
}

/** Sans vente depuis plus longtemps, le restaurant n'envoie plus ses ventes à ALTAIR : l'accueil n'insiste pas. */
const SALES_STOPPED_DAYS = 31;

/**
 * Restaurants à qui il manque des ventes, pour « À faire » (C08-224) : au moins deux jours d'ouverture sans rien, comme
 * l'alerte des pages Finance. Une caisse reliée en panne a déjà sa propre ligne et n'est pas répétée ici.
 */
export async function salesToImport(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
): Promise<(LateSales & { linked: boolean })[]> {
  assertPermission(ctx, "sales.import");
  const since = addDays(today, -SALES_STOPPED_DAYS);
  const late = (await lateSalesSeen(ctx, establishmentIds, { from: since, to: today }, today)).filter(
    (l) => l.missing >= 2 && l.until >= since,
  );
  if (!late.length) return [];
  const C = schema.integrationConnections;
  const tills = await defaultDb
    .select({ e: C.establishmentId, status: C.status })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.provider, "cashpad"),
        isNotNull(C.secretEnc),
        inArray(
          C.establishmentId,
          late.map((l) => l.id),
        ),
      ),
    );
  return late.flatMap((l) => {
    const till = tills.find((t) => t.e === l.id && t.status !== "disabled");
    return till?.status === "error" ? [] : [{ ...l, linked: !!till }];
  });
}

/** Ventes en retard, trous au milieu des ventes (C19-128) et restaurants du groupe sans aucune vente (C07-231), lus ensemble. */
export async function salesArrivals(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ late: LateSales[]; holes: SalesHole[]; silent: string[] }> {
  const yesterday = addDays(today, -1);
  const to = period.to < yesterday ? period.to : yesterday;
  if (to < period.from || !establishmentIds.length) return { late: [], holes: [], silent: [] };
  // Au moins six semaines avant la période : jours de fermeture habituels et trou à cheval sur son premier jour.
  const window = {
    from: [addDays(to, -LATE_SALES_DAYS), addDays(period.from, -HABIT_DAYS)].sort()[0]!,
    to: yesterday,
  };
  const [rows, noted, books] = await allFor(dbx, [
    () => dailyActuals(ctx, establishmentIds, window, dbx),
    () => enteredClosures(ctx, establishmentIds, { from: period.from, to }, dbx, true),
    () => (establishmentIds.length > 1 ? booksOf(ctx, establishmentIds, dbx) : null),
  ]);
  const closed = { from: period.from, to };
  // Chiffre d'affaires du comptable sur un mois de la période : ce restaurant a bien des ventes, sans fichier de caisse.
  const booked = (books?.revenue ?? [])
    .filter((b) => b.month >= period.from.slice(0, 7) && b.month <= to.slice(0, 7))
    .flatMap((b) => [b.establishmentId, ...(b.sharedWith ?? [])]);
  return {
    late: missingSales(rows, establishmentIds, closed, noted),
    holes: salesHoles(rows, establishmentIds, closed, noted),
    silent: silentRestaurants(rows, establishmentIds, new Set(booked)),
  };
}

/** Restaurants dont les ventes connues commencent au milieu d'une période de comparaison (C19-295). */
export async function salesStarts(
  ctx: AccessContext,
  establishmentIds: string[],
  compared: Period | null | undefined,
  dbx: DB = defaultDb,
): Promise<SalesStart[]> {
  if (!compared || !establishmentIds.length) return [];
  // Une date de première vente : le droit « Ventes » suffit, comme pour les ventes elles-mêmes.
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const first = await firstSalesUnchecked(ctx.organizationId, establishmentIds, dbx);
  return lateStarts(
    [...first].map(([id, from]) => ({ id, from })),
    compared,
  );
}

/**
 * Premier jour de vente connu de chaque restaurant ; un restaurant sans aucune vente est absent. Interne : l'appelant a
 * vérifié son droit et chaque établissement. Un restaurant à la fois : PostgreSQL lit alors la première ligne de l'index au
 * lieu de toutes les ventes (C10-099).
 */
export async function firstSalesUnchecked(org: string, ids: readonly string[], dbx: DB): Promise<Map<string, string>> {
  const e = schema.salesEntries;
  const found = await allFor(
    dbx,
    ids.map((id) => async () => {
      const [r] = await dbx
        .select({ from: min(e.businessDate) })
        .from(e)
        .where(and(eq(e.organizationId, org), eq(e.establishmentId, id)));
      return [id, r?.from ?? null] as const;
    }),
  );
  return new Map(found.flatMap(([id, from]) => (from ? [[id, String(from)] as const] : [])));
}

/** Sans vente depuis plus longtemps, un restaurant qui vendait à cette saison l'an dernier est tenu pour arrêté. */
const STOPPED_DAYS = 60;
/** Au-delà, il n'a plus un seul jour de référence dans l'année passée. */
const FORGOTTEN_DAYS = 400;
/**
 * Restaurants qui ne vendent plus (vendu, fermé, caisse plus reliée) avec leur dernière vente (C19-512). Fermé aussi à cette
 * saison l'an dernier (un restaurant de plage) : il rouvrira, il garde sa prévision ; des couverts réservés sur la période
 * disent la même chose. Interne : l'appelant a vérifié son droit et chaque établissement.
 */
export async function stoppedSalesUnchecked(
  org: string,
  ids: readonly string[],
  day: string,
  period: Period,
  dbx: DB,
): Promise<Map<string, string>> {
  const e = schema.salesEntries,
    r = schema.reservations;
  const lastBefore = async (id: string, to: string) => {
    const [x] = await dbx
      .select({ d: max(e.businessDate) })
      .from(e)
      .where(and(eq(e.organizationId, org), eq(e.establishmentId, id), lte(e.businessDate, to)));
    return x?.d ? String(x.d) : null;
  };
  const found = await allFor(
    dbx,
    ids.map((id) => async () => {
      const last = await lastBefore(id, day);
      if (!last || last >= addDays(day, -STOPPED_DAYS)) return [];
      if (last >= addDays(day, -FORGOTTEN_DAYS)) {
        const yearAgo = await lastBefore(id, addDays(day, -364));
        if (!yearAgo || yearAgo < addDays(day, -364 - STOPPED_DAYS)) return [];
      }
      const [booked] = await dbx
        .select({ id: r.id })
        .from(r)
        .where(
          and(
            eq(r.organizationId, org),
            eq(r.establishmentId, id),
            gte(r.day, period.from),
            lte(r.day, period.to),
            inArray(r.status, [...FORECAST_RESERVATION_STATUSES]),
          ),
        )
        .limit(1);
      return booked ? [] : [[id, last] as const];
    }),
  );
  return new Map(found.flat());
}

/**
 * Jours de fermeture notés dans ALTAIR, jour par jour : fermetures d'une journée entière des Réservations et fermetures
 * exceptionnelles de HACCP › Heures et jours (congés, travaux, jour férié). « On est ouvert » touché ce jour-là l'emporte.
 * `repos` : avec les « Jours fixes » fermés chaque semaine. Un jour de fermeture changé dans HACCP n'était suivi au planning,
 * aux commandes et aux prévisions qu'après six semaines de ventes (C07-197).
 */
export async function enteredClosures(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  repos = false,
): Promise<{ establishmentId: string; date: string }[]> {
  await checkScope(ctx, establishmentIds, dbx);
  return enteredClosuresUnchecked(ctx, establishmentIds, period, dbx, repos);
}

/** Même lecture pour un service qui a déjà vérifié son propre droit et chaque établissement (écart de stock). */
export async function enteredClosuresUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
  repos = false,
): Promise<{ establishmentId: string; date: string }[]> {
  if (!establishmentIds.length) return [];
  const x = schema.reservationExceptions,
    h = schema.haccpDaySettings;
  const [booked, settings] = await allFor(dbx, [
    () =>
      dbx
        .select({ establishmentId: x.establishmentId, date: x.day })
        .from(x)
        .where(
          and(
            eq(x.organizationId, ctx.organizationId),
            inArray(x.establishmentId, establishmentIds),
            gte(x.day, period.from),
            lte(x.day, period.to),
            eq(x.closed, true),
            isNull(x.serviceId),
          ),
        ),
    () =>
      parAffichage(dbx, ["fermetures HACCP", ctx.organizationId, ...establishmentIds], async () =>
        dbx
          .select({
            establishmentId: h.establishmentId,
            closures: h.closures,
            closed: h.closedWeekdays,
            openOn: h.openOn,
            openDays: h.openDays,
          })
          .from(h)
          .where(and(eq(h.organizationId, ctx.organizationId), inArray(h.establishmentId, establishmentIds))),
      ),
  ]);
  const days = new Map(booked.map((c) => [`${c.establishmentId}|${c.date}`, c]));
  const out = [...days.values()].map((c) => ({ establishmentId: c.establishmentId, date: String(c.date) }));
  // Jour de repos changé depuis : une semaine passée garde le sien (C07-271).
  const reposDu = repos ? await fermeturesPassees(dbx, [ctx.organizationId], establishmentIds, period.from) : null;
  for (const st of settings) {
    for (let d = period.from; d <= period.to; d = addDays(d, 1))
      if (
        !days.has(`${st.establishmentId}|${d}`) &&
        openFromSettings({ ...st, closed: reposDu?.(st.establishmentId, d, st.closed) ?? null }, d) === false
      )
        out.push({ establishmentId: st.establishmentId, date: d });
  }
  return out;
}

/**
 * Prévision du CA HT jour par jour sur une période (au plus 92 jours) pour un ou plusieurs établissements
 * (FIN-FORECAST-001). Les jours passés sont aussi « prévus » : la page ne propose que des jours à venir.
 */
export async function revenueForecast(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  await checkScope(ctx, establishmentIds, dbx);
  if (daysInPeriod(period) > FORECAST_MAX_DAYS)
    throw new ForecastError(`La prévision couvre au plus ${FORECAST_MAX_DAYS} jours.`);
  const r = schema.reservations,
    b = schema.salesImportBatches,
    open = recentWindow(period.from);
  const [org, history, recent, recentLastYear, reserved, noted, withRest, last] = await allFor(dbx, [
    () => getOrganization(ctx, dbx),
    () => dailyActuals(ctx, establishmentIds, historyWindow(period), dbx),
    () => dailyActuals(ctx, establishmentIds, open, dbx),
    () => dailyActuals(ctx, establishmentIds, { from: addDays(open.from, -364), to: addDays(open.to, -364) }, dbx),
    () =>
      establishmentIds.length
        ? dbx
            .select({
              establishmentId: r.establishmentId,
              date: r.day,
              covers: sql<string>`sum(${r.covers})::text`,
              bookings: sql<string>`count(*)::text`,
            })
            .from(r)
            .where(
              and(
                eq(r.organizationId, ctx.organizationId),
                inArray(r.establishmentId, establishmentIds),
                gte(r.day, period.from),
                lte(r.day, period.to),
                inArray(r.status, [...FORECAST_RESERVATION_STATUSES]),
              ),
            )
            .groupBy(r.establishmentId, r.day)
        : [],
    () => enteredClosures(ctx, establishmentIds, period, dbx),
    () => enteredClosures(ctx, establishmentIds, period, dbx, true),
    () =>
      establishmentIds.length
        ? dbx
            .select({ at: max(b.createdAt) })
            .from(b)
            .where(and(eq(b.organizationId, ctx.organizationId), inArray(b.establishmentId, establishmentIds)))
        : [],
  ]);
  const reservations: ReservedDay[] = reserved.map((row) => ({
    establishmentId: row.establishmentId,
    date: String(row.date),
    covers: Number(row.covers),
    bookings: Number(row.bookings),
  }));
  // Jour de repos habituel avec des clients attendus : on ouvre ce jour-là, la prévision suit les réservations.
  const key = (x: { establishmentId: string; date: string }) => `${x.establishmentId}|${x.date}`;
  const expected = new Set(reservations.filter((x) => x.covers > 0).map(key));
  const entered = new Set(noted.map(key));
  const closures = withRest.filter((c) => entered.has(key(c)) || !expected.has(key(c)));
  return computeRevenueForecast({
    period,
    establishmentIds,
    history,
    recent: recentSales(recent),
    recentLastYear,
    reservations,
    closures,
    lastSyncAt: last[0]?.at ? new Date(last[0].at).toISOString() : null,
    isDemo: org?.isDemo ?? false,
  });
}

/**
 * Seuil de rentabilité et point mort (FIN-FORECAST-002) et simulateur « et si » (FIN-FORECAST-003) sur une période de référence,
 * depuis un seul calcul du résultat opérationnel estimé. Aucune donnée n'est enregistrée.
 */
export async function profitability(
  ctx: AccessContext,
  establishmentIds: string[],
  month: Period,
  levers: SimulationLevers,
  dbx: DB = defaultDb,
  today?: string,
) {
  // C19-096 : mois en cours arrêté avant sa fin. Le loyer et les salaires du mois entier face aux ventes des premiers jours
  // annonçaient un seuil jamais atteint. C19-132 : arrêté à hier, comme Budget ; aujourd'hui a déjà ses charges, pas ses ventes.
  const inProgress = !!today && month.from <= today && today <= month.to;
  const period = inProgress ? { from: month.from, to: today > month.from ? addDays(today, -1) : today } : month;
  await checkScope(ctx, establishmentIds, dbx);
  const [org, r, lastYear, arrivals] = await Promise.all([
    getOrganization(ctx, dbx),
    getOperatingResult(ctx, establishmentIds, period, dbx),
    goodsAndRevenue(ctx, establishmentIds, comparisonPeriod(period, yearCompareMode(period))!, dbx),
    today ? salesArrivals(ctx, establishmentIds, period, today, dbx) : { late: [], holes: [], silent: [] },
  ]);
  const isDemo = org?.isDemo ?? false;
  return {
    // Ventes pas toutes reçues (C19-132) : le seuil peut être atteint sans qu'on le voie.
    salesLate: r.revenueFromBooks === "all" ? [] : arrivals.late.filter((l) => l.missing >= 2),
    // C19-098 : factures d'achat pas encore arrivées = seuil bien trop bas. Même repère que Budget et Mon argent.
    purchasesGap: purchasesGap(
      { purchasesHt: goodsHt(r.chargesByCategory), revenueHt: r.revenueHt.value },
      { purchasesHt: goodsHt(lastYear.chargesByCategory), revenueHt: lastYear.revenueHt.value },
    ),
    period,
    inProgress,
    result: r,
    breakEven: computeBreakEven({
      period,
      revenueHt: r.revenueHt.value,
      revenueStatus: r.revenueHt.status,
      chargesByCategory: r.chargesByCategory,
      lastSyncAt: r.revenueHt.lastSyncAt,
      isDemo,
      inheritedWarnings: r.operatingResult.warnings.filter((w) => !w.startsWith("Estimation de gestion")),
      inheritedReliability: r.operatingResult.reliability,
    }),
    simulation: simulate(
      {
        period,
        revenueHt: r.revenueHt.value,
        covers: r.covers.value === null ? null : Number(r.covers.value),
        revenueStatus: r.revenueHt.status,
        chargesByCategory: r.chargesByCategory,
        lastSyncAt: r.revenueHt.lastSyncAt,
        isDemo,
      },
      levers,
    ),
  };
}
