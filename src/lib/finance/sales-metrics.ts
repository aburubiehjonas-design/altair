import { pluriel } from "@/lib/format/pluriel";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { type ServicePeriod } from "./service-periods";
import {
  type FamilyRulesInput,
  type SaleLineInput,
  type SalePaymentInput,
  type SalesMetrics,
  SALES_UNAVAILABLE,
  FAMILY_UNAVAILABLE,
  FAMILY_NO_RULES,
  ticketKey,
  salesScope,
} from "./sales-metrics-commun";
import { vatFigures } from "./sales-metrics-tva";
import { paymentFigures } from "./sales-metrics-paiements";
import { salesBreakdowns } from "./sales-metrics-repartition";
import { discountFigures } from "./sales-metrics-remises";

export function computeSalesMetrics(input: {
  period: Period;
  sales: readonly SaleLineInput[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
  payments?: readonly SalePaymentInput[];
  families?: FamilyRulesInput;
  servicePeriods?: ReadonlyMap<string, readonly ServicePeriod[]>;
  /** Détail par serveur (donnée personnelle de salarié) : seulement avec le droit « team.view ». */
  withServerDetail?: boolean;
}): SalesMetrics {
  const { period } = input;
  const s = input.sales.filter((x) => x.businessDate >= period.from && x.businessDate <= period.to);
  const pays = (input.payments ?? []).filter((x) => x.businessDate >= period.from && x.businessDate <= period.to);
  const scope = salesScope(s, input);
  const { none, fig } = scope;

  // Tickets : (établissement, date, référence) distincts (FIN-SALES-005 : numéros réels en v2)
  const tickets = new Set(s.map(ticketKey)).size;
  const ttc = s.reduce((a, x) => a.add(x.amountTtc), new ExactSum()).toMoney();
  const ht = s.reduce((a, x) => a.add(x.amountHt), new ExactSum()).toMoney();
  const v1Lines = s.filter((x) => (x.formatVersion ?? 1) !== 2).length;
  const refWarning =
    "Suppose que la colonne « reference » du fichier est un numéro de ticket : si elle identifie chaque ligne, le nombre de tickets est surestimé.";
  const allV2 = !none && v1Lines === 0;
  const mixed = v1Lines > 0 && v1Lines < s.length;
  const ticketReliability: Reliability = allV2 ? "high" : "medium";
  const ticketWarnings = allV2
    ? []
    : mixed
      ? [
          `${pluriel(v1Lines, "ligne")} au format v1 sur ${s.length} : pour elles, ${refWarning.charAt(0).toLowerCase()}${refWarning.slice(1)}`,
        ]
      : [refWarning];
  const ticketSuffix = allV2
    ? " — numéros de ticket réels (format v2)"
    : mixed
      ? " — numéros de ticket réels pour les lignes au format v2"
      : "";

  const {
    byCategory,
    byFamily,
    byHour,
    byService,
    byChannel,
    byServer,
    topProducts,
    serverHidden,
    hasServer,
    familiesConfigured,
  } = salesBreakdowns(scope, input);
  const { disc, comps, discountRatePct } = discountFigures(scope);

  const missingKeys = new Set<string>();
  if (!byHour.rows.length) missingKeys.add("hour");
  if (!byService.rows.length) missingKeys.add("service");
  if (!byChannel.rows.length) missingKeys.add("channel");
  if (!hasServer) missingKeys.add("server");
  if (disc.sum === null) missingKeys.add("discounts");
  if (comps.sum === null) missingKeys.add("comps");
  const unavailable = [
    ...SALES_UNAVAILABLE.filter((u) => missingKeys.has(u.key)).map((u) => ({ ...u })),
    ...(input.families && !familiesConfigured
      ? [{ ...(input.families.configured ? FAMILY_NO_RULES : FAMILY_UNAVAILABLE) }]
      : []),
  ];

  return {
    ...vatFigures(scope),
    tickets: fig(
      "tickets",
      "Nombre de tickets",
      none ? null : String(tickets),
      "count",
      ticketReliability,
      `Nombre de couples (établissement, date, référence) distincts${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketTtc: fig(
      "average_ticket_per_ticket_ttc",
      "Ticket moyen TTC",
      none || tickets === 0 ? null : ttc.div(tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA TTC ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketHt: fig(
      "average_ticket_per_ticket_ht",
      "Ticket moyen HT",
      none || tickets === 0 ? null : ht.div(tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA HT ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    ...paymentFigures(scope, pays, ttc, v1Lines),
    byCategory,
    byFamily,
    byHour,
    byService,
    byChannel,
    byServer,
    serverHidden,
    topProducts,
    discountsTtc: disc.ttc,
    discountsHt: disc.ht,
    compsTtc: comps.ttc,
    compsHt: comps.ht,
    discountRatePct,
    unavailable,
  };
}

/** Totaux de tickets calculés en base (TEC-001) : mêmes définitions que computeSalesMetrics, sans charger les lignes. */
export interface TicketTotals {
  /** Couples (établissement, date, référence sans espaces autour) distincts. */
  tickets: number;
  ttc: string;
  ht: string;
  lines: number;
  /** Lignes au format v1 (référence supposée être un numéro de ticket). */
  v1Lines: number;
  statuses: readonly DataStatus[];
  batchIds: readonly string[];
}

/**
 * Nombre de tickets et tickets moyens TTC et HT depuis des totaux agrégés en base : mêmes valeurs, mêmes formules,
 * mêmes avertissements que computeSalesMetrics (test d'équivalence). Sert au Centre de commande (3 périodes).
 */
export function ticketFiguresFromTotals(input: {
  period: Period;
  totals: TicketTotals;
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}): Pick<SalesMetrics, "tickets" | "averageTicketTtc" | "averageTicketHt"> {
  const { period, totals: t } = input;
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt: input.now ?? new Date().toISOString(),
    isDemo: input.isDemo,
    validation: "not_validated" as const,
  };
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = t.batchIds.map((b) => `import:${b}`);
  const none = t.lines === 0;
  const status: DataStatus = none ? "missing" : weakestStatus([...t.statuses]);
  const noSales = ["Aucune vente importée sur la période."];
  const fig = (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    reliability: Reliability,
    formula: string,
    warnings: string[],
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit,
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : reliability,
    formula,
    sources,
    evidence,
    warnings: value === null && none ? noSales : warnings,
  });
  const ttc = Money.of(t.ttc),
    ht = Money.of(t.ht);
  const refWarning =
    "Suppose que la colonne « reference » du fichier est un numéro de ticket : si elle identifie chaque ligne, le nombre de tickets est surestimé.";
  const allV2 = !none && t.v1Lines === 0;
  const mixed = t.v1Lines > 0 && t.v1Lines < t.lines;
  const ticketReliability: Reliability = allV2 ? "high" : "medium";
  const ticketWarnings = allV2
    ? []
    : mixed
      ? [
          `${pluriel(t.v1Lines, "ligne")} au format v1 sur ${t.lines} : pour elles, ${refWarning.charAt(0).toLowerCase()}${refWarning.slice(1)}`,
        ]
      : [refWarning];
  const ticketSuffix = allV2
    ? " — numéros de ticket réels (format v2)"
    : mixed
      ? " — numéros de ticket réels pour les lignes au format v2"
      : "";
  return {
    tickets: fig(
      "tickets",
      "Nombre de tickets",
      none ? null : String(t.tickets),
      "count",
      ticketReliability,
      `Nombre de couples (établissement, date, référence) distincts${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketTtc: fig(
      "average_ticket_per_ticket_ttc",
      "Ticket moyen TTC",
      none || t.tickets === 0 ? null : ttc.div(t.tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA TTC ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketHt: fig(
      "average_ticket_per_ticket_ht",
      "Ticket moyen HT",
      none || t.tickets === 0 ? null : ht.div(t.tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA HT ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
  };
}
