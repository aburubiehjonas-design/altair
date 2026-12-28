import { D } from "./decimal";
import { type Period } from "./data-status";
import { type ServicePeriod } from "./service-periods";
import { normalizeLabelKey } from "./sales-metrics-commun";
import {
  CHANNEL_LABELS,
  V2_MISSING,
  keysOf,
  lineService,
  makeFig,
  matchesFilters,
  type Ctx,
  type AnalysisLineInput,
  type SalesDetail,
  type SalesDetailFilters,
  type TableRow,
} from "./sales-detail-commun";
import { heatmapOf } from "./sales-detail-heures";
import { groupBy } from "./sales-detail-groupes";
import { kpisOf } from "./sales-detail-indicateurs";
import { productsOf } from "./sales-detail-produits";

export * from "./sales-detail-tickets";
export {
  type AnalysisLineInput,
  type DetailLineInput,
  type SalesDetailFilters,
  WEEKDAYS,
  CHANNEL_LABELS,
  isoWeekday,
  ticketKeyOf,
  type GroupBreakdown,
  type SalesDetail,
} from "./sales-detail-commun";

/**
 * Ventes détaillées (règles FIN-SALES-006 à 009, docs/regles/FINANCIAL_RULES.md §7 quater) : analyse par ticket, par produit, par
 * service, par heure et jour de semaine, par serveur, par table et par canal, à partir des seules lignes importées au
 * format ALTAIR v2 (ou v1 pour ce qui ne dépend pas du détail). Aucune valeur n'est inventée : un champ absent des
 * ventes de la période donne « Donnée manquante » avec son motif. Lecture seule : Cashpad reste la caisse officielle.
 */

type LabelOf = (x: AnalysisLineInput) => { key: string; label: string } | null;
const labelled = (v: string | null | undefined) => (v?.trim() ? { key: normalizeLabelKey(v), label: v.trim() } : null);
const serviceLabel = (x: AnalysisLineInput, periods?: ReadonlyMap<string, readonly ServicePeriod[]>) => {
  const s = lineService(x, periods);
  return s ? { key: normalizeLabelKey(s), label: s } : null;
};
const serverLabel: LabelOf = (x) => labelled(x.serverName);
const tableOf: LabelOf = (x) => labelled(x.tableLabel);

/** Valeurs proposées dans les filtres de Ventes détaillées et des Tickets, sans calculer les ventes elles-mêmes. */
export function salesDetailOptions(
  lines: readonly AnalysisLineInput[],
  periods: ReadonlyMap<string, readonly ServicePeriod[]> | undefined,
  withServerDetail: boolean,
): SalesDetail["options"] {
  const opt = (fn: LabelOf) => {
    const labels = new Map<string, string>();
    for (const x of lines) {
      const v = fn(x);
      if (v) labels.set(v.key, v.label);
    }
    return [...labels.values()].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
  };
  return {
    services: opt((x) => serviceLabel(x, periods)),
    servers: withServerDetail ? opt(serverLabel) : [],
    channels: [...new Set(lines.map((x) => x.channel).filter((v): v is string => !!v))].sort(),
    tables: opt(tableOf),
  };
}

export async function computeSalesDetail(input: {
  period: Period;
  previousPeriod?: Period | null;
  lines: readonly AnalysisLineInput[];
  previousLines?: readonly AnalysisLineInput[] | null;
  filters?: SalesDetailFilters;
  servicePeriods?: ReadonlyMap<string, readonly ServicePeriod[]>;
  /** Détail par serveur (donnée personnelle de salarié) : seulement avec le droit « team.view ». */
  withServerDetail?: boolean;
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
  /** Un an de caisse : entre deux tableaux, le serveur répond aux autres personnes (C13-210, `souffleur()`). */
  souffler?: () => Promise<void>;
}): Promise<SalesDetail> {
  const souffler = input.souffler ?? (async () => {});
  const c: Ctx = {
    period: input.period,
    lastSyncAt: input.lastSyncAt,
    isDemo: input.isDemo,
    now: input.now ?? new Date().toISOString(),
  };
  const filters = { ...(input.filters ?? {}) };
  if (!input.withServerDetail) filters.server = null;
  const sp = input.servicePeriods;
  const inPeriod = (p: Period) => (x: AnalysisLineInput) => x.businessDate >= p.from && x.businessDate <= p.to;
  const all = input.lines.filter(inPeriod(input.period));
  await souffler();
  const ls = all.filter((x) => matchesFilters(x, filters, sp));
  const prevP = input.previousPeriod ?? null;
  const prev =
    prevP && input.previousLines
      ? input.previousLines.filter(inPeriod(prevP)).filter((x) => matchesFilters(x, filters, sp))
      : null;
  await souffler();
  const fig = makeFig(c, ls, input.period);
  const figPrev = prevP && prev ? makeFig({ ...c, period: prevP }, prev, prevP) : null;

  const service = (x: AnalysisLineInput) => serviceLabel(x, sp),
    server = serverLabel,
    table = tableOf;
  const channel = (x: AnalysisLineInput) =>
    x.channel ? { key: x.channel, label: CHANNEL_LABELS[x.channel] ?? x.channel } : null;
  // « Midi » et « MIDI » : un seul service, comme dans le tableau « Par service » (C12-198).
  const occurrence = (x: AnalysisLineInput) => `${keysOf(x).day}|${service(x)?.key ?? ""}`;

  const tablesG = groupBy(fig, ls, "table", table, {
    formula: "colonne « table » du format v2",
    missing: V2_MISSING("« table »"),
    dayKey: occurrence,
    daysLabel: "Services occupés",
    order: (a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }),
  });
  await souffler();
  const tableRows: TableRow[] = tablesG.rows.map((r) => {
    const t = Number(r.tickets.value),
      o = Number(r.days.value);
    return {
      ...r,
      occupations: r.days,
      rotation: fig(
        `table_${r.key}_rotation`,
        `Rotation — table ${r.label}`,
        o ? new D(t).div(o).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
        "count",
        r.ht.reliability,
        "Tickets de la table ÷ services où elle a servi (jour × service)",
        ["Un ticket partagé ou transféré entre tables compte pour chaque table."],
      ),
    };
  });
  const tabled = ls.filter((x) => x.tableLabel?.trim());
  const occ = new Set(tabled.map((x) => `${normalizeLabelKey(x.tableLabel!)}|${occurrence(x)}`)).size;
  const tabTickets = new Set(tabled.map((x) => keysOf(x).ticket)).size;
  const rotation = fig(
    "tables_rotation",
    "Rotation moyenne des tables",
    occ ? new D(tabTickets).div(occ).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
    "count",
    tablesG.coverage.reliability,
    "Tickets avec table ÷ (table × jour × service) occupés",
    occ ? [] : [V2_MISSING("« table »")],
  );

  await souffler();
  const kpis = kpisOf(fig, ls);
  await souffler();
  const previousKpis = figPrev && prev ? kpisOf(figPrev, prev) : null;
  await souffler();
  const products = productsOf(fig, figPrev, ls, prev);
  await souffler();
  const heatmap = heatmapOf(fig, ls);
  await souffler();
  const services = groupBy(fig, ls, "service", service, {
    formula: "colonne « service », sinon heure et horaires réglés",
    missing: V2_MISSING("« service » ou « heure » avec des horaires de service réglés"),
    dayKey: occurrence,
    daysLabel: "Services",
  });
  await souffler();
  const servers = input.withServerDetail
    ? groupBy(fig, ls, "server", server, {
        formula: "colonne « serveur » du format v2",
        missing: V2_MISSING("« serveur »"),
      })
    : null;
  await souffler();
  const channels = groupBy(fig, ls, "channel", channel, {
    formula: "colonne « canal » du format v2",
    missing: V2_MISSING("« canal »"),
  });
  await souffler();
  const options = salesDetailOptions(all, sp, !!input.withServerDetail);
  await souffler();
  return {
    period: input.period,
    previousPeriod: prevP,
    filters,
    lineCount: ls.length,
    v2Lines: ls.filter((x) => x.formatVersion === 2).length,
    kpis,
    previousKpis,
    products,
    heatmap,
    services,
    servers,
    serverHidden: !input.withServerDetail,
    tables: { rows: tableRows, coverage: tablesG.coverage, rotation },
    channels,
    options,
  };
}
