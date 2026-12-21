/**
 * Rapport journalier de fermeture (v0.89) : cœur pur (sans base de données), testé unitairement.
 * Dates de comparaison (FIN-CLOSE-001), objectif du jour au prorata (FIN-CLOSE-002), journée en cours (FIN-CLOSE-003),
 * fabrique de Figures (comptes, durées, notes) et mise en forme des cellules (PDF, e-mail, page).
 * Aucun flottant : les moyennes et proratas passent par `D` / `Money` ; une donnée absente reste `null` (« Donnée manquante »).
 */
import { D, Money, toDecimal, type DataStatus, type Figure, type Period, type Reliability } from "@/lib/finance";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Date civile valide « AAAA-MM-JJ » (refuse le 31/02, etc.). */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string" || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/* ───────── Fabrique de Figures ───────── */

export interface FigureOpts {
  period: Period;
  status?: DataStatus;
  reliability?: Reliability;
  formula: string;
  sources: string[];
  warnings?: string[];
  /** Motif affiché quand la valeur est absente (premier avertissement). */
  missingReason?: string;
  isDemo?: boolean;
  lastSyncAt?: string | null;
  evidence?: string[];
}

function build(key: string, label: string, value: string | null, unit: Figure["unit"], o: FigureOpts): Figure {
  const missing = value === null;
  return {
    key,
    label,
    value,
    unit,
    status: missing ? "missing" : (o.status ?? "real_unvalidated"),
    reliability: missing ? "none" : (o.reliability ?? "high"),
    formula: o.formula,
    sources: o.sources,
    period: o.period,
    lastSyncAt: o.lastSyncAt ?? null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: o.evidence ?? [],
    warnings: missing
      ? [o.missingReason ?? "Aucune donnée pour cette journée.", ...(o.warnings ?? [])]
      : (o.warnings ?? []),
    isDemo: o.isDemo ?? false,
  };
}

/** Nombre entier (relevés, tâches, présents…) ; `null` = « Donnée manquante » avec son motif, jamais 0. */
export function countFigure(key: string, label: string, n: number | null, o: FigureOpts): Figure {
  if (n !== null && (!Number.isSafeInteger(n) || n < 0))
    throw new RangeError(`${label} : nombre entier positif attendu`);
  return build(key, label, n === null ? null : String(n), "count", o);
}

/** Note moyenne (1 décimale, arrondi commercial) calculée en décimal exact ; aucune note = « Donnée manquante ». */
export function ratingFigure(key: string, label: string, ratings: readonly number[], o: FigureOpts): Figure {
  if (!ratings.length) return build(key, label, null, "count", o);
  const sum = ratings.reduce((a, r) => a.plus(toDecimal(r, "note")), new D(0));
  return build(key, label, sum.div(ratings.length).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1), "count", o);
}

/**
 * Pourcentage num / den × 100 (1 décimale, décimal exact) ; dénominateur nul = « Donnée manquante » (jamais 0 %).
 */
export function percentFigure(key: string, label: string, num: number, den: number, o: FigureOpts): Figure {
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || num < 0 || den < 0)
    throw new RangeError(`${label} : nombres entiers positifs attendus`);
  if (den === 0) return build(key, label, null, "percent", o);
  return build(key, label, new D(num).times(100).div(den).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1), "percent", o);
}

/** Moyenne d'une liste de durées en jours entiers (1 décimale, décimal exact) ; liste vide = « Donnée manquante ». */
export function averageDaysFigure(key: string, label: string, days: readonly number[], o: FigureOpts): Figure {
  if (days.some((d) => !Number.isSafeInteger(d) || d < 0))
    throw new RangeError(`${label} : jours entiers positifs attendus`);
  if (!days.length) return build(key, label, null, "count", o);
  const sum = days.reduce((a, d) => a.plus(d), new D(0));
  return build(key, label, sum.div(days.length).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1), "count", o);
}

/** Montant en euros (chaîne décimale ou Money) ; `null` = « Donnée manquante ». */
export function eurFigure(key: string, label: string, amount: Money | string | null, o: FigureOpts): Figure {
  return build(
    key,
    label,
    amount === null ? null : (typeof amount === "string" ? Money.of(amount) : amount).round().toFixed(),
    "EUR",
    o,
  );
}

export function missingFigure(
  key: string,
  label: string,
  unit: Figure["unit"],
  reason: string,
  o: Omit<FigureOpts, "missingReason">,
): Figure {
  return build(key, label, null, unit, { ...o, missingReason: reason });
}
