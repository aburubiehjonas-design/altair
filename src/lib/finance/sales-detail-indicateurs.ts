/** Ventes détaillées : chiffres clés de la période. */
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import { type Reliability } from "./data-status";
import { coverageReliability } from "./sales-metrics-commun";
import { V2_MISSING, aggregate, type AnalysisLineInput, type Fig, type SalesDetail } from "./sales-detail-commun";

export function kpisOf(fig: Fig, ls: readonly AnalysisLineInput[]): SalesDetail["kpis"] {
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
    refundsTtc: fig(
      "detail_refunds_ttc",
      "Montant remboursé TTC",
      none ? null : Money.zero().sub(a.refunded).toFixed(),
      "EUR",
      "high",
      "Somme des montants TTC négatifs des lignes, sans le signe (déjà déduite du CA)",
    ),
  };
}
