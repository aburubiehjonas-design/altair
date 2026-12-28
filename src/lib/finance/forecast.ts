/**
 * Prévisions de gestion (cahier des charges §18, docs/regles/FINANCIAL_RULES.md §19, règles FIN-FORECAST-001 à 004).
 *
 * - FIN-FORECAST-001 : prévision du CA HT d'un jour = moyenne du CA HT des jours de référence, c'est-à-dire le même
 *   jour de semaine un an avant (J − 364) et les trois semaines avant et après (7 jours au plus). Fourchette
 *   d'incertitude = moyenne ± écart type de ces jours (borne basse jamais négative). Les couverts déjà réservés
 *   donnent un plancher : couverts réservés × CA HT moyen par couvert des jours de référence.
 * - FIN-FORECAST-002 : seuil de rentabilité = charges fixes ÷ taux de marge sur coûts variables. Variables : achats
 *   alimentaires, boissons et commissions bancaires ; tout le reste (masse salariale comprise) est traité comme fixe.
 *   Point mort = jour de la période où le CA cumulé, au rythme moyen, atteint le seuil.
 * - FIN-FORECAST-003 : simulateur « et si » sur une période de référence (prix, couverts, food cost, masse salariale,
 *   charges fixes), calcul en décimal, jamais un résultat comptable.
 * - FIN-FORECAST-004 : toute valeur produite ici a le statut « Donnée prévisionnelle » (ou « Donnée manquante »)
 *   et une fiabilité au mieux moyenne.
 *
 * Aucun flottant : montants en `Money`, ratios en décimal.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { D, FinancialInputError, toDecimal } from "./decimal";
import { Money } from "./money";
import {
  DATA_STATUS_LABEL,
  type DataStatus,
  type Figure,
  type Period,
  type Reliability,
  weakestStatus,
} from "./data-status";
import { daysInPeriod, eachDay } from "./period";
import { addDays } from "./recurrence";
import type { ExpenseCategory } from "./operating-result";

export const FORECAST_DISCLAIMER =
  "Prévision de gestion calculée par ALTAIR : ce n'est ni un résultat réalisé ni un résultat comptable (Pennylane fait foi).";
/** Nombre de semaines prises de chaque côté de J − 364 (3 → 7 jours de référence au plus). */
export const FORECAST_LOOKAROUND_WEEKS = 3;
/** Horizon maximal d'une prévision journalière. */
export const FORECAST_MAX_DAYS = 92;
/** Catégories traitées comme variables pour le seuil de rentabilité (FIN-FORECAST-002). */
/** Charges proportionnelles au chiffre d'affaires (FIN-015) : marchandises, commissions bancaires, des plateformes et redevances. */
export const VARIABLE_CATEGORIES: readonly ExpenseCategory[] = [
  "food",
  "beverage",
  "bank_fees",
  "platform_commissions",
  "franchise_royalties",
];
export const WEEKDAYS_FR = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;

export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** Jours de référence N-1 d'une date : même jour de semaine, J − 364 ± k semaines. */
export function referenceDates(date: string, weeks = FORECAST_LOOKAROUND_WEEKS): string[] {
  const out: string[] = [];
  for (let k = -weeks; k <= weeks; k++) out.push(addDays(date, -364 + 7 * k));
  return out;
}

/** Jours regardés autour d'un jour de référence sans vente pour savoir si le restaurant tournait cette semaine-là. */
const CLOSURE_LOOKAROUND_DAYS = 3;

/** Fenêtre d'historique nécessaire pour prévoir une période (jours voisins compris, pour reconnaître un jour de fermeture). */
export function historyWindow(p: Period, weeks = FORECAST_LOOKAROUND_WEEKS): Period {
  return {
    from: addDays(p.from, -364 - 7 * weeks - CLOSURE_LOOKAROUND_DAYS),
    to: addDays(p.to, -364 + 7 * weeks + CLOSURE_LOOKAROUND_DAYS),
  };
}

/**
 * Jour de fermeture hebdomadaire (audit 360°, C19-006) : aucune vente ce jour de semaine sur les 7 semaines de référence,
 * alors que chacune de ces semaines a des ventes les autres jours, et aucune vente récente ce jour de semaine non plus.
 * Un historique vide ou troué ne passe pas ce test : la prévision reste « Donnée manquante ». Une seule vente ce jour de
 * semaine (le dimanche avant Noël) est une ouverture exceptionnelle, pas un nouveau jour d'ouverture (C19-152).
 */
function habituallyClosed(estId: string, date: string, refs: readonly string[], input: ClosureHistory): boolean {
  if (input.recentWeekdays.has(`${estId}|${weekdayOf(date)}`)) return false;
  return refs.every((r) => {
    for (let k = 1; k <= CLOSURE_LOOKAROUND_DAYS; k++)
      if (input.byKey.has(`${estId}|${addDays(r, k)}`) || input.byKey.has(`${estId}|${addDays(r, -k)}`)) return true;
    return false;
  });
}
interface ClosureHistory {
  byKey: Map<string, DailyActual>;
  recentWeekdays: ReadonlySet<string>;
}

/** Semaines récentes, comparées aux mêmes un an avant, pour voir qu'un jour d'ouverture est devenu un jour de fermeture. */
const CHANGE_WEEKS = 6;
/**
 * Jour de fermeture changé depuis l'an dernier (C19-154) : sur les 6 dernières semaines vendues, aucune vente ce jour de semaine
 * (une ouverture exceptionnelle mise à part) alors que les mêmes semaines de l'an dernier en avaient au moins une fois sur deux.
 * Un restaurant fermé le dimanche hors saison seulement garde ses dimanches : l'an dernier, il l'était aussi à cette date.
 * Une semaine récente sans aucune vente : on ne conclut pas.
 */
function newlyClosedWeekdays(recent: readonly SoldDay[], lastYear: readonly SoldDay[]): Set<string> {
  const out = new Set<string>();
  for (const id of new Set(recent.map((r) => r.establishmentId))) {
    const now = new Set(recent.filter((r) => r.establishmentId === id).map((r) => r.date));
    const then = new Set(lastYear.filter((r) => r.establishmentId === id).map((r) => r.date));
    const last = [...now].sort().at(-1)!;
    const weeks = Array.from({ length: CHANGE_WEEKS }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => addDays(last, -(w * 7 + d))),
    );
    if (!weeks.every((days) => days.some((d) => now.has(d)))) continue;
    for (let d = 0; d < 7; d++) {
      const same = weeks.map((days) => days[d]!);
      if (
        same.filter((x) => now.has(x)).length <= 1 &&
        same.filter((x) => then.has(addDays(x, -364))).length * 2 >= CHANGE_WEEKS
      )
        out.add(`${id}|${weekdayOf(same[0]!)}`);
    }
  }
  return out;
}
interface SoldDay {
  establishmentId: string;
  date: string;
}

/** Jours de ventes lus pour connaître les jours d'ouverture actuels. */
const RECENT_DAYS = 60;
/** Fenêtre lue avant une période : une prévision à trois mois doit encore atteindre les dernières ventes reçues. */
export function recentWindow(from: string): Period {
  return { from: addDays(from, -FORECAST_MAX_DAYS - RECENT_DAYS), to: addDays(from, -1) };
}
/**
 * Les 60 derniers jours de chaque restaurant, comptés depuis sa dernière vente et non depuis le jour prévu (C19-266) : pour le
 * mois prochain ou un planning trois semaines à l'avance, la fenêtre tombait dans l'avenir et un lundi désormais fermé
 * gardait un chiffre d'affaires prévu.
 */
export function recentSales<T extends SoldDay>(rows: readonly T[]): T[] {
  const last = new Map<string, string>();
  for (const r of rows) if (r.date > (last.get(r.establishmentId) ?? "")) last.set(r.establishmentId, r.date);
  return rows.filter((r) => r.date > addDays(last.get(r.establishmentId)!, -RECENT_DAYS));
}

export interface DailyActual {
  establishmentId: string;
  date: string;
  /** CA HT du jour (somme des lignes de vente). */
  amountHt: string;
  /** Couverts du jour, null si au moins une ligne n'en a pas. */
  covers: number | null;
  status: DataStatus;
}

export interface ReservedDay {
  establishmentId: string;
  date: string;
  /** Couverts des réservations non annulées et non « no-show ». */
  covers: number;
  bookings: number;
}

export interface RevenueForecastInput {
  period: Period;
  establishmentIds: readonly string[];
  history: readonly DailyActual[];
  /** Ventes des dernières semaines : un jour de semaine ouvert récemment n'est jamais traité comme fermé. */
  recent?: readonly SoldDay[];
  /** Les mêmes semaines un an avant (J − 364) : un jour de fermeture qui a changé depuis se voit en les comparant. */
  recentLastYear?: readonly SoldDay[];
  reservations: readonly ReservedDay[];
  /** Fermetures exceptionnelles d'une journée entière (exceptions de réservation). */
  closures: readonly { establishmentId: string; date: string }[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}

export interface ForecastDayEstablishment {
  establishmentId: string;
  /** CA HT prévu (chaîne décimale arrondie au centime), null = Donnée manquante. */
  central: string | null;
  low: string | null;
  high: string | null;
  sampleSize: number;
  referenceDates: string[];
  reservedCovers: number;
  reservedRevenueHt: string | null;
  /** Prévision avant le plancher des réservations : seule base à corriger par le calendrier et les événements. */
  habitual: { central: string; low: string; high: string } | null;
  drivenByReservations: boolean;
  closed: boolean;
  /** Fermé parce que ce jour de semaine n'a jamais de vente (et non par une fermeture saisie). */
  closedByHabit: boolean;
}

export interface ForecastDay {
  date: string;
  weekday: string;
  revenue: Figure;
  low: string | null;
  high: string | null;
  reservedCovers: number;
  bookings: number;
  closed: boolean;
  drivenByReservations: boolean;
  byEstablishment: ForecastDayEstablishment[];
}

export interface RevenueForecast {
  period: Period;
  days: ForecastDay[];
  total: Figure;
  totalLow: string | null;
  totalHigh: string | null;
  /** Somme des seuls jours connus (affichée à part quand le total est manquant). */
  knownDays: number;
  knownTotal: string | null;
  reservedCovers: number;
}

const RANK: Record<Reliability, number> = { none: 0, low: 1, medium: 2, high: 3 };
const minRel = (a: Reliability, b: Reliability): Reliability => (RANK[a] <= RANK[b] ? a : b);
const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Écart type de population (décimal). */
function stdDev(values: readonly D[], mean: D): D {
  if (values.length < 2) return new D(0);
  const v = values.reduce((acc, x) => acc.plus(x.minus(mean).pow(2)), new D(0)).div(values.length);
  return v.sqrt();
}

function forecastOne(
  estId: string,
  date: string,
  byKey: Map<string, DailyActual>,
  reserved: ReservedDay | undefined,
  closedEntered: boolean,
  recentWeekdays: ReadonlySet<string>,
  newlyClosed: ReadonlySet<string>,
): ForecastDayEstablishment {
  const refs = referenceDates(date);
  const sample = refs.map((r) => byKey.get(`${estId}|${r}`)).filter((x): x is DailyActual => !!x);
  // Seul jour vendu l'an dernier autour de cette date : il ne vaut que pour la même date, pas pour les semaines voisines.
  const exceptional = sample.length === 1 && sample[0]!.date !== addDays(date, -364);
  const closedByHabit =
    !closedEntered &&
    !(reserved && reserved.covers > 0) &&
    (newlyClosed.has(`${estId}|${weekdayOf(date)}`) ||
      ((!sample.length || exceptional) && habituallyClosed(estId, date, refs, { byKey, recentWeekdays })));
  if (closedEntered || closedByHabit)
    return {
      establishmentId: estId,
      central: "0.00",
      low: "0.00",
      high: "0.00",
      sampleSize: 0,
      referenceDates: refs,
      reservedCovers: reserved?.covers ?? 0,
      reservedRevenueHt: null,
      habitual: null,
      drivenByReservations: false,
      closed: true,
      closedByHabit,
    };
  const reservedCovers = reserved?.covers ?? 0;
  if (!sample.length) {
    return {
      establishmentId: estId,
      central: null,
      low: null,
      high: null,
      sampleSize: 0,
      referenceDates: refs,
      reservedCovers,
      reservedRevenueHt: null,
      habitual: null,
      drivenByReservations: false,
      closed: false,
      closedByHabit: false,
    };
  }
  const values = sample.map((x) => toDecimal(x.amountHt, "CA HT"));
  const mean = values.reduce((a, x) => a.plus(x), new D(0)).div(values.length);
  const sd = stdDev(values, mean);
  let central = mean;
  let low = D.max(mean.minus(sd), 0);
  let high = mean.plus(sd);
  // Plancher des réservations : CA HT moyen par couvert sur les jours de référence où les couverts sont tous connus.
  const withCovers = sample.filter((x) => x.covers !== null && x.covers > 0);
  let reservedRevenue: D | null = null;
  if (reservedCovers > 0 && withCovers.length) {
    const ht = withCovers.reduce((a, x) => a.plus(toDecimal(x.amountHt, "CA HT")), new D(0));
    const cv = withCovers.reduce((a, x) => a + (x.covers ?? 0), 0);
    reservedRevenue = ht.times(reservedCovers).div(cv);
  }
  const r2 = (x: D) => Money.of(x).round().toFixed();
  const habitual = { central: r2(central), low: r2(low), high: r2(high) };
  let driven = false;
  if (reservedRevenue !== null) {
    if (reservedRevenue.gt(central)) {
      central = reservedRevenue;
      driven = true;
    }
    low = D.max(low, reservedRevenue);
    high = D.max(high, central);
  }
  return {
    establishmentId: estId,
    central: r2(central),
    low: r2(low),
    high: r2(high),
    sampleSize: sample.length,
    referenceDates: refs,
    reservedCovers,
    reservedRevenueHt: reservedRevenue === null ? null : r2(reservedRevenue),
    habitual,
    drivenByReservations: driven,
    closed: false,
    closedByHabit: false,
  };
}

/** Prévision du CA HT jour par jour (FIN-FORECAST-001). */
export function computeRevenueForecast(input: RevenueForecastInput): RevenueForecast {
  const { period, establishmentIds, isDemo } = input;
  const n = daysInPeriod(period);
  if (n > FORECAST_MAX_DAYS) throw new FinancialInputError(`Prévision limitée à ${FORECAST_MAX_DAYS} jours.`);
  const computedAt = input.now ?? new Date().toISOString();
  const byKey = new Map(input.history.map((h) => [`${h.establishmentId}|${h.date}`, h] as const));
  const resKey = new Map(input.reservations.map((r) => [`${r.establishmentId}|${r.date}`, r] as const));
  const closedKey = new Set(input.closures.map((c) => `${c.establishmentId}|${c.date}`));
  const recentDays = new Map<string, Set<string>>();
  for (const r of input.recent ?? []) {
    const k = `${r.establishmentId}|${weekdayOf(r.date)}`;
    recentDays.set(k, (recentDays.get(k) ?? new Set()).add(r.date));
  }
  const recentWeekdays = new Set([...recentDays].filter(([, days]) => days.size > 1).map(([k]) => k));
  const newlyClosed = newlyClosedWeekdays(input.recent ?? [], input.recentLastYear ?? []);
  const histStatus = input.history.length ? weakestStatus(input.history.map((h) => h.status)) : "missing";

  const days: ForecastDay[] = eachDay(period).map((date) => {
    const per = establishmentIds.map((e) =>
      forecastOne(
        e,
        date,
        byKey,
        resKey.get(`${e}|${date}`),
        closedKey.has(`${e}|${date}`),
        recentWeekdays,
        newlyClosed,
      ),
    );
    const missing = per.filter((p) => p.central === null);
    const closed = per.length > 0 && per.every((p) => p.closed);
    const sum = (k: "central" | "low" | "high") =>
      missing.length || !per.length ? null : Money.sum(per.map((p) => Money.of(p[k]!))).toFixed();
    const central = sum("central");
    const minSample = per
      .filter((p) => !p.closed)
      .reduce((m, p) => Math.min(m, p.sampleSize), Number.POSITIVE_INFINITY);
    const reliability: Reliability = central === null ? "none" : closed ? "medium" : minSample >= 5 ? "medium" : "low";
    const reservedCovers = per.reduce((a, p) => a + p.reservedCovers, 0);
    const bookings = establishmentIds.reduce((a, e) => a + (resKey.get(`${e}|${date}`)?.bookings ?? 0), 0);
    const refs = referenceDates(date);
    const warnings = [
      ...(missing.length
        ? [
            `Aucune vente importée sur les jours de référence (${fmtDay(refs[0]!)} → ${fmtDay(refs[refs.length - 1]!)}) pour ${pluriel(missing.length, "établissement")} : prévision impossible.`,
          ]
        : []),
      ...(central !== null && !closed && minSample < 5
        ? [`Seulement ${pluriel(minSample, "jour")} de référence : fourchette peu significative.`]
        : []),
      ...(per.some((p) => p.closedByHabit && newlyClosed.has(`${p.establishmentId}|${weekdayOf(date)}`))
        ? [
            `Ouvert le ${WEEKDAYS_FR[weekdayOf(date)]} l'an dernier, mais plus depuis au moins 6 semaines : compté fermé, CA prévu à zéro. Une réservation ce jour-là rétablit la prévision.`,
          ]
        : []),
      ...(per.some((p) => p.closedByHabit && !newlyClosed.has(`${p.establishmentId}|${weekdayOf(date)}`))
        ? [
            `Aucune vente le ${WEEKDAYS_FR[weekdayOf(date)]} sur les 7 semaines de référence ni récemment (une ouverture exceptionnelle mise à part), alors que les autres jours en ont : compté fermé, CA prévu à zéro.`,
          ]
        : []),
      ...(per.some((p) => p.closed && !p.closedByHabit)
        ? ["Fermeture notée (Réservations, ou HACCP › Heures et jours) : CA prévu à zéro pour l'établissement fermé."]
        : []),
      ...(per.some((p) => p.drivenByReservations)
        ? [
            "Les couverts déjà réservés dépassent l'activité habituelle : la prévision suit les réservations (sans déduire d'éventuelles non-venues).",
          ]
        : []),
      FORECAST_DISCLAIMER,
    ];
    const revenue: Figure = {
      key: "forecast_revenue_ht",
      label: `CA HT prévu (${WEEKDAYS_FR[weekdayOf(date)]})`,
      value: central,
      unit: "EUR",
      status: central === null ? "missing" : "forecast",
      reliability,
      formula:
        "Moyenne du CA HT du même jour de semaine un an avant (J − 364) et des 3 semaines avant et après ; plancher = couverts réservés × CA HT moyen par couvert de ces jours ; fourchette = moyenne ± écart type",
      sources: [
        `Ventes importées N-1 (${DATA_STATUS_LABEL[histStatus].toLowerCase()})`,
        "Réservations ALTAIR (hors annulées et non-venues)",
        "Fermetures exceptionnelles",
      ],
      period: { from: date, to: date },
      lastSyncAt: input.lastSyncAt,
      computedAt,
      validation: "not_applicable",
      evidence: refs,
      warnings,
      isDemo,
    };
    return {
      date,
      weekday: WEEKDAYS_FR[weekdayOf(date)]!,
      revenue,
      low: sum("low"),
      high: sum("high"),
      reservedCovers,
      bookings,
      closed,
      drivenByReservations: per.some((p) => p.drivenByReservations),
      byEstablishment: per,
    };
  });

  const known = days.filter((d) => d.revenue.value !== null);
  const complete = known.length === days.length && days.length > 0;
  const tot = (pick: (d: ForecastDay) => string | null) => Money.sum(known.map((d) => Money.of(pick(d)!))).toFixed();
  const rel = known.reduce<Reliability>((r, d) => minRel(r, d.revenue.reliability), "medium");
  const total: Figure = {
    key: "forecast_revenue_ht_total",
    label: "CA HT prévu sur la période",
    value: complete ? tot((d) => d.revenue.value) : null,
    unit: "EUR",
    status: complete ? "forecast" : "missing",
    reliability: complete ? rel : "none",
    formula:
      "Somme des prévisions journalières ; fourchette = somme des bornes basses et hautes (hypothèse prudente : les écarts ne se compensent pas)",
    sources: ["Prévisions journalières ci-dessous"],
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt,
    validation: "not_applicable",
    evidence: [],
    warnings: [
      ...(complete
        ? []
        : [`${pluriel(days.length - known.length, "jour")} sans prévision possible : total non calculé.`]),
      FORECAST_DISCLAIMER,
    ],
    isDemo,
  };
  return {
    period,
    days,
    total,
    totalLow: complete ? tot((d) => d.low) : null,
    totalHigh: complete ? tot((d) => d.high) : null,
    knownDays: known.length,
    knownTotal: known.length ? tot((d) => d.revenue.value) : null,
    reservedCovers: days.reduce((a, d) => a + d.reservedCovers, 0),
  };
}

/* ───────── Seuil de rentabilité (FIN-FORECAST-002) ───────── */

export interface BreakEvenInput {
  period: Period;
  revenueHt: string | null;
  revenueStatus: DataStatus;
  chargesByCategory: readonly { category: ExpenseCategory; amountHt: string }[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
  /** Avertissements hérités du résultat estimé (catégories manquantes…). */
  inheritedWarnings?: readonly string[];
  inheritedReliability?: Reliability;
}

export interface BreakEven {
  fixedCharges: Figure;
  variableCharges: Figure;
  contributionMarginRate: Figure;
  breakEvenRevenue: Figure;
  /** Jour de la période où le seuil est atteint au rythme moyen ; null si non atteint ou incalculable. */
  breakEvenDate: string | null;
  /** Rang du jour (1 = premier jour) ; null si non atteint ou incalculable. */
  breakEvenDay: number | null;
  safetyMargin: Figure;
  reached: boolean | null;
}

export function splitCharges(rows: readonly { category: ExpenseCategory; amountHt: string }[]): {
  fixed: Money;
  variable: Money;
} {
  let fixed = Money.zero(),
    variable = Money.zero();
  for (const r of rows) {
    if ((VARIABLE_CATEGORIES as readonly string[]).includes(r.category)) variable = variable.add(Money.of(r.amountHt));
    else fixed = fixed.add(Money.of(r.amountHt));
  }
  return { fixed, variable };
}

function breakEvenFrom(revenue: Money, variable: Money, fixed: Money): { rate: D | null; seuil: Money | null } {
  if (revenue.isZero() || revenue.isNegative()) return { rate: null, seuil: null };
  const rate = revenue.sub(variable).amount.div(revenue.amount);
  if (rate.lte(0)) return { rate, seuil: null };
  return { rate, seuil: fixed.div(rate) };
}

export function computeBreakEven(input: BreakEvenInput): BreakEven {
  const { period, isDemo } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const days = daysInPeriod(period);
  const { fixed, variable } = splitCharges(input.chargesByCategory);
  const revenue = input.revenueHt === null ? null : Money.of(input.revenueHt);
  // Sans aucune charge connue, « 0 € de charges fixes » et « seuil atteint le 1er » seraient inventés (C19-353).
  const known = input.chargesByCategory.length > 0;
  const { rate, seuil: computed } =
    revenue && known ? breakEvenFrom(revenue, variable, fixed) : { rate: null, seuil: null };
  const seuil = fixed.isZero() ? null : computed;
  const status: DataStatus =
    revenue && input.revenueStatus !== "missing" ? weakestStatus([input.revenueStatus, "estimated"]) : "missing";
  const rel: Reliability = minRel(input.inheritedReliability ?? "medium", "medium");
  const warnings = [
    ...(revenue && fixed.isZero()
      ? ["Aucune charge fixe connue sur la période (loyer, salaires, énergie…) : le seuil ne peut pas être calculé."]
      : []),
    "Hypothèse de classement : achats alimentaires, boissons, commissions bancaires, commissions des plateformes et redevances de franchise sont variables (proportionnelles au chiffre d'affaires) ; loyer, énergie, masse salariale et autres charges sont fixes. À valider avec l'expert-comptable.",
    ...(input.inheritedWarnings ?? []),
  ];
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt,
    validation: "not_applicable" as const,
    evidence: [],
    isDemo,
  };
  const fig = (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    formula: string,
    extra: string[] = [],
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit,
    formula,
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : rel,
    sources: ["Résultat opérationnel estimé (ventes importées, achats, charges saisies, masse salariale estimée)"],
    warnings: [...extra, ...warnings],
  });
  let breakEvenDay: number | null = null,
    breakEvenDate: string | null = null,
    reached: boolean | null = null;
  if (seuil && revenue) {
    reached = revenue.compare(seuil) >= 0;
    if (reached) {
      // Rythme moyen : CA du jour = CA ÷ jours. Jour k où k × CA ÷ jours ≥ seuil → k = ⌈seuil × jours ÷ CA⌉.
      const k = seuil.amount.times(days).div(revenue.amount).ceil();
      breakEvenDay = Math.max(1, Number(k.toFixed(0)));
      breakEvenDate = addDays(period.from, breakEvenDay - 1);
    }
  }
  const unreachable =
    rate !== null && rate.lte(0)
      ? ["Les coûts variables dépassent le CA : aucun seuil de rentabilité n'est atteignable à ces prix."]
      : [];
  return {
    fixedCharges: fig(
      "fixed_charges",
      "Charges fixes",
      revenue && !fixed.isZero() ? fixed.toFixed() : null,
      "EUR",
      "Somme des charges hors achats alimentaires, boissons, commissions (bancaires, plateformes) et redevances, au prorata de la période",
    ),
    variableCharges: fig(
      "variable_charges",
      "Charges variables",
      revenue && known ? variable.toFixed() : null,
      "EUR",
      "Achats alimentaires + boissons + commissions (bancaires, plateformes) + redevances de la période",
    ),
    contributionMarginRate: fig(
      "contribution_margin_rate",
      "Taux de marge sur coûts variables",
      rate === null ? null : rate.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
      "percent",
      "(CA HT − charges variables) ÷ CA HT",
      unreachable,
    ),
    breakEvenRevenue: fig(
      "break_even_revenue",
      "Seuil de rentabilité (CA HT)",
      seuil ? seuil.round().toFixed() : null,
      "EUR",
      "Charges fixes ÷ taux de marge sur coûts variables",
      unreachable,
    ),
    safetyMargin: fig(
      "safety_margin",
      "Marge de sécurité",
      seuil && revenue
        ? revenue.sub(seuil).amount.div(revenue.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
        : null,
      "percent",
      "(CA HT − seuil) ÷ CA HT ; négatif = sous le seuil",
      unreachable,
    ),
    breakEvenDate,
    breakEvenDay,
    reached,
  };
}

/* ───────── Simulateur « et si » (FIN-FORECAST-003) ───────── */

export interface SimulationBase {
  period: Period;
  revenueHt: string | null;
  covers: number | null;
  revenueStatus: DataStatus;
  chargesByCategory: readonly { category: ExpenseCategory; amountHt: string }[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}

/** Leviers saisis en chaînes décimales (« 5 », « -10,5 »). Vide = levier inchangé. */
export interface SimulationLevers {
  /** Variation des prix de vente, en %. */
  pricePct?: string | null;
  /** Variation du nombre de couverts, en %. */
  coversPct?: string | null;
  /** Food cost visé (achats alimentaires + boissons ÷ CA HT), en %. */
  foodCostPct?: string | null;
  /** Variation de la masse salariale, en %. */
  payrollPct?: string | null;
  /** Variation des autres charges fixes (loyer…), en € HT sur la période (signée). */
  fixedDeltaHt?: string | null;
}

export interface SimulationLine {
  key: string;
  label: string;
  unit: "EUR" | "percent" | "count";
  base: Figure;
  simulated: Figure;
  /** Différence simulé − actuel (même unité ; points pour un pourcentage). */
  delta: string | null;
  lowerIsBetter: boolean;
}

export interface Simulation {
  lines: SimulationLine[];
  levers: Required<{ [K in keyof SimulationLevers]: string | null }>;
  /** Aucun levier saisi. */
  neutral: boolean;
}

const LEVER_BOUNDS: Record<keyof SimulationLevers, [number, number, string]> = {
  pricePct: [-90, 300, "Variation des prix"],
  coversPct: [-100, 300, "Variation des couverts"],
  foodCostPct: [0, 100, "Coût nourriture visé"],
  payrollPct: [-100, 300, "Variation de la masse salariale"],
  fixedDeltaHt: [-10_000_000, 10_000_000, "Variation des charges fixes"],
};

/** Normalise et contrôle un levier : « 5 », « -10,5 », « +3 % », « 1 500 € ». */
export function parseLever(key: keyof SimulationLevers, raw: string | null | undefined): D | null {
  if (raw === null || raw === undefined) return null;
  const s = typedNumber(raw, "€%").replace(/^\+/, "");
  if (s === "") return null;
  const [min, max, label] = LEVER_BOUNDS[key];
  if (!/^-?\d{1,9}(\.\d{1,2})?$/.test(s))
    throw new FinancialInputError(`${label} : nombre invalide « ${String(raw).slice(0, 20)} » (ex. 5 ou -10,5).`);
  const v = toDecimal(s, label);
  if (v.lt(min) || v.gt(max)) throw new FinancialInputError(`${label} : entre ${min} et ${max}.`);
  return v;
}

export function simulate(base: SimulationBase, levers: SimulationLevers): Simulation {
  const computedAt = base.now ?? new Date().toISOString();
  const L = {
    pricePct: parseLever("pricePct", levers.pricePct),
    coversPct: parseLever("coversPct", levers.coversPct),
    foodCostPct: parseLever("foodCostPct", levers.foodCostPct),
    payrollPct: parseLever("payrollPct", levers.payrollPct),
    fixedDeltaHt: parseLever("fixedDeltaHt", levers.fixedDeltaHt),
  };
  const neutral = Object.values(L).every((v) => v === null);
  const has = base.revenueHt !== null && base.revenueStatus !== "missing" && Money.of(base.revenueHt).amount.gt(0);
  const sumCat = (cats: readonly string[]) =>
    Money.sum(base.chargesByCategory.filter((c) => cats.includes(c.category)).map((c) => Money.of(c.amountHt)));
  const cogs = sumCat(["food", "beverage"]);
  const varOther = sumCat(VARIABLE_CATEGORIES.filter((c) => c !== "food" && c !== "beverage"));
  const payroll = sumCat(["payroll"]);
  const fixedOther = Money.sum(
    base.chargesByCategory
      .filter((c) => !([...VARIABLE_CATEGORIES, "payroll"] as string[]).includes(c.category))
      .map((c) => Money.of(c.amountHt)),
  );
  const rev = has ? Money.of(base.revenueHt!) : Money.zero();

  const one = new D(1),
    pct = (v: D | null) => (v === null ? new D(0) : v.div(100));
  const priceF = one.plus(pct(L.pricePct)),
    coversF = one.plus(pct(L.coversPct));
  const rev2 = rev.mul(priceF).mul(coversF);
  // Une hausse de prix ne change pas le coût matière ; une hausse de couverts l'augmente en proportion.
  const cogs2 = L.foodCostPct !== null ? rev2.mul(L.foodCostPct.div(100)) : cogs.mul(coversF);
  const varOther2 = rev.isZero() ? varOther : varOther.mul(rev2.amount.div(rev.amount));
  const payroll2 = payroll.mul(one.plus(pct(L.payrollPct)));
  const fixedOther2 = fixedOther.add(Money.of(L.fixedDeltaHt ?? 0));
  const covers2 = base.covers === null ? null : new D(base.covers).times(coversF).toDecimalPlaces(0, D.ROUND_HALF_UP);

  const result = rev.sub(cogs).sub(varOther).sub(payroll).sub(fixedOther);
  const result2 = rev2.sub(cogs2).sub(varOther2).sub(payroll2).sub(fixedOther2);
  const be = breakEvenFrom(rev, cogs.add(varOther), payroll.add(fixedOther)).seuil;
  const be2 = breakEvenFrom(rev2, cogs2.add(varOther2), payroll2.add(fixedOther2)).seuil;
  const ratio = (a: Money, b: Money) =>
    b.isZero() ? null : a.amount.div(b.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

  const status = has ? weakestStatus([base.revenueStatus, "estimated"]) : "missing";
  const common = {
    period: base.period,
    lastSyncAt: base.lastSyncAt,
    computedAt,
    validation: "not_applicable" as const,
    evidence: [],
    isDemo: base.isDemo,
  };
  const mk = (
    key: string,
    label: string,
    unit: SimulationLine["unit"],
    b: string | null,
    s: string | null,
    formula: string,
    lowerIsBetter = false,
    extra: string[] = [],
  ): SimulationLine => {
    const baseFig: Figure = {
      ...common,
      key: `${key}_base`,
      label,
      unit,
      value: has ? b : null,
      status: has && b !== null ? status : "missing",
      reliability: has && b !== null ? "medium" : "none",
      formula: "Résultat opérationnel estimé de la période de référence",
      sources: ["Ventes importées", "Achats et charges saisis", "Masse salariale estimée"],
      warnings: ["Estimation de gestion, pas un résultat comptable."],
    };
    const simFig: Figure = {
      ...common,
      key: `${key}_simulated`,
      label: `${label} simulé`,
      unit,
      value: has ? s : null,
      status: has && s !== null ? "forecast" : "missing",
      reliability: has && s !== null ? "low" : "none",
      formula,
      sources: ["Période de référence", "Leviers saisis"],
      warnings: [
        ...extra,
        "Simulation : hypothèses saisies, ce n'est ni une prévision certaine ni un résultat comptable.",
      ],
    };
    const delta =
      has && b !== null && s !== null
        ? toDecimal(s)
            .minus(toDecimal(b))
            .toFixed(unit === "count" ? 0 : 2)
        : null;
    return { key, label, unit, base: baseFig, simulated: simFig, delta, lowerIsBetter };
  };
  const m = (x: Money) => x.round().toFixed();
  const lines: SimulationLine[] = [
    mk("revenue", "CA HT", "EUR", m(rev), m(rev2), "CA HT × (1 + variation des prix) × (1 + variation des couverts)"),
    mk(
      "covers",
      "Couverts",
      "count",
      base.covers === null ? null : String(base.covers),
      covers2?.toFixed(0) ?? null,
      "Couverts × (1 + variation des couverts)",
    ),
    mk(
      "cogs",
      "Achats alimentaires et boissons",
      "EUR",
      m(cogs),
      m(cogs2),
      L.foodCostPct !== null
        ? "CA HT simulé × coût nourriture visé"
        : "Coût actuel × (1 + variation des couverts) ; une hausse de prix ne change pas le coût matière",
      true,
    ),
    mk(
      "food_cost",
      "Coût nourriture (aliments + boissons)",
      "percent",
      ratio(cogs, rev),
      ratio(cogs2, rev2),
      "Achats alimentaires et boissons ÷ CA HT",
      true,
    ),
    mk("payroll", "Masse salariale", "EUR", m(payroll), m(payroll2), "Masse salariale × (1 + variation)", true),
    mk(
      "fixed",
      "Autres charges",
      "EUR",
      m(fixedOther.add(varOther)),
      m(fixedOther2.add(varOther2)),
      "Charges fixes + variation saisie ; commissions (bancaires, plateformes) et redevances au prorata du CA",
      true,
    ),
    mk(
      "result",
      "Résultat opérationnel",
      "EUR",
      m(result),
      m(result2),
      "CA HT − achats − masse salariale − autres charges",
    ),
    mk("margin", "Marge opérationnelle", "percent", ratio(result, rev), ratio(result2, rev2), "Résultat ÷ CA HT"),
    mk(
      "break_even",
      "Seuil de rentabilité",
      "EUR",
      be ? m(be) : null,
      be2 ? m(be2) : null,
      "Charges fixes (masse salariale comprise) ÷ taux de marge sur coûts variables",
      true,
      be2 === null && has ? ["Seuil inatteignable : les coûts variables simulés dépassent le CA."] : [],
    ),
  ];
  return {
    lines,
    neutral,
    levers: Object.fromEntries(
      Object.entries(L).map(([k, v]) => [k, v === null ? null : v.toFixed()]),
    ) as Simulation["levers"],
  };
}
