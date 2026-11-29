import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { vatByRate } from "./vat";
import { allocate } from "./allocation";
import type { SaleInput } from "./operating-result";

/**
 * Indicateurs de ventes (règle FIN-SALES-001, FINANCIAL_RULES.md §7 bis), calculés uniquement à partir des champs
 * présents dans le format de ventes actuel (`csv_altair_v1`) : date, référence, montants HT/TVA/TTC, taux, couverts,
 * mode de paiement. Les champs du format enrichi (lot v0.84) sont renvoyés « Donnée manquante », jamais inventés.
 */
export interface SaleLineInput extends SaleInput {
  establishmentId: string;
  ticketRef: string;
  vatRate: string;
  vatAmount: string;
  paymentMethod: string | null;
}

export interface SalesMetrics {
  vatByRate: { rate: string; label: string; ht: Figure; vat: Figure; ttc: Figure }[];
  vatCollected: Figure;
  tickets: Figure;
  averageTicketTtc: Figure;
  averageTicketHt: Figure;
  paymentSplit: { method: string; ttc: Figure; sharePct: Figure }[];
  /** Part des lignes qui portent un mode de paiement (« Donnée manquante » si aucune). */
  paymentCoverage: Figure;
  unavailable: { key: string; label: string; reason: string }[];
}

export const NO_PAYMENT_METHOD = "Non renseigné";
const ENRICHED = "Absent du format de ventes actuel : arrive avec le format de ventes enrichi (lot v0.84).";
export const SALES_UNAVAILABLE: readonly { key: string; label: string; reason: string }[] = [
  { key: "hour", label: "Ventes par heure", reason: ENRICHED },
  { key: "service", label: "Ventes par service (midi / soir)", reason: ENRICHED },
  { key: "channel", label: "Ventes par canal (sur place, emporter, livraison)", reason: ENRICHED },
  { key: "server", label: "Ventes par serveur", reason: ENRICHED },
  { key: "discounts", label: "Remises", reason: ENRICHED },
  { key: "comps", label: "Offerts", reason: ENRICHED },
];

const pctLabel = (rate: D) => `${rate.times(100).toDecimalPlaces(2).toString().replace(".", ",")} %`;

export function computeSalesMetrics(input: { period: Period; sales: readonly SaleLineInput[]; lastSyncAt: string | null; isDemo: boolean; now?: string }): SalesMetrics {
  const { period } = input;
  const s = input.sales.filter((x) => x.businessDate >= period.from && x.businessDate <= period.to);
  const base = { period, lastSyncAt: input.lastSyncAt, computedAt: input.now ?? new Date().toISOString(), isDemo: input.isDemo, validation: "not_validated" as const };
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = [...new Set(s.map((x) => `import:${x.batchId}`))];
  const status: DataStatus = s.length ? weakestStatus(s.map((x) => x.status)) : "missing";
  const none = s.length === 0;
  const noSales = ["Aucune vente importée sur la période."];
  const fig = (key: string, label: string, value: string | null, unit: Figure["unit"], reliability: Reliability, formula: string, warnings: string[], st: DataStatus = status): Figure => ({
    ...base, key, label, value, unit, status: value === null ? "missing" : st, reliability: value === null ? "none" : reliability, formula, sources, evidence, warnings: value === null && none ? noSales : warnings,
  });
  const vatWarning = "Contrôle de gestion recalculé ligne à ligne (TTC → HT) : ne remplace pas la déclaration de TVA ; Pennylane et Cashpad font foi.";

  // TVA collectée par taux
  const byRate = vatByRate(s.map((x) => ({ ht: Money.of(x.amountHt), vat: Money.of(x.vatAmount), ttc: Money.of(x.amountTtc), rate: toDecimal(x.vatRate, "taux de TVA") })));
  const rates = [...byRate.entries()].sort((a, b) => new D(b[0]).comparedTo(new D(a[0])));
  const vatRows = rates.map(([rate, v]) => {
    const label = pctLabel(new D(rate));
    return {
      rate, label,
      ht: fig(`vat_ht_${rate}`, `CA HT à ${label}`, v.ht.toFixed(), "EUR", "high", `Σ montant HT des lignes au taux ${label}`, []),
      vat: fig(`vat_${rate}`, `TVA collectée à ${label}`, v.vat.toFixed(), "EUR", "high", `Σ TVA des lignes au taux ${label}`, [vatWarning]),
      ttc: fig(`vat_ttc_${rate}`, `CA TTC à ${label}`, v.ttc.toFixed(), "EUR", "high", `Σ montant TTC des lignes au taux ${label}`, []),
    };
  });
  const vatTotal = Money.sum([...byRate.values()].map((v) => v.vat));

  // Tickets : (établissement, date, référence) distincts
  const tickets = new Set(s.map((x) => `${x.establishmentId}|${x.businessDate}|${x.ticketRef.trim()}`)).size;
  const ttc = Money.sum(s.map((x) => Money.of(x.amountTtc)));
  const ht = Money.sum(s.map((x) => Money.of(x.amountHt)));
  const refWarning = "Suppose que la colonne « reference » du fichier est un numéro de ticket : si elle identifie chaque ligne, le nombre de tickets est surestimé.";

  // Modes de paiement
  const buckets = new Map<string, { label: string; ttc: Money; lines: number }>();
  let withMethod = 0;
  for (const x of s) {
    const raw = (x.paymentMethod ?? "").trim();
    if (raw) withMethod++;
    const key = raw ? raw.toLowerCase() : "";
    const cur = buckets.get(key) ?? { label: raw || NO_PAYMENT_METHOD, ttc: Money.zero(), lines: 0 };
    cur.ttc = cur.ttc.add(Money.of(x.amountTtc));
    cur.lines++;
    buckets.set(key, cur);
  }
  const coverage = s.length ? new D(withMethod).div(s.length) : new D(0);
  const splitReliability: Reliability = coverage.eq(1) ? "high" : coverage.gte("0.8") ? "medium" : "low";
  const entries = [...buckets.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : b[1].ttc.compare(a[1].ttc) || a[1].label.localeCompare(b[1].label)));
  const shareable = entries.length > 0 && entries.every(([, v]) => !v.ttc.isNegative()) && !ttc.isZero() && !ttc.isNegative();
  const shares = shareable ? allocate(Money.of("100"), entries.map(([, v]) => v.ttc.amount)) : null;
  const splitWarnings = [
    ...(withMethod < s.length ? [`${s.length - withMethod} ligne(s) sans mode de paiement (« ${NO_PAYMENT_METHOD} »).`] : []),
    "Un ticket payé avec plusieurs moyens de paiement n'est pas représentable dans le format actuel (un mode par ligne).",
  ];
  const paymentSplit = withMethod === 0 ? [] : entries.map(([key, v], i) => ({
    method: v.label,
    ttc: fig(`payment_${key || "none"}`, `Encaissé TTC — ${v.label}`, v.ttc.toFixed(), "EUR", splitReliability, `Σ montant TTC des lignes « ${v.label} »`, splitWarnings),
    sharePct: fig(`payment_share_${key || "none"}`, `Part — ${v.label}`, shares ? shares[i]!.toFixed() : null, "percent", splitReliability,
      "TTC du mode ÷ TTC total × 100, réparti au centième par la méthode du plus fort reste (somme = 100,00 %)",
      shares ? splitWarnings : ["Part non calculable : total ou mode de paiement négatif (remboursements)."]),
  }));

  return {
    vatByRate: vatRows,
    vatCollected: fig("vat_collected", "TVA collectée (estimation de gestion)", none ? null : vatTotal.toFixed(), "EUR", "high", "Σ TVA des lignes de vente, tous taux", [vatWarning]),
    tickets: fig("tickets", "Nombre de tickets", none ? null : String(tickets), "count", "medium", "Nombre de couples (établissement, date, référence) distincts", [refWarning]),
    averageTicketTtc: fig("average_ticket_per_ticket_ttc", "Ticket moyen TTC", none || tickets === 0 ? null : ttc.div(tickets).round().toFixed(), "EUR", "medium", "CA TTC ÷ nombre de tickets, arrondi au centime", [refWarning]),
    averageTicketHt: fig("average_ticket_per_ticket_ht", "Ticket moyen HT", none || tickets === 0 ? null : ht.div(tickets).round().toFixed(), "EUR", "medium", "CA HT ÷ nombre de tickets, arrondi au centime", [refWarning]),
    paymentSplit,
    paymentCoverage: fig("payment_coverage", "Lignes avec mode de paiement", withMethod === 0 ? null : coverage.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2), "percent", splitReliability,
      "Lignes portant un mode de paiement ÷ lignes de vente × 100",
      none ? noSales : withMethod === 0 ? ["Aucune ligne de vente ne porte de mode de paiement : la répartition est une Donnée manquante."] : splitWarnings),
    unavailable: SALES_UNAVAILABLE.map((u) => ({ ...u })),
  };
}
