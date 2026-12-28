import { memoize } from "@/lib/cache/memo";
import { D } from "./decimal";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import type { SaleInput } from "./operating-result";

/**
 * Indicateurs de ventes (règles FIN-SALES-001 à 005, docs/regles/FINANCIAL_RULES.md §7 bis et §7 ter). Calculés uniquement à partir
 * des champs présents dans les ventes importées : format `csv_altair_v1` (date, référence, montants, taux, couverts,
 * mode de paiement) et format enrichi `csv_altair_v2` (heure, service, produit, quantité, serveur, canal, remises,
 * offerts, lignes de paiement). Un champ absent des ventes de la période reste « Donnée manquante », jamais 0.
 */
export interface SaleLineInput extends SaleInput {
  establishmentId: string;
  ticketRef: string;
  vatRate: string;
  vatAmount: string;
  paymentMethod: string | null;
  /** 1 = csv_altair_v1 (défaut), 2 = csv_altair_v2 (reference = numéro de ticket au sens strict). */
  formatVersion?: number;
  category?: string | null;
  product?: string | null;
  quantity?: string | null;
  /** « HH:MM:SS » */
  soldTime?: string | null;
  service?: string | null;
  channel?: string | null;
  serverName?: string | null;
  discountTtc?: string | null;
  compTtc?: string | null;
}

/** Ligne de paiement d'un ticket (format v2) : hors chiffre d'affaires. */
export interface SalePaymentInput {
  establishmentId: string;
  businessDate: string;
  ticketRef: string;
  method: string;
  amountTtc: string;
  status: DataStatus;
  batchId: string;
}

export interface FamilyRulesInput {
  /** Au moins une famille active existe (même sans correspondance) : sert seulement au motif affiché. */
  configured?: boolean;
  rules: readonly { kind: "category" | "product"; key: string; familyName: string }[];
}

export interface BreakdownRow {
  key: string;
  label: string;
  ht: Figure;
  ttc: Figure;
  sharePct: Figure;
  quantity?: Figure;
}
export interface Breakdown {
  rows: BreakdownRow[];
  /** Part du CA HT dont la clé est renseignée (« Donnée manquante » si aucune ligne ne la porte). */
  coverage: Figure;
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
  /** Vrai s'il reste des lignes au format v1 : un ticket payé avec plusieurs moyens n'y est pas représentable. */
  paymentSingleMethodLimit: boolean;
  byCategory: Breakdown;
  byFamily: Breakdown;
  byHour: Breakdown;
  byService: Breakdown;
  byChannel: Breakdown;
  byServer: Breakdown;
  /** Vrai si les ventes par serveur existent mais sont masquées faute du droit Équipe. */
  serverHidden: boolean;
  topProducts: Breakdown;
  discountsTtc: Figure;
  discountsHt: Figure;
  compsTtc: Figure;
  compsHt: Figure;
  discountRatePct: Figure;
  unavailable: { key: string; label: string; reason: string }[];
}

export const NO_PAYMENT_METHOD = "Non renseigné";
export const NOT_PROVIDED = "Non renseigné";
export const UNCLASSIFIED = "Non classé";

const v2Reason = (col: string) =>
  `Votre fichier de caisse ne donne pas cette information : il faut la colonne ${col} (page « Import des ventes »).`;
export const SALES_UNAVAILABLE: readonly { key: string; label: string; reason: string }[] = [
  { key: "hour", label: "Ventes par heure", reason: v2Reason("« heure »") },
  {
    key: "service",
    label: "Ventes par service (midi / soir)",
    reason: v2Reason("« service » ou « heure » avec des horaires de service réglés"),
  },
  { key: "channel", label: "Ventes par canal (sur place, emporter, livraison)", reason: v2Reason("« canal »") },
  { key: "server", label: "Ventes par serveur", reason: v2Reason("« serveur »") },
  { key: "discounts", label: "Remises", reason: v2Reason("« remise_ttc »") },
  { key: "comps", label: "Offerts", reason: v2Reason("« offert_ttc »") },
];
export const FAMILY_UNAVAILABLE = {
  key: "family",
  label: "Ventes par famille",
  reason:
    "Aucune famille de reporting configurée : configurez les familles dans Réglages › Modules, « Familles et services ».",
};
export const FAMILY_NO_RULES = {
  key: "family",
  label: "Ventes par famille",
  reason:
    "Familles créées mais aucune correspondance catégorie ou produit : ajoutez les correspondances dans Réglages › Modules, « Familles et services ».",
};

/** Clé normalisée d'un libellé (familles, catégories) : sans accents, minuscules, espaces repliés. */
export const normalizeLabelKey = memoize((s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim(),
);

/** Fiabilité d'un taux de couverture (0 à 1) : 100 % élevée, 80 % ou plus moyenne, en dessous faible. Partagée avec FIN-STOCK-004. */
export const coverageReliability = (coverage: D): Reliability =>
  coverage.gte(1) ? "high" : coverage.gte("0.8") ? "medium" : "low";
export const pct2 = (d: D) => d.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

/** Un ticket : (établissement, date, référence). */
export const ticketKey = (x: { establishmentId: string; businessDate: string; ticketRef: string }) =>
  `${x.establishmentId}|${x.businessDate}|${x.ticketRef.trim()}`;

type FigureMaker = (
  key: string,
  label: string,
  value: string | null,
  unit: Figure["unit"],
  reliability: Reliability,
  formula: string,
  warnings: string[],
  st?: DataStatus,
) => Figure;

/** Ventes de la période et fabrique de chiffres (source, statut et preuves communs), partagées par toutes les parties. */
export interface SalesScope {
  s: readonly SaleLineInput[];
  /** Aucune vente sur la période. */
  none: boolean;
  noSales: string[];
  fig: FigureMaker;
}

export function salesScope(
  s: readonly SaleLineInput[],
  input: { period: Period; lastSyncAt: string | null; isDemo: boolean; now?: string },
): SalesScope {
  const { period } = input;
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt: input.now ?? new Date().toISOString(),
    isDemo: input.isDemo,
    validation: "not_validated" as const,
  };
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = [...new Set(s.map((x) => `import:${x.batchId}`))];
  const status: DataStatus = s.length ? weakestStatus(s.map((x) => x.status)) : "missing";
  const none = s.length === 0;
  const noSales = ["Aucune vente importée sur la période."];
  const fig: FigureMaker = (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    reliability: Reliability,
    formula: string,
    warnings: string[],
    st: DataStatus = status,
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit,
    status: value === null ? "missing" : st,
    reliability: value === null ? "none" : reliability,
    formula,
    sources,
    evidence,
    warnings: value === null && none ? noSales : warnings,
  });
  return { s, none, noSales, fig };
}
