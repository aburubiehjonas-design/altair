/**
 * Suivi des abonnements payés (cahier des charges §11, v0.167), règles FIN-SUBS-001 à 003. Décimal partout, aucune valeur inventée.
 *
 * - FIN-SUBS-001 (détection) : pour un même fournisseur (factures d'achat, Pennylane compris) ou une même charge (fournisseur
 *   ou libellé), sur les 26 derniers mois (deux échéances annuelles) : au moins 3 paiements (2 pour l'annuel), espacés régulièrement (mensuel 26 à 35 jours,
 *   trimestriel 84 à 97, annuel 350 à 380 ; au moins 80 % des écarts), d'un montant HT stable (chacun à ±20 % de la médiane).
 *   Un seul changement de prix plus fort est admis après au moins 3 paiements stables, du simple à moitié au double, si les
 *   suivants restent au nouveau prix : l'abonnement qui augmentait de 25 % sortait de la page et de son total (C19-514).
 *   Les charges saisies comme récurrentes sont reprises telles quelles (« déclaré »).
 *   Un fournisseur payé à des jours différents par plusieurs établissements est cherché établissement par établissement.
 *   Une charge récurrente saisie dont les paiements du même fournisseur sont déjà repérés n'est pas comptée deux fois.
 * - FIN-SUBS-002 (coût) : coût mensuel = dernier montant HT ÷ mois de la fréquence ; coût annuel = dernier montant HT ×
 *   échéances par an, sans passer par le coût mensuel arrondi (100 € par an restent 100 €, pas 99,96 €). Estimation.
 * - FIN-SUBS-003 (alertes) : prochaine échéance = dernier paiement + fréquence ; « à vérifier » si rien depuis l'échéance + 15 jours
 *   (arrêté, oublié ou facture manquante) ; hausse signalée si le dernier montant dépasse le précédent.
 */
import { D } from "./decimal";
import { Money } from "./money";
import { addMonthsClamped } from "./recurrence";
import { normalizeSupplier } from "./double-count";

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
  /** Fournisseur saisi, pour reconnaître ses factures. */
  supplier?: string | null;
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
  /** null : charge saisie dont la dernière échéance est passée (voir `endsOn`). */
  nextDate: string | null;
  /** Date de fin saisie d'une charge récurrente. */
  endsOn: string | null;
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

const steady = (values: readonly D[]) => {
  const med = median([...values]);
  return values.every((v) => v.minus(med).abs().lte(med.times("0.2")));
};
/** Montants stables, ou stables puis changés une seule fois de prix (C19-514). */
function samePrice(values: readonly D[]): boolean {
  if (steady(values)) return true;
  for (let cut = 3; cut < values.length; cut++) {
    const [before, after] = [values.slice(0, cut), values.slice(cut)];
    const ratio = after[0]!.div(before.at(-1)!);
    if (steady(before) && steady(after) && ratio.gte("0.5") && ratio.lte(2)) return true;
  }
  return false;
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
  declared?: { nextDate: string | null; endsOn: string | null },
): Subscription {
  const f = freqOf(frequency)!;
  const next = declared ? declared.nextDate : addMonthsClamped(lastDate, f.months);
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
    endsOn: declared?.endsOn ?? null,
    monthlyHt: monthly.toFixed(),
    yearlyHt: Money.of(lastHt.times(12).div(f.months)).round().toFixed(),
    status: !declared && next && days(next, today) > LATE_DAYS ? "a_verifier" : "actif",
    increasePct: increase,
    establishmentIds: ests,
  };
}

/** Abonnement actif déjà repéré dans les paiements du même fournisseur, au même rythme et au même montant (±20 %). */
function alreadyPaid(found: readonly Subscription[], c: DeclaredCharge, frequency: SubscriptionFrequency) {
  const name = normalizeSupplier(c.supplier);
  if (!name) return undefined;
  const amount = new D(c.amountHt);
  return found.find(
    (s) =>
      s.origin !== "declare" &&
      s.status === "actif" &&
      s.frequency === frequency &&
      s.establishmentIds.includes(c.establishmentId) &&
      normalizeSupplier(s.label) === name &&
      new D(s.lastHt).minus(amount).abs().lte(amount.times("0.2")),
  );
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
  const detect = (key: string, list: readonly Payment[]): Subscription | null => {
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
    if (seq.length < 2) return null;
    const gaps = seq.slice(1).map(([d], i) => classify(days(seq[i]![0], d)));
    const counts = new Map<SubscriptionFrequency, number>();
    for (const g of gaps) if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!best) return null;
    const [frequency, n] = best;
    if (n / gaps.length < 0.8) return null;
    if (seq.length < (frequency === "yearly" ? 2 : 3)) return null;
    if (!samePrice(seq.map(([, v]) => v.ht))) return null;
    const last = seq[seq.length - 1]!,
      prev = seq[seq.length - 2]!;
    const first = list[0]!;
    return build(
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
    );
  };
  for (const [key, list] of groups) {
    const whole = detect(key, list);
    if (whole) {
      out.push(whole);
      continue;
    }
    // Deux restaurants débités le 1er et le 15 : mélangés, les écarts n'ont plus rien de mensuel.
    const ests = [...new Set(list.map((p) => p.establishmentId))];
    if (ests.length < 2) continue;
    for (const e of ests) {
      const one = detect(
        `${key}:${e}`,
        list.filter((p) => p.establishmentId === e),
      );
      if (one) out.push(one);
    }
  }
  for (const c of declared) {
    const f = freqOf(c.recurrence);
    if (!f || c.start > today || (c.until && c.until < today)) continue;
    // Dernière échéance passée, toujours comptée depuis la première (31/01, 28/02, 31/03 : aucune dérive).
    let n = 1;
    while (addMonthsClamped(c.start, n * f.months) <= today && n < 1200) n++;
    const last = addMonthsClamped(c.start, (n - 1) * f.months);
    const next = addMonthsClamped(c.start, n * f.months);
    const paid = alreadyPaid(out, c, f.code);
    if (paid) {
      paid.category ??= c.category;
      continue;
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
        { nextDate: c.until && next > c.until ? null : next, endsOn: c.until },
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
  s.status === "actif" && s.nextDate !== null && s.nextDate >= today && s.nextDate <= addDays(today, within);
