/** Suivi de la masse salariale : jours, équipes, postes et semaines. */
import { D } from "./decimal";
import { Money } from "./money";
import {
  type TrackingRow,
  type PayrollTrackingInput,
  type TrackingDay,
  NO_POSITION,
  type Acc,
  acc,
  toAmounts,
  ratio,
  mondayKey,
} from "./payroll-tracking-commun";
import type { CalculerLesCouts } from "./payroll-tracking-couts";
import type { LireLignes } from "./payroll-tracking-lignes";

/** Jour par jour : prévu, réel, heures à confirmer et ratio sur le chiffre d'affaires. */
export function jourParJour(
  input: PayrollTrackingInput,
  {
    add,
    addExtra,
    today,
    window,
    extras,
    known,
    plannedOn,
    actualOn,
    workedDates,
    actualDates,
    sales,
  }: LireLignes & CalculerLesCouts,
) {
  const thresholdPct = input.threshold ? new D(input.threshold.pct) : null;
  const days: TrackingDay[] = window.map((date) => {
    const p = acc(),
      a = acc();
    let unconfirmed = 0;
    for (const r of plannedOn.get(date) ?? []) {
      add(p, r);
      if (date <= today && !known(r)) unconfirmed += r.minutes;
    }
    for (const r of actualOn.get(date) ?? []) add(a, r);
    for (const x of extras)
      if (x.date === date) {
        addExtra(p, x);
        if (date <= today) addExtra(a, x);
      }
    const pa = toAmounts(p);
    const aa = actualDates.has(date) ? toAmounts(a) : null;
    const salesHt = sales?.get(date) ?? null;
    // C19-075 : sur une journée où des heures restent à confirmer, le ratio serait trop bas. Il n'est gardé que s'il dépasse
    // déjà le seuil (les heures manquantes ne peuvent que l'augmenter).
    const raw = workedDates.has(date) ? ratio(aa?.loaded ?? null, salesHt) : null;
    const over = !!(raw && thresholdPct && new D(raw).gt(thresholdPct));
    const ratioActual = unconfirmed === 0 || over ? raw : null;
    return {
      date,
      past: date <= today,
      planned: pa,
      actual: aa,
      unconfirmedMinutes: unconfirmed,
      salesHt,
      ratioActual,
      ratioPlanned: ratio(pa.loaded, salesHt),
      overThreshold: over,
    };
  });

  return { days };
}
export type JourParJour = ReturnType<typeof jourParJour>;

/** Par équipe, par poste et par semaine, avec un prévu comparable limité aux jours où le réel est connu. */
export function regrouper({
  add,
  addExtra,
  today,
  window,
  planned,
  actual,
  extras,
  known,
  sales,
}: LireLignes & CalculerLesCouts) {
  // Regroupements (équipe, semaine) avec un prévu « comparable » limité aux jours où le réel est connu.
  const group = (keyOf: (r: TrackingRow) => string) => {
    const m = new Map<string, { p: Acc; a: Acc; c: Acc }>();
    const get = (k: string) => {
      const g = m.get(k) ?? { p: acc(), a: acc(), c: acc() };
      m.set(k, g);
      return g;
    };
    for (const r of planned) {
      const g = get(keyOf(r));
      add(g.p, r);
      if (known(r)) add(g.c, r);
    }
    for (const r of actual) add(get(keyOf(r)).a, r);
    for (const x of extras) {
      const g = get(keyOf(x as unknown as TrackingRow));
      addExtra(g.p, x);
      if (x.date <= today) {
        addExtra(g.a, x);
        addExtra(g.c, x);
      }
    }
    return [...m.entries()].map(([key, g]) => ({
      key,
      planned: toAmounts(g.p),
      actual: toAmounts(g.a),
      comparablePlanned: toAmounts(g.c),
    }));
  };
  const teams = group((r) => r.team || "Sans équipe").sort((x, y) => x.key.localeCompare(y.key, "fr"));
  const positions = group((r) => r.position?.trim() || NO_POSITION).sort((x, y) =>
    x.key === NO_POSITION ? 1 : y.key === NO_POSITION ? -1 : x.key.localeCompare(y.key, "fr"),
  );
  const weeks = group((r) => mondayKey(r.date))
    .sort((x, y) => (x.key < y.key ? -1 : 1))
    .map((w) => {
      const to = window.filter((d) => mondayKey(d) === w.key).at(-1) ?? w.key;
      const from = window.find((d) => mondayKey(d) === w.key) ?? w.key;
      const sd = sales ? window.filter((d) => d >= from && d <= to && sales.has(d)) : [];
      return {
        ...w,
        from,
        to,
        salesHt: sd.length ? Money.sum(sd.map((d) => Money.of(sales!.get(d)!))).toFixed() : null,
      };
    });

  return { teams, positions, weeks };
}
