/** Tickets, panier moyen et chiffres de vente d'une période. */
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { allFor } from "@/lib/db/concurrency";
import { sql, and, eq, inArray, gte, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import {
  type Period,
  ticketFiguresFromTotals,
  type DataStatus,
  type SalesMetrics,
  computeSalesMetrics,
} from "@/lib/finance";
import { salesPrint, listSalesAndPayments } from "@/lib/services/finance/sales";
import { familyRulesForMetrics, servicePeriodsForMetrics } from "@/lib/services/finance/sales-settings";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lastSalesImport } from "@/lib/services/steering/reporting-commun";

/** Totaux de tickets d'une période, relus seulement quand une vente a changé (vitesse, tour 29). */
const KEPT_TICKETS = new LectureGardee<Awaited<ReturnType<typeof ticketTotalsUncached>>>((v) =>
  v.reduce((n, r) => n + 1 + (r.batchIds?.length ?? 0), 0),
);
function ticketTotals(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const read = () => ticketTotalsUncached(org, establishmentIds, period, dbx);
  if (dbx !== defaultDb) return read();
  return KEPT_TICKETS.lire(
    `${org}|${[...establishmentIds].sort().join()}|${period.from}|${period.to}`,
    () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: establishmentIds, jours: period }]),
    read,
  );
}
async function ticketTotalsUncached(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const e = schema.salesEntries;
  const ref = sql`regexp_replace(${e.ticketRef}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
  return dbx
    .select({
      tickets: sql<number>`count(DISTINCT (${e.establishmentId}, ${e.businessDate}, ${ref}))::int`,
      ttc: sql<string>`coalesce(sum(${e.amountTtc}), 0)::text`,
      ht: sql<string>`coalesce(sum(${e.amountHt}), 0)::text`,
      lines: sql<number>`count(*)::int`,
      v1Lines: sql<number>`(count(*) FILTER (WHERE coalesce(${e.formatVersion}, 1) <> 2))::int`,
      statuses: sql<string[] | null>`array_agg(DISTINCT ${e.dataStatus}::text)`,
      batchIds: sql<string[] | null>`array_agg(DISTINCT ${e.batchId}::text)`,
    })
    .from(e)
    .where(
      and(
        eq(e.organizationId, org),
        inArray(e.establishmentId, establishmentIds),
        gte(e.businessDate, period.from),
        lte(e.businessDate, period.to),
      ),
    );
}

/**
 * Tickets et tickets moyens calculés EN BASE (TEC-001) : le Centre de commande n'a besoin que de ces chiffres pour ses
 * trois périodes ; plus aucune ligne de vente n'est chargée en mémoire pour eux. Mêmes valeurs que getSalesMetrics.
 */
export async function getTicketMetrics(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [org, lastSyncAt, rows] = await allFor(dbx, [
    () => getOrganization(ctx, dbx),
    () => lastSalesImport(ctx, establishmentIds, dbx),
    async () => (establishmentIds.length ? await ticketTotals(ctx.organizationId, establishmentIds, period, dbx) : []),
  ]);
  const r = rows[0];
  return ticketFiguresFromTotals({
    period,
    lastSyncAt,
    isDemo: org?.isDemo ?? false,
    totals: {
      tickets: r?.tickets ?? 0,
      ttc: r?.ttc ?? "0",
      ht: r?.ht ?? "0",
      lines: r?.lines ?? 0,
      v1Lines: r?.v1Lines ?? 0,
      statuses: (r?.statuses ?? []) as DataStatus[],
      batchIds: r?.batchIds ?? [],
    },
  });
}

/**
 * Indicateurs de ventes (FIN-SALES-001 à 005) : TVA par taux, tickets, ticket moyen, modes de paiement (lignes de paiement
 * v2 comprises), répartitions par catégorie, famille, heure, service, canal, serveur, produits, remises et offerts.
 * Les champs absents des ventes importées restent « Donnée manquante ». Le détail par serveur exige « team.view ».
 */
export async function getSalesMetrics(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<SalesMetrics> {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [org, lastSyncAt, families, servicePeriods] = await Promise.all([
    getOrganization(ctx, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
    familyRulesForMetrics(ctx, dbx),
    servicePeriodsForMetrics(ctx, establishmentIds, dbx),
  ]);
  const suite = {
    families,
    servicePeriods,
    withServerDetail: hasPermission(ctx, "team.view"),
    lastSyncAt,
    isDemo: org?.isDemo ?? false,
  };
  const calculer = () => salesMetricsUncached(ctx, establishmentIds, period, suite, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
  if (dbx !== defaultDb || !establishmentIds.length) return calculer();
  const lieux = [...establishmentIds].sort();
  return KEPT_METRICS.lire(
    JSON.stringify([ctx.organizationId, lieux, period.from, period.to, suite.withServerDetail]),
    async () => {
      const lignes = await salesPrint(ctx, lieux, period, dbx);
      // Une nouvelle heure refait le calcul : l'heure « Calculé le » reste vraie, vieille d'une heure au plus.
      const heure = new Date().toISOString().slice(0, 13);
      return JSON.stringify([lignes, heure, families, [...servicePeriods], lastSyncAt, suite.isDemo]);
    },
    calculer,
  );
}

/**
 * Indicateurs déjà calculés, gardés tant qu'aucune vente, aucun paiement, aucune famille ni aucun horaire n'a changé
 * (vitesse, tour 110) : Résultat relisait chaque ligne de caisse du mois à chaque ouverture.
 */
const KEPT_METRICS = new LectureGardee<SalesMetrics>((v) =>
  [v.byCategory, v.byFamily, v.byHour, v.byService, v.byChannel, v.byServer, v.topProducts].reduce(
    (n, b) => n + b.rows.length * 8,
    100,
  ),
);

async function salesMetricsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  suite: Pick<
    Parameters<typeof computeSalesMetrics>[0],
    "families" | "servicePeriods" | "withServerDetail" | "lastSyncAt" | "isDemo"
  >,
  dbx: DB,
): Promise<SalesMetrics> {
  const [sales, payments] = await listSalesAndPayments(ctx, establishmentIds, period, dbx);
  await auTourSuivant();
  return computeSalesMetrics({
    ...suite,
    period,
    sales: sales.map((s) => ({
      id: s.id,
      establishmentId: s.establishmentId,
      businessDate: s.businessDate,
      ticketRef: s.ticketRef,
      amountHt: s.amountHt,
      amountTtc: s.amountTtc,
      vatRate: s.vatRate,
      vatAmount: s.vatAmount,
      covers: s.covers,
      paymentMethod: s.paymentMethod,
      status: s.dataStatus as DataStatus,
      batchId: s.batchId,
      formatVersion: s.formatVersion,
      category: s.category,
      product: s.product,
      quantity: s.quantity,
      soldTime: s.soldTime,
      service: s.service,
      channel: s.channel,
      serverName: s.serverName,
      discountTtc: s.discountTtc,
      compTtc: s.compTtc,
    })),
    payments: payments.map((p) => ({
      establishmentId: p.establishmentId,
      businessDate: p.businessDate,
      ticketRef: p.ticketRef,
      method: p.method,
      amountTtc: p.amountTtc,
      status: p.dataStatus as DataStatus,
      batchId: p.batchId,
    })),
  });
}
