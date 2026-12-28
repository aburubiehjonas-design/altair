import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { souffleur } from "@/lib/web/souffleur";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  buildTickets,
  computeSalesDetail,
  queryTickets,
  salesDetailOptions,
  type AnalysisLineInput,
  type DataStatus,
  type DetailLineInput,
  type Period,
  type SalePaymentInput,
  type SalesDetail,
  type SalesDetailFilters,
  type TicketQuery,
} from "@/lib/finance";
import { listSalePayments, listSales, listSalesForAnalysis, salesPrint } from "@/lib/services/finance/sales";
import { servicePeriodsForMetrics } from "@/lib/services/finance/sales-settings";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lastSalesImport } from "@/lib/services/steering/reporting";
import { isCalendarDay } from "@/lib/format/date-heure";

/**
 * Ventes détaillées (FIN-SALES-006 à 009) : lecture seule des ventes importées, par ticket, produit, service, heure,
 * serveur, table et canal. Droit « sales.view » ; le détail par serveur (donnée personnelle de salarié) exige « team.view »
 * (K-114). Aucune écriture, donc pas d'audit ; Cashpad reste la caisse officielle.
 */
type SaleRow = Awaited<ReturnType<typeof listSales>>[number];
export const toLine = (s: SaleRow): DetailLineInput => ({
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
  tableLabel: s.tableLabel,
  lineRef: s.lineRef,
  productCode: s.productCode,
});
const toAnalysisLine = ({
  dataStatus,
  ...line
}: Awaited<ReturnType<typeof listSalesForAnalysis>>[number]): AnalysisLineInput => ({
  ...line,
  status: dataStatus as DataStatus,
});
type PayRow = Awaited<ReturnType<typeof listSalePayments>>[number];
const toPayment = (p: PayRow): SalePaymentInput => ({
  establishmentId: p.establishmentId,
  businessDate: p.businessDate,
  ticketRef: p.ticketRef,
  method: p.method,
  amountTtc: p.amountTtc,
  status: p.dataStatus as DataStatus,
  batchId: p.batchId,
});

async function guard(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
}

/** Ne garde le filtre serveur qu'avec le droit « team.view ». */
function safeFilters<T extends SalesDetailFilters>(ctx: AccessContext, f: T): T {
  return hasPermission(ctx, "team.view") ? f : { ...f, server: null };
}

export async function getSalesDetail(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { compare?: Period | null; filters?: SalesDetailFilters } = {},
  dbx: DB = defaultDb,
) {
  await guard(ctx, establishmentIds, dbx);
  const [org, servicePeriods, lastSyncAt] = await Promise.all([
    getOrganization(ctx, dbx),
    servicePeriodsForMetrics(ctx, establishmentIds, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
  ]);
  const compare = opts.compare ?? null;
  const reglages = {
    period,
    compare,
    filters: safeFilters(ctx, opts.filters ?? {}),
    withServerDetail: hasPermission(ctx, "team.view"),
  };
  const suite = { servicePeriods, lastSyncAt, isDemo: org?.isDemo ?? false };
  const calculer = () => salesDetailUncached(ctx, establishmentIds, reglages, suite, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
  if (dbx !== defaultDb || !establishmentIds.length) return calculer();
  const lieux = [...establishmentIds].sort();
  return KEPT_DETAILS.lire(
    JSON.stringify([ctx.organizationId, lieux, reglages]),
    async () => {
      const ventes = await empreinteDe(
        dbx,
        [period, ...(compare ? [compare] : [])].map(({ from, to }) => ({
          suivie: "sales_entries" as const,
          org: ctx.organizationId,
          scopes: lieux,
          jours: { from, to },
        })),
      );
      // Une nouvelle heure refait le calcul : l'heure « Calculé le » reste vraie, vieille d'une heure au plus.
      const heure = new Date().toISOString().slice(0, 13);
      return JSON.stringify([ventes, heure, [...servicePeriods], lastSyncAt, suite.isDemo]);
    },
    calculer,
  );
}

/**
 * Tableaux déjà calculés, gardés tant qu'aucune vente des deux périodes, aucun horaire de service ni aucun import n'a changé
 * (vitesse, tour 101) : trier, changer d'onglet ou revenir sur trois mois relisait et recalculait 100 000 lignes.
 * Poids : un chiffre et sa source tiennent à peu près la place d'une ligne.
 */
const KEPT_DETAILS = new LectureGardee<SalesDetail>(
  (v) =>
    v.products.rows.length * 12 +
    v.heatmap.cells.length * 3 +
    (v.services.rows.length + (v.servers?.rows.length ?? 0) + v.channels.rows.length + v.tables.rows.length) * 18,
);

async function salesDetailUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  {
    period,
    compare,
    filters,
    withServerDetail,
  }: { period: Period; compare: Period | null; filters: SalesDetailFilters; withServerDetail: boolean },
  suite: Pick<Parameters<typeof computeSalesDetail>[0], "servicePeriods" | "lastSyncAt" | "isDemo">,
  dbx: DB,
) {
  const [sales, previous] = await Promise.all([
    listSalesForAnalysis(ctx, establishmentIds, period, dbx),
    compare ? listSalesForAnalysis(ctx, establishmentIds, compare, dbx) : null,
  ]);
  // Des dizaines de milliers de lignes de caisse : entre deux étapes, le serveur répond aux autres personnes (C12-115).
  await auTourSuivant();
  const lines = sales.map(toAnalysisLine),
    previousLines = previous ? previous.map(toAnalysisLine) : null;
  await auTourSuivant();
  return computeSalesDetail({
    souffler: souffleur(),
    period,
    previousPeriod: compare,
    lines,
    previousLines,
    filters,
    withServerDetail,
    ...suite,
  });
}

/**
 * `buildTickets` jour par jour, du plus récent au plus ancien : même liste dans le même ordre (le jour est son premier
 * critère de tri), mais un mois de caisse ne bloque plus le serveur d'un seul tenant (C12-115).
 */
async function ticketsByDay(
  lines: readonly ReturnType<typeof toLine>[],
  payments: readonly ReturnType<typeof toPayment>[],
  servicePeriods: Parameters<typeof buildTickets>[2],
) {
  const byDay = <T extends { businessDate: string }>(xs: readonly T[]) => {
    const out = new Map<string, T[]>();
    for (const x of xs) {
      const day = out.get(x.businessDate);
      if (day) day.push(x);
      else out.set(x.businessDate, [x]);
    }
    return out;
  };
  const sold = byDay(lines),
    paid = byDay(payments);
  const souffle = souffleur();
  const out: ReturnType<typeof buildTickets> = [];
  for (const day of [...sold.keys()].sort().reverse()) {
    await souffle();
    for (const t of buildTickets(sold.get(day)!, paid.get(day), servicePeriods)) out.push(t);
  }
  return out;
}

/** Liste paginée des tickets de la période (recherche par numéro, produit ou code article ; filtres ; tri). */
export async function listTickets(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  q: TicketQuery = {},
  dbx: DB = defaultDb,
) {
  await guard(ctx, establishmentIds, dbx);
  const [servicePeriods, org] = await Promise.all([
    servicePeriodsForMetrics(ctx, establishmentIds, dbx),
    getOrganization(ctx, dbx),
  ]);
  const query = safeFilters(ctx, q),
    withServerDetail = hasPermission(ctx, "team.view");
  const load = () => ticketsPage(ctx, establishmentIds, period, query, withServerDetail, servicePeriods, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
  const page =
    dbx !== defaultDb || !establishmentIds.length
      ? await load()
      : await KEPT_PAGES.lire(
          JSON.stringify([
            ctx.organizationId,
            [...establishmentIds].sort(),
            period.from,
            period.to,
            query,
            withServerDetail,
          ]),
          async () => JSON.stringify([await salesPrint(ctx, establishmentIds, period, dbx), [...servicePeriods]]),
          load,
        );
  return { ...page, isDemo: org?.isDemo ?? false };
}

/**
 * Page de tickets déjà composée, gardée tant qu'aucune vente, aucun paiement ni aucun horaire n'a changé (vitesse, tour 115) :
 * seulement ses 50 tickets et ses choix de filtres, jamais toutes les lignes de la période.
 */
const KEPT_PAGES = new LectureGardee<Awaited<ReturnType<typeof ticketsPage>>>((v) =>
  v.rows.reduce((n, t) => n + 2 + t.lines.length, 100),
);

async function ticketsPage(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  query: TicketQuery,
  withServerDetail: boolean,
  servicePeriods: Awaited<ReturnType<typeof servicePeriodsForMetrics>>,
  dbx: DB,
) {
  const [sales, payments] = await Promise.all([
    listSales(ctx, establishmentIds, period, dbx),
    listSalePayments(ctx, establishmentIds, period, dbx),
  ]);
  await auTourSuivant();
  const lines = sales.map(toLine);
  const tickets = await ticketsByDay(lines, payments.map(toPayment), servicePeriods);
  await auTourSuivant();
  const res = queryTickets(tickets, query, servicePeriods);
  const strip = <T extends { servers: string[]; lines: { serverName: string | null }[] }>(t: T): T =>
    withServerDetail ? { ...t } : { ...t, servers: [], lines: t.lines.map((l) => ({ ...l, serverName: null })) };
  await auTourSuivant();
  return {
    ...res,
    rows: res.rows.map(strip),
    // Choix des filtres, tirés des mêmes lignes : la page lisait et calculait toutes les ventes une seconde fois (C10-020).
    options: salesDetailOptions(lines, servicePeriods, withServerDetail),
    withServerDetail,
  };
}

/** Un ticket (établissement, date, numéro) avec ses lignes, ses paiements et les fichiers d'import d'origine. */
export async function getTicket(
  ctx: AccessContext,
  establishmentId: string,
  businessDate: string,
  ticketRef: string,
  dbx: DB = defaultDb,
) {
  await guard(ctx, [establishmentId], dbx);
  if (!isCalendarDay(businessDate) || !ticketRef.trim()) return null;
  const day: Period = { from: businessDate, to: businessDate };
  const [sales, payments, servicePeriods, org] = await Promise.all([
    listSales(ctx, [establishmentId], day, dbx),
    listSalePayments(ctx, [establishmentId], day, dbx),
    servicePeriodsForMetrics(ctx, [establishmentId], dbx),
    getOrganization(ctx, dbx),
  ]);
  const ref = ticketRef.trim();
  const mine = sales.filter((s) => s.ticketRef.trim() === ref);
  if (!mine.length) return null;
  const [t] = buildTickets(
    mine.map(toLine),
    payments.filter((p) => p.ticketRef.trim() === ref).map(toPayment),
    servicePeriods,
  );
  if (!t) return null;
  const B = schema.salesImportBatches;
  const batches = await dbx
    .select({ id: B.id, fileName: B.fileName, source: B.source, createdAt: B.createdAt, status: B.status })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), inArray(B.id, t.batchIds)));
  const withServerDetail = hasPermission(ctx, "team.view");
  const ticket = withServerDetail
    ? { ...t }
    : { ...t, servers: [], lines: t.lines.map((l) => ({ ...l, serverName: null })) };
  return { ticket, batches, withServerDetail, isDemo: org?.isDemo ?? false };
}
