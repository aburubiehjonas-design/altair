/** Masse salariale estimée : types, textes, coefficient en vigueur et petits calculs (voir `payroll-cost.ts`). */
import { memoize } from "@/lib/cache/memo";
import { D, toDecimal } from "./decimal";
import type { Figure, Period, Reliability } from "./data-status";
import type { ExpenseInput } from "./operating-result";
import { type ExpenseForDedup, type PayrollInjectable, type PayrollOverlap } from "./double-count";
import { splitWeek, subSplits, type WeekSplit } from "@/lib/team/payroll";
import type { HoursMethod } from "@/lib/team/day-hours";
import type { RateMethod } from "@/lib/team/planning";

/** Une journée retenue pour un salarié dans un établissement (choix FIN-PAYROLL-001 déjà fait par `chooseDayMinutes`). */
export interface PayrollDayInput {
  establishmentId: string;
  employeeId: string;
  date: string;
  minutes: number;
  method: HoursMethod;
  /** Taux horaire brut du contrat en vigueur ce jour-là, chaîne décimale pleine précision ; null = Donnée manquante. */
  rate: string | null;
  rateMethod: RateMethod | null;
  /** Durée hebdomadaire du contrat ce jour-là, en minutes (null : extra ou inconnu), pour signaler les heures majorées. */
  contractWeeklyMinutes: number | null;
  /** Forfait en jours ou dirigeant : heures au taux normal, jamais majorées (C02-215). */
  flatRate?: boolean;
  /** Stagiaire : part du taux soumise aux cotisations (C02-311). */
  internCharged?: string;
  /** Stagiaire ou dirigeant non salarié : aucun congé payé provisionné (C02-315). */
  noLeave?: boolean;
}

export interface ChargeRateVersion {
  establishmentId: string;
  effectiveFrom: string;
  /** % du brut, chaîne décimale ; null = non renseigné. */
  employerChargePct: string | null;
  sourceNote: string | null;
}

/** Ce qui n'est pas compté, par établissement : heures d'une semaine en brouillon, pointages à valider. */
export interface PayrollNotes {
  establishmentId: string;
  draftMinutes: number;
  pendingClock: number;
  /** Minutes planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement ce jour-là. */
  supersededMinutes?: number;
  /** Repas validés sans valeur du repas paramétrée (FIN-011) : non valorisés, signalés. */
  unvaluedMeals?: number;
}

export interface PayrollEstablishmentEstimate {
  establishmentId: string;
  grossHt: Figure;
  loadedHt: Figure;
  coefficient: Figure;
  /** Version du coefficient affichée (en vigueur à la fin de la période, sinon la dernière utilisée). */
  chargeRate: ChargeRateVersion | null;
  /** Minutes comptées par méthode (après remplacement par une charge saisie). */
  hours: Record<HoursMethod, number>;
  /** Minutes valorisées au salaire mensuel converti. */
  monthlyConvertedMinutes: number;
  missingRate: { employeeId: string; minutes: number }[];
  draftMinutes: number;
  pendingClock: number;
  /** Heures complémentaires et supplémentaires (tranches HCR), valorisées depuis FIN-011. */
  overtime: WeekSplit;
  replacedDays: string[];
  reliability: Reliability;
  /** true : une partie de la masse salariale chargée de cet établissement entre dans le résultat. */
  injected: boolean;
  /**
   * true : montants et heures masqués (« Non communiqué ») : l'appelant n'a pas le droit « team.view » et moins de deux
   * salariés ont des heures valorisées (brut ÷ heures donnerait un taux horaire individuel, K-109).
   */
  confidential: boolean;
  warnings: string[];
}

export interface PayrollDetailRow {
  establishmentId: string;
  employeeId: string;
  name: string | null;
  minutes: number;
  missingMinutes: number;
  grossHt: string | null;
  rateMethod: RateMethod | null;
}

export interface PayrollEstimate {
  byEstablishment: PayrollEstablishmentEstimate[];
  grossHt: Figure;
  loadedHt: Figure;
  /** Charges synthétiques « payroll_estimate » (une par suite de jours non remplacés), à ajouter aux charges du résultat. */
  expenses: ExpenseInput[];
  /** Charges « salaires et cotisations » retenues après FIN-PAYROLL-003 (les exclues sont retirées). */
  charges: ExpenseInput[];
  overlaps: PayrollOverlap[];
  /** Fiabilité de la part estimée injectée (plafond du labor cost et du résultat). */
  reliability: Reliability;
  injected: boolean;
  /** Au moins un établissement a des heures valorisées (vrai même quand les montants sont masqués). */
  hasGross: boolean;
  /** true : les totaux brut et chargé sont masqués (un établissement au moins est « Non communiqué »). */
  confidential: boolean;
  warnings: string[];
  /** Détail par salarié : seulement si l'appelant le permet (droit « team.view »). */
  detail?: PayrollDetailRow[];
}

/** Prime saisie (module Équipe) ou repas validés (avantage en nature) : montant brut d'un jour donné. */
export interface PayrollBonusInput {
  establishmentId: string;
  employeeId: string;
  date: string;
  amountGross: string;
  kind?: "prime" | "repas";
  /** Stagiaire ou dirigeant non salarié : aucun congé payé provisionné (C02-315). */
  noLeave?: boolean;
}

/** Provision de congés payés (FIN-011) : règle du dixième, 10 % de la rémunération brute de la période. */
export const PAID_LEAVE_PROVISION_PCT = "10";

export interface PayrollEstimateInput {
  period: Period;
  establishmentIds: readonly string[];
  days: readonly PayrollDayInput[];
  /** Primes brutes de la période (FIN-011). */
  bonuses?: readonly PayrollBonusInput[];
  /**
   * Jours hors de la période mais dans une semaine qui la touche : ils ne sont jamais chiffrés, ils servent seulement à
   * savoir où commencent les heures supplémentaires d'une semaine coupée par la fin du mois (mois A + mois B = A..B).
   */
  contextDays?: readonly PayrollDayInput[];
  /**
   * C19-021 : heures validées ou pointées des mêmes salariés dans les autres établissements. Jamais chiffrées ici ; dans une
   * même société (`companyOf`), elles comptent dans le seuil de la semaine, comme sur la feuille de paie (FIN-012).
   */
  siblingDays?: readonly PayrollDayInput[];
  /** Société de chaque établissement ; absente : chaque établissement garde sa semaine à lui. */
  companyOf?: Readonly<Record<string, string>>;
  /** Congés payés posés dans les semaines de la période : comptés dans le seuil des heures supplémentaires (C02-001). */
  leaveDays?: readonly { employeeId: string; date: string; part: string }[];
  /** Taux de provision des congés payés, en % (défaut : règle du dixième). "0" : sans provision (tests de la mécanique de base). */
  paidLeavePct?: string;
  versions: readonly ChargeRateVersion[];
  /** Charges « payroll » (échéances déroulées) des établissements, avec leur décision de double comptage. */
  payrollCharges: readonly ExpenseForDedup[];
  notes: readonly PayrollNotes[];
  withDetail: boolean;
  /**
   * true quand l'appelant n'a pas le droit « team.view » : un établissement dont moins de deux salariés ont des heures
   * valorisées voit ses montants et ses heures masqués (« Non communiqué »), et les totaux aussi.
   */
  confidential?: boolean;
  employeeNames?: Readonly<Record<string, string>>;
  isDemo: boolean;
  now?: string;
}

export const PAYROLL_ESTIMATE_DISCLAIMER =
  "Estimation de gestion : ne remplace ni les bulletins de paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.";
export const PAYROLL_NOT_INCLUDED =
  "Inclus : majorations des heures au-delà de la durée légale (HCR : +10 % de la 36e à la 39e heure, +20 % jusqu'à la 43e, +50 % ensuite ; complémentaires +10 % puis +25 %), provision de congés payés de 10 % (sauf stagiaires et dirigeants non salariés), primes saisies, cotisations patronales sur les repas validés (avantage en nature : la nourriture est dans le coût des marchandises). Non inclus : absences rémunérées hors congés payés, indemnités de fin de contrat, intérimaires, réductions de cotisations propres à chaque salarié (apprenti : coût réel plus bas).";
export const PAYROLL_SOURCES = [
  "Shifts validés, pointages et planning publié — module ALTAIR Équipe",
  "Contrats de travail (taux horaire brut, ou salaire mensuel converti) — module ALTAIR Équipe",
];
export const CHARGE_RATE_SOURCE =
  "Coefficient de charges patronales saisi par l'établissement (à valider par l'expert-comptable)";
export const PAYROLL_NOT_DISCLOSED =
  "Non communiqué : moins de deux salariés ont des heures valorisées sur la période ; le montant et les heures révéleraient un salaire individuel (droit « Équipe » requis).";
export const COEFFICIENT_MISSING =
  "Coefficient de charges patronales non renseigné : masse salariale chargée « Donnée manquante », rien n'est injecté dans le résultat estimé.";

export const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
export const weakestReliability = (rs: readonly Reliability[]): Reliability =>
  rs.length ? rs.reduce((a, b) => (RANK[b] < RANK[a] ? b : a)) : "none";

/** « 12 h 30 » ; « 7 h ». */
export const fmtPayrollHours = (min: number) => {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
};
/** Tranches d'une semaine dont le seuil tient compte des congés payés ; ces congés ne sont pas eux-mêmes des heures. */
export const splitWithLeave = (worked: number, contract: number | null, leaveMin: number): WeekSplit =>
  leaveMin > 0
    ? subSplits(splitWeek(worked + leaveMin, contract), splitWeek(leaveMin, contract))
    : splitWeek(worked, contract);

/**
 * Majoration d'une semaine, en « minutes × % » (FIN-011, FIN-012). Le taux horaire est un taux de base (un salaire
 * mensuel de 39 h est divisé par 170,73 h « pondérées », `team/salary.ts`) : toute heure au-delà de 35 h est donc
 * majorée selon le barème HCR, +10 % (36e-39e), +20 % (40e-43e), +50 % ensuite. Temps partiel : heures
 * complémentaires +10 % jusqu'au dixième du contrat, +25 % au-delà.
 */
export const premiumMinutePct = (worked: number, contract: number | null, leaveMin = 0): D =>
  splitPremiumPct(splitWithLeave(worked, contract, leaveMin));

export function splitPremiumPct(w: WeekSplit): D {
  return new D(w.comp10)
    .times(10)
    .plus(new D(w.comp25).times(25))
    .plus(new D(w.ot10).times(10))
    .plus(new D(w.ot20).times(20))
    .plus(new D(w.ot50).times(50));
}

/** Part d'un établissement dans les tranches d'un jour (minutes entières, pour l'affichage). */
export const shareOfSplit = (w: WeekSplit, minutes: number, all: number): WeekSplit => {
  if (minutes === all) return w;
  const part = (m: number) => Math.round((m * minutes) / all);
  const comp10 = part(w.comp10),
    comp25 = part(w.comp25);
  return { complementary: comp10 + comp25, comp10, comp25, ot10: part(w.ot10), ot20: part(w.ot20), ot50: part(w.ot50) };
};

export const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const pctLabel = (p: string) => `${new D(p).toString().replace(".", ",")} %`;
export const mondayKey = memoize((iso: string): string => {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const dow = new Date(t).getUTCDay();
  return new Date(t - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
});

/**
 * Version du coefficient en vigueur un jour donné : la plus récente dont la date d'effet est ≤ ce jour ET qui renseigne
 * un coefficient. Une version qui ne porte que le seuil d'alerte ne remet pas le coefficient à « Donnée manquante » :
 * le coefficient de la version précédente continue de s'appliquer.
 */
export function chargeRateAt(
  versions: readonly ChargeRateVersion[],
  establishmentId: string,
  date: string,
): ChargeRateVersion | null {
  let best: ChargeRateVersion | null = null;
  for (const v of versions) {
    if (v.establishmentId !== establishmentId || v.effectiveFrom > date || v.employerChargePct === null) continue;
    if (!best || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best;
}

/**
 * L'estimation d'un établissement est injectée si, hors jours remplacés par une charge saisie, au moins une journée est
 * valorisée et chaque journée valorisée a un coefficient en vigueur (même règle que `loadedOk` ci-dessous).
 */
export function payrollInjectable(
  days: readonly PayrollDayInput[],
  versions: readonly ChargeRateVersion[],
): PayrollInjectable {
  return (est, replaced) => {
    const valued = days.filter(
      (d) => d.establishmentId === est && d.minutes > 0 && d.rate !== null && !replaced.has(d.date),
    );
    return valued.length > 0 && valued.every((d) => chargeRateAt(versions, est, d.date) !== null);
  };
}

/**
 * PERF (audit vitesse 23/12/2026) : le brut d'une journée et son coût chargé ne dépendent que de trois valeurs (taux,
 * minutes, coefficient), identiques d'un jour et d'un mois à l'autre. Même calcul à pleine précision, fait une seule fois.
 */
export const chargeFactor = memoize((pct: string): D =>
  new D(1).plus(toDecimal(pct, "coefficient de charges patronales").div(100)),
);
export const grossByKey = memoize((key: string): D => {
  const [rate, minutes] = key.split("|");
  return toDecimal(rate!, "taux horaire").times(Number(minutes)).div(60);
});
export const loadedByKey = memoize((key: string): D => {
  const cut = key.lastIndexOf("|");
  return grossByKey(key.slice(0, cut)).times(chargeFactor(key.slice(cut + 1)));
});
// La valeur d'origine est vérifiée avant de former la clé : un nombre à virgule JavaScript reste refusé.
export const dayGross = (rate: string, minutes: number): D => {
  toDecimal(rate, "taux horaire");
  return grossByKey(`${rate}|${minutes}`);
};
/** Gratification d'un stagiaire : cotisations sur la seule part au-dessus de la franchise. */
export const internLoaded = (rate: string, charged: string, minutes: number, pct: string): D =>
  dayGross(rate, minutes).plus(dayGross(charged, minutes).times(chargeFactor(pct).minus(1)));
export const dayLoaded = (rate: string, minutes: number, pct: string): D => {
  chargeFactor(pct);
  return loadedByKey(`${rate}|${minutes}|${pct}`);
};
