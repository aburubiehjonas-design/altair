/** Suivi de la masse salariale : types, libellés et petites fonctions (voir `payroll-tracking.ts`). */
import { memoize } from "@/lib/cache/memo";
import { D } from "./decimal";
import { Money } from "./money";
import type { Figure, Period, Reliability } from "./data-status";
import { type ChargeRateVersion } from "./payroll-cost";
export interface TrackingRow {
  establishmentId: string;
  employeeId: string;
  team: string;
  date: string;
  minutes: number;
  /** Taux horaire brut du contrat ce jour-là (chaîne décimale), null = Donnée manquante. */
  rate: string | null;
  /**
   * Durée hebdomadaire du contrat en minutes (null : extra). Renseignée (même null), elle active les majorations
   * (FIN-PAYROLL-013, mêmes règles que le bandeau du planning) ; absente (undefined) : heures au taux normal.
   */
  contractWeeklyMinutes?: number | null;
  /** Forfait en jours ou dirigeant : heures au taux normal, jamais majorées (C02-215). */
  flatRate?: boolean;
  /** Stagiaire : part du taux soumise aux cotisations (C02-311). */
  internCharged?: string;
  /** Stagiaire ou dirigeant non salarié : aucun congé payé provisionné (C02-315). */
  noLeave?: boolean;
  /** Heure de début (ordre des heures dans la semaine pour les majorations). */
  startTime?: string;
  /** Poste du contrat ce jour-là (v0.386, regroupement « par poste » de RH › Masse salariale) ; absent : « Poste non renseigné ». */
  position?: string | null;
}
export interface PlannedRow extends TrackingRow {
  published: boolean;
  /**
   * Journée validée à moitié et sans pointage : seuls ses services validés ont un réel (C02-293). Absent : le réel est connu
   * dès que la personne en a un ce jour-là.
   */
  confirmed?: boolean;
}
/**
 * Élément de rémunération hors heures (FIN-PAYROLL-014) : prime saisie, ou repas pris sur place (avantage en nature,
 * repas validés × valeur du repas saisie). Montant brut, chargé avec le coefficient du jour. Compté dans le prévu et le
 * réel (jamais dans l'écart : ce n'est pas un élément du planning) ; daté d'aujourd'hui ou avant, il est réel.
 */
export interface ExtraItem {
  establishmentId: string;
  employeeId: string;
  team: string;
  date: string;
  kind: "prime" | "repas";
  gross: string;
  /** Stagiaire ou dirigeant non salarié : aucun congé payé provisionné (C02-315). */
  noLeave?: boolean;
  label?: string;
  position?: string | null;
}
export interface ActualRow extends TrackingRow {
  method: "validated" | "clock";
}

export interface PayrollTrackingInput {
  period: Period;
  /** Aujourd'hui (Europe/Paris) : le réel s'arrête là, la projection reprend le prévu ensuite. */
  today: string;
  planned: readonly PlannedRow[];
  actual: readonly ActualRow[];
  versions: readonly ChargeRateVersion[];
  /** CA HT importé par jour (tous établissements du périmètre), chaîne décimale. null = ventes non visibles. */
  salesByDay: ReadonlyMap<string, string> | null;
  /** Seuil masse salariale / CA (% , chaîne décimale) et son origine, null = aucun seuil. */
  threshold: { pct: string; source: "parametre" | "budget" } | null;
  /** Pointages « à valider » ignorés, sur la période. */
  pendingClock: number;
  /** Primes et avantages en nature (FIN-PAYROLL-014). */
  extras?: readonly ExtraItem[];
  /** Repas validés non valorisés (valeur du repas non renseignée). */
  unvaluedMeals?: number;
  /**
   * C19-074 : heures validées ou pointées des mêmes salariés dans les autres établissements de la même société. Jamais
   * chiffrées ici : elles avancent la position dans la semaine (seuils), comme `computePayrollEstimate` (FIN-012).
   */
  elsewhere?: readonly { employeeId: string; date: string; minutes: number }[];
  /** Congés payés posés dans les semaines de la période : comptés dans le seuil des heures supplémentaires (C02-001). */
  leaveDays?: readonly { employeeId: string; date: string; part: string }[];
  /** Provision de congés payés en % (FIN-06 : 10 % par défaut, comme `computePayrollEstimate`). */
  paidLeavePct?: string;
  isDemo: boolean;
  now?: string;
}

/** Montants d'une tranche (jour, équipe, semaine) : null = Donnée manquante. */
export interface Amounts {
  minutes: number;
  /** Minutes sans taux horaire (non valorisées). */
  missingRateMinutes: number;
  gross: string | null;
  loaded: string | null;
}

export interface TrackingDay {
  date: string;
  past: boolean;
  planned: Amounts;
  /** null : aucun réel (jour futur, ou jour passé sans validation ni pointage). */
  actual: Amounts | null;
  /** Minutes planifiées d'un jour passé sans réel pour la personne (ni validé, ni pointé). */
  unconfirmedMinutes: number;
  salesHt: string | null;
  /** Chargé réel ÷ CA HT × 100 (2 décimales). */
  ratioActual: string | null;
  /** Chargé prévu ÷ CA HT × 100 : ce qu'aurait coûté le planning pour ce CA. */
  ratioPlanned: string | null;
  overThreshold: boolean;
}

export interface TrackingGroup {
  key: string;
  planned: Amounts;
  actual: Amounts;
  comparablePlanned: Amounts;
}

export interface PayrollTracking {
  days: TrackingDay[];
  weeks: (TrackingGroup & { from: string; to: string; salesHt: string | null })[];
  teams: TrackingGroup[];
  /** Par poste du contrat (v0.386). */
  positions: TrackingGroup[];
  plannedLoaded: Figure;
  plannedGross: Figure;
  actualLoaded: Figure;
  actualGross: Figure;
  /** Prévu sur les jours où le réel est connu. */
  comparablePlannedLoaded: Figure;
  variance: Figure;
  projection: Figure;
  salesHt: Figure;
  ratioActual: Figure;
  ratioPlanned: Figure;
  threshold: Figure;
  /** Primes et avantages en nature chargés de la période (inclus dans le prévu et le réel). */
  extras: Figure;
  daysOverThreshold: string[];
  /** Heures de la période en minutes (v0.386) : planifiées, et réelles (validées ou pointées) jusqu'à aujourd'hui. */
  plannedMinutes: number;
  actualMinutes: number;
  /**
   * Productivité réelle (audit RH 21/12, RH-03) : CA HT et minutes réelles des seuls jours complets, qui ont des ventes,
   * des heures réelles et aucune heure planifiée restée sans validation ni pointage. Sinon le CA de toute la période était
   * divisé par quelques heures pointées (26 770 € par heure dans la démonstration).
   */
  productivityBase: { salesHt: string | null; minutes: number; days: number };
  draftMinutes: number;
  hasCoefficient: boolean;
  warnings: string[];
}

/** Libellé du regroupement des heures sans poste de contrat (extra sans contrat, contrat sans poste). */
export const NO_POSITION = "Poste non renseigné";
export const TRACKING_NOT_INCLUDED =
  "Inclus : provision de congés payés de 10 % (sauf stagiaires et dirigeants non salariés, même calcul que Mon argent et Bénéfice). Non inclus : absences rémunérées hors congés payés, primes non saisies, indemnités de fin de contrat, intérimaires.";
export const PREMIUM_NOTE =
  "Majorations des heures au-delà du contrat incluses (complémentaires +10 % / +25 %, HCR +10 % / +20 % / +50 %, heures structurelles des contrats 39 h et 42 h comprises) : taux à valider par l'expert-comptable.";

export interface Acc {
  minutes: number;
  missing: number;
  gross: D;
  loaded: D;
  valued: number;
  noCoef: number;
  items: number;
}
export const acc = (): Acc => ({
  minutes: 0,
  missing: 0,
  gross: new D(0),
  loaded: new D(0),
  valued: 0,
  noCoef: 0,
  items: 0,
});
export const toAmounts = (a: Acc): Amounts => ({
  minutes: a.minutes,
  missingRateMinutes: a.missing,
  gross: a.valued > 0 || a.items > 0 ? Money.of(a.gross).round().toFixed() : null,
  loaded: (a.valued > 0 || a.items > 0) && a.noCoef === 0 ? Money.of(a.loaded).round().toFixed() : null,
});
export const ratio = (num: string | null, den: string | null) =>
  num !== null && den !== null && new D(den).gt(0)
    ? new D(num).div(den).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
    : null;
export const mondayKey = memoize((iso: string): string => {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const dow = new Date(t).getUTCDay();
  return new Date(t - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
});

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
export function weakestRel(a: Reliability, b: Reliability): Reliability {
  return RANK[a] <= RANK[b] ? a : b;
}
