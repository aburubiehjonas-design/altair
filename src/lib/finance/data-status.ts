/**
 * Qualification systématique des données (cahier des charges §7).
 * L'ordre reflète la fiabilité décroissante ; un agrégat prend le statut
 * le moins fiable de ses composants.
 */
export const DATA_STATUSES = [
  "real_validated",
  "real_unvalidated",
  "provisional",
  "estimated",
  "forecast",
  "missing",
] as const;
export type DataStatus = (typeof DATA_STATUSES)[number];

export const DATA_STATUS_LABEL: Record<DataStatus, string> = {
  real_validated: "Donnée réelle validée",
  real_unvalidated: "Donnée réelle non validée",
  provisional: "Donnée provisoire",
  estimated: "Donnée estimée",
  forecast: "Donnée prévisionnelle",
  missing: "Donnée manquante",
};

export function weakestStatus(statuses: readonly DataStatus[]): DataStatus {
  if (statuses.length === 0) return "missing";
  let worst = 0;
  for (const s of statuses) worst = Math.max(worst, DATA_STATUSES.indexOf(s));
  return DATA_STATUSES[worst] ?? "missing";
}

export type Reliability = "high" | "medium" | "low" | "none";

export interface Period {
  /** Date de début incluse, format AAAA-MM-JJ */
  from: string;
  /** Date de fin incluse, format AAAA-MM-JJ */
  to: string;
}

/**
 * Chiffre traçable : toute valeur affichée par ALTAIR transporte sa source,
 * sa formule, sa période, sa date de synchronisation, son niveau de fiabilité
 * et son statut de validation.
 */
export interface Figure<T = string> {
  key: string;
  label: string;
  /** Valeur sérialisée (chaîne décimale) ou null si manquante */
  value: T | null;
  /** « minutes » : durée en minutes entières (heures pointées, rapport de fermeture v0.89). */
  unit: "EUR" | "percent" | "count" | "EUR_per_cover" | "minutes";
  status: DataStatus;
  reliability: Reliability;
  formula: string;
  sources: string[];
  period: Period;
  lastSyncAt: string | null;
  computedAt: string;
  validation: "validated" | "not_validated" | "not_applicable";
  /** Pièces justificatives (ids de lots d'import, de charges…) */
  evidence: string[];
  warnings: string[];
  isDemo: boolean;
}

/** Vrai si aucun de ces chiffres n'est connu (un zéro connu compte comme un chiffre). */
export const allMissing = (figures: readonly (Pick<Figure, "value"> | null | undefined)[]): boolean =>
  figures.every((f) => !f || f.value === null);
