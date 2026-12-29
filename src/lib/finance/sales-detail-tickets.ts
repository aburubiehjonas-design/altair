/** Ventes détaillées : tickets reconstitués, recherche et tri (FIN-SALES-006). */
import { compareNoms } from "@/lib/format/ordre";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type DataStatus, weakestStatus } from "./data-status";
import { serviceMinutes, type ServicePeriod } from "./service-periods";
import { normalizeLabelKey, type SalePaymentInput } from "./sales-metrics-commun";
import {
  lineService,
  matchesFilters,
  ticketKeyOf,
  type DetailLineInput,
  type SalesDetailFilters,
} from "./sales-detail-commun";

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
  return present.length ? sumOf(present).toFixed() : null;
};
const sumOf = (vals: readonly string[]): Money => {
  const sum = new ExactSum();
  for (const v of vals) sum.add(v);
  return sum.toMoney();
};

/** Lignes d'un ticket prêtes à afficher. */
const ticketLines = (
  sorted: readonly DetailLineInput[],
  periods?: ReadonlyMap<string, readonly ServicePeriod[]>,
): TicketLine[] =>
  sorted.map((x) => ({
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
  }));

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
        compareNoms(a.lineRef ?? "", b.lineRef ?? ""),
    );
    const first = sorted[0]!;
    const ht = sumOf(ls.map((x) => x.amountHt));
    const ttc = sumOf(ls.map((x) => x.amountTtc));
    const vat = sumOf(ls.map((x) => x.vatAmount));
    const servers = [
      ...new Map(
        ls.filter((x) => x.serverName?.trim()).map((x) => [normalizeLabelKey(x.serverName!), x.serverName!.trim()]),
      ).values(),
    ];
    const covered = ls.filter((x) => x.covers !== null && x.covers !== undefined);
    const qtyAll = ls.every((x) => x.quantity);
    const p = (pays.get(key) ?? []).toSorted((a, b) => a.method.localeCompare(b.method, "fr"));
    const paid = p.length ? sumOf(p.map((x) => x.amountTtc)) : null;
    const gap = paid ? paid.sub(ttc) : null;
    const discount = sumOpt(ls.map((x) => x.discountTtc));
    const comp = sumOpt(ls.map((x) => x.compTtc));
    const v = Math.max(...ls.map((x) => x.formatVersion ?? 1));
    const flags: TicketFlag[] = [];
    if (
      ls.some(
        (x) =>
          (x.amountTtc.includes("-") && Money.of(x.amountTtc).isNegative()) ||
          (x.quantity?.includes("-") && toDecimal(x.quantity, "quantité").isNegative()),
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
    let lignes: TicketLine[] | undefined;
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
      // Écrites à la demande : une page affiche 50 tickets, la période en compte des milliers (vitesse, tour 96).
      get lines() {
        return (lignes ??= ticketLines(sorted, periods));
      },
    });
  }
  return out.sort(
    (a, b) =>
      b.businessDate.localeCompare(a.businessDate) ||
      timeRank(b.time, -1) - timeRank(a.time, -1) ||
      compareNoms(b.ticketRef, a.ticketRef),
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
            establishmentId: t.establishmentId,
            businessDate: t.businessDate,
            ticketRef: t.ticketRef,
            covers: null,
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
