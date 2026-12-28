/** Ventes détaillées : clés, filtres, types des tableaux et agrégats partagés. Règles : voir `sales-detail.ts`. */
import { memoize } from "@/lib/cache/memo";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { serviceAt, type ServicePeriod } from "./service-periods";
import { normalizeLabelKey, type SaleLineInput } from "./sales-metrics-commun";

export interface DetailLineInput extends SaleLineInput {
  tableLabel?: string | null;
  lineRef?: string | null;
  productCode?: string | null;
}

/** Ce que lisent les tableaux : le reste (numéro de ligne, TVA, moyen de paiement) ne quitte pas la base (vitesse, tour 101). */
export type AnalysisLineInput = Omit<DetailLineInput, "id" | "vatRate" | "vatAmount" | "paymentMethod" | "lineRef">;

/** Filtres appliqués ligne à ligne (un ticket servi par deux serveurs est partagé entre eux). */
export interface SalesDetailFilters {
  service?: string | null;
  server?: string | null;
  channel?: string | null;
  table?: string | null;
  /** 1 = lundi … 7 = dimanche (ISO). */
  weekday?: number | null;
}

export const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;
export const CHANNEL_LABELS: Record<string, string> = {
  sur_place: "Sur place",
  emporter: "À emporter",
  livraison: "Livraison",
  click_collect: "Click and collect",
  autre: "Autre",
};

/** Jour ISO (1 = lundi) d'une date AAAA-MM-JJ, en UTC (date civile, sans fuseau). Demandé plusieurs fois par ligne vendue. */
export const isoWeekday = memoize((date: string): number => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
});

export const ticketKeyOf = (x: { establishmentId: string; businessDate: string; ticketRef: string }) =>
  `${x.establishmentId}|${x.businessDate}|${x.ticketRef.trim()}`;

const CLES = Symbol("clés de vente");
type Cles = { ticket: string; day: string };
/** Clés des tickets du dernier jour lu : les lignes arrivent jour après jour. */
let jourLu = { establishmentId: "", businessDate: "", day: "", tickets: new Map<string, Cles>() };

/**
 * Clés de ticket et de jour d'une ligne, gardées sur elle : chaque ligne est comptée dans huit tableaux de la page. Les
 * lignes d'un même ticket partagent les mêmes textes, que les ensembles de tickets reconnaissent sans les relire (vitesse,
 * tour 96 ; une table à part coûtait un cinquième du calcul). Une copie de ligne qui change de ticket ou de jour se fait donc
 * avant le premier comptage.
 */
export function keysOf(x: AnalysisLineInput & { [CLES]?: Cles }): Cles {
  const gardees = x[CLES];
  if (gardees) return gardees;
  const { establishmentId, businessDate, ticketRef } = x;
  if (jourLu.businessDate !== businessDate || jourLu.establishmentId !== establishmentId)
    jourLu = { establishmentId, businessDate, day: `${establishmentId}|${businessDate}`, tickets: new Map() };
  let k = jourLu.tickets.get(ticketRef);
  if (!k) {
    k = { ticket: ticketKeyOf(x), day: jourLu.day };
    jourLu.tickets.set(ticketRef, k);
  }
  return (x[CLES] = k);
}

/** Service d'une ligne : colonne « service » du fichier, sinon déduit de l'heure et des horaires réglés, sinon null. */
export function lineService(
  x: AnalysisLineInput,
  periods?: ReadonlyMap<string, readonly ServicePeriod[]>,
): string | null {
  const explicit = x.service?.trim();
  if (explicit) return explicit;
  const p = periods?.get(x.establishmentId);
  if (x.soldTime && p?.length) return serviceAt(p, x.soldTime);
  return null;
}

const keyOf = (s: string | null | undefined) => (s && s.trim() ? normalizeLabelKey(s) : null);

export function matchesFilters(
  x: AnalysisLineInput,
  f: SalesDetailFilters,
  periods?: ReadonlyMap<string, readonly ServicePeriod[]>,
): boolean {
  if (f.service && keyOf(lineService(x, periods)) !== normalizeLabelKey(f.service)) return false;
  if (f.server && keyOf(x.serverName) !== normalizeLabelKey(f.server)) return false;
  if (f.channel && (x.channel ?? "") !== f.channel) return false;
  if (f.table && keyOf(x.tableLabel) !== normalizeLabelKey(f.table)) return false;
  if (f.weekday && isoWeekday(x.businessDate) !== f.weekday) return false;
  return true;
}

export interface GroupRow {
  key: string;
  label: string;
  ht: Figure;
  ttc: Figure;
  sharePct: Figure;
  tickets: Figure;
  covers: Figure;
  averageTicketTtc: Figure;
  averageCoverTtc: Figure;
  items: Figure;
  itemsPerTicket: Figure;
  discountTtc: Figure;
  compTtc: Figure;
  discountRatePct: Figure;
  refundLines: Figure;
  /** Jours (ou services, selon le groupe) où la clé a des ventes. */
  days: Figure;
  /** CA HT moyen par jour de vente de la clé. */
  averageHtPerDay: Figure;
}
export interface GroupBreakdown {
  rows: GroupRow[];
  coverage: Figure;
}

export interface ProductRow {
  key: string;
  label: string;
  code: string | null;
  category: string | null;
  quantity: Figure;
  ht: Figure;
  ttc: Figure;
  sharePct: Figure;
  averagePriceTtc: Figure;
  tickets: Figure;
  attachRatePct: Figure;
  compTtc: Figure;
  discountTtc: Figure;
  previousHt: Figure;
  previousQuantity: Figure;
  rank: number;
  previousRank: number | null;
}

export interface HeatCell {
  weekday: number;
  hour: number;
  ht: Figure;
  averageHt: Figure;
  tickets: Figure;
}
export interface Heatmap {
  hours: number[];
  cells: HeatCell[];
  byWeekday: { weekday: number; label: string; ht: Figure; days: Figure; averageHt: Figure; tickets: Figure }[];
  coverage: Figure;
  max: string | null;
}

export interface TableRow extends GroupRow {
  occupations: Figure;
  rotation: Figure;
}

export interface SalesDetail {
  period: Period;
  previousPeriod: Period | null;
  filters: SalesDetailFilters;
  lineCount: number;
  v2Lines: number;
  kpis: {
    revenueHt: Figure;
    revenueTtc: Figure;
    tickets: Figure;
    averageTicketTtc: Figure;
    covers: Figure;
    averageCoverTtc: Figure;
    itemsPerTicket: Figure;
    discountsTtc: Figure;
    compsTtc: Figure;
    refundLines: Figure;
    refundsTtc: Figure;
  };
  previousKpis: SalesDetail["kpis"] | null;
  products: {
    rows: ProductRow[];
    coverage: Figure;
    /** Les 20 plus gros ; `goneCount` les compte tous. */
    gone: { key: string; label: string; previousHt: Figure; previousQuantity: Figure }[];
    goneCount: number;
    previousCoverage: Figure | null;
  };
  heatmap: Heatmap;
  services: GroupBreakdown;
  servers: GroupBreakdown | null;
  serverHidden: boolean;
  tables: { rows: TableRow[]; coverage: Figure; rotation: Figure };
  channels: GroupBreakdown;
  /** Valeurs proposées dans les filtres (libellés tels qu'importés). */
  options: { services: string[]; servers: string[]; channels: string[]; tables: string[] };
}

export const V2_MISSING = (col: string) =>
  `Votre fichier de caisse ne donne pas cette information : il faut la colonne ${col} (page « Import des ventes »).`;
/** Motif d'une part absente : la répartition n'a de sens que sur des ventes positives. */
export const PART_IMPOSSIBLE = "Part non calculable : le total est nul, ou l'une des lignes est négative.";
export const pct2 = (d: D) => d.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

export interface Ctx {
  period: Period;
  lastSyncAt: string | null;
  isDemo: boolean;
  now: string;
}

export function makeFig(c: Ctx, lines: readonly AnalysisLineInput[], period: Period) {
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = [...new Set(lines.map((x) => x.batchId))].map((id) => `import:${id}`);
  const status: DataStatus = lines.length ? weakestStatus(lines.map((x) => x.status)) : "missing";
  const noSales = ["Aucune vente importée sur la période (ou avec ces filtres)."];
  return (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    reliability: Reliability,
    formula: string,
    warnings: string[] = [],
  ): Figure => ({
    key,
    label,
    value,
    unit,
    period,
    lastSyncAt: c.lastSyncAt,
    computedAt: c.now,
    isDemo: c.isDemo,
    validation: "not_validated",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : reliability,
    formula,
    sources,
    evidence,
    warnings: value === null && lines.length === 0 ? noSales : warnings,
  });
}

export type Fig = ReturnType<typeof makeFig>;

/** Montant ou quantité négatif : seules les chaînes signées passent par decimal.js. */
const isNegative = (v: string) => v.includes("-") && toDecimal(v).isNegative() && !toDecimal(v).isZero();

/**
 * Agrégats d'un ensemble de lignes (tickets distincts, couverts par ticket, quantités, remises, offerts). La même ligne
 * passe par chaque tableau de la page : sommes en entiers exacts (`ExactSum`), même résultat qu'en decimal.js.
 */
export function aggregate(ls: readonly AnalysisLineInput[]) {
  const ht = new ExactSum(),
    ttc = new ExactSum(),
    disc = new ExactSum(),
    refunded = new ExactSum(),
    comp = new ExactSum(),
    qty = new ExactSum();
  let qtyLines = 0,
    discLines = 0,
    compLines = 0,
    refunds = 0,
    coverLines = 0,
    covers = 0;
  /** Tickets avec au moins un couvert. */
  const seated = new Set<string>();
  const discFiles = new Set<string>();
  const tickets = new Set<string>(),
    days = new Set<string>();
  for (const x of ls) {
    ht.add(x.amountHt);
    ttc.add(x.amountTtc);
    const k = keysOf(x);
    tickets.add(k.ticket);
    days.add(k.day);
    if (x.quantity) {
      qty.add(x.quantity);
      qtyLines++;
    }
    if (x.discountTtc !== null && x.discountTtc !== undefined) {
      disc.add(x.discountTtc);
      discFiles.add(x.batchId);
      discLines++;
    }
    if (x.compTtc !== null && x.compTtc !== undefined) {
      comp.add(x.compTtc);
      compLines++;
    }
    if (isNegative(x.amountTtc)) refunded.add(x.amountTtc);
    if (isNegative(x.amountTtc) || (x.quantity && isNegative(x.quantity))) refunds++;
    if (x.covers !== null && x.covers !== undefined) {
      coverLines++;
      covers += x.covers;
      if (x.covers > 0) seated.add(k.ticket);
    }
  }
  // Une seconde lecture seulement si une partie des lignes n'entre pas dans le calcul.
  const part = (keep: (x: AnalysisLineInput) => boolean) => {
    const sum = new ExactSum();
    for (const x of ls) if (keep(x)) sum.add(x.amountTtc);
    return sum.toMoney();
  };
  return {
    /** TTC des seuls tickets qui portent des couverts, et nombre des autres (bar, vente à emporter, ancien fichier). */
    seatedTtc: seated.size === tickets.size ? ttc.toMoney() : part((x) => seated.has(keysOf(x).ticket)),
    unseated: tickets.size - seated.size,
    /** TTC des fichiers qui donnent la remise : base du taux de remise. */
    discTtc: discLines === ls.length ? ttc.toMoney() : part((x) => discFiles.has(x.batchId)),
    ht: ht.toMoney(),
    ttc: ttc.toMoney(),
    disc: disc.toMoney(),
    comp: comp.toMoney(),
    qty: qty.toDecimal(),
    qtyLines,
    discLines,
    compLines,
    refunds,
    refunded: refunded.toMoney(),
    coverLines,
    covers,
    tickets: tickets.size,
    days: days.size,
    lines: ls.length,
  };
}
