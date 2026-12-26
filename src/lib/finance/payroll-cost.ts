/**
 * Masse salariale chargée ESTIMÉE (docs/regles/FINANCIAL_RULES.md §16, FIN-PAYROLL-001 à 003). Moteur pur, testé :
 * heures retenues par jour (validées, sinon pointées, sinon planning publié) × taux horaire brut du contrat en vigueur
 * ce jour-là × (1 + coefficient de charges patronales ÷ 100), coefficient saisi par l'établissement et versionné.
 * Aucun flottant, aucun arrondi intermédiaire : arrondi au centime sur les totaux seulement.
 * Ce n'est ni une paie ni une écriture comptable : les bulletins restent établis par le cabinet de paie ou
 * l'expert-comptable, la comptabilité dans Pennylane.
 */
import { memoize } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import type { Figure, Period, Reliability } from "./data-status";
import { eachDay } from "./period";
import { addDays } from "./recurrence";
import type { ExpenseInput } from "./operating-result";
import {
  detectPayrollOverlap,
  type ExpenseForDedup,
  type PayrollInjectable,
  type PayrollOverlap,
} from "./double-count";
import {
  EMPTY_SPLIT,
  addSplits,
  paidLeaveThresholdMinutes,
  splitWeek,
  subSplits,
  type WeekSplit,
} from "@/lib/team/payroll";
import type { HoursMethod } from "@/lib/team/day-hours";
import type { RateMethod } from "@/lib/team/planning";

export type { HoursMethod, RateMethod };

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
  "Inclus : majorations des heures au-delà de la durée légale (HCR : +10 % de la 36e à la 39e heure, +20 % jusqu'à la 43e, +50 % ensuite ; complémentaires +10 % puis +25 %), provision de congés payés de 10 %, primes saisies, cotisations patronales sur les repas validés (avantage en nature : la nourriture est dans le coût des marchandises). Non inclus : absences rémunérées hors congés payés, intérimaires, réductions de cotisations propres à chaque salarié.";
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

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
export const weakestReliability = (rs: readonly Reliability[]): Reliability =>
  rs.length ? rs.reduce((a, b) => (RANK[b] < RANK[a] ? b : a)) : "none";

/** « 12 h 30 » ; « 7 h ». */
export const fmtPayrollHours = (min: number) => {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
};
/** Tranches d'une semaine dont le seuil tient compte des congés payés ; ces congés ne sont pas eux-mêmes des heures. */
const splitWithLeave = (worked: number, contract: number | null, leaveMin: number): WeekSplit =>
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

function splitPremiumPct(w: WeekSplit): D {
  return new D(w.comp10)
    .times(10)
    .plus(new D(w.comp25).times(25))
    .plus(new D(w.ot10).times(10))
    .plus(new D(w.ot20).times(20))
    .plus(new D(w.ot50).times(50));
}

/** Part d'un établissement dans les tranches d'un jour (minutes entières, pour l'affichage). */
const shareOfSplit = (w: WeekSplit, minutes: number, all: number): WeekSplit => {
  if (minutes === all) return w;
  const part = (m: number) => Math.round((m * minutes) / all);
  const comp10 = part(w.comp10),
    comp25 = part(w.comp25);
  return { complementary: comp10 + comp25, comp10, comp25, ot10: part(w.ot10), ot20: part(w.ot20), ot50: part(w.ot50) };
};

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const pctLabel = (p: string) => `${new D(p).toString().replace(".", ",")} %`;
const mondayKey = memoize((iso: string): string => {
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
const chargeFactor = memoize((pct: string): D =>
  new D(1).plus(toDecimal(pct, "coefficient de charges patronales").div(100)),
);
const grossByKey = memoize((key: string): D => {
  const [rate, minutes] = key.split("|");
  return toDecimal(rate!, "taux horaire").times(Number(minutes)).div(60);
});
const loadedByKey = memoize((key: string): D => {
  const cut = key.lastIndexOf("|");
  return grossByKey(key.slice(0, cut)).times(chargeFactor(key.slice(cut + 1)));
});
// La valeur d'origine est vérifiée avant de former la clé : un nombre à virgule JavaScript reste refusé.
const dayGross = (rate: string, minutes: number): D => {
  toDecimal(rate, "taux horaire");
  return grossByKey(`${rate}|${minutes}`);
};
const dayLoaded = (rate: string, minutes: number, pct: string): D => {
  chargeFactor(pct);
  return loadedByKey(`${rate}|${minutes}|${pct}`);
};

export function computePayrollEstimate(input: PayrollEstimateInput): PayrollEstimate {
  const { period } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const base = { period, lastSyncAt: null, computedAt, isDemo: input.isDemo, validation: "not_validated" as const };
  const inWindow = (d: string) => d >= period.from && d <= period.to;
  const days = input.days.filter((d) => inWindow(d.date) && d.minutes > 0);
  const overlap = detectPayrollOverlap(input.payrollCharges, days, period, payrollInjectable(days, input.versions));
  const ests = [...new Set([...input.establishmentIds, ...days.map((d) => d.establishmentId)])];
  const window = eachDay(period);
  const expenses: ExpenseInput[] = [];
  const detail: PayrollDetailRow[] = [];

  const leaveByWeek = new Map<string, { date: string; part: string }[]>();
  for (const a of input.leaveDays ?? []) {
    const k = `${a.employeeId}|${mondayKey(a.date)}`;
    leaveByWeek.set(k, [...(leaveByWeek.get(k) ?? []), a]);
  }

  // Heures faites ailleurs, par salarié et par semaine. Un planning non pointé dans un autre établissement ne déplace pas le
  // seuil (même règle que la feuille de paie) : la somme des établissements reste égale au groupe.
  // PERF (audit performance 19/12/2026, lot 1) : seuls les jours à 6 jours ou moins de la période peuvent appartenir à
  // une semaine dont le dernier jour travaillé tombe dans la période ; les autres semaines sont écartées plus bas de toute
  // façon. Même résultat, sans recalculer toute l'année pour chacun des 12 mois du Bénéfice et du Pré-bilan.
  const poolFrom = addDays(period.from, -6),
    poolTo = addDays(period.to, 6);
  const realByWeek = new Map<string, Map<string, PayrollDayInput>>();
  if (input.companyOf)
    for (const d of [...input.days, ...(input.contextDays ?? []), ...(input.siblingDays ?? [])]) {
      if (d.minutes <= 0 || d.method === "planning" || d.date < poolFrom || d.date > poolTo) continue;
      const k = `${d.employeeId}|${mondayKey(d.date)}`;
      const g = realByWeek.get(k) ?? new Map<string, PayrollDayInput>();
      g.set(`${d.establishmentId}|${d.date}`, d);
      realByWeek.set(k, g);
    }
  const byEstablishment = ests.map((est): PayrollEstablishmentEstimate => {
    const replaced = overlap.replacedDays.get(est) ?? new Set<string>();
    const counted = days.filter((d) => d.establishmentId === est && !replaced.has(d.date));
    const note = input.notes.find((n) => n.establishmentId === est);
    const hours: Record<HoursMethod, number> = { validated: 0, clock: 0, planning: 0 };
    const missing = new Map<string, number>();
    const loadedByDay = new Map<string, D>();
    const usedVersions = new Map<string, ChargeRateVersion>();
    let gross = new D(0),
      loaded = new D(0),
      valued = 0,
      monthlyConverted = 0,
      noCoefMinutes = 0;
    /** Journées de chaque salarié dans cet établissement, par semaine (lundi → dimanche), jours hors période compris. */
    const weeks = new Map<string, PayrollDayInput[]>();
    const perEmployee = new Map<string, { minutes: number; missing: number; gross: D; method: RateMethod | null }>();
    for (const d of counted) {
      hours[d.method] += d.minutes;
      const pe = perEmployee.get(d.employeeId) ?? { minutes: 0, missing: 0, gross: new D(0), method: null };
      pe.minutes += d.minutes;
      perEmployee.set(d.employeeId, pe);
      if (d.rate === null) {
        missing.set(d.employeeId, (missing.get(d.employeeId) ?? 0) + d.minutes);
        pe.missing += d.minutes;
        continue;
      }
      // Taux × minutes ÷ 60 à pleine précision (FINANCIAL_RULES §2) : pas de `grossCost`, qui arrondit à chaque appel.
      const g = dayGross(d.rate, d.minutes);
      gross = gross.plus(g);
      valued += d.minutes;
      pe.gross = pe.gross.plus(g);
      pe.method = d.rateMethod;
      if (d.rateMethod === "monthly_converted") monthlyConverted += d.minutes;
      const v = chargeRateAt(input.versions, est, d.date);
      if (!v || v.employerChargePct === null) {
        noCoefMinutes += d.minutes;
        continue;
      }
      usedVersions.set(v.effectiveFrom, v);
      const l = dayLoaded(d.rate, d.minutes, v.employerChargePct);
      loaded = loaded.plus(l);
      loadedByDay.set(d.date, (loadedByDay.get(d.date) ?? new D(0)).plus(l));
    }
    // FIN-011 : majorations des heures supplémentaires et complémentaires, le jour où elles sont faites (C19-246). La semaine
    // est lue en entier pour situer chaque heure, jours hors période compris : une semaine coupée par la fin du mois est
    // partagée entre les deux mois, sans rien compter deux fois. Même règle que le suivi prévu / réel (FIN-PAYROLL-013).
    // Avant, toute la majoration allait au dernier jour travaillé : Masse salariale et Mon argent différaient pour un même mois.
    const seen = new Set<string>();
    for (const d of [...input.days, ...(input.contextDays ?? [])]) {
      if (d.establishmentId !== est || d.minutes <= 0 || d.date < poolFrom || d.date > poolTo) continue;
      const id = `${d.employeeId}|${d.date}|${d.method}|${d.minutes}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const wk = `${d.employeeId}|${mondayKey(d.date)}`;
      const w = weeks.get(wk);
      if (w) w.push(d);
      else weeks.set(wk, [d]);
    }
    const company = input.companyOf?.[est];
    let overtime = EMPTY_SPLIT,
      premium = new D(0);
    for (const [key, own] of weeks) {
      if (!own.some((d) => inWindow(d.date) && !replaced.has(d.date))) continue;
      own.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      // Heures de la même société faites ailleurs, jour par jour : elles avancent le seuil sans être chiffrées ici (C19-021).
      const total = new Map<string, number>();
      for (const d of own) total.set(d.date, (total.get(d.date) ?? 0) + d.minutes);
      if (company)
        for (const d of realByWeek.get(key)?.values() ?? [])
          if (d.establishmentId !== est && input.companyOf?.[d.establishmentId] === company)
            total.set(d.date, (total.get(d.date) ?? 0) + d.minutes);
      const dates = [...total.keys()].sort();
      let before = paidLeaveThresholdMinutes(own.at(-1)!.contractWeeklyMinutes, leaveByWeek.get(key) ?? [], dates);
      const start = new Map<string, number>();
      for (const date of dates) {
        start.set(date, before);
        before += total.get(date)!;
      }
      for (const d of own) {
        if (!inWindow(d.date) || replaced.has(d.date)) continue;
        const from = start.get(d.date)!,
          all = total.get(d.date)!;
        const split = subSplits(
          splitWeek(from + all, d.contractWeeklyMinutes),
          splitWeek(from, d.contractWeeklyMinutes),
        );
        const pct = splitPremiumPct(split);
        if (pct.isZero()) continue;
        // Même jour dans deux établissements : la majoration du jour est partagée au prorata des minutes.
        overtime = addSplits(overtime, shareOfSplit(split, d.minutes, all));
        if (d.rate === null) continue;
        const amount = toDecimal(d.rate, "taux horaire").times(pct).times(d.minutes).div(all).div(6000);
        premium = premium.plus(amount);
        gross = gross.plus(amount);
        const v = chargeRateAt(input.versions, est, d.date);
        if (v && v.employerChargePct !== null) {
          const l = amount.times(chargeFactor(v.employerChargePct));
          loaded = loaded.plus(l);
          loadedByDay.set(d.date, (loadedByDay.get(d.date) ?? new D(0)).plus(l));
        }
      }
    }
    // Primes saisies (hors jours remplacés par une charge « salaires » saisie).
    let bonusTotal = new D(0),
      mealTotal = new D(0),
      mealCharges = new D(0);
    const mealChargesByDay = new Map<string, D>();
    const rewarded = new Set<string>();
    let bonusWithoutCoef = false;
    for (const b of (input.bonuses ?? []).filter(
      (x) => x.establishmentId === est && inWindow(x.date) && !replaced.has(x.date),
    )) {
      const amount = toDecimal(b.amountGross, "prime");
      if (b.kind === "repas") {
        // Repas en nature : la nourriture est déjà dans le coût des marchandises et l'avantage est repris sur le net du
        // salarié ; seul coût en plus pour l'employeur, les cotisations patronales sur l'avantage (jamais deux fois le repas).
        mealTotal = mealTotal.plus(amount);
        const v = chargeRateAt(input.versions, est, b.date);
        if (!v || v.employerChargePct === null) continue;
        const l = amount.times(toDecimal(v.employerChargePct, "coefficient de charges patronales").div(100));
        mealCharges = mealCharges.plus(l);
        mealChargesByDay.set(b.date, (mealChargesByDay.get(b.date) ?? new D(0)).plus(l));
        continue;
      }
      bonusTotal = bonusTotal.plus(amount);
      gross = gross.plus(amount);
      rewarded.add(b.employeeId);
      const v = chargeRateAt(input.versions, est, b.date);
      if (!v || v.employerChargePct === null) {
        bonusWithoutCoef = true;
        continue;
      }
      usedVersions.set(v.effectiveFrom, v);
      const l = amount.times(chargeFactor(v.employerChargePct));
      loaded = loaded.plus(l);
      loadedByDay.set(b.date, (loadedByDay.get(b.date) ?? new D(0)).plus(l));
    }
    // Congés payés : provision du dixième sur toute la rémunération (heures, majorations, primes), jour par jour.
    const cp = toDecimal(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT, "provision de congés payés").div(100);
    const leave = gross.times(cp);
    gross = gross.plus(leave);
    loaded = loaded.times(new D(1).plus(cp));
    for (const [d, v] of loadedByDay) loadedByDay.set(d, v.times(new D(1).plus(cp)));
    loaded = loaded.plus(mealCharges);
    for (const [d, v] of mealChargesByDay) loadedByDay.set(d, (loadedByDay.get(d) ?? new D(0)).plus(v));
    const missingRate = [...missing.entries()]
      .map(([employeeId, minutes]) => ({ employeeId, minutes }))
      .sort((a, b) => b.minutes - a.minutes);
    const draftMinutes = note?.draftMinutes ?? 0,
      pendingClock = note?.pendingClock ?? 0,
      superseded = note?.supersededMinutes ?? 0;
    // C19-247 : une prime versée un jour sans aucune heure est une dépense de ce jour ; elle manquait à sa ligne et comptait
    // seulement dans le total de la période.
    const hasGross = valued > 0 || bonusTotal.gt(0);
    const loadedOk = hasGross && noCoefMinutes === 0 && !bonusWithoutCoef;
    const anyOvertime = overtime.complementary + overtime.ot10 + overtime.ot20 + overtime.ot50 > 0;

    const grossRel: Reliability = !hasGross
      ? "none"
      : missingRate.length || pendingClock > 0
        ? "low"
        : hours.planning > 0 || monthlyConverted > 0 || anyOvertime
          ? "medium"
          : "high";
    const loadedRel: Reliability = loadedOk ? grossRel : "none";

    // Coefficient : version en vigueur à la fin de la période (ou la dernière utilisée), toutes les versions utilisées citées.
    const atEnd = chargeRateAt(input.versions, est, period.to);
    const used = [...usedVersions.values()].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
    const shown = atEnd ?? used.at(-1) ?? null;
    const coefWarnings: string[] = [];
    if (used.length > 1)
      coefWarnings.push(
        `Coefficients différents sur la période : ${used.map((v) => `${pctLabel(v.employerChargePct!)} à partir du ${ddmm(v.effectiveFrom)}`).join(", ")} (appliqués jour par jour).`,
      );
    if (hasGross && noCoefMinutes > 0)
      coefWarnings.push(
        noCoefMinutes === valued
          ? COEFFICIENT_MISSING
          : `${fmtPayrollHours(noCoefMinutes)} travaillées avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`,
      );
    else if (bonusWithoutCoef)
      coefWarnings.push(
        `Prime versée avant toute version du coefficient de charges patronales : ${COEFFICIENT_MISSING}`,
      );
    const coefficient: Figure = {
      ...base,
      key: "employer_charge_pct",
      label: "Coefficient de charges patronales",
      value: shown?.employerChargePct ? new D(shown.employerChargePct).toFixed(2) : null,
      unit: "percent",
      status: shown?.employerChargePct ? "estimated" : "missing",
      reliability: shown?.employerChargePct ? "low" : "none",
      formula: "Pourcentage du brut saisi par l'établissement, version en vigueur le jour travaillé",
      sources: [CHARGE_RATE_SOURCE],
      evidence: shown ? [`parametre-masse-salariale:${est}:${shown.effectiveFrom}`] : [],
      warnings: shown?.employerChargePct
        ? [`À valider par l'expert-comptable${shown.sourceNote ? ` — ${shown.sourceNote}` : ""}.`, ...coefWarnings]
        : [
            `Coefficient de charges patronales : Donnée manquante — à renseigner (taux fourni par l'expert-comptable ou le cabinet de paie, ALTAIR ne propose aucun taux par défaut).`,
          ],
    };

    const warnings: string[] = [];
    if (draftMinutes > 0)
      warnings.push(`${fmtPayrollHours(draftMinutes)} planifiées dans une semaine non publiée, non comptées.`);
    if (superseded > 0)
      warnings.push(
        `${fmtPayrollHours(superseded)} planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement le même jour.`,
      );
    if (pendingClock > 0)
      warnings.push(
        `${pluriel(pendingClock, "pointage à valider ignoré", "pointages à valider ignorés")} : à valider dans la pointeuse.`,
      );
    if (missingRate.length)
      warnings.push(
        `${fmtPayrollHours(missingRate.reduce((t, m) => t + m.minutes, 0))} sans taux horaire (${pluriel(missingRate.length, "salarié")} : contrat sans taux ni salaire mensuel, dirigeant, stagiaire ou aucun contrat ce jour-là) : Donnée manquante pour ces heures, masse salariale sous-estimée.`,
      );
    if (hours.planning > 0)
      warnings.push(`${fmtPayrollHours(hours.planning)} reprises du planning publié (ni validées, ni pointées).`);
    if (monthlyConverted > 0)
      warnings.push(
        `${fmtPayrollHours(monthlyConverted)} valorisées au salaire mensuel converti à la durée hebdomadaire du contrat (salaire ÷ (heures × 52 ÷ 12)).`,
      );
    if (anyOvertime) {
      const parts = [
        overtime.complementary ? `${fmtPayrollHours(overtime.complementary)} complémentaires` : null,
        overtime.ot10 ? `${fmtPayrollHours(overtime.ot10)} à +10 %` : null,
        overtime.ot20 ? `${fmtPayrollHours(overtime.ot20)} à +20 %` : null,
        overtime.ot50 ? `${fmtPayrollHours(overtime.ot50)} à +50 %` : null,
      ].filter(Boolean);
      warnings.push(
        `Heures au-delà de 35 h ou complémentaires : ${parts.join(", ")} ; majorations valorisées${premium.gt(0) ? ` (${Money.of(premium).round().toFixed().replace(".", ",")} € brut)` : ""}.`,
      );
    }
    if (replaced.size)
      warnings.push(`${pluriel(replaced.size, "jour remplacé")} par une charge « salaires et cotisations » saisie.`);
    if (bonusTotal.gt(0))
      warnings.push(`Primes saisies comprises : ${Money.of(bonusTotal).round().toFixed().replace(".", ",")} € brut.`);
    if (mealTotal.gt(0))
      warnings.push(
        `Repas validés (avantage en nature, ${Money.of(mealTotal).round().toFixed().replace(".", ",")} €) : seules les cotisations patronales sur l'avantage sont comptées${mealCharges.gt(0) ? ` (${Money.of(mealCharges).round().toFixed().replace(".", ",")} €)` : ""}, la nourriture étant déjà dans le coût des marchandises.`,
      );
    if (note?.unvaluedMeals)
      warnings.push(
        `${pluriel(note.unvaluedMeals, "repas validé non valorisé", "repas validés non valorisés")} : renseignez la valeur du repas dans les paramètres de masse salariale.`,
      );
    if (hasGross && leave.gt(0))
      warnings.push(
        `Provision de congés payés comprise : ${Money.of(leave).round().toFixed().replace(".", ",")} € brut (${pctLabel(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT)} de la rémunération, règle du dixième).`,
      );
    if (shown?.employerChargePct && hasGross)
      coefWarnings.unshift(
        `Coefficient de charges patronales : ${pctLabel(shown.employerChargePct)} (à valider par l'expert-comptable${shown.sourceNote ? ` — ${shown.sourceNote}` : ""}).`,
      );
    warnings.push(PAYROLL_NOT_INCLUDED);

    const grossHt: Figure = {
      ...base,
      key: "payroll_gross",
      label: "Masse salariale brute estimée",
      value: hasGross ? Money.of(gross).round().toFixed() : null,
      unit: "EUR",
      status: hasGross ? "estimated" : "missing",
      reliability: grossRel,
      formula:
        "(Σ heures retenues × taux horaire brut du contrat en vigueur le jour travaillé + majorations des heures supplémentaires et complémentaires + primes saisies) × (1 + provision de congés payés, 10 % par défaut), arrondi au centime sur le total",
      sources: PAYROLL_SOURCES,
      evidence: [],
      warnings: hasGross
        ? [...warnings, PAYROLL_ESTIMATE_DISCLAIMER]
        : replaced.size && !counted.length
          ? [
              "Masse salariale estimée entièrement remplacée par des charges « salaires et cotisations » saisies sur la période.",
            ]
          : [
              "Aucune heure de travail avec un salaire horaire sur la période.",
              ...warnings.filter((w) => w !== PAYROLL_NOT_INCLUDED),
            ],
    };
    const loadedHt: Figure = {
      ...base,
      key: "payroll_loaded",
      label: "Masse salariale chargée estimée",
      value: loadedOk ? Money.of(loaded).round().toFixed() : null,
      unit: "EUR",
      status: loadedOk ? "estimated" : "missing",
      reliability: loadedRel,
      formula:
        "Masse salariale brute estimée × (1 + coefficient de charges patronales ÷ 100), coefficient en vigueur le jour travaillé, + cotisations patronales sur les repas validés (à valider par l'expert-comptable)",
      sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
      evidence: [],
      warnings: !hasGross
        ? grossHt.warnings
        : loadedOk
          ? [...coefficient.warnings, ...warnings, PAYROLL_ESTIMATE_DISCLAIMER]
          : coefWarnings,
    };

    // Charges synthétiques : une par suite de jours non remplacés (jours entiers dans la fenêtre : prorata 1, FIN-ALLOC-001).
    let injected = false;
    if (loadedOk) {
      let run: string[] = [];
      const flush = () => {
        const worked = run.filter((d) => loadedByDay.has(d));
        if (worked.length) {
          const amount = worked.reduce((t, d) => t.plus(loadedByDay.get(d)!), new D(0));
          const from = worked[0]!,
            to = worked.at(-1)!;
          expenses.push({
            id: `masse:${est}:${from}:${to}`,
            source: "payroll_estimate",
            establishmentId: est,
            category: "payroll",
            periodStart: from,
            periodEnd: to,
            amountHt: amount.toFixed(),
            status: "estimated",
          });
          injected = true;
        }
        run = [];
      };
      for (const d of window) {
        if (replaced.has(d)) flush();
        else run.push(d);
      }
      flush();
      if (injected) {
        loadedHt.evidence = expenses
          .filter((e) => e.establishmentId === est)
          .map((e) => `masse-salariale:${e.id.slice("masse:".length)}`);
        grossHt.evidence = loadedHt.evidence;
      }
    }
    // K-109 : sans « team.view », un seul salarié valorisé → montants et heures masqués (les charges synthétiques restent).
    const valuedEmployees = [...perEmployee.values()].filter((pe) => pe.minutes > pe.missing).length;
    const confidential = !!input.confidential && (valuedEmployees || rewarded.size) === 1;
    if (confidential) {
      const masked = [
        PAYROLL_NOT_DISCLOSED,
        ...(hasGross && noCoefMinutes > 0 ? [COEFFICIENT_MISSING] : []),
        PAYROLL_NOT_INCLUDED,
      ];
      grossHt.value = null;
      grossHt.warnings = masked;
      loadedHt.value = null;
      loadedHt.warnings = masked;
      grossHt.evidence = [];
      loadedHt.evidence = [];
      warnings.splice(0, warnings.length, ...masked);
      coefWarnings.splice(0, coefWarnings.length);
      // Le nombre d'heures travaillées avant toute version du coefficient serait aussi une donnée individuelle.
      coefficient.warnings = coefficient.warnings.map((w) =>
        w.includes("travaillées avant toute version") ? COEFFICIENT_MISSING : w,
      );
    }
    if (input.withDetail) {
      for (const [employeeId, pe] of perEmployee) {
        detail.push({
          establishmentId: est,
          employeeId,
          name: input.employeeNames?.[employeeId] ?? null,
          minutes: pe.minutes,
          missingMinutes: pe.missing,
          grossHt: pe.minutes > pe.missing ? Money.of(pe.gross).round().toFixed() : null,
          rateMethod: pe.method,
        });
      }
    }
    return {
      establishmentId: est,
      grossHt,
      loadedHt,
      coefficient,
      chargeRate: shown,
      hours: confidential ? { validated: 0, clock: 0, planning: 0 } : hours,
      monthlyConvertedMinutes: confidential ? 0 : monthlyConverted,
      missingRate: confidential ? [] : missingRate,
      draftMinutes,
      pendingClock,
      overtime: confidential ? EMPTY_SPLIT : overtime,
      replacedDays: [...replaced].sort(),
      reliability: loadedRel,
      injected,
      confidential,
      warnings: [...warnings, ...coefWarnings],
    };
  });

  const confidential = byEstablishment.some((e) => e.confidential);
  const hasGrossAny = byEstablishment.some((e) => e.confidential || e.grossHt.value !== null);
  const withGross = byEstablishment.filter((e) => e.grossHt.value !== null);
  const withLoaded = byEstablishment.filter((e) => e.loadedHt.value !== null);
  const lacking =
    withGross.filter((e) => e.loadedHt.value === null).length +
    byEstablishment.filter((e) => e.confidential && !e.injected).length;
  const sum = (xs: PayrollEstablishmentEstimate[], k: "grossHt" | "loadedHt") =>
    Money.sum(xs.map((e) => Money.of(e[k].value!))).toFixed();
  const totalRel = (xs: PayrollEstablishmentEstimate[], k: "grossHt" | "loadedHt"): Reliability =>
    !xs.length ? "none" : k === "loadedHt" && lacking ? "low" : weakestReliability(xs.map((e) => e[k].reliability));
  const totalWarnings = [
    ...(lacking
      ? [
          `${pluriel(lacking, "établissement")} sans coefficient de charges patronales : leur masse salariale chargée est « Donnée manquante » et n'est pas injectée.`,
        ]
      : []),
    ...[...new Set(byEstablishment.flatMap((e) => e.warnings))],
  ];
  const grossHt: Figure = {
    ...base,
    key: "payroll_gross",
    label: "Masse salariale brute estimée",
    value: withGross.length ? sum(withGross, "grossHt") : null,
    unit: "EUR",
    status: withGross.length ? "estimated" : "missing",
    reliability: totalRel(withGross, "grossHt"),
    formula: withGross[0]?.grossHt.formula ?? "Σ heures retenues × taux horaire brut du contrat",
    sources: PAYROLL_SOURCES,
    evidence: [...new Set(withGross.flatMap((e) => e.grossHt.evidence))],
    warnings: withGross.length
      ? [
          ...[...new Set(byEstablishment.flatMap((e) => e.warnings))].filter(
            (w) => !w.startsWith("Coefficient") && w !== COEFFICIENT_MISSING,
          ),
          PAYROLL_ESTIMATE_DISCLAIMER,
        ]
      : ["Aucune heure de travail avec un salaire horaire sur la période."],
  };
  const loadedHt: Figure = {
    ...base,
    key: "payroll_loaded",
    label: "Masse salariale chargée estimée",
    value: withLoaded.length ? sum(withLoaded, "loadedHt") : null,
    unit: "EUR",
    status: withLoaded.length ? "estimated" : "missing",
    reliability: totalRel(withLoaded, "loadedHt"),
    formula:
      "Masse salariale brute estimée × (1 + coefficient de charges patronales ÷ 100), coefficient en vigueur le jour travaillé, + cotisations patronales sur les repas validés (à valider par l'expert-comptable)",
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
    evidence: [...new Set(withLoaded.flatMap((e) => e.loadedHt.evidence))],
    warnings: withLoaded.length
      ? [...totalWarnings, PAYROLL_ESTIMATE_DISCLAIMER]
      : withGross.length
        ? [COEFFICIENT_MISSING]
        : grossHt.warnings,
  };
  if (confidential) {
    // Un total qui inclut un établissement masqué permettrait de retrouver son montant par différence.
    const grossEsts = byEstablishment.filter((e) => e.confidential || e.grossHt.value !== null);
    const loadedEsts = byEstablishment.filter((e) => e.injected || e.loadedHt.value !== null);
    Object.assign(grossHt, {
      value: null,
      status: grossEsts.length ? "estimated" : "missing",
      reliability: weakestReliability(grossEsts.map((e) => e.grossHt.reliability)),
      evidence: [],
      warnings: [PAYROLL_NOT_DISCLOSED, PAYROLL_ESTIMATE_DISCLAIMER],
    });
    Object.assign(loadedHt, {
      value: null,
      status: loadedEsts.length ? "estimated" : "missing",
      reliability: loadedEsts.length
        ? lacking
          ? "low"
          : weakestReliability(loadedEsts.map((e) => e.reliability))
        : "none",
      evidence: [],
      warnings: [PAYROLL_NOT_DISCLOSED, ...(lacking ? [COEFFICIENT_MISSING] : []), PAYROLL_ESTIMATE_DISCLAIMER],
    });
  }
  const injectedEsts = byEstablishment.filter((e) => e.injected);
  return {
    byEstablishment,
    grossHt,
    loadedHt,
    expenses,
    charges: overlap.kept,
    overlaps: overlap.overlaps,
    reliability: injectedEsts.length
      ? lacking
        ? "low"
        : weakestReliability(injectedEsts.map((e) => e.reliability))
      : "none",
    injected: injectedEsts.length > 0,
    hasGross: hasGrossAny,
    confidential,
    warnings: totalWarnings,
    ...(input.withDetail
      ? {
          detail: detail.sort(
            (a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.employeeId.localeCompare(b.employeeId),
          ),
        }
      : {}),
  };
}
