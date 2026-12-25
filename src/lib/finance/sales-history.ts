/**
 * Historique mensuel des ventes (v0.657.0) : chiffres du mois tirés des exports « Synthèse » Cashpad, présentés en
 * `Figure` (source = fichier importé, statut « donnée réelle non validée »). Calculs exacts en décimal :
 * ticket moyen = CA ÷ tickets, couvert moyen = CA ÷ couverts, évolution = (CA − CA N−1) ÷ CA N−1 × 100.
 * Une valeur absente reste « Donnée manquante », jamais 0. Ces totaux ne sont jamais ajoutés aux ventes ALTAIR.
 */
import { D } from "./decimal";
import type { Figure } from "./data-status";
import type { HistoryRow } from "@/lib/imports/cashpad-synthese";
import { parisDate } from "@/lib/team/clock";

type Row = HistoryRow & { fileName: string; importedAt?: Date };

const monthEnd = (m: string) => {
  const d = new Date(`${m}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
};
/** Export déposé avant la fin du mois qu'il décrit : ses totaux sont ceux d'un mois en cours (C19-206). */
export const importedBeforeEnd = (r: { month: string; importedAt?: Date }) =>
  !!r.importedAt && parisDate(r.importedAt) <= monthEnd(r.month);
export const previousYear = (m: string) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`;

function fig(
  key: string,
  label: string,
  value: D | null,
  unit: Figure["unit"],
  month: string,
  formula: string,
  files: string[],
  dp = 2,
  warnings: string[] = [],
): Figure {
  return {
    key,
    label,
    value: value === null ? null : value.toFixed(dp),
    unit,
    status: value === null ? "missing" : "real_unvalidated",
    reliability: value === null ? "none" : "medium",
    formula,
    sources: files.map((f) => `Export Cashpad importé : ${f}`),
    period: { from: month, to: monthEnd(month) },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings,
    isDemo: false,
  };
}
const dec = (v: string | null | undefined) => (v === null || v === undefined ? null : new D(v));
const sum = (vs: (string | null)[]) =>
  vs.some((v) => v !== null) ? vs.reduce((s, v) => (v === null ? s : s.plus(v)), new D(0)) : null;
const div = (a: D | null, b: D | number | null) => (a === null || b === null || new D(b).isZero() ? null : a.div(b));

export interface MonthSummary {
  month: string;
  basis: "HT" | "TTC";
  /** Export déposé avant la fin du mois. */
  inProgress: boolean;
  revenue: Figure;
  revenuePrev: Figure;
  growth: Figure;
  tickets: Figure;
  covers: Figure;
  avgTicket: Figure;
  avgCover: Figure;
  vat: Figure;
  collected: Figure;
}

/** Montant de CA d'une ligne selon la base de l'export (HT si présent, sinon TTC). */
const revenueOf = (r: HistoryRow) => r.amountHt ?? r.amountTtc;

/** Lignes qui portent le CA du mois : onglet « Chiffre d'affaire par date », sinon les catégories. */
const revenueRows = (rs: Row[]) => {
  const totals = rs.filter((r) => r.kind === "total" && revenueOf(r) !== null).slice(0, 1);
  return totals.length ? totals : rs.filter((r) => r.kind === "category");
};
const inBasis = (r: Row, basis: "HT" | "TTC") => (basis === "HT" ? r.amountHt : r.amountTtc);
/** CA du mois dans une base donnée ; null si une seule ligne ne l'a pas (jamais de HT additionné à du TTC). */
const revenueIn = (rs: Row[], basis: "HT" | "TTC") => {
  const lines = revenueRows(rs).filter((r) => revenueOf(r) !== null);
  return lines.every((r) => inBasis(r, basis) !== null) ? sum(lines.map((r) => inBasis(r, basis))) : null;
};

/** Un résumé par mois connu, du plus récent au plus ancien. */
export function monthSummaries(rows: Row[]): MonthSummary[] {
  const months = [...new Set(rows.map((r) => r.month))].sort().reverse();
  const byMonth = new Map<string, Row[]>();
  for (const r of rows) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  const totalOf = (m: string) => byMonth.get(m)?.find((r) => r.kind === "total") ?? null;
  return months.map((m) => {
    const rs = byMonth.get(m) ?? [];
    const files = [...new Set(rs.map((r) => r.fileName))];
    const t = totalOf(m);
    const basis: "HT" | "TTC" = revenueRows(rs).some((r) => r.amountHt === null && r.amountTtc !== null) ? "TTC" : "HT";
    const revenue = revenueIn(rs, basis);
    const prevRows = byMonth.get(previousYear(m)) ?? [];
    const prev = revenueIn(prevRows, basis);
    // Un export HT et un export TTC ne se comparent pas : l'écart de TVA passait pour une évolution des ventes.
    const other = basis === "HT" ? "TTC" : "HT";
    const mixed =
      prev === null && revenueIn(prevRows, other) !== null
        ? [`Le même mois de l'année précédente a été importé en ${other} : importez-le en ${basis} pour comparer.`]
        : [];
    // Mois incomplet, d'un côté ou de l'autre : la moitié d'un mois contre un mois entier passait pour une chute des ventes.
    const inProgress = revenueRows(rs).some(importedBeforeEnd);
    const own = inProgress
      ? ["Mois importé avant sa fin : déposez de nouveau l'export une fois le mois terminé pour comparer."]
      : [];
    const partial = [
      ...own,
      ...(revenueRows(prevRows).some(importedBeforeEnd)
        ? [
            "Le même mois de l'année précédente a été importé avant sa fin : déposez de nouveau son export pour comparer.",
          ]
        : []),
    ];
    const tickets = t?.tickets ?? null,
      covers = t?.covers ?? null;
    const vat = sum(rs.filter((r) => r.kind === "vat").map((r) => r.vat));
    const collected = sum(rs.filter((r) => r.kind === "payment").map((r) => r.amountTtc));
    const growth =
      partial.length || prev === null || revenue === null || prev.isZero()
        ? null
        : revenue.minus(prev).div(prev).times(100);
    return {
      month: m,
      basis,
      inProgress,
      revenue: fig(
        "hist_revenue",
        `CA ${basis}`,
        revenue,
        "EUR",
        m,
        `CA ${basis} du mois (export Cashpad)`,
        files,
        2,
        own,
      ),
      revenuePrev: fig(
        "hist_revenue_prev",
        `CA ${basis} N−1`,
        prev,
        "EUR",
        previousYear(m),
        "Même mois l'année précédente",
        [...new Set(prevRows.map((r) => r.fileName))],
        2,
        mixed,
      ),
      growth: fig("hist_growth", "Évolution", growth, "percent", m, "(CA − CA N−1) ÷ CA N−1 × 100", files, 1, [
        ...mixed,
        ...partial,
      ]),
      tickets: fig(
        "hist_tickets",
        "Tickets",
        tickets === null ? null : new D(tickets),
        "count",
        m,
        "Nombre de tickets (export Cashpad)",
        files,
        0,
      ),
      covers: fig(
        "hist_covers",
        "Couverts",
        covers === null ? null : new D(covers),
        "count",
        m,
        "Nombre de couverts (export Cashpad)",
        files,
        0,
      ),
      avgTicket: fig(
        "hist_avg_ticket",
        "Ticket moyen",
        div(revenue, tickets),
        "EUR",
        m,
        `CA ${basis} ÷ tickets`,
        files,
      ),
      avgCover: fig(
        "hist_avg_cover",
        "Couvert moyen",
        div(revenue, covers),
        "EUR_per_cover",
        m,
        `CA ${basis} ÷ couverts`,
        files,
      ),
      vat: fig("hist_vat", "TVA collectée", vat, "EUR", m, "Somme de la TVA des taux (export TVA)", files),
      collected: fig(
        "hist_collected",
        "Encaissé",
        collected,
        "EUR",
        m,
        "Somme des moyens de paiement (export Règlements)",
        files,
      ),
    };
  });
}

export interface DetailLine {
  label: string;
  category: string;
  quantity: Figure;
  amount: Figure;
  vat?: Figure;
  ttc?: Figure;
}

/** Détail d'un mois : produits (les plus vendus d'abord), catégories, taux de TVA, moyens de paiement. */
export function monthDetail(rows: Row[], month: string) {
  const rs = rows.filter((r) => r.month === month);
  const files = [...new Set(rs.map((r) => r.fileName))];
  const line = (r: Row, amount: string | null, unitLabel: string): DetailLine => ({
    label: r.label || r.category,
    category: r.category,
    quantity: fig(
      `hist_qty_${r.kind}`,
      "Quantité",
      dec(r.quantity),
      "count",
      month,
      "Quantité vendue (export Cashpad)",
      files,
      0,
    ),
    amount: fig(`hist_amount_${r.kind}`, unitLabel, dec(amount), "EUR", month, `${unitLabel} (export Cashpad)`, files),
  });
  const byAmount = (a: DetailLine, b: DetailLine) =>
    new D(b.amount.value ?? 0).comparedTo(new D(a.amount.value ?? 0)) || a.label.localeCompare(b.label, "fr");
  return {
    products: rs
      .filter((r) => r.kind === "product")
      .map((r) => line(r, revenueOf(r), "CA"))
      .sort(byAmount),
    categories: rs
      .filter((r) => r.kind === "category")
      .map((r) => line(r, revenueOf(r), "CA"))
      .sort(byAmount),
    vat: rs
      .filter((r) => r.kind === "vat")
      .sort((a, b) => new D(a.label).comparedTo(new D(b.label)))
      .map((r) => ({
        ...line(r, r.amountHt, "HT"),
        label: `${r.label.replace(".", ",")} %`,
        vat: fig("hist_vat_rate", "TVA", dec(r.vat), "EUR", month, "TVA du taux (export TVA)", files),
        ttc: fig("hist_ttc_rate", "TTC", dec(r.amountTtc), "EUR", month, "TTC du taux (export TVA)", files),
      })),
    payments: rs
      .filter((r) => r.kind === "payment")
      .map((r) => line(r, r.amountTtc, "Encaissé"))
      .sort(byAmount),
  };
}
