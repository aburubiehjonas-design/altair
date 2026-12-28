/**
 * Questions stratégiques par simulation (cahier des charges §16 : « Puis-je embaucher ? », « Combien puis-je investir dans
 * un deuxième restaurant ? », « Comment améliorer mon bénéfice de 5 000 € par mois ? »), règles FIN-STRATEGY-001 à 003.
 *
 * Base commune : moyenne mensuelle du résultat opérationnel estimé des 3 derniers mois complets (CA HT, charges par
 * catégorie), ou des seuls mois écoulés depuis la première vente. Variables : achats alimentaires et boissons, commissions
 * bancaires et des plateformes, redevances de franchise (comme FIN-FORECAST-002) ; tout le reste
 * est fixe. Tout en décimal ; une base sans CA donne « Donnée manquante » partout. Jamais un résultat comptable.
 *
 * - FIN-STRATEGY-001 (embauche) : coût mensuel chargé = brut mensuel × (1 + taux de charges patronales). Résultat après
 *   embauche = résultat mensuel − coût chargé + marge sur coûts variables du CA supplémentaire attendu. CA à ajouter pour
 *   rester à résultat égal = coût chargé ÷ taux de marge sur coûts variables.
 * - FIN-STRATEGY-002 (2e restaurant) : CA du nouveau site = CA actuel × ratio saisi ; mêmes ratios de coûts variables et de
 *   masse salariale ; autres charges fixes reprises hors loyer, loyer saisi. Mensualité d'emprunt = C × t ÷ (1 − (1 + t)^−n)
 *   (t taux mensuel, n mois ; sans intérêt : C ÷ n). Investissement possible = apport + capital empruntable avec une
 *   mensualité égale à la part choisie du résultat mensuel prévu du nouveau site. Retour sur investissement = investissement ÷
 *   résultat mensuel avant financement.
 * - FIN-STRATEGY-003 (objectif de bénéfice) : levier par levier, l'effort qui suffirait seul à gagner le montant visé.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D, toDecimal } from "./decimal";
import { VARIABLE_CATEGORIES } from "./forecast";
import { Money } from "./money";
import type { LateSales, SalesHole } from "@/lib/home/late-sales";
import type { Figure, Period, Reliability, DataStatus } from "./data-status";

export const STRATEGY_DISCLAIMER =
  "Simulation de gestion calculée par ALTAIR à partir de vos derniers mois complets : ce n'est ni une prévision certaine ni un résultat comptable. Faites valider toute décision par votre expert-comptable.";

export interface StrategyBase {
  period: Period;
  months: number;
  /** Première vente connue quand elle a raccourci la base à moins de 3 mois, null sinon. */
  salesStart?: string | null;
  /** Mois (AAAA-MM) laissés hors de la moyenne, faute de chiffre d'affaires connu (C19-090). */
  missingMonths?: string[];
  /** Ce qui manque aux charges de la base : le résultat calculé est trop beau (C19-121). */
  gaps?: BaseGaps;
  /** Ventes pas toutes reçues sur la base : le chiffre d'affaires est trop bas, le résultat aussi (C19-145). */
  sales?: { late: LateSales[]; holes: SalesHole[] };
  revenueHt: string | null;
  covers: number | null;
  revenueStatus: DataStatus;
  chargesByCategory: { category: string; amountHt: string }[];
  /** Taux de charges patronales en % (paramètres de masse salariale), null si non renseigné. */
  employerChargePct: string | null;
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}

/** Même classement que le seuil de rentabilité (FIN-015) : commissions des plateformes et redevances comprises. */
const VAR: readonly string[] = VARIABLE_CATEGORIES;
const r2 = (x: D) => Money.of(x).round().toFixed();

export interface BaseGaps {
  /** Aucune masse salariale, aucun loyer ou aucun achat de marchandises sur toute la base. */
  payroll: boolean;
  rent: boolean;
  goods: boolean;
  /** Mois (AAAA-MM) dont les achats sont bien plus bas que d'habitude (factures sans doute pas arrivées). */
  shortMonths: readonly string[];
}

/** Phrase courte des charges manquantes, null si la base est complète. */
export function baseGapsText(g: BaseGaps | undefined, monthName: (m: string) => string): string | null {
  if (!g) return null;
  const none = [
    g.goods ? "aucun achat de marchandises" : null,
    g.payroll ? "aucun salaire" : null,
    g.rent ? "aucun loyer (si vous en payez un)" : null,
  ].filter(Boolean);
  const parts = [
    none.length ? `${none.join(", ")} sur la période` : null,
    g.shortMonths.length
      ? `factures d'achat sans doute incomplètes en ${g.shortMonths.map(monthName).join(", ")}`
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ; ") : null;
}

/** Moyennes mensuelles de la base (null si pas de CA). */
export function monthlyBase(b: StrategyBase) {
  if (b.revenueHt === null || b.revenueStatus === "missing" || toDecimal(b.revenueHt, "CA HT").lte(0)) return null;
  const m = new D(b.months);
  const sum = (pred: (c: string) => boolean) =>
    b.chargesByCategory
      .filter((c) => pred(c.category))
      .reduce((a, c) => a.plus(toDecimal(c.amountHt, "Charge")), new D(0))
      .div(m);
  const revenue = toDecimal(b.revenueHt, "CA HT").div(m);
  const cogs = sum((c) => c === "food" || c === "beverage");
  const variable = sum((c) => VAR.includes(c));
  const payroll = sum((c) => c === "payroll");
  const rent = sum((c) => c === "rent");
  const otherFixed = sum((c) => !VAR.includes(c) && c !== "payroll");
  const result = revenue.minus(variable).minus(payroll).minus(otherFixed);
  const marginRate = revenue.minus(variable).div(revenue);
  const covers = b.covers === null ? null : new D(b.covers).div(m);
  return {
    revenue,
    cogs,
    variable,
    payroll,
    rent,
    otherFixed,
    result,
    marginRate,
    covers,
    avgTicket: covers && covers.gt(0) ? revenue.div(covers) : null,
  };
}

function makeFig(
  b: StrategyBase,
  key: string,
  label: string,
  value: D | null,
  unit: Figure["unit"],
  formula: string,
  warnings: string[] = [],
  reliability: Reliability = "low",
): Figure {
  const v =
    value === null
      ? null
      : unit === "EUR" || unit === "EUR_per_cover"
        ? r2(value)
        : unit === "percent"
          ? value.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1)
          : value.toDecimalPlaces(0, D.ROUND_HALF_UP).toFixed(0);
  return {
    key,
    label,
    value: v,
    unit,
    status: v === null ? "missing" : "forecast",
    reliability: v === null ? "none" : reliability,
    formula,
    sources: [
      `Résultat opérationnel estimé, moyenne de ${b.months} mois (du ${b.period.from.split("-").reverse().join("/")} au ${b.period.to.split("-").reverse().join("/")})`,
    ],
    period: b.period,
    lastSyncAt: b.lastSyncAt,
    computedAt: b.now ?? new Date().toISOString(),
    validation: "not_applicable",
    evidence: [],
    warnings,
    isDemo: b.isDemo,
  };
}

const parse = (v: string | null | undefined, label: string, opts: { min?: string; max?: string } = {}): D | null => {
  const s = typedNumber((v ?? "").toString(), "€%");
  if (!s) return null;
  // « 150.000 » se lisait 150 € sans rien dire (C19-344). Un taux ou une durée, bornés, gardent leurs décimales.
  if (!opts.max && /^-?[1-9]\d{0,2}(?:\.\d{3})+$/.test(s))
    throw new StrategyInputError(
      `${label} : écrivez ${s.replaceAll(".", " ")} sans point, ou ${s.split(".")[0]},00 si ce ne sont pas des milliers.`,
    );
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new StrategyInputError(`${label} : nombre attendu.`);
  const d = new D(s);
  if (opts.min !== undefined && d.lt(opts.min)) throw new StrategyInputError(`${label} : au moins ${opts.min}.`);
  if (opts.max !== undefined && d.gt(opts.max)) throw new StrategyInputError(`${label} : au plus ${opts.max}.`);
  return d;
};
export class StrategyInputError extends Error {}

/* ───────── FIN-STRATEGY-001 : embaucher ───────── */

export interface HireInput {
  /** Salaire brut mensuel, ou taux horaire brut × heures hebdomadaires. */
  grossMonthly?: string | null;
  hourlyGross?: string | null;
  weeklyHours?: string | null;
  /** Taux de charges patronales (%), à défaut celui des paramètres de masse salariale. */
  chargePct?: string | null;
  /** CA HT supplémentaire attendu par mois grâce à l'embauche (facultatif). */
  extraRevenueHt?: string | null;
}

export function simulateHire(b: StrategyBase, input: HireInput) {
  const base = monthlyBase(b);
  const monthly =
    parse(input.grossMonthly, "Salaire brut mensuel", { min: "0" }) ??
    (() => {
      const h = parse(input.hourlyGross, "Taux horaire brut", { min: "0" }),
        w = parse(input.weeklyHours, "Heures par semaine", { min: "0", max: "48" });
      return h && w ? h.times(w).times(52).div(12) : null;
    })();
  const chargePct =
    parse(input.chargePct, "Taux de charges", { min: "0", max: "100" }) ??
    (b.employerChargePct === null ? null : new D(b.employerChargePct));
  const extra = parse(input.extraRevenueHt, "CA supplémentaire attendu", { min: "0" }) ?? new D(0);
  const warnings: string[] = [];
  if (chargePct === null)
    warnings.push(
      "Taux de charges patronales non renseigné (Masse salariale → paramètres) : coût chargé impossible à calculer.",
    );
  if (monthly === null)
    warnings.push("Indiquez un salaire brut mensuel, ou un taux horaire et des heures par semaine.");
  if (!base) warnings.push("Pas de chiffre d'affaires sur les 3 derniers mois : importez vos ventes pour simuler.");
  const cost = monthly && chargePct !== null ? monthly.times(new D(1).plus(chargePct.div(100))) : null;
  const after = base && cost ? base.result.minus(cost).plus(extra.times(base.marginRate)) : null;
  const needed = base && cost && base.marginRate.gt(0) ? cost.div(base.marginRate) : null;
  const neededCovers = needed && base?.avgTicket ? needed.div(base.avgTicket).toDecimalPlaces(0, D.ROUND_UP) : null;
  const payrollPctBefore = base ? base.payroll.div(base.revenue).times(100) : null;
  const payrollPctAfter = base && cost ? base.payroll.plus(cost).div(base.revenue.plus(extra)).times(100) : null;
  const verdict =
    after === null
      ? null
      : after.gte(0) && base!.result.gte(0)
        ? after.gte(base!.result)
          ? "Oui : avec le CA supplémentaire attendu, l'embauche se paie seule."
          : "Oui, le résultat reste positif, mais il baisse : vérifiez que l'embauche apporte du chiffre d'affaires."
        : after.gte(base!.result)
          ? "L'embauche se paie avec le CA supplémentaire attendu, mais le résultat mensuel reste négatif."
          : needed === null
            ? "Non : aujourd'hui, les coûts variables dépassent le chiffre d'affaires, aucune vente en plus ne paierait l'embauche."
            : `Pas sans activité en plus : il faudrait environ ${formatPlain(needed)} € HT de CA en plus par mois pour garder le même résultat.`;
  return {
    base: base
      ? {
          revenue: r2(base.revenue),
          result: r2(base.result),
          marginRate: base.marginRate.times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
        }
      : null,
    verdict,
    figures: [
      makeFig(
        b,
        "hire_cost",
        "Coût mensuel chargé de l'embauche",
        cost,
        "EUR",
        "Brut mensuel × (1 + taux de charges patronales)",
        warnings,
      ),
      makeFig(
        b,
        "hire_result_before",
        "Résultat mensuel actuel (moyenne)",
        base?.result ?? null,
        "EUR",
        "CA HT − coûts variables − masse salariale − autres charges, moyenne mensuelle",
      ),
      makeFig(
        b,
        "hire_result_after",
        "Résultat mensuel après embauche",
        after,
        "EUR",
        "Résultat actuel − coût chargé + CA supplémentaire × taux de marge sur coûts variables",
        warnings,
      ),
      makeFig(
        b,
        "hire_revenue_needed",
        "CA HT à ajouter pour garder le même résultat",
        needed,
        "EUR",
        "Coût chargé ÷ taux de marge sur coûts variables",
        warnings,
      ),
      makeFig(
        b,
        "hire_covers_needed",
        "Soit environ, en couverts par mois",
        neededCovers,
        "count",
        "CA à ajouter ÷ CA HT moyen par couvert",
        base?.avgTicket ? [] : ["Couverts inconnus sur la période."],
      ),
      makeFig(
        b,
        "hire_payroll_pct_before",
        "Masse salariale / CA HT, aujourd'hui",
        payrollPctBefore,
        "percent",
        "Masse salariale ÷ CA HT × 100",
      ),
      makeFig(
        b,
        "hire_payroll_pct_after",
        "Masse salariale / CA HT, après embauche",
        payrollPctAfter,
        "percent",
        "(Masse salariale + coût chargé) ÷ (CA HT + CA supplémentaire) × 100",
        warnings,
      ),
    ],
  };
}

/* ───────── FIN-STRATEGY-002 : deuxième restaurant ───────── */

export interface SecondSiteInput {
  /** CA du nouveau site en % du CA actuel (défaut 100). */
  revenueRatioPct?: string | null;
  /** Loyer mensuel HT du nouveau site. */
  rentHt?: string | null;
  /** Coût total du projet (fonds de commerce, travaux, matériel), HT. */
  investmentHt?: string | null;
  /** Apport personnel. */
  equity?: string | null;
  /** Taux annuel de l'emprunt (%), durée en années. */
  loanRatePct?: string | null;
  loanYears?: string | null;
  /** Part du résultat mensuel prévu du nouveau site consacrée au remboursement (%), défaut 60. */
  repaymentSharePct?: string | null;
}

/** Mensualité d'un prêt amortissable (taux mensuel = taux annuel ÷ 12). */
export function monthlyPayment(capital: D, annualRatePct: D, months: number): D {
  if (capital.lte(0) || months <= 0) return new D(0);
  const t = annualRatePct.div(100).div(12);
  if (t.isZero()) return capital.div(months);
  return capital.times(t).div(new D(1).minus(new D(1).plus(t).pow(-months)));
}

/** Capital empruntable pour une mensualité donnée. */
export function borrowableCapital(payment: D, annualRatePct: D, months: number): D {
  if (payment.lte(0) || months <= 0) return new D(0);
  const t = annualRatePct.div(100).div(12);
  if (t.isZero()) return payment.times(months);
  return payment.times(new D(1).minus(new D(1).plus(t).pow(-months))).div(t);
}

export function simulateSecondSite(b: StrategyBase, input: SecondSiteInput) {
  const base = monthlyBase(b);
  const ratio = (parse(input.revenueRatioPct, "CA du nouveau site (%)", { min: "1", max: "300" }) ?? new D(100)).div(
    100,
  );
  const rent = parse(input.rentHt, "Loyer mensuel", { min: "0" });
  const invest = parse(input.investmentHt, "Coût du projet", { min: "0" });
  const equity = parse(input.equity, "Apport", { min: "0" }) ?? new D(0);
  const rate = parse(input.loanRatePct, "Taux de l'emprunt", { min: "0", max: "20" }) ?? new D("4");
  const years = parse(input.loanYears, "Durée de l'emprunt", { min: "1", max: "25" }) ?? new D(7);
  const share = (
    parse(input.repaymentSharePct, "Part du résultat pour rembourser", { min: "10", max: "100" }) ?? new D(60)
  ).div(100);
  const months = Number(years.times(12).toDecimalPlaces(0, D.ROUND_HALF_UP).toFixed(0));
  const warnings: string[] = [];
  // FIN-017 : une hypothèse non saisie est dite, jamais appliquée en silence.
  const defaults = [
    input.loanRatePct ? null : "taux de l'emprunt 4 %",
    input.loanYears ? null : "durée 7 ans",
    input.repaymentSharePct ? null : "60 % du résultat consacré au remboursement",
    input.revenueRatioPct ? null : "chiffre d'affaires égal à celui du site actuel",
  ].filter(Boolean);
  if (defaults.length) warnings.push(`Hypothèses par défaut, à remplacer par les vôtres : ${defaults.join(", ")}.`);
  if (!base) warnings.push("Pas de chiffre d'affaires sur les 3 derniers mois : importez vos ventes pour simuler.");
  if (rent === null) warnings.push("Loyer du nouveau site non saisi : celui de votre restaurant actuel est repris.");

  let revenue2: D | null = null,
    result2: D | null = null;
  if (base) {
    revenue2 = base.revenue.times(ratio);
    const variable2 = base.variable.div(base.revenue).times(revenue2);
    const payroll2 = base.payroll.div(base.revenue).times(revenue2);
    const fixed2 = base.otherFixed.minus(base.rent).plus(rent ?? base.rent);
    result2 = revenue2.minus(variable2).minus(payroll2).minus(fixed2);
  }
  const loan = invest ? D.max(invest.minus(equity), 0) : null;
  const payment = loan !== null ? monthlyPayment(loan, rate, months) : null;
  const afterLoan = result2 !== null && payment !== null ? result2.minus(payment) : null;
  const payback = invest && result2 && result2.gt(0) ? invest.div(result2).toDecimalPlaces(0, D.ROUND_UP) : null;
  const capacity =
    result2 !== null
      ? result2.gt(0)
        ? borrowableCapital(result2.times(share), rate, months).plus(equity)
        : new D(0)
      : null;
  if (result2 !== null && result2.lte(0))
    warnings.push(
      "Avec ces hypothèses, le nouveau site ne dégage pas de résultat : aucun emprunt n'est remboursable par lui seul.",
    );
  const verdict =
    capacity === null
      ? null
      : invest === null
        ? `Avec ces hypothèses, vous pourriez investir jusqu'à environ ${formatPlain(capacity)} € (apport compris).`
        : invest.lte(capacity)
          ? `Le projet de ${formatPlain(invest)} € tient dans votre capacité (environ ${formatPlain(capacity)} €).`
          : `Le projet de ${formatPlain(invest)} € dépasse votre capacité estimée (environ ${formatPlain(capacity)} €) : apport plus élevé, emprunt plus long ou loyer plus bas.`;
  return {
    verdict,
    figures: [
      makeFig(
        b,
        "site2_revenue",
        "CA HT mensuel prévu du nouveau site",
        revenue2,
        "EUR",
        "CA HT mensuel actuel × ratio saisi",
        warnings,
      ),
      makeFig(
        b,
        "site2_result",
        "Résultat mensuel prévu du nouveau site (avant emprunt)",
        result2,
        "EUR",
        "CA prévu − coûts variables et masse salariale aux ratios actuels − charges fixes actuelles hors loyer − loyer du nouveau site",
        warnings,
      ),
      makeFig(
        b,
        "site2_payment",
        "Mensualité de l'emprunt",
        payment,
        "EUR",
        "Capital × t ÷ (1 − (1 + t)^−n), t = taux annuel ÷ 12, n = mois ; capital = coût du projet − apport",
        invest ? [] : ["Coût du projet non saisi."],
      ),
      makeFig(
        b,
        "site2_after_loan",
        "Trésorerie mensuelle disponible après échéance",
        afterLoan,
        "EUR",
        "Résultat prévu avant emprunt − mensualité (capital + intérêts)",
        [
          ...warnings,
          "Flux de trésorerie, pas un résultat comptable : la mensualité mêle capital et intérêts, et ni l'impôt sur les sociétés ni l'amortissement du projet ne sont déduits.",
        ],
      ),
      makeFig(
        b,
        "site2_payback",
        "Retour sur investissement (mois)",
        payback,
        "count",
        "Coût du projet ÷ résultat mensuel prévu avant emprunt",
        warnings,
      ),
      makeFig(
        b,
        "site2_capacity",
        "Investissement possible (apport compris)",
        capacity,
        "EUR",
        `Apport + capital empruntable avec une mensualité de ${share.times(100).toFixed(0)} % du résultat prévu du nouveau site`,
        warnings,
      ),
    ],
  };
}

/**
 * Résultats qui attendent une saisie : la page dit quoi remplir au lieu d'aligner des « Donnée manquante » (C19-226).
 * `null` dès que la saisie est là : un vrai manque (taux de charges, ventes) reste alors affiché et expliqué.
 */
export const awaitingInput = {
  hire(i: HireInput) {
    if (i.grossMonthly?.trim() || (i.hourlyGross?.trim() && i.weeklyHours?.trim())) return null;
    return {
      keys: ["hire_cost", "hire_result_after", "hire_revenue_needed", "hire_covers_needed", "hire_payroll_pct_after"],
      ask: "Indiquez un salaire brut mensuel, ou un taux horaire et des heures par semaine, puis «\u00a0Calculer\u00a0» : le coût de l'embauche et le résultat après embauche s'affichent.",
    };
  },
  site(i: SecondSiteInput) {
    if (i.investmentHt?.trim()) return null;
    return {
      keys: ["site2_payment", "site2_after_loan", "site2_payback"],
      ask: "Indiquez le coût du projet, puis «\u00a0Calculer\u00a0» : la mensualité, ce qu'il reste après l'emprunt et la durée de retour s'affichent.",
    };
  },
};

/* ───────── FIN-STRATEGY-003 : gagner X € de plus par mois ───────── */

export function simulateProfitGoal(b: StrategyBase, targetHt: string | null) {
  const base = monthlyBase(b);
  const target = parse(targetHt, "Bénéfice visé", { min: "1" }) ?? new D(5000);
  const warnings: string[] = base
    ? []
    : ["Pas de chiffre d'affaires sur les 3 derniers mois : importez vos ventes pour simuler."];
  const bankRate = base ? base.variable.minus(base.cogs).div(base.revenue) : null;
  // Prix : la hausse ne change pas le coût matière mais augmente les commissions et redevances.
  const pricePct =
    base && bankRate && new D(1).minus(bankRate).gt(0)
      ? target.div(base.revenue.times(new D(1).minus(bankRate))).times(100)
      : null;
  const coversPct = base && base.marginRate.gt(0) ? target.div(base.revenue.times(base.marginRate)).times(100) : null;
  const foodCostPts = base ? target.div(base.revenue).times(100) : null;
  const payrollPct = base && base.payroll.gt(0) ? target.div(base.payroll).times(100) : null;
  const fixedPct = base && base.otherFixed.gt(0) ? target.div(base.otherFixed).times(100) : null;
  const tooMuch = (v: D | null, limit: string) =>
    v !== null && v.gt(limit) ? ["Effort irréaliste à lui seul : combinez plusieurs leviers."] : [];
  return {
    target: r2(target),
    base: base ? { revenue: r2(base.revenue), result: r2(base.result) } : null,
    figures: [
      makeFig(
        b,
        "goal_price",
        "Hausse des prix de vente",
        pricePct,
        "percent",
        "Bénéfice visé ÷ (CA HT × (1 − taux de commissions et redevances))",
        [...warnings, ...tooMuch(pricePct, "15")],
      ),
      makeFig(
        b,
        "goal_covers",
        "Hausse du nombre de couverts",
        coversPct,
        "percent",
        "Bénéfice visé ÷ (CA HT × taux de marge sur coûts variables)",
        [...warnings, ...tooMuch(coversPct, "30")],
      ),
      makeFig(
        b,
        "goal_food_cost",
        "Baisse du coût nourriture (points de CA)",
        foodCostPts,
        "percent",
        "Bénéfice visé ÷ CA HT × 100",
        [...warnings, ...tooMuch(foodCostPts, "8")],
      ),
      makeFig(
        b,
        "goal_payroll",
        "Baisse de la masse salariale",
        payrollPct,
        "percent",
        "Bénéfice visé ÷ masse salariale mensuelle × 100",
        [...warnings, ...tooMuch(payrollPct, "25")],
      ),
      makeFig(
        b,
        "goal_fixed",
        "Baisse des autres charges fixes",
        fixedPct,
        "percent",
        "Bénéfice visé ÷ autres charges fixes mensuelles × 100",
        [...warnings, ...tooMuch(fixedPct, "40")],
      ),
    ],
  };
}

/** Montant arrondi à l'euro, séparateur de milliers français (texte simple des verdicts). */
function formatPlain(v: D | null): string {
  if (v === null) return "—";
  return v
    .toDecimalPlaces(0, D.ROUND_HALF_UP)
    .toFixed(0)
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
