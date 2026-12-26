/**
 * Règles d'IA.LTAIR (v0.907, reprises de la v0.98) : jours de vente inhabituels, rythme du mois, prix d'un plat.
 * Fonctions pures, aucun flottant, aucun service d'IA. Moins de données que le minimum : aucune conclusion.
 */
import { D, Money, addDays, type DecimalInput } from "@/lib/finance";
import { nomJour } from "./periode";

/* ───────── Ventes : jours anormalement bas ───────── */

/** Baisse signalée : chiffre d'affaires du jour au moins 20 % sous la moyenne du même jour de semaine (convention ALTAIR, pas une norme). */
export const SALES_DROP_PCT = new D(20);
/** Semaines de référence (même jour de semaine) et minimum de jours de référence avec des ventes. */
export const SALES_REFERENCE_WEEKS = 4;
export const SALES_MIN_REFERENCE_DAYS = 3;
/** Jours analysés : les 7 jours qui précèdent aujourd'hui (aujourd'hui est incomplet). */
export const SALES_LOOKBACK_DAYS = 7;

export interface DailySales {
  date: string;
  revenueHt: DecimalInput;
}
export interface SalesAnomaly {
  date: string;
  kind: "baisse" | "aucune_vente";
  actual: Money | null;
  reference: Money;
  referenceDays: number;
  /** Écart en % (négatif), arrondi à 0,1 ; null pour un jour sans aucune vente importée. */
  gapPct: D | null;
}

/**
 * Jours des 7 derniers (hors aujourd'hui) nettement sous la moyenne du même jour de semaine des 4 semaines précédentes.
 * Un jour sans vente alors que ce jour de semaine en a d'habitude est signalé à part (import manquant ou fermeture ?).
 * Moins de 3 jours de référence avec des ventes : aucune conclusion (pas d'alerte inventée).
 */
export function salesAnomalies(days: readonly DailySales[], today: string): SalesAnomaly[] {
  const byDate = new Map<string, Money>();
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) ?? Money.zero()).add(Money.of(d.revenueHt)));
  const out: SalesAnomaly[] = [];
  for (let i = SALES_LOOKBACK_DAYS; i >= 1; i--) {
    const date = addDays(today, -i);
    const refs: Money[] = [];
    for (let w = 1; w <= SALES_REFERENCE_WEEKS; w++) {
      const v = byDate.get(addDays(date, -7 * w));
      if (v && v.amount.gt(0)) refs.push(v);
    }
    if (refs.length < SALES_MIN_REFERENCE_DAYS) continue;
    const reference = Money.sum(refs).div(refs.length).round();
    const actual = byDate.get(date) ?? null;
    if (actual === null || actual.isZero()) {
      out.push({ date, kind: "aucune_vente", actual, reference, referenceDays: refs.length, gapPct: null });
      continue;
    }
    const gap = actual.amount
      .minus(reference.amount)
      .div(reference.amount)
      .times(100)
      .toDecimalPlaces(1, D.ROUND_HALF_UP);
    if (gap.lte(SALES_DROP_PCT.negated()))
      out.push({ date, kind: "baisse", actual, reference, referenceDays: refs.length, gapPct: gap });
  }
  return out;
}

/* ───────── Objectif de chiffre d'affaires du mois ───────── */

export interface MonthPace {
  remaining: Money;
  daysLeft: number;
  perDay: Money;
}

/**
 * Reste à réaliser pour atteindre l'objectif de CA HT du mois, réparti sur les jours d'ouverture restants, à défaut
 * sur les jours calendaires. null si l'objectif est atteint, le mois terminé ou une donnée absente.
 */
export function monthPace(input: {
  target: DecimalInput | null;
  actualToDate: DecimalInput | null;
  elapsed: number;
  daysInMonth: number;
  openDaysLeft?: number | null;
}): MonthPace | null {
  if (input.target === null || input.actualToDate === null) return null;
  const daysLeft = input.openDaysLeft ?? input.daysInMonth - input.elapsed;
  if (daysLeft <= 0) return null;
  const remaining = Money.of(input.target).sub(Money.of(input.actualToDate));
  if (!remaining.amount.gt(0)) return null;
  return { remaining: remaining.round(), daysLeft, perDay: remaining.div(daysLeft).round() };
}

/* ───────── Carte : prix d'un plat très vendu à faible marge ───────── */

/**
 * Prix moyen HT qui ramène la marge unitaire d'un plat au niveau de la marge moyenne de son groupe :
 * coût matière unitaire + marge moyenne pondérée du groupe. null si le prix actuel y est déjà.
 */
export function priceToGroupMargin(input: {
  unitPriceHt: Money;
  unitCost: Money;
  groupMargin: Money;
}): { priceHt: Money; deltaHt: Money } | null {
  const target = input.unitCost.add(input.groupMargin).round();
  const delta = target.sub(input.unitPriceHt);
  if (!delta.amount.gt(0)) return null;
  return { priceHt: target, deltaHt: delta };
}

export const jourDate = (iso: string) => `${nomJour(iso)} ${iso.split("-").reverse().join("/")}`;

/** Heures de chaque moment, en minutes depuis minuit : écrites dans la réponse. */
export const MOMENTS = {
  matin: { de: 6 * 60, a: 11 * 60, dit: "entre 6 h et 11 h" },
  midi: { de: 12 * 60, a: 15 * 60, dit: "entre 12 h et 15 h" },
  "après-midi": { de: 14 * 60, a: 18 * 60, dit: "entre 14 h et 18 h" },
  soir: { de: 19 * 60, a: 23 * 60, dit: "entre 19 h et 23 h" },
} as const;
const minutes = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
/** L'horaire couvre au moins une heure du moment. Un service fini après minuit compte pour le soir où il commence. */
export function travailleAu(moment: keyof typeof MOMENTS, debut: string, fin: string): boolean {
  const d = minutes(debut),
    f = minutes(fin) <= d ? minutes(fin) + 24 * 60 : minutes(fin);
  return Math.min(f, MOMENTS[moment].a) - Math.max(d, MOMENTS[moment].de) >= 60;
}
