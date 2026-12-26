/** Ventes : modes de paiement (FIN-SALES-005 : les lignes de paiement font foi pour les tickets qui en ont). */

import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type Reliability } from "./data-status";
import { allocate } from "./allocation";
import {
  type SalePaymentInput,
  type SalesMetrics,
  NO_PAYMENT_METHOD,
  coverageReliability,
  ticketKey,
  type SalesScope,
} from "./sales-metrics-commun";

export function paymentFigures(
  { s, none, noSales, fig }: SalesScope,
  pays: readonly SalePaymentInput[],
  ttc: Money,
  v1Lines: number,
): Pick<SalesMetrics, "paymentSplit" | "paymentCoverage" | "paymentSingleMethodLimit"> {
  const paidTickets = new Set(pays.map(ticketKey));
  const bucketAcc = new Map<string, { label: string; ttc: ExactSum; lines: number }>();
  let withMethod = 0;
  const addBucket = (raw: string, amount: string) => {
    const key = raw ? raw.toLowerCase() : "";
    let cur = bucketAcc.get(key);
    if (!cur) {
      cur = { label: raw || NO_PAYMENT_METHOD, ttc: new ExactSum(), lines: 0 };
      bucketAcc.set(key, cur);
    }
    cur.ttc.add(amount);
    cur.lines++;
  };
  for (const x of s) {
    if (paidTickets.has(ticketKey(x))) {
      withMethod++;
      continue;
    }
    const raw = (x.paymentMethod ?? "").trim();
    if (raw) withMethod++;
    addBucket(raw, x.amountTtc);
  }
  const ticketsWithSales = new Set(s.map(ticketKey));
  for (const p of pays) if (ticketsWithSales.has(ticketKey(p))) addBucket(p.method.trim(), p.amountTtc);
  const buckets = new Map(
    [...bucketAcc].map(([k, v]) => [k, { label: v.label, ttc: v.ttc.toMoney(), lines: v.lines }]),
  );
  const usedPaymentLines = pays.some((p) => ticketsWithSales.has(ticketKey(p)));
  const coverage = s.length ? new D(withMethod).div(s.length) : new D(0);
  const splitReliability: Reliability = coverageReliability(coverage);
  const entries = [...buckets.entries()].sort((a, b) =>
    a[0] === "" ? 1 : b[0] === "" ? -1 : b[1].ttc.compare(a[1].ttc) || a[1].label.localeCompare(b[1].label),
  );
  const shareable =
    entries.length > 0 && entries.every(([, v]) => !v.ttc.isNegative()) && !ttc.isZero() && !ttc.isNegative();
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map(([, v]) => v.ttc.amount),
      )
    : null;
  const paymentSingleMethodLimit = v1Lines > 0;
  const splitWarnings = [
    ...(withMethod < s.length
      ? [`${pluriel(s.length - withMethod, "ligne")} sans mode de paiement (« ${NO_PAYMENT_METHOD} »).`]
      : []),
    ...(paymentSingleMethodLimit
      ? [
          "Un ticket payé avec plusieurs moyens de paiement n'est pas représentable dans le format actuel (un mode par ligne).",
        ]
      : []),
  ];
  const payFormulaSuffix = usedPaymentLines ? " ; lignes de paiement du format v2 pour les tickets qui en ont" : "";
  const paymentSplit =
    withMethod === 0
      ? []
      : entries.map(([key, v], i) => ({
          method: v.label,
          ttc: fig(
            `payment_${key || "none"}`,
            `Encaissé TTC — ${v.label}`,
            v.ttc.toFixed(),
            "EUR",
            splitReliability,
            `Σ montant TTC des lignes « ${v.label} »${payFormulaSuffix}`,
            splitWarnings,
          ),
          sharePct: fig(
            `payment_share_${key || "none"}`,
            `Part — ${v.label}`,
            shares ? shares[i]!.toFixed() : null,
            "percent",
            splitReliability,
            "TTC du mode ÷ TTC total × 100, réparti au centième par la méthode du plus fort reste (somme = 100,00 %)",
            shares ? splitWarnings : ["Part non calculable : total ou mode de paiement négatif (remboursements)."],
          ),
        }));

  return {
    paymentSplit,
    paymentCoverage: fig(
      "payment_coverage",
      "Lignes avec mode de paiement",
      withMethod === 0 ? null : coverage.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
      "percent",
      splitReliability,
      `Lignes portant un mode de paiement ÷ lignes de vente × 100${usedPaymentLines ? " (une ligne d'un ticket qui a des lignes de paiement compte comme renseignée)" : ""}`,
      none
        ? noSales
        : withMethod === 0
          ? ["Aucune ligne de vente ne porte de mode de paiement : la répartition est une Donnée manquante."]
          : splitWarnings,
    ),
    paymentSingleMethodLimit,
  };
}
