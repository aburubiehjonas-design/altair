/**
 * RH › Masse salariale (v0.386, lot C du 13/12/2026) : ce que regarde le patron. Moteur pur, testé.
 *
 * - **Paie déclarée** : charges « salaires et cotisations » saisies (bulletins de paie, journal de paie du cabinet),
 *   réparties au prorata des jours de la période (FIN-ALLOC-001). C'est le chiffre qui fait foi quand il existe ;
 *   ALTAIR ne calcule pas la paie.
 * - **Comparaison N-1** : même période un an plus tôt (le 29 février devient le 28), mêmes règles de calcul ; une valeur
 *   absente d'un côté donne une évolution « Donnée manquante », jamais 0 %.
 * Aucun flottant ; montants arrondis au centime, pourcentages à 2 décimales (arrondi au plus proche).
 */
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import type { DataStatus, Figure, Period } from "./data-status";
import { prorataFactor } from "./period";

/** Même jour un an plus tôt ; le 29 février devient le 28 février. */
export function minusOneYear(iso: string): string {
  const [y, m, d] = iso.split("-") as [string, string, string];
  const year = String(Number(y) - 1).padStart(4, "0");
  if (m === "02" && d === "29") return `${year}-02-28`;
  return `${year}-${m}-${d}`;
}

/** Période N-1 de la période choisie. */
export const previousYearPeriod = (p: Period): Period => ({ from: minusOneYear(p.from), to: minusOneYear(p.to) });

export interface BookedPayrollCharge {
  periodStart: string;
  periodEnd: string;
  amountHt: string;
  status: DataStatus;
}

export const BOOKED_PAYROLL_SOURCE =
  "Charges « salaires et cotisations » saisies (bulletins de paie, journal de paie du cabinet)";

/**
 * Paie déclarée d'une période : Σ charges « salaires et cotisations » × part de leurs jours dans la période.
 * Aucune charge : « Donnée manquante » (jamais 0 €). Une seule charge prévisionnelle rend le total prévisionnel.
 */
export function bookedPayroll(
  charges: readonly BookedPayrollCharge[],
  period: Period,
  meta: { computedAt: string; isDemo: boolean },
): Figure {
  const touching = charges.filter((c) => c.periodStart <= period.to && c.periodEnd >= period.from);
  let total = Money.zero();
  for (const c of touching)
    total = total.add(Money.of(c.amountHt).mul(prorataFactor({ from: c.periodStart, to: c.periodEnd }, period)));
  const statuses = new Set(touching.map((c) => c.status));
  const status: DataStatus = !touching.length
    ? "missing"
    : statuses.has("forecast")
      ? "forecast"
      : statuses.has("estimated") || statuses.has("provisional")
        ? "estimated"
        : [...statuses].every((s) => s === "real_validated")
          ? "real_validated"
          : "real_unvalidated";
  const partial = touching.some((c) => c.periodStart < period.from || c.periodEnd > period.to);
  return {
    key: "payroll_booked",
    label: "Paie déclarée (bulletins)",
    value: touching.length ? total.round().toFixed() : null,
    unit: "EUR",
    status,
    reliability: !touching.length
      ? "none"
      : status === "real_validated"
        ? "high"
        : status === "real_unvalidated"
          ? "medium"
          : "low",
    formula: "Σ charges « salaires et cotisations » × jours de la charge dans la période ÷ jours de la charge",
    sources: [BOOKED_PAYROLL_SOURCE],
    period,
    lastSyncAt: null,
    computedAt: meta.computedAt,
    validation: status === "real_validated" ? "validated" : "not_validated",
    evidence: [],
    isDemo: meta.isDemo,
    warnings: !touching.length
      ? [
          "Aucune paie déclarée sur la période : ajoutez les bulletins ou le journal de paie du mois (charge « salaires et cotisations »).",
        ]
      : [
          `${pluriel(touching.length, "charge")} « salaires et cotisations ».`,
          ...(partial
            ? ["Une charge déborde de la période : seule la part de ses jours dans la période est comptée."]
            : []),
        ],
  };
}

export interface YearCompareRow {
  key: string;
  label: string;
  unit: "EUR" | "percent" | "minutes" | "EUR_per_hour";
  current: string | null;
  previous: string | null;
  /** N − N-1 (points pour un pourcentage), null si une des deux valeurs manque. */
  delta: string | null;
  /** (N − N-1) ÷ N-1 × 100, seulement pour les montants et les heures. */
  deltaPct: string | null;
  /** Une hausse est-elle mauvaise (coût, ratio) ? Sert à la couleur. */
  higherIsWorse: boolean;
}

export interface YearSide {
  actualLoaded: string | null;
  actualGross: string | null;
  actualMinutes: number;
  salesHt: string | null;
  ratioActual: string | null;
  booked: string | null;
  /** RH-03 : CA et minutes des seuls jours complets (ventes + heures réelles, rien de non confirmé). */
  productivityBase?: { salesHt: string | null; minutes: number };
}

const pctOf = (num: D, den: D) => num.div(den).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

/** Productivité : CA HT ÷ heures réelles (€ par heure, au centime). */
export function productivity(salesHt: string | null, minutes: number): string | null {
  if (salesHt === null || minutes <= 0) return null;
  return new D(salesHt).div(new D(minutes).div(60)).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

/** Productivité d'une période : sur les jours complets si on les connaît (RH-03), sinon CA ÷ heures réelles. */
const productivityOf = (y: YearSide) =>
  y.productivityBase
    ? productivity(y.productivityBase.salesHt, y.productivityBase.minutes)
    : productivity(y.salesHt, y.actualMinutes);

/** Tableau N / N-1 du patron : coût chargé, brut, paie déclarée, heures, CA, ratio, productivité. */
export function compareYears(n: YearSide, n1: YearSide): YearCompareRow[] {
  const row = (
    key: string,
    label: string,
    unit: YearCompareRow["unit"],
    current: string | null,
    previous: string | null,
    higherIsWorse: boolean,
  ): YearCompareRow => {
    const both = current !== null && previous !== null;
    const delta = both
      ? unit === "minutes"
        ? String(Number(current) - Number(previous))
        : new D(current).minus(previous).toFixed(2)
      : null;
    const deltaPct =
      both && unit !== "percent" && !new D(previous).isZero()
        ? pctOf(new D(current).minus(previous), new D(previous).abs())
        : null;
    return { key, label, unit, current, previous, delta, deltaPct, higherIsWorse };
  };
  const minutes = (m: number) => (m > 0 ? String(m) : null);
  return [
    row("loaded", "Masse salariale chargée (heures réelles)", "EUR", n.actualLoaded, n1.actualLoaded, true),
    row("gross", "Masse salariale brute (heures réelles)", "EUR", n.actualGross, n1.actualGross, true),
    row("booked", "Paie déclarée (bulletins)", "EUR", n.booked, n1.booked, true),
    row("hours", "Heures réelles", "minutes", minutes(n.actualMinutes), minutes(n1.actualMinutes), true),
    row("sales", "Chiffre d'affaires HT", "EUR", n.salesHt, n1.salesHt, false),
    row("ratio", "Masse salariale / CA", "percent", n.ratioActual, n1.ratioActual, true),
    row("productivity", "Productivité (CA HT par heure)", "EUR_per_hour", productivityOf(n), productivityOf(n1), false),
  ];
}

/** Écart entre la paie déclarée et l'estimation ALTAIR (heures réelles chargées) : Σ et % de l'estimation. */
export function bookedGap(
  booked: string | null,
  estimate: string | null,
): { amount: string; pct: string | null } | null {
  if (booked === null || estimate === null) return null;
  const amount = new D(booked).minus(estimate);
  return { amount: amount.toFixed(2), pct: new D(estimate).isZero() ? null : pctOf(amount, new D(estimate)) };
}
