import { memoize } from "@/lib/cache/memo";
import { accord, pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { allocate } from "./allocation";
import { SERVICE_DAY_START_HOUR, serviceAt, serviceMinutes, type ServicePeriod } from "./service-periods";
import {
  NOT_PROVIDED,
  coverageReliability,
  normalizeLabelKey,
  type SaleLineInput,
  type SalePaymentInput,
} from "./sales-metrics-commun";

/**
 * Ventes détaillées (règles FIN-SALES-006 à 009, docs/regles/FINANCIAL_RULES.md §7 quater) : analyse par ticket, par produit, par
 * service, par heure et jour de semaine, par serveur, par table et par canal, à partir des seules lignes importées au
 * format ALTAIR v2 (ou v1 pour ce qui ne dépend pas du détail). Aucune valeur n'est inventée : un champ absent des
 * ventes de la période donne « Donnée manquante » avec son motif. Lecture seule : Cashpad reste la caisse officielle.
 */
export interface DetailLineInput extends SaleLineInput {
  tableLabel?: string | null;
  lineRef?: string | null;
  productCode?: string | null;
}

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

/** Clés de ticket et de jour d'une ligne, gardées avec elle : chaque ligne est comptée dans huit tableaux de la page. */
const LINE_KEYS = new WeakMap<DetailLineInput, { ticket: string; day: string }>();
function keysOf(x: DetailLineInput) {
  let k = LINE_KEYS.get(x);
  if (!k) {
    k = { ticket: ticketKeyOf(x), day: `${x.establishmentId}|${x.businessDate}` };
    LINE_KEYS.set(x, k);
  }
  return k;
}

/** Service d'une ligne : colonne « service » du fichier, sinon déduit de l'heure et des horaires réglés, sinon null. */
export function lineService(
  x: DetailLineInput,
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
  x: DetailLineInput,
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

// ---------------------------------------------------------------------------------------------------------------
// Tickets (FIN-SALES-006)

export type TicketFlag = "refund" | "zero_total" | "comp" | "discount" | "payment_gap" | "multi_server" | "v1";
export const TICKET_FLAG_LABEL: Record<TicketFlag, string> = {
  refund: "Ligne négative (annulation ou remboursement)",
  zero_total: "Ticket à 0,00 €",
  comp: "Offert",
  discount: "Remise",
  payment_gap: "Paiements ≠ total du ticket",
  multi_server: "Plusieurs serveurs",
  v1: "Format v1 (référence supposée être un ticket)",
};

export interface TicketLine {
  id: string;
  lineRef: string | null;
  soldTime: string | null;
  product: string | null;
  productCode: string | null;
  category: string | null;
  quantity: string | null;
  amountHt: string;
  vatRate: string;
  vatAmount: string;
  amountTtc: string;
  discountTtc: string | null;
  compTtc: string | null;
  serverName: string | null;
  tableLabel: string | null;
  channel: string | null;
  service: string | null;
  status: DataStatus;
  batchId: string;
}

export interface Ticket {
  key: string;
  establishmentId: string;
  businessDate: string;
  ticketRef: string;
  /** Première heure du ticket (HH:MM) ou null. */
  time: string | null;
  service: string | null;
  servers: string[];
  table: string | null;
  channel: string | null;
  covers: number | null;
  /** Σ quantités, null si une ligne n'en porte pas. */
  items: string | null;
  ht: string;
  ttc: string;
  vat: string;
  discountTtc: string | null;
  compTtc: string | null;
  payments: { method: string; amountTtc: string }[];
  /** Mode porté par les lignes quand il n'y a pas de ligne de paiement. */
  lineMethods: string[];
  paymentGapTtc: string | null;
  flags: TicketFlag[];
  formatVersion: number;
  status: DataStatus;
  batchIds: string[];
  lines: TicketLine[];
}

/** Rang d'une heure dans la journée de service ; sans heure : `missing`. */
const timeRank = (t: string | null | undefined, missing: number) => (t ? serviceMinutes(t) : missing);

const sumOpt = (vals: (string | null | undefined)[]): string | null => {
  const present = vals.filter((v): v is string => v !== null && v !== undefined);
  return present.length ? Money.sum(present.map((v) => Money.of(v))).toFixed() : null;
};

/**
 * Regroupe les lignes par ticket (établissement, date, numéro). Les lignes de paiement du format v2 sont rattachées à
 * leur ticket ; leur somme est comparée au total TTC (l'import refuse déjà un écart : un écart ici signale un ticket
 * dont une partie a été annulée ou importée séparément).
 */
export function buildTickets(
  lines: readonly DetailLineInput[],
  payments: readonly SalePaymentInput[] = [],
  periods?: ReadonlyMap<string, readonly ServicePeriod[]>,
): Ticket[] {
  const map = new Map<string, DetailLineInput[]>();
  for (const x of lines) {
    const k = ticketKeyOf(x);
    const cur = map.get(k);
    if (cur) cur.push(x);
    else map.set(k, [x]);
  }
  const pays = new Map<string, SalePaymentInput[]>();
  for (const p of payments) {
    const k = ticketKeyOf(p);
    const cur = pays.get(k);
    if (cur) cur.push(p);
    else pays.set(k, [p]);
  }
  const out: Ticket[] = [];
  for (const [key, ls] of map) {
    const sorted = [...ls].sort(
      (a, b) =>
        timeRank(a.soldTime, Infinity) - timeRank(b.soldTime, Infinity) ||
        (a.lineRef ?? "").localeCompare(b.lineRef ?? "", "fr", { numeric: true }),
    );
    const first = sorted[0]!;
    const ht = Money.sum(ls.map((x) => Money.of(x.amountHt)));
    const ttc = Money.sum(ls.map((x) => Money.of(x.amountTtc)));
    const vat = Money.sum(ls.map((x) => Money.of(x.vatAmount)));
    const servers = [
      ...new Map(
        ls.filter((x) => x.serverName?.trim()).map((x) => [normalizeLabelKey(x.serverName!), x.serverName!.trim()]),
      ).values(),
    ];
    const covered = ls.filter((x) => x.covers !== null && x.covers !== undefined);
    const qtyAll = ls.every((x) => x.quantity);
    const p = pays.get(key) ?? [];
    const paid = p.length ? Money.sum(p.map((x) => Money.of(x.amountTtc))) : null;
    const gap = paid ? paid.sub(ttc) : null;
    const discount = sumOpt(ls.map((x) => x.discountTtc));
    const comp = sumOpt(ls.map((x) => x.compTtc));
    const v = Math.max(...ls.map((x) => x.formatVersion ?? 1));
    const flags: TicketFlag[] = [];
    if (
      ls.some(
        (x) => Money.of(x.amountTtc).isNegative() || (x.quantity && toDecimal(x.quantity, "quantité").isNegative()),
      )
    )
      flags.push("refund");
    if (ttc.isZero()) flags.push("zero_total");
    if (comp && !Money.of(comp).isZero()) flags.push("comp");
    if (discount && !Money.of(discount).isZero()) flags.push("discount");
    if (gap && !gap.round().isZero()) flags.push("payment_gap");
    if (servers.length > 1) flags.push("multi_server");
    if (v !== 2) flags.push("v1");
    const firstWith = <K extends keyof DetailLineInput>(k: K) =>
      sorted.find((x) => x[k] !== null && x[k] !== undefined && String(x[k]).trim() !== "")?.[k] ?? null;
    out.push({
      key,
      establishmentId: first.establishmentId,
      businessDate: first.businessDate,
      ticketRef: first.ticketRef.trim(),
      time: first.soldTime ? first.soldTime.slice(0, 5) : null,
      service: sorted.map((x) => lineService(x, periods)).find((s) => s) ?? null,
      servers,
      table: (firstWith("tableLabel") as string | null) ?? null,
      channel: (firstWith("channel") as string | null) ?? null,
      covers: covered.length ? covered.reduce((a, x) => a + (x.covers ?? 0), 0) : null,
      items: qtyAll ? ls.reduce((a, x) => a.plus(toDecimal(x.quantity!, "quantité")), new D(0)).toFixed(3) : null,
      ht: ht.toFixed(),
      ttc: ttc.toFixed(),
      vat: vat.toFixed(),
      discountTtc: discount,
      compTtc: comp,
      payments: p.map((x) => ({ method: x.method, amountTtc: Money.of(x.amountTtc).toFixed() })),
      lineMethods: [...new Set(ls.map((x) => x.paymentMethod?.trim()).filter((m): m is string => !!m))],
      paymentGapTtc: gap ? gap.toFixed() : null,
      flags,
      formatVersion: v,
      status: weakestStatus(ls.map((x) => x.status)),
      batchIds: [...new Set(ls.map((x) => x.batchId))],
      lines: sorted.map((x) => ({
        id: x.id,
        lineRef: x.lineRef ?? null,
        soldTime: x.soldTime ? x.soldTime.slice(0, 5) : null,
        product: x.product ?? null,
        productCode: x.productCode ?? null,
        category: x.category ?? null,
        quantity: x.quantity ?? null,
        amountHt: Money.of(x.amountHt).toFixed(),
        vatRate: x.vatRate,
        vatAmount: Money.of(x.vatAmount).toFixed(),
        amountTtc: Money.of(x.amountTtc).toFixed(),
        discountTtc: x.discountTtc ? Money.of(x.discountTtc).toFixed() : null,
        compTtc: x.compTtc ? Money.of(x.compTtc).toFixed() : null,
        serverName: x.serverName ?? null,
        tableLabel: x.tableLabel ?? null,
        channel: x.channel ?? null,
        service: lineService(x, periods),
        status: x.status,
        batchId: x.batchId,
      })),
    });
  }
  return out.sort(
    (a, b) =>
      b.businessDate.localeCompare(a.businessDate) ||
      timeRank(b.time, -1) - timeRank(a.time, -1) ||
      b.ticketRef.localeCompare(a.ticketRef, "fr", { numeric: true }),
  );
}

export type TicketSort = "recent" | "amount_desc" | "amount_asc" | "discount";
export interface TicketQuery extends SalesDetailFilters {
  search?: string | null;
  flag?: TicketFlag | null;
  sort?: TicketSort;
  page?: number;
  pageSize?: number;
}

/** Recherche, tri et pagination des tickets (numéro, produit ou code article ; indicateur ; filtres). */
export function queryTickets(
  tickets: readonly Ticket[],
  q: TicketQuery,
  periods?: ReadonlyMap<string, readonly ServicePeriod[]>,
) {
  const needle = q.search?.trim() ? normalizeLabelKey(q.search) : null;
  const filtered = tickets.filter((t) => {
    if (q.flag && !t.flags.includes(q.flag)) return false;
    const f: SalesDetailFilters = {
      service: q.service,
      server: q.server,
      channel: q.channel,
      table: q.table,
      weekday: q.weekday,
    };
    if (
      (f.service || f.server || f.channel || f.table || f.weekday) &&
      !t.lines.some((l) =>
        matchesFilters(
          {
            ...l,
            id: l.id,
            establishmentId: t.establishmentId,
            businessDate: t.businessDate,
            ticketRef: t.ticketRef,
            covers: null,
            paymentMethod: null,
            status: l.status,
            batchId: l.batchId,
          },
          f,
          periods,
        ),
      )
    )
      return false;
    if (
      needle &&
      !normalizeLabelKey(t.ticketRef).includes(needle) &&
      !t.lines.some(
        (l) =>
          (l.product && normalizeLabelKey(l.product).includes(needle)) ||
          (l.productCode && normalizeLabelKey(l.productCode).includes(needle)),
      )
    )
      return false;
    return true;
  });
  const sort = q.sort ?? "recent";
  const amount = (t: Ticket) => Money.of(t.ttc);
  const sorted =
    sort === "recent"
      ? filtered
      : [...filtered].sort((a, b) => {
          if (sort === "amount_desc") return amount(b).compare(amount(a));
          if (sort === "amount_asc") return amount(a).compare(amount(b));
          return Money.of(b.discountTtc ?? "0")
            .add(Money.of(b.compTtc ?? "0"))
            .compare(Money.of(a.discountTtc ?? "0").add(Money.of(a.compTtc ?? "0")));
        });
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(q.page ?? 1, 1), pages);
  return { total: sorted.length, page, pages, pageSize, rows: sorted.slice((page - 1) * pageSize, page * pageSize) };
}

// ---------------------------------------------------------------------------------------------------------------
// Analyse (FIN-SALES-007 à 009)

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

const V2_MISSING = (col: string) =>
  `Votre fichier de caisse ne donne pas cette information : il faut la colonne ${col} (Ventes › Formats acceptés).`;
const pct2 = (d: D) => d.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

interface Ctx {
  period: Period;
  lastSyncAt: string | null;
  isDemo: boolean;
  now: string;
}

function makeFig(c: Ctx, lines: readonly DetailLineInput[], period: Period) {
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = [...new Set(lines.map((x) => `import:${x.batchId}`))];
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

type Fig = ReturnType<typeof makeFig>;

/** Montant ou quantité négatif : seules les chaînes signées passent par decimal.js. */
const isNegative = (v: string) => v.includes("-") && toDecimal(v).isNegative() && !toDecimal(v).isZero();

/**
 * Agrégats d'un ensemble de lignes (tickets distincts, couverts par ticket, quantités, remises, offerts). La même ligne
 * passe par chaque tableau de la page : sommes en entiers exacts (`ExactSum`), même résultat qu'en decimal.js.
 */
function aggregate(ls: readonly DetailLineInput[]) {
  const ht = new ExactSum(),
    ttc = new ExactSum(),
    disc = new ExactSum(),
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
    if (isNegative(x.amountTtc) || (x.quantity && isNegative(x.quantity))) refunds++;
    if (x.covers !== null && x.covers !== undefined) {
      coverLines++;
      covers += x.covers;
      if (x.covers > 0) seated.add(k.ticket);
    }
  }
  // Une seconde lecture seulement si une partie des lignes n'entre pas dans le calcul.
  const part = (keep: (x: DetailLineInput) => boolean) => {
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
    coverLines,
    covers,
    tickets: tickets.size,
    days: days.size,
    lines: ls.length,
  };
}

function kpisOf(fig: Fig, ls: readonly DetailLineInput[]): SalesDetail["kpis"] {
  const a = aggregate(ls);
  const v1 = ls.filter((x) => (x.formatVersion ?? 1) !== 2).length;
  const ticketRel: Reliability = v1 === 0 ? "high" : "medium";
  const ticketWarn = v1
    ? [`${pluriel(v1, "ligne")} au format v1 : leur colonne « reference » est supposée être un numéro de ticket.`]
    : [];
  const none = ls.length === 0;
  const avgTicket = !none && a.tickets > 0 ? a.ttc.div(a.tickets).round().toFixed() : null;
  const coversKnown = a.coverLines > 0;
  const avgCover = coversKnown && a.covers > 0 ? a.seatedTtc.div(a.covers).round().toFixed() : null;
  const allQty = a.qtyLines === a.lines && a.lines > 0;
  return {
    revenueHt: fig(
      "detail_revenue_ht",
      "CA HT",
      none ? null : a.ht.toFixed(),
      "EUR",
      "high",
      "Σ montant HT des lignes de vente retenues",
    ),
    revenueTtc: fig(
      "detail_revenue_ttc",
      "CA TTC",
      none ? null : a.ttc.toFixed(),
      "EUR",
      "high",
      "Σ montant TTC des lignes de vente retenues",
    ),
    tickets: fig(
      "detail_tickets",
      "Tickets",
      none ? null : String(a.tickets),
      "count",
      ticketRel,
      "Nombre de couples (établissement, date, numéro de ticket) distincts",
      ticketWarn,
    ),
    averageTicketTtc: fig(
      "detail_avg_ticket",
      "Ticket moyen TTC",
      avgTicket,
      "EUR",
      ticketRel,
      "CA TTC ÷ nombre de tickets, arrondi au centime",
      ticketWarn,
    ),
    covers: fig(
      "detail_covers",
      "Couverts",
      coversKnown ? String(a.covers) : null,
      "count",
      "high",
      "Σ couverts déclarés par ticket",
      coversKnown ? [] : ["Couverts absents des ventes importées : Donnée manquante."],
    ),
    averageCoverTtc: fig(
      "detail_avg_cover",
      "Dépense moyenne par couvert TTC",
      avgCover,
      "EUR",
      coversKnown ? (a.unseated ? "medium" : ticketRel) : "none",
      "CA TTC des tickets avec couverts ÷ couverts, arrondi au centime",
      coversKnown
        ? a.unseated
          ? [`${pluriel(a.unseated, "ticket")} sans couverts (bar, vente à emporter) : hors de ce calcul.`]
          : []
        : ["Couverts absents des ventes importées : Donnée manquante."],
    ),
    itemsPerTicket: fig(
      "detail_items_per_ticket",
      "Articles par ticket",
      allQty && a.tickets ? a.qty.div(a.tickets).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
      "count",
      "high",
      "Σ quantités ÷ nombre de tickets",
      allQty ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
    ),
    discountsTtc: fig(
      "detail_discounts",
      "Remises TTC",
      a.discLines ? a.disc.toFixed() : null,
      "EUR",
      coverageReliability(new D(a.discLines).div(Math.max(a.lines, 1))),
      "Somme des remises TTC des lignes (déjà déduite du CA)",
      a.discLines ? [] : [V2_MISSING("« remise_ttc »")],
    ),
    compsTtc: fig(
      "detail_comps",
      "Offerts TTC (valeur carte)",
      a.compLines ? a.comp.toFixed() : null,
      "EUR",
      coverageReliability(new D(a.compLines).div(Math.max(a.lines, 1))),
      "Somme des offerts TTC des lignes (hors CA)",
      a.compLines ? [] : [V2_MISSING("« offert_ttc »")],
    ),
    refundLines: fig(
      "detail_refunds",
      "Lignes négatives (annulations, remboursements)",
      none ? null : String(a.refunds),
      "count",
      "high",
      "Nombre de lignes dont le montant TTC ou la quantité est négatif",
    ),
  };
}

function groupBy(
  fig: Fig,
  ls: readonly DetailLineInput[],
  prefix: string,
  keyFn: (x: DetailLineInput) => { key: string; label: string } | null,
  opts: {
    formula: string;
    missing: string;
    order?: (a: GroupRow, b: GroupRow) => number;
    dayKey?: (x: DetailLineInput) => string;
    daysLabel?: string;
  },
): GroupBreakdown {
  const map = new Map<string, { label: string; lines: DetailLineInput[] }>();
  const knownSum = new ExactSum(),
    allSum = new ExactSum();
  let known = 0;
  for (const x of ls) {
    const k = keyFn(x);
    allSum.addAbs(x.amountHt);
    if (!k) continue;
    knownSum.addAbs(x.amountHt);
    known++;
    const cur = map.get(k.key);
    if (cur) cur.lines.push(x);
    else map.set(k.key, { label: k.label, lines: [x] });
  }
  if (!known)
    return {
      rows: [],
      coverage: fig(`${prefix}_coverage`, "Couverture", null, "percent", "none", opts.formula, [opts.missing]),
    };
  const knownAbs = knownSum.toDecimal(),
    allAbs = allSum.toDecimal();
  const cov = allAbs.isZero() ? new D(known).div(ls.length) : knownAbs.div(allAbs);
  const rel = coverageReliability(cov);
  const warn = cov.lt(1)
    ? [
        `${pct2(new D(1).minus(cov)).replace(".", ",")} % du CA HT sans cette information (« ${NOT_PROVIDED} ») : exclu de ce tableau.`,
      ]
    : [];
  const entries = [...map.entries()].map(([key, v]) => ({
    key,
    label: v.label,
    lines: v.lines,
    a: aggregate(v.lines),
  }));
  const total = Money.sum(entries.map((e) => e.a.ht));
  const shareable = entries.every((e) => !e.a.ht.isNegative()) && !total.isZero() && !total.isNegative();
  entries.sort((x, y) => y.a.ht.compare(x.a.ht) || x.label.localeCompare(y.label, "fr"));
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map((e) => e.a.ht.amount),
      )
    : null;
  const rows = entries.map((e, i) => {
    const id = `${prefix}_${e.key}`;
    const days = opts.dayKey ? new Set(e.lines.map(opts.dayKey)).size : e.a.days;
    const allQty = e.a.qtyLines === e.a.lines;
    const discBase = e.a.discTtc.add(e.a.disc);
    return {
      key: e.key,
      label: e.label,
      ht: fig(
        `${id}_ht`,
        `CA HT — ${e.label}`,
        e.a.ht.toFixed(),
        "EUR",
        rel,
        `Σ montant HT des lignes « ${e.label} » (${opts.formula})`,
        warn,
      ),
      ttc: fig(
        `${id}_ttc`,
        `CA TTC — ${e.label}`,
        e.a.ttc.toFixed(),
        "EUR",
        rel,
        `Σ montant TTC des lignes « ${e.label} »`,
        warn,
      ),
      sharePct: fig(
        `${id}_share`,
        `Part du CA HT — ${e.label}`,
        shares ? shares[i]!.toFixed() : null,
        "percent",
        rel,
        "CA HT de la ligne ÷ CA HT renseigné × 100, réparti au centième (plus fort reste)",
        shares ? warn : ["Part non calculable : total ou ligne négatif."],
      ),
      tickets: fig(
        `${id}_tickets`,
        `Tickets — ${e.label}`,
        String(e.a.tickets),
        "count",
        rel,
        "Tickets distincts ayant au moins une ligne de ce groupe (un ticket partagé compte dans chaque groupe)",
      ),
      covers: fig(
        `${id}_covers`,
        `Couverts — ${e.label}`,
        e.a.coverLines ? String(e.a.covers) : null,
        "count",
        rel,
        "Σ couverts déclarés (portés par la première ligne du ticket)",
        e.a.coverLines ? [] : ["Couverts absents : Donnée manquante."],
      ),
      averageTicketTtc: fig(
        `${id}_avg_ticket`,
        `Ticket moyen TTC — ${e.label}`,
        e.a.tickets ? e.a.ttc.div(e.a.tickets).round().toFixed() : null,
        "EUR",
        rel,
        "CA TTC du groupe ÷ tickets du groupe, arrondi au centime",
      ),
      averageCoverTtc: fig(
        `${id}_avg_cover`,
        `Dépense par couvert TTC — ${e.label}`,
        e.a.coverLines && e.a.covers > 0 ? e.a.seatedTtc.div(e.a.covers).round().toFixed() : null,
        "EUR",
        "medium",
        "CA TTC des tickets avec couverts ÷ couverts du groupe, arrondi au centime",
        e.a.coverLines ? [] : ["Couverts absents : Donnée manquante."],
      ),
      items: fig(
        `${id}_items`,
        `Articles — ${e.label}`,
        allQty ? e.a.qty.toFixed(3) : null,
        "count",
        rel,
        "Σ quantités",
        allQty ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
      ),
      itemsPerTicket: fig(
        `${id}_ipt`,
        `Articles par ticket — ${e.label}`,
        allQty && e.a.tickets ? e.a.qty.div(e.a.tickets).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
        "count",
        rel,
        "Σ quantités ÷ tickets du groupe",
        allQty ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
      ),
      discountTtc: fig(
        `${id}_disc`,
        `Remises TTC — ${e.label}`,
        e.a.discLines ? e.a.disc.toFixed() : null,
        "EUR",
        rel,
        "Σ remise_ttc",
        e.a.discLines ? [] : [V2_MISSING("« remise_ttc »")],
      ),
      compTtc: fig(
        `${id}_comp`,
        `Offerts TTC — ${e.label}`,
        e.a.compLines ? e.a.comp.toFixed() : null,
        "EUR",
        rel,
        "Σ offert_ttc (valeur carte, hors CA)",
        e.a.compLines ? [] : [V2_MISSING("« offert_ttc »")],
      ),
      discountRatePct: fig(
        `${id}_disc_rate`,
        `Taux de remise — ${e.label}`,
        e.a.discLines && !discBase.isZero() && !discBase.isNegative()
          ? e.a.disc.div(discBase.amount).mul(100).round().toFixed()
          : null,
        "percent",
        rel,
        "Remises TTC ÷ (CA TTC + remises TTC) × 100, sur les fichiers qui donnent la remise, arrondi au centième",
        e.a.discLines ? [] : [V2_MISSING("« remise_ttc »")],
      ),
      refundLines: fig(
        `${id}_refunds`,
        `Lignes négatives — ${e.label}`,
        String(e.a.refunds),
        "count",
        rel,
        "Lignes dont le montant TTC ou la quantité est négatif",
      ),
      days: fig(
        `${id}_days`,
        `${opts.daysLabel ?? "Jours de vente"} — ${e.label}`,
        String(days),
        "count",
        rel,
        opts.dayKey
          ? `${opts.daysLabel ?? "Occurrences"} distinctes avec au moins une vente`
          : "Jours (par établissement) avec au moins une vente du groupe",
      ),
      averageHtPerDay: fig(
        `${id}_avg_day`,
        `CA HT moyen par ${opts.daysLabel ? "occurrence" : "jour de vente"} — ${e.label}`,
        days ? e.a.ht.div(days).round().toFixed() : null,
        "EUR",
        rel,
        `CA HT du groupe ÷ ${opts.daysLabel ?? "jours de vente"}, arrondi au centime`,
      ),
    };
  });
  if (opts.order) rows.sort(opts.order);
  return {
    rows,
    coverage: fig(
      `${prefix}_coverage`,
      "Couverture",
      pct2(cov),
      "percent",
      rel,
      "CA HT (valeur absolue) des lignes renseignées ÷ CA HT total (valeur absolue) × 100",
      warn,
    ),
  };
}

function productsOf(
  fig: Fig,
  figPrev: Fig | null,
  ls: readonly DetailLineInput[],
  prev: readonly DetailLineInput[] | null,
) {
  type Acc = {
    label: string;
    code: string | null;
    category: string | null;
    ht: ExactSum;
    ttc: ExactSum;
    qty: ExactSum;
    qtyLines: number;
    lines: number;
    tickets: Set<string>;
    comp: ExactSum;
    compLines: number;
    disc: ExactSum;
    discLines: number;
  };
  const collect = (src: readonly DetailLineInput[]) => {
    const m = new Map<string, Acc>();
    for (const x of src) {
      if (!x.product?.trim()) continue;
      const k = normalizeLabelKey(x.product);
      const cur = m.get(k) ?? {
        label: x.product.trim(),
        code: null,
        category: null,
        ht: new ExactSum(),
        ttc: new ExactSum(),
        qty: new ExactSum(),
        qtyLines: 0,
        lines: 0,
        tickets: new Set<string>(),
        comp: new ExactSum(),
        compLines: 0,
        disc: new ExactSum(),
        discLines: 0,
      };
      cur.ht.add(x.amountHt);
      cur.ttc.add(x.amountTtc);
      cur.lines++;
      if (x.quantity) {
        cur.qty.add(x.quantity);
        cur.qtyLines++;
      }
      if (x.compTtc !== null && x.compTtc !== undefined) {
        cur.comp.add(x.compTtc);
        cur.compLines++;
      }
      if (x.discountTtc !== null && x.discountTtc !== undefined) {
        cur.disc.add(x.discountTtc);
        cur.discLines++;
      }
      cur.tickets.add(keysOf(x).ticket);
      cur.code ??= x.productCode?.trim() || null;
      cur.category ??= x.category?.trim() || null;
      m.set(k, cur);
    }
    return new Map(
      [...m].map(([k, v]) => [
        k,
        {
          ...v,
          ht: v.ht.toMoney(),
          ttc: v.ttc.toMoney(),
          qty: v.qty.toDecimal(),
          comp: v.comp.toMoney(),
          disc: v.disc.toMoney(),
        },
      ]),
    );
  };
  const cur = collect(ls);
  const before = prev && prev.some((x) => x.product?.trim()) ? collect(prev) : null;
  const withProduct = ls.filter((x) => x.product?.trim()).length;
  if (!withProduct) {
    return {
      rows: [] as ProductRow[],
      coverage: fig(
        "products_coverage",
        "Couverture produits",
        null,
        "percent",
        "none",
        "Lignes avec produit ÷ lignes",
        [V2_MISSING("« produit »")],
      ),
      gone: [],
      goneCount: 0,
      previousCoverage: null,
    };
  }
  // Un ticket sans aucun produit nommé (ancien fichier) ne dit pas s'il contenait celui-ci : hors du taux de présence.
  const allTickets = new Set(ls.filter((x) => x.product?.trim()).map((x) => keysOf(x).ticket)).size;
  const cov = new D(withProduct).div(ls.length);
  const rel = coverageReliability(cov);
  const covWarn = cov.lt(1)
    ? [
        `${pluriel(ls.length - withProduct, "ligne")} sans produit : ${accord(ls.length - withProduct, "exclue")} du classement.`,
      ]
    : [];
  const entries = [...cur.entries()].sort(
    (a, b) => b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr"),
  );
  const total = Money.sum(entries.map(([, v]) => v.ht));
  const shareable = entries.every(([, v]) => !v.ht.isNegative()) && !total.isZero() && !total.isNegative();
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map(([, v]) => v.ht.amount),
      )
    : null;
  const prevRank = before
    ? new Map(
        [...before.entries()]
          .sort((a, b) => b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr"))
          .map(([k], i) => [k, i + 1]),
      )
    : null;
  const pf = figPrev ?? fig;
  const rows: ProductRow[] = entries.map(([k, v], i) => {
    const id = `product_${k}`;
    const p = before?.get(k);
    const qtyOk = v.qtyLines === v.lines;
    return {
      key: k,
      label: v.label,
      code: v.code,
      category: v.category,
      rank: i + 1,
      previousRank: prevRank?.get(k) ?? null,
      quantity: fig(
        `${id}_qty`,
        `Quantité — ${v.label}`,
        v.qtyLines ? v.qty.toFixed(3) : null,
        "count",
        qtyOk ? rel : "low",
        "Σ quantité des lignes",
        v.qtyLines === 0
          ? [V2_MISSING("« quantite »")]
          : qtyOk
            ? []
            : [`${pluriel(v.lines - v.qtyLines, "ligne")} sans quantité : total sous-estimé.`],
      ),
      ht: fig(
        `${id}_ht`,
        `CA HT — ${v.label}`,
        v.ht.toFixed(),
        "EUR",
        rel,
        `Σ montant HT des lignes « ${v.label} »`,
        covWarn,
      ),
      ttc: fig(
        `${id}_ttc`,
        `CA TTC — ${v.label}`,
        v.ttc.toFixed(),
        "EUR",
        rel,
        `Σ montant TTC des lignes « ${v.label} »`,
        covWarn,
      ),
      sharePct: fig(
        `${id}_share`,
        `Part du CA HT produits — ${v.label}`,
        shares ? shares[i]!.toFixed() : null,
        "percent",
        rel,
        "CA HT du produit ÷ CA HT des lignes avec produit × 100, réparti au centième (plus fort reste)",
        shares ? covWarn : ["Part non calculable : total ou produit négatif."],
      ),
      averagePriceTtc: fig(
        `${id}_avg_price`,
        `Prix moyen encaissé TTC — ${v.label}`,
        qtyOk && !v.qty.isZero() ? v.ttc.div(v.qty).round().toFixed() : null,
        "EUR",
        rel,
        "CA TTC ÷ quantité (après remises ; les offerts le font baisser), arrondi au centime",
        qtyOk ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
      ),
      tickets: fig(
        `${id}_tickets`,
        `Tickets — ${v.label}`,
        String(v.tickets.size),
        "count",
        rel,
        "Tickets distincts contenant le produit",
      ),
      attachRatePct: fig(
        `${id}_attach`,
        `Taux de présence — ${v.label}`,
        allTickets
          ? new D(v.tickets.size).div(allTickets).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
          : null,
        "percent",
        rel,
        "Tickets contenant le produit ÷ tickets dont les produits sont connus × 100",
      ),
      compTtc: fig(
        `${id}_comp`,
        `Offerts TTC — ${v.label}`,
        v.compLines ? v.comp.toFixed() : null,
        "EUR",
        rel,
        "Σ offert_ttc (valeur carte)",
        v.compLines ? [] : [V2_MISSING("« offert_ttc »")],
      ),
      discountTtc: fig(
        `${id}_disc`,
        `Remises TTC — ${v.label}`,
        v.discLines ? v.disc.toFixed() : null,
        "EUR",
        rel,
        "Σ remise_ttc",
        v.discLines ? [] : [V2_MISSING("« remise_ttc »")],
      ),
      previousHt: pf(
        `${id}_prev_ht`,
        `CA HT période de comparaison — ${v.label}`,
        before ? (p ? p.ht.toFixed() : "0.00") : null,
        "EUR",
        rel,
        "Σ montant HT du produit sur la période de comparaison (0 si aucune vente alors que la période a des ventes avec produit)",
        before ? [] : ["Aucune vente avec produit sur la période de comparaison : Donnée manquante."],
      ),
      previousQuantity: pf(
        `${id}_prev_qty`,
        `Quantité période de comparaison — ${v.label}`,
        before ? (p ? (p.qtyLines ? p.qty.toFixed(3) : null) : "0.000") : null,
        "count",
        rel,
        "Σ quantité du produit sur la période de comparaison",
        before ? [] : ["Aucune vente avec produit sur la période de comparaison : Donnée manquante."],
      ),
    };
  });
  const goneAll = before ? [...before.entries()].filter(([k]) => !cur.has(k)) : [];
  // Période de comparaison en partie sans nom de produit : les évolutions partent d'un chiffre trop bas.
  const prevNamed = prev ? prev.filter((x) => x.product?.trim()).length : 0;
  const prevCov = prev && before ? new D(prevNamed).div(prev.length) : null;
  const previousCoverage = prevCov
    ? pf(
        "products_previous_coverage",
        "Couverture produits, période de comparaison",
        pct2(prevCov),
        "percent",
        coverageReliability(prevCov),
        "Lignes avec produit ÷ lignes × 100",
        prevCov.lt(1)
          ? [
              `Période de comparaison : ${pluriel(prev!.length - prevNamed, "ligne")} sans produit. Les évolutions peuvent paraître trop fortes.`,
            ]
          : [],
      )
    : null;
  const gone = before
    ? goneAll
        .sort((a, b) => b[1].ht.compare(a[1].ht))
        .slice(0, 20)
        .map(([k, v]) => ({
          key: k,
          label: v.label,
          previousHt: pf(
            `gone_${k}_ht`,
            `CA HT période de comparaison — ${v.label}`,
            v.ht.toFixed(),
            "EUR",
            "high",
            "Σ montant HT du produit sur la période de comparaison ; aucune vente sur la période analysée",
          ),
          previousQuantity: pf(
            `gone_${k}_qty`,
            `Quantité période de comparaison — ${v.label}`,
            v.qtyLines ? v.qty.toFixed(3) : null,
            "count",
            "high",
            "Σ quantité du produit sur la période de comparaison",
          ),
        }))
    : [];
  return {
    rows,
    coverage: fig(
      "products_coverage",
      "Couverture produits",
      pct2(cov),
      "percent",
      rel,
      "Lignes avec produit ÷ lignes × 100",
      covWarn,
    ),
    gone,
    goneCount: goneAll.length,
    previousCoverage,
  };
}

function heatmapOf(fig: Fig, ls: readonly DetailLineInput[]): Heatmap {
  const timed = ls.filter((x) => x.soldTime);
  const daysByWeekday = new Map<number, Set<string>>();
  for (const x of ls) {
    const w = isoWeekday(x.businessDate);
    const s = daysByWeekday.get(w) ?? new Set<string>();
    s.add(keysOf(x).day);
    daysByWeekday.set(w, s);
  }
  const byWeekday = WEEKDAYS.map((label, i) => {
    const w = i + 1;
    const mine = ls.filter((x) => isoWeekday(x.businessDate) === w);
    const a = aggregate(mine);
    const days = daysByWeekday.get(w)?.size ?? 0;
    return {
      weekday: w,
      label,
      ht: fig(
        `weekday_${w}_ht`,
        `CA HT — ${label}`,
        mine.length ? a.ht.toFixed() : null,
        "EUR",
        "high",
        `Σ CA HT des ${label.toLowerCase()}s de la période`,
        mine.length ? [] : [`Aucune vente un ${label.toLowerCase()}.`],
      ),
      days: fig(
        `weekday_${w}_days`,
        `Jours de vente — ${label}`,
        String(days),
        "count",
        "high",
        "Jours (par établissement) avec au moins une vente",
      ),
      averageHt: fig(
        `weekday_${w}_avg`,
        `CA HT moyen — ${label}`,
        days ? a.ht.div(days).round().toFixed() : null,
        "EUR",
        "high",
        "CA HT du jour de semaine ÷ jours de vente correspondants, arrondi au centime",
        days ? [] : [`Aucune vente un ${label.toLowerCase()}.`],
      ),
      tickets: fig(
        `weekday_${w}_tickets`,
        `Tickets — ${label}`,
        mine.length ? String(a.tickets) : null,
        "count",
        "high",
        "Tickets distincts",
      ),
    };
  });
  if (!timed.length) {
    return {
      hours: [],
      cells: [],
      byWeekday,
      max: null,
      coverage: fig("heatmap_coverage", "Couverture horaire", null, "percent", "none", "Lignes horodatées ÷ lignes", [
        V2_MISSING("« heure »"),
      ]),
    };
  }
  const cov = new D(timed.length).div(ls.length);
  const rel = coverageReliability(cov);
  const warn = cov.lt(1) ? [`${pluriel(ls.length - timed.length, "ligne")} sans heure : hors grille.`] : [];
  // Un jour importé sans aucune heure ne dit rien de ses créneaux : le compter tirait toutes les moyennes vers le bas.
  const timedDays = new Map<number, Set<string>>();
  for (const x of timed) {
    const w = isoWeekday(x.businessDate);
    const s = timedDays.get(w) ?? new Set<string>();
    s.add(keysOf(x).day);
    timedDays.set(w, s);
  }
  const cells = new Map<string, DetailLineInput[]>();
  for (const x of timed) {
    const k = `${isoWeekday(x.businessDate)}|${Number(x.soldTime!.slice(0, 2))}`;
    const c = cells.get(k);
    if (c) c.push(x);
    else cells.set(k, [x]);
  }
  // Colonnes dans l'ordre de la soirée : 22 h, 23 h, 0 h, 1 h (et non 0 h en tête, suivi de dix colonnes vides).
  const ranks = [...cells.keys()].map((k) => {
    const h = Number(k.split("|")[1]);
    return h < SERVICE_DAY_START_HOUR ? h + 24 : h;
  });
  const first = Math.min(...ranks);
  const span = Array.from({ length: Math.max(...ranks) - first + 1 }, (_, i) => (first + i) % 24);
  let max: Money | null = null;
  const out: HeatCell[] = [];
  for (let w = 1; w <= 7; w++) {
    const days = timedDays.get(w)?.size ?? 0;
    for (const h of span) {
      const ls2 = cells.get(`${w}|${h}`) ?? [];
      const a = aggregate(ls2);
      const avg = days && ls2.length ? a.ht.div(days).round() : null;
      if (avg && (!max || avg.compare(max) > 0)) max = avg;
      const hl = `${WEEKDAYS[w - 1]} ${String(h).padStart(2, "0")} h`;
      out.push({
        weekday: w,
        hour: h,
        ht: fig(
          `heat_${w}_${h}_ht`,
          `CA HT — ${hl}`,
          ls2.length ? a.ht.toFixed() : null,
          "EUR",
          rel,
          "Σ CA HT des lignes vendues dans ce créneau",
          ls2.length ? warn : ["Aucune vente dans ce créneau."],
        ),
        averageHt: fig(
          `heat_${w}_${h}_avg`,
          `CA HT moyen — ${hl}`,
          avg ? avg.toFixed() : null,
          "EUR",
          rel,
          "CA HT du créneau ÷ jours de ce jour de semaine dont les heures sont connues, arrondi au centime",
          avg ? warn : ["Aucune vente dans ce créneau."],
        ),
        tickets: fig(
          `heat_${w}_${h}_tickets`,
          `Tickets — ${hl}`,
          ls2.length ? String(a.tickets) : null,
          "count",
          rel,
          "Tickets distincts ayant une ligne dans ce créneau",
        ),
      });
    }
  }
  return {
    hours: span,
    cells: out,
    byWeekday,
    max: max ? max.toFixed() : null,
    coverage: fig(
      "heatmap_coverage",
      "Couverture horaire",
      pct2(cov),
      "percent",
      rel,
      "Lignes horodatées ÷ lignes × 100",
      warn,
    ),
  };
}

type LabelOf = (x: DetailLineInput) => { key: string; label: string } | null;
const labelled = (v: string | null | undefined) => (v?.trim() ? { key: normalizeLabelKey(v), label: v.trim() } : null);
const serviceLabel = (x: DetailLineInput, periods?: ReadonlyMap<string, readonly ServicePeriod[]>) => {
  const s = lineService(x, periods);
  return s ? { key: normalizeLabelKey(s), label: s } : null;
};
const serverLabel: LabelOf = (x) => labelled(x.serverName);
const tableOf: LabelOf = (x) => labelled(x.tableLabel);

/** Valeurs proposées dans les filtres de Ventes détaillées et des Tickets, sans calculer les ventes elles-mêmes. */
export function salesDetailOptions(
  lines: readonly DetailLineInput[],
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
  lines: readonly DetailLineInput[];
  previousLines?: readonly DetailLineInput[] | null;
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
  const inPeriod = (p: Period) => (x: DetailLineInput) => x.businessDate >= p.from && x.businessDate <= p.to;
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

  const service = (x: DetailLineInput) => serviceLabel(x, sp),
    server = serverLabel,
    table = tableOf;
  const channel = (x: DetailLineInput) =>
    x.channel ? { key: x.channel, label: CHANNEL_LABELS[x.channel] ?? x.channel } : null;
  const occurrence = (x: DetailLineInput) => `${x.establishmentId}|${x.businessDate}|${lineService(x, sp) ?? ""}`;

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
