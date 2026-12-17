/**
 * Suivi des abonnements payés (cahier des charges §11, v0.167), règles FIN-SUBS-001 à 003. Décimal partout, aucune valeur inventée.
 *
 * - FIN-SUBS-001 (détection) : pour un même fournisseur (factures d'achat, Pennylane compris) ou une même charge (fournisseur
 *   ou libellé), sur les 26 derniers mois (deux échéances annuelles) : au moins 3 paiements (2 pour l'annuel), espacés régulièrement (mensuel 26 à 35 jours,
 *   trimestriel 84 à 97, annuel 350 à 380 ; au moins 80 % des écarts), d'un montant HT stable (chacun à ±20 % de la médiane).
 *   Les charges saisies comme récurrentes sont reprises telles quelles (« déclaré »).
 * - FIN-SUBS-002 (coût) : coût mensuel = dernier montant HT ÷ mois de la fréquence ; coût annuel = coût mensuel × 12 (estimation).
 * - FIN-SUBS-003 (alertes) : prochaine échéance = dernier paiement + fréquence ; « à vérifier » si rien depuis l'échéance + 15 jours
 *   (arrêté, oublié ou facture manquante) ; hausse signalée si le dernier montant dépasse le précédent.
 */
import { D } from "./decimal";
import { Money } from "./money";
import { addMonthsClamped } from "./recurrence";

export const SUBSCRIPTION_FREQUENCIES = [
  { code: "monthly", label: "Mensuel", months: 1, min: 26, max: 35 },
  { code: "quarterly", label: "Trimestriel", months: 3, min: 84, max: 97 },
  { code: "yearly", label: "Annuel", months: 12, min: 350, max: 380 },
] as const;
export type SubscriptionFrequency = (typeof SUBSCRIPTION_FREQUENCIES)[number]["code"];

export interface Payment {
  key: string;
  label: string;
  date: string;
  ht: string;
  ttc: string;
  source: "facture" | "charge";
  category?: string | null;
  establishmentId: string;
}
export interface DeclaredCharge {
  id: string;
  label: string;
  category: string;
  recurrence: string;
  amountHt: string;
  amountTtc: string;
  start: string;
  until: string | null;
  establishmentId: string;
}

export interface Subscription {
  key: string;
  label: string;
  origin: "facture" | "charge" | "declare";
  category: string | null;
  frequency: SubscriptionFrequency;
  occurrences: number;
  lastDate: string;
  lastHt: string;
  lastTtc: string;
  previousHt: string | null;
  nextDate: string;
  monthlyHt: string;
  yearlyHt: string;
  status: "actif" | "a_verifier";
  increasePct: string | null;
  establishmentIds: string[];
}

export const LOOKBACK_MONTHS = 26;
const LATE_DAYS = 15;
const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const freqOf = (code: string) => SUBSCRIPTION_FREQUENCIES.find((f) => f.code === code);

function median(values: D[]): D {
  const s = [...values].sort((a, b) => a.comparedTo(b));
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : s[m - 1]!.plus(s[m]!).div(2);
}

function classify(gap: number): SubscriptionFrequency | null {
  return SUBSCRIPTION_FREQUENCIES.find((f) => gap >= f.min && gap <= f.max)?.code ?? null;
}

function build(
  key: string,
  label: string,
  origin: Subscription["origin"],
  category: string | null,
  frequency: SubscriptionFrequency,
  occurrences: number,
  lastDate: string,
  lastHt: D,
  lastTtc: D,
  previousHt: D | null,
  today: string,
  ests: string[],
): Subscription {
  const f = freqOf(frequency)!;
  // Prochaine échéance : la première après aujourd'hui pour une charge déclarée, sinon dernier paiement + fréquence.
  let next = addMonthsClamped(lastDate, f.months);
  if (origin === "declare") while (next < today) next = addMonthsClamped(next, f.months);
  const monthly = Money.of(lastHt.div(f.months)).round();
  const increase =
    previousHt && previousHt.gt(0) && lastHt.gt(previousHt)
      ? lastHt.minus(previousHt).div(previousHt).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1)
      : null;
  return {
    key,
    label,
    origin,
    category,
    frequency,
    occurrences,
    lastDate,
    lastHt: Money.of(lastHt).round().toFixed(),
    lastTtc: Money.of(lastTtc).round().toFixed(),
    previousHt: previousHt ? Money.of(previousHt).round().toFixed() : null,
    nextDate: next,
    monthlyHt: monthly.toFixed(),
    yearlyHt: Money.of(new D(monthly.toFixed()).times(12)).round().toFixed(),
    status: origin !== "declare" && days(next, today) > LATE_DAYS ? "a_verifier" : "actif",
    increasePct: increase,
    establishmentIds: ests,
  };
}

/** FIN-SUBS-001 à 003 : abonnements détectés (paiements réguliers) et déclarés (charges récurrentes en cours). */
export function detectSubscriptions(
  payments: readonly Payment[],
  declared: readonly DeclaredCharge[],
  today: string,
): Subscription[] {
  const since = addMonthsClamped(today, -LOOKBACK_MONTHS);
  const groups = new Map<string, Payment[]>();
  for (const p of payments) {
    if (p.date < since || p.date > today || !new D(p.ht).gt(0)) continue;
    const g = groups.get(p.key) ?? [];
    g.push(p);
    groups.set(p.key, g);
  }
  const out: Subscription[] = [];
  for (const [key, list] of groups) {
    // Plusieurs paiements le même jour (deux établissements, facture et avoir) : additionnés.
    const byDay = new Map<string, { ht: D; ttc: D; ests: Set<string> }>();
    for (const p of list) {
      const d = byDay.get(p.date) ?? { ht: new D(0), ttc: new D(0), ests: new Set<string>() };
      d.ht = d.ht.plus(p.ht);
      d.ttc = d.ttc.plus(p.ttc);
      d.ests.add(p.establishmentId);
      byDay.set(p.date, d);
    }
    const seq = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (seq.length < 2) continue;
    const gaps = seq.slice(1).map(([d], i) => classify(days(seq[i]![0], d)));
    const counts = new Map<SubscriptionFrequency, number>();
    for (const g of gaps) if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!best) continue;
    const [frequency, n] = best;
    if (n / gaps.length < 0.8) continue;
    if (seq.length < (frequency === "yearly" ? 2 : 3)) continue;
    const med = median(seq.map(([, v]) => v.ht));
    if (seq.some(([, v]) => v.ht.minus(med).abs().gt(med.times("0.2")))) continue;
    const last = seq[seq.length - 1]!,
      prev = seq[seq.length - 2]!;
    const first = list[0]!;
    out.push(
      build(
        key,
        first.label,
        first.source,
        first.category ?? null,
        frequency,
        seq.length,
        last[0],
        last[1].ht,
        last[1].ttc,
        prev[1].ht,
        today,
        [...new Set(seq.flatMap(([, v]) => [...v.ests]))],
      ),
    );
  }
  for (const c of declared) {
    const f = freqOf(c.recurrence);
    if (!f || c.start > today || (c.until && c.until < today)) continue;
    // Dernière échéance passée (ou la première si elle est à venir).
    let last = c.start,
      n = 1;
    while (addMonthsClamped(last, f.months) <= today && n < 1200) {
      last = addMonthsClamped(last, f.months);
      n++;
    }
    out.push(
      build(
        `charge:${c.id}`,
        c.label,
        "declare",
        c.category,
        f.code,
        n,
        last,
        new D(c.amountHt),
        new D(c.amountTtc),
        null,
        today,
        [c.establishmentId],
      ),
    );
  }
  return out.sort((a, b) => new D(b.yearlyHt).comparedTo(a.yearlyHt) || a.label.localeCompare(b.label));
}

/** Totaux (FIN-SUBS-002) : coût mensuel et annuel estimés de tous les abonnements actifs. */
export function subscriptionTotals(list: readonly Subscription[]) {
  const active = list.filter((s) => s.status === "actif");
  return {
    count: active.length,
    monthlyHt: Money.sum(active.map((s) => Money.of(s.monthlyHt))).toFixed(),
    yearlyHt: Money.sum(active.map((s) => Money.of(s.yearlyHt))).toFixed(),
    toCheck: list.length - active.length,
    increases: list.filter((s) => s.increasePct !== null).length,
  };
}

export const subscriptionDueSoon = (s: Subscription, today: string, within = 7) =>
  s.status === "actif" && s.nextDate >= today && s.nextDate <= addDays(today, within);
