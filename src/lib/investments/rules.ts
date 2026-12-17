/**
 * Investissements (module « Investissements ») : simulation de rachat ou de projet financé par emprunt.
 * Règles pures, sans base de données, en décimal (aucun flottant). Ce sont des simulations de gestion :
 * jamais un résultat comptable, ni un avis bancaire ou fiscal.
 */
import { D, Money, toDecimal } from "@/lib/finance";

export const SCENARIO_KINDS = [
  { code: "rachat_fonds", label: "Rachat d'un fonds de commerce" },
  { code: "rachat_parts", label: "Rachat de parts ou d'actions" },
  { code: "travaux", label: "Travaux ou rénovation" },
  { code: "equipement", label: "Équipement" },
  { code: "ouverture", label: "Ouverture d'un nouvel établissement" },
  { code: "autre", label: "Autre projet" },
] as const;
export const scenarioKindLabel = (c: string) => SCENARIO_KINDS.find((k) => k.code === c)?.label ?? c;

export const SCENARIO_STATUSES = [
  { code: "etude", label: "À l'étude" },
  { code: "retenu", label: "Retenu" },
  { code: "abandonne", label: "Abandonné" },
  { code: "realise", label: "Réalisé" },
] as const;
export const scenarioStatusLabel = (c: string) => SCENARIO_STATUSES.find((k) => k.code === c)?.label ?? c;

/** Repère usuel des banques pour la couverture du service de la dette (à confirmer avec la banque). */
export const DSCR_COMFORT = "1.25";

export interface ScenarioInput {
  price: string;
  fees: string;
  works: string;
  workingCapital: string;
  equity: string;
  loanRatePct: string;
  loanYears: number;
  revenueHt: string | null;
  ebe: string | null;
  adjustments: string;
  ownerPay: string;
  maintenanceCapex: string;
}

export type Verdict = "sans_emprunt" | "insuffisant" | "juste" | "confortable" | "inconnu";
export const VERDICT_LABEL: Record<Verdict, string> = {
  sans_emprunt: "Pas d'emprunt",
  insuffisant: "Ne couvre pas les échéances",
  juste: "Juste",
  confortable: "Confortable",
  inconnu: "EBE manquant",
};

const m = (v: string | null | undefined) => Money.of(v && v.trim() ? v : "0");
const pct = (num: D, den: D) => (den.isZero() ? null : num.div(den).mul(100).toDecimalPlaces(1).toFixed(1));
const ratio = (num: D, den: D) => (den.isZero() ? null : num.div(den).toDecimalPlaces(2).toFixed(2));

/** Mensualité d'un prêt amortissable à échéances constantes (arrondie au centime). */
export function monthlyPayment(principal: Money, annualRatePct: string, years: number): Money {
  const n = years * 12;
  if (n <= 0 || principal.isZero()) return Money.zero();
  const r = toDecimal(annualRatePct, "taux").div(1200);
  if (r.isZero()) return principal.div(n).round();
  const k = new D(1).sub(new D(1).add(r).pow(-n));
  return Money.of(principal.amount.mul(r).div(k)).round();
}

/** Capital empruntable pour une annuité donnée (valeur actuelle d'une suite de mensualités). */
export function principalFor(annual: Money, annualRatePct: string, years: number): Money {
  const n = years * 12;
  if (n <= 0 || annual.isNegative() || annual.isZero()) return Money.zero();
  const monthly = annual.amount.div(12);
  const r = toDecimal(annualRatePct, "taux").div(1200);
  if (r.isZero()) return Money.of(monthly.mul(n)).round();
  return Money.of(monthly.mul(new D(1).sub(new D(1).add(r).pow(-n))).div(r)).round();
}

export type YearRow = { year: number; payments: string; interest: string; principal: string; remaining: string };

/** Tableau d'amortissement annuel (mensualités constantes, dernière échéance ajustée au centime). */
export function amortization(principal: Money, annualRatePct: string, years: number): YearRow[] {
  const pay = monthlyPayment(principal, annualRatePct, years);
  const r = toDecimal(annualRatePct, "taux").div(1200);
  let remaining = principal;
  const rows: YearRow[] = [];
  for (let y = 1; y <= years; y++) {
    let paid = Money.zero(),
      interest = Money.zero(),
      capital = Money.zero();
    for (let i = 0; i < 12; i++) {
      if (remaining.isZero()) break;
      const int = Money.of(remaining.amount.mul(r)).round();
      const last = y === years && i === 11;
      let princ = pay.sub(int);
      if (last || princ.compare(remaining) > 0) princ = remaining;
      remaining = remaining.sub(princ);
      interest = interest.add(int);
      capital = capital.add(princ);
      paid = paid.add(int.add(princ));
    }
    rows.push({
      year: y,
      payments: paid.toFixed(),
      interest: interest.toFixed(),
      principal: capital.toFixed(),
      remaining: remaining.toFixed(),
    });
  }
  return rows;
}

function verdictOf(dscr: string | null, hasDebt: boolean, hasEbe: boolean): Verdict {
  if (!hasDebt) return "sans_emprunt";
  if (!hasEbe || dscr === null) return "inconnu";
  const d = new D(dscr);
  if (d.lt(1)) return "insuffisant";
  return d.lt(DSCR_COMFORT) ? "juste" : "confortable";
}

/** Tous les indicateurs d'une simulation. EBE absent : les ratios qui en dépendent valent null (« Donnée manquante »). */
export function simulate(i: ScenarioInput) {
  const price = m(i.price),
    fees = m(i.fees),
    works = m(i.works),
    wc = m(i.workingCapital),
    equity = m(i.equity);
  const needs = price.add(fees).add(works).add(wc);
  const loan = needs.sub(equity).isNegative() ? Money.zero() : needs.sub(equity);
  const monthly = monthlyPayment(loan, i.loanRatePct, i.loanYears);
  const schedule = amortization(loan, i.loanRatePct, i.loanYears);
  const totalInterest = schedule.reduce((t, r) => t.add(Money.of(r.interest)), Money.zero());
  const annualDebt = schedule.length ? Money.of(schedule[0]!.payments) : Money.zero();
  const hasEbe = !!i.ebe?.trim();
  const ebe = m(i.ebe);
  const adjustedEbe = ebe.add(m(i.adjustments));
  const available = adjustedEbe.sub(m(i.ownerPay)).sub(m(i.maintenanceCapex));
  const hasDebt = !annualDebt.isZero();
  const dscrOf = (cash: Money, debt: Money) => (hasEbe && !debt.isZero() ? ratio(cash.amount, debt.amount) : null);
  const dscr = dscrOf(available, annualDebt);
  const afterDebt = available.sub(annualDebt);
  const revenue = i.revenueHt?.trim() ? Money.of(i.revenueHt) : null;
  const shock = (factor: string) =>
    dscrOf(Money.of(adjustedEbe.amount.mul(factor)).sub(m(i.ownerPay)).sub(m(i.maintenanceCapex)), annualDebt);
  const plusOne = (() => {
    const p = monthlyPayment(loan, toDecimal(i.loanRatePct, "taux").add(1).toFixed(), i.loanYears);
    return dscrOf(available, p.mul(12));
  })();
  const maxLoan = hasEbe
    ? principalFor(Money.of(available.amount.div(DSCR_COMFORT)), i.loanRatePct, i.loanYears)
    : null;
  return {
    needs: needs.toFixed(),
    loan: loan.toFixed(),
    equity: equity.toFixed(),
    equityPct: pct(equity.amount, needs.amount),
    monthly: monthly.toFixed(),
    annualDebt: annualDebt.toFixed(),
    totalInterest: totalInterest.toFixed(),
    totalCost: loan.add(totalInterest).toFixed(),
    adjustedEbe: hasEbe ? adjustedEbe.toFixed() : null,
    available: hasEbe ? available.toFixed() : null,
    afterDebt: hasEbe ? afterDebt.toFixed() : null,
    dscr,
    verdict: verdictOf(dscr, hasDebt, hasEbe),
    multiple:
      hasEbe && !adjustedEbe.isNegative() && !adjustedEbe.isZero() ? ratio(price.amount, adjustedEbe.amount) : null,
    ebeMarginPct: hasEbe && revenue && !revenue.isZero() ? pct(adjustedEbe.amount, revenue.amount) : null,
    returnOnEquityPct: hasEbe && !equity.isZero() ? pct(afterDebt.amount, equity.amount) : null,
    maxLoanComfort: maxLoan ? maxLoan.toFixed() : null,
    sensitivity: { ebeMinus10: shock("0.9"), ebeMinus20: shock("0.8"), ratePlus1: plusOne },
    schedule,
  };
}
export type Simulation = ReturnType<typeof simulate>;
