/** Suivi de la masse salariale : coût d'une ligne. */
import { D, toDecimal } from "./decimal";
import { chargeRateAt, PAID_LEAVE_PROVISION_PCT } from "./payroll-cost";
import { internLoaded } from "./payroll-cost-commun";
import { type TrackingRow, type ExtraItem, type PayrollTrackingInput, type Acc } from "./payroll-tracking-commun";
import type { SituerLesHeures } from "./payroll-tracking-majorations";

/** Coût d'une ligne et d'une prime : taux, majorations, congés payés, coefficient de charges du jour. */
export function calculerLesCouts(input: PayrollTrackingInput, { factor }: SituerLesHeures) {
  const leaveFactor = new D(1).plus(
    toDecimal(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT, "provision de congés payés").div(100),
  );
  // Coût d'une ligne, calculé une seule fois : elle entre ensuite dans le jour, la semaine, l'équipe, le poste et les totaux.
  const costs = new Map<TrackingRow, { gross: D; loaded: D | null }>();
  const costOf = (r: TrackingRow, rate: string) => {
    const hit = costs.get(r);
    if (hit) return hit;
    // FIN-06 : même règle que la masse salariale estimée (Mon argent, Bénéfice), provision de congés payés comprise.
    const gross = toDecimal(rate, "taux horaire")
      .times(r.minutes)
      .div(60)
      .times(factor.get(r) ?? 1)
      .times(r.internCharged === undefined ? leaveFactor : 1);
    const pct = chargeRateAt(input.versions, r.establishmentId, r.date)?.employerChargePct;
    const loaded = pct
      ? r.internCharged !== undefined
        ? internLoaded(rate, r.internCharged, r.minutes, pct)
        : gross.times(new D(1).plus(toDecimal(pct, "coefficient de charges patronales").div(100)))
      : null;
    const cost = { gross, loaded };
    costs.set(r, cost);
    return cost;
  };
  const add = (a: Acc, r: TrackingRow) => {
    a.minutes += r.minutes;
    if (r.rate === null) {
      a.missing += r.minutes;
      return;
    }
    const c = costOf(r, r.rate);
    a.gross = a.gross.plus(c.gross);
    a.valued += r.minutes;
    if (!c.loaded) {
      a.noCoef += r.minutes;
      return;
    }
    a.loaded = a.loaded.plus(c.loaded);
  };
  // FIN-06 : une prime porte la provision de congés payés ; un repas (avantage en nature) ne compte que pour ses
  // cotisations patronales, la nourriture étant déjà dans le coût des marchandises (comme `computePayrollEstimate`).
  const addExtra = (a: Acc, x: ExtraItem) => {
    const meal = x.kind === "repas";
    const g = toDecimal(x.gross, "montant brut").times(meal || x.intern ? 1 : leaveFactor);
    if (!meal) a.gross = a.gross.plus(g);
    a.items += 1;
    const v = chargeRateAt(input.versions, x.establishmentId, x.date);
    if (!v?.employerChargePct) {
      a.noCoef += 1;
      return;
    }
    const pct = toDecimal(v.employerChargePct, "coefficient de charges patronales").div(100);
    a.loaded = a.loaded.plus(meal ? g.times(pct) : g.times(new D(1).plus(pct)));
  };

  return { add, addExtra };
}
export type CalculerLesCouts = ReturnType<typeof calculerLesCouts>;
