/**
 * Rapport journalier de fermeture (v0.89) : cœur pur (sans base de données), testé unitairement.
 * Dates de comparaison (FIN-CLOSE-001), objectif du jour au prorata (FIN-CLOSE-002), journée en cours (FIN-CLOSE-003),
 * fabrique de Figures (comptes, durées, notes) et mise en forme des cellules (PDF, e-mail, page).
 * Aucun flottant : les moyennes et proratas passent par `D` / `Money` ; une donnée absente reste `null` (« Donnée manquante »).
 */
import {
  D,
  DATA_STATUS_LABEL,
  Money,
  figureChange,
  formatEUR,
  toDecimal,
  weakestStatus,
  type DataStatus,
  type Figure,
  type FigureChange,
  type Period,
  type Reliability,
} from "@/lib/finance";
import { fmtMinutes } from "@/lib/team/clock";
import { addDaysIso, monthOf, sameLastYear } from "./period";

export const MISSING = "Donnée manquante";
export const IN_PROGRESS_WARNING = "Journée en cours : chiffres provisoires";
export const ESTIMATE_DISCLAIMER =
  "Chiffres estimés à partir des données saisies et importées dans ALTAIR : la comptabilité officielle reste Pennylane, la caisse officielle Cashpad.";
export const TARGET_WARNING =
  "Prorata linéaire : ne tient pas compte des jours de fermeture ni du poids des jours de la semaine.";

export class ClosingDayError extends Error {}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Date civile valide « AAAA-MM-JJ » (refuse le 31/02, etc.). */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string" || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export type CompareKey = "j1" | "weekdayN1" | "dateN1";
export interface ClosingDays {
  day: string;
  j1: string;
  weekdayN1: string;
  dateN1: string;
}

/**
 * FIN-CLOSE-001 : J-1 (veille), même jour de la semaine N-1 (52 semaines avant, J-364) et même date N-1
 * (29 février → 28 février quand l'année précédente n'est pas bissextile, FIN-COMPARE-002).
 */
export function closingDays(day: string): ClosingDays {
  if (!isIsoDay(day)) throw new ClosingDayError("Date invalide (format AAAA-MM-JJ).");
  return {
    day,
    j1: addDaysIso(day, -1),
    weekdayN1: addDaysIso(day, -364),
    dateN1: sameLastYear({ from: day, to: day }).from,
  };
}

/** FIN-CLOSE-003 : vrai pour la journée en cours ; une date future est refusée. */
export function dayInProgress(day: string, today: string): boolean {
  if (!isIsoDay(day)) throw new ClosingDayError("Date invalide (format AAAA-MM-JJ).");
  if (day > today) throw new ClosingDayError("La date ne peut pas être dans le futur.");
  return day === today;
}

export const daysInMonth = (day: string) => Number(monthOf(day).to.slice(8, 10));
export const dayPeriod = (day: string): Period => ({ from: day, to: day });

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
/** « lundi 30 novembre 2026 » (calcul en UTC : aucun effet des changements d'heure). */
export function longDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate() === 1 ? "1er" : d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export const closingLabel = (day: string) => `Fermeture du ${longDay(day)}`;
export const frDay = (day: string) => day.split("-").reverse().join("/");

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

/** Durée en minutes entières (affichée « 7 h 05 »). */
export function minutesFigure(key: string, label: string, minutes: number | null, o: FigureOpts): Figure {
  if (minutes !== null && !Number.isSafeInteger(minutes)) throw new RangeError(`${label} : minutes entières attendues`);
  return build(key, label, minutes === null ? null : String(minutes), "minutes", o);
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

/** Re-clé d'une Figure d'un moteur existant (valeur, statut, formule et sources inchangés). */
export const rekey = (f: Figure, key: string, label = f.label): Figure => ({ ...f, key, label });

/** Remplace le motif d'une Figure absente (la valeur reste null, le statut « missing »). */
export const withMissingReason = (f: Figure, reason: string): Figure =>
  f.value === null
    ? { ...f, status: "missing", reliability: "none", warnings: [reason, ...f.warnings.filter((w) => w !== reason)] }
    : f;

/**
 * FIN-CLOSE-003 : journée en cours, chaque chiffre présent devient au mieux « provisoire » (un statut plus faible est gardé)
 * et porte l'avertissement ; une valeur absente reste « Donnée manquante ».
 */
export function provisional(f: Figure): Figure {
  if (f.value === null) return f;
  return {
    ...f,
    status: weakestStatus([f.status, "provisional"]),
    warnings: f.warnings.includes(IN_PROGRESS_WARNING) ? f.warnings : [IN_PROGRESS_WARNING, ...f.warnings],
  };
}

/**
 * FIN-CLOSE-002 : objectif du jour = objectif du mois ÷ nombre de jours du mois (prorata linéaire), statut prévisionnel,
 * fiabilité faible. Montant arrondi au centime, couverts à l'unité. Aucun objectif saisi : « Donnée manquante ».
 */
export function dailyTarget(
  key: string,
  label: string,
  monthValue: string | number | null,
  day: string,
  unit: "EUR" | "count",
  isDemo = false,
): Figure {
  const n = daysInMonth(day);
  const o: FigureOpts = {
    period: dayPeriod(day),
    status: "forecast",
    reliability: "low",
    formula: `objectif du mois ÷ nombre de jours du mois (${n} jours, prorata linéaire)`,
    sources: ["Budget mensuel (Finance › Budget)"],
    warnings: [TARGET_WARNING],
    missingReason: "Aucun objectif saisi pour ce mois (Finance › Budget).",
    isDemo,
  };
  if (monthValue === null || monthValue === "") return build(key, label, null, unit, o);
  const v = toDecimal(monthValue, label).div(n);
  return build(
    key,
    label,
    unit === "EUR" ? Money.of(v).round().toFixed() : v.toDecimalPlaces(0, D.ROUND_HALF_UP).toFixed(0),
    unit,
    o,
  );
}

/** Objectif d'un ratio (labor cost %) : un ratio ne se proratise pas, c'est celui du mois. */
export function ratioTarget(key: string, label: string, pct: string | null, day: string, isDemo = false): Figure {
  return build(
    key,
    label,
    pct === null ? null : toDecimal(pct, label).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
    "percent",
    {
      period: dayPeriod(day),
      status: "forecast",
      reliability: "low",
      formula: "objectif du mois (un ratio ne se proratise pas)",
      sources: ["Budget mensuel (Finance › Budget)"],
      missingReason: "Aucun objectif saisi pour ce mois (Finance › Budget).",
      isDemo,
    },
  );
}

/* ───────── Lignes, sections, mise en forme ───────── */

export interface ClosingLine {
  figure: Figure;
  j1?: Figure;
  weekdayN1?: Figure;
  dateN1?: Figure;
  target?: Figure;
  /** Évolution par rapport à la veille (null si l'une des deux valeurs manque). */
  change?: FigureChange;
}
export interface ClosingTable {
  title: string;
  columns: string[];
  rows: string[][];
  empty?: string;
}
export interface ClosingSection {
  code: string;
  title: string;
  lines: ClosingLine[];
  tables: ClosingTable[];
  notes: string[];
}

export const COMPARE_COLUMNS = [
  { key: "j1", label: "J-1", pdf: "J-1" },
  { key: "weekdayN1", label: "N-1 (jour)", pdf: "Même jour N-1" },
  { key: "dateN1", label: "N-1 (date)", pdf: "Même date N-1" },
  { key: "target", label: "Objectif", pdf: "Objectif" },
] as const;
export type ColumnKey = (typeof COMPARE_COLUMNS)[number]["key"];

export function closingLine(figure: Figure, cmp: Partial<Record<ColumnKey, Figure | undefined>> = {}): ClosingLine {
  const line: ClosingLine = { figure };
  for (const c of COMPARE_COLUMNS) if (cmp[c.key]) line[c.key] = cmp[c.key];
  if (line.j1) line.change = figureChange(figure, line.j1);
  return line;
}

/** Colonnes de comparaison réellement présentes dans une section (les colonnes vides sont retirées). */
export const sectionColumns = (s: Pick<ClosingSection, "lines">) =>
  COMPARE_COLUMNS.filter((c) => s.lines.some((l) => l[c.key] !== undefined));

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
/** Valeur affichée d'une Figure : jamais « 0 » ni « — » pour une valeur absente, toujours « Donnée manquante ». */
export function closingValue(f: Figure | undefined): string {
  if (!f || f.value === null) return MISSING;
  switch (f.unit) {
    case "EUR":
    case "EUR_per_cover":
      return formatEUR(Money.of(f.value));
    case "percent":
      return `${f.value.replace(".", ",")} %`;
    case "minutes":
      return fmtMinutes(toDecimal(f.value, f.label).toNumber());
    case "count": {
      const [i = "0", frac] = f.value.split(".");
      return `${group(i)}${frac ? `,${frac}` : ""}`;
    }
  }
}

/** Statut affiché (ou motif de l'absence). */
export const closingStatus = (f: Figure) =>
  f.value === null ? `${MISSING} : ${f.warnings[0] ?? "aucune donnée"}` : DATA_STATUS_LABEL[f.status];

/** Cellules d'une ligne : Indicateur, Jour, colonnes de comparaison présentes, Statut. */
export function lineCells(l: ClosingLine, columns: readonly { key: ColumnKey }[]): string[] {
  return [
    l.figure.label,
    closingValue(l.figure),
    ...columns.map((c) => (l[c.key] ? closingValue(l[c.key]) : "")),
    closingStatus(l.figure),
  ];
}

/** Ligne d'e-mail : « - CA HT : 1 200,00 € (J-1 : 980,00 €, +22,4 %) (N-1 : Donnée manquante) (objectif : 1 000,00 €) ». */
export function mailLine(l: ClosingLine): string {
  const parts = [`- ${l.figure.label} : ${closingValue(l.figure)}`];
  if (l.j1) parts.push(`(J-1 : ${closingValue(l.j1)}${l.change?.text ? `, ${l.change.text}` : ""})`);
  if (l.weekdayN1) parts.push(`(même jour N-1 : ${closingValue(l.weekdayN1)})`);
  if (l.target) parts.push(`(objectif : ${closingValue(l.target)})`);
  return parts.join(" ");
}
