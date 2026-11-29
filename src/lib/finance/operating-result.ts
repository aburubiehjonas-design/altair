import { D } from "./decimal";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { daysInPeriod, eachDay, prorataFactor } from "./period";

/** Catégories de charges (plan analytique simplifié, configurable plus tard). */
export const EXPENSE_CATEGORIES = [
  { code: "food", label: "Achats alimentaires", group: "cost_of_goods", primeCost: true },
  { code: "beverage", label: "Achats boissons", group: "cost_of_goods", primeCost: true },
  { code: "payroll", label: "Salaires et cotisations", group: "labor", primeCost: true },
  { code: "rent", label: "Loyer et charges locatives", group: "occupancy", primeCost: false },
  { code: "energy", label: "Énergie (électricité, gaz, eau)", group: "occupancy", primeCost: false },
  { code: "insurance", label: "Assurances", group: "overhead", primeCost: false },
  { code: "telecom_software", label: "Télécoms et logiciels", group: "overhead", primeCost: false },
  { code: "cleaning_maintenance", label: "Nettoyage et maintenance", group: "overhead", primeCost: false },
  { code: "fees", label: "Honoraires", group: "overhead", primeCost: false },
  { code: "bank_fees", label: "Frais bancaires et commissions CB", group: "overhead", primeCost: false },
  { code: "marketing", label: "Marketing et communication", group: "overhead", primeCost: false },
  { code: "taxes", label: "Impôts et taxes d'exploitation", group: "overhead", primeCost: false },
  { code: "other", label: "Autres charges d'exploitation", group: "overhead", primeCost: false },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["code"];
export const EXPENSE_CATEGORY_CODES = EXPENSE_CATEGORIES.map((c) => c.code) as unknown as readonly [ExpenseCategory, ...ExpenseCategory[]];

/** Catégories dont l'absence rend le résultat peu fiable. */
export const ESSENTIAL_CATEGORIES: readonly ExpenseCategory[] = ["food", "beverage", "payroll", "rent", "energy"];

export interface SaleInput {
  id: string;
  businessDate: string;
  amountHt: string;
  amountTtc: string;
  covers: number | null;
  status: DataStatus;
  batchId: string;
}

export interface ExpenseInput {
  id: string;
  /** Origine : charge saisie (défaut) ou facture d'achat (montant HT signé, avoir négatif). */
  source?: "expense" | "purchase";
  category: ExpenseCategory;
  periodStart: string;
  periodEnd: string;
  amountHt: string;
  status: DataStatus;
}

export interface OperatingResultInput {
  period: Period;
  sales: readonly SaleInput[];
  expenses: readonly ExpenseInput[];
  lastSyncAt: string | null;
  isDemo: boolean;
  /** Horodatage injecté pour garantir la reproductibilité (tests). */
  now?: string;
}

export interface OperatingResult {
  revenueHt: Figure;
  revenueTtc: Figure;
  covers: Figure;
  averageTicketTtc: Figure;
  chargesHt: Figure;
  operatingResult: Figure;
  operatingMargin: Figure;
  foodCostRatio: Figure;
  beverageCostRatio: Figure;
  laborCostRatio: Figure;
  primeCostRatio: Figure;
  chargesByCategory: { category: ExpenseCategory; label: string; amountHt: string; entries: number }[];
  dailyRevenueHt: { date: string; amountHt: string }[];
  salesDaysCovered: number;
  periodDays: number;
  missingCategories: ExpenseCategory[];
}

function pct(num: Money, den: Money): string | null {
  if (den.isZero()) return null;
  return num.amount.div(den.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

/**
 * Calcul déterministe du résultat opérationnel ESTIMÉ.
 * Formule : Résultat = CA HT − Σ (charge HT × prorata jours).
 * Ce résultat n'est jamais un résultat comptable : son statut est au mieux « estimé ».
 */
export function computeOperatingResult(input: OperatingResultInput): OperatingResult {
  const { period, sales, expenses, isDemo } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const periodDays = daysInPeriod(period);
  const inWindow = (d: string) => d >= period.from && d <= period.to;
  const s = sales.filter((x) => inWindow(x.businessDate));

  const revenueHt = Money.sum(s.map((x) => Money.of(x.amountHt)));
  const revenueTtc = Money.sum(s.map((x) => Money.of(x.amountTtc)));
  const coversKnown = s.filter((x) => x.covers !== null);
  const covers = coversKnown.reduce((a, x) => a + (x.covers ?? 0), 0);
  const salesStatus = s.length ? weakestStatus(s.map((x) => x.status)) : "missing";
  const batchIds = [...new Set(s.map((x) => x.batchId))];

  const daily = new Map<string, Money>();
  for (const x of s) daily.set(x.businessDate, (daily.get(x.businessDate) ?? Money.zero()).add(Money.of(x.amountHt)));
  const dailyRevenueHt = eachDay(period).map((date) => ({ date, amountHt: (daily.get(date) ?? Money.zero()).toFixed() }));
  const salesDaysCovered = daily.size;

  // Charges proratisées
  const byCat = new Map<ExpenseCategory, { amount: Money; ids: Set<string> }>();
  const usedExpenses: ExpenseInput[] = [];
  for (const e of expenses) {
    const f = prorataFactor({ from: e.periodStart, to: e.periodEnd }, period);
    if (f.isZero()) continue;
    usedExpenses.push(e);
    // Une charge récurrente arrive en plusieurs échéances (même id) : « entries » compte les charges, pas les échéances.
    const cur = byCat.get(e.category) ?? { amount: Money.zero(), ids: new Set<string>() };
    cur.ids.add(e.id);
    byCat.set(e.category, { amount: cur.amount.add(Money.of(e.amountHt).mul(f)), ids: cur.ids });
  }
  const chargesHt = Money.sum([...byCat.values()].map((v) => v.amount));
  const cat = (c: ExpenseCategory) => byCat.get(c)?.amount ?? Money.zero();
  const missingCategories = ESSENTIAL_CATEGORIES.filter((c) => !byCat.has(c));
  const expenseStatus = usedExpenses.length ? weakestStatus(usedExpenses.map((e) => e.status)) : "missing";

  const result = revenueHt.sub(chargesHt);

  const warnings: string[] = [];
  if (salesDaysCovered < periodDays) warnings.push(`Ventes présentes sur ${salesDaysCovered} jour(s) sur ${periodDays} : la période est incomplète ou l'établissement était fermé.`);
  if (missingCategories.length) warnings.push(`Catégories essentielles sans charge saisie : ${missingCategories.join(", ")}. Le résultat est surestimé.`);
  warnings.push("Estimation de gestion : ne remplace pas le résultat comptable établi dans Pennylane.");

  const reliability: Reliability =
    !s.length ? "none" : missingCategories.length >= 3 ? "low" : missingCategories.length > 0 || salesDaysCovered < periodDays ? "medium" : "high";

  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt,
    isDemo,
  };
  const salesSources = ["Ventes importées (CSV) — module ALTAIR Ventes"];
  const expenseSources = ["Charges saisies — module ALTAIR Finance", ...(usedExpenses.some((e) => e.source === "purchase") ? ["Factures et avoirs d'achat — module ALTAIR Achats"] : [])];
  const evidenceSales = batchIds.map((b) => `import:${b}`);
  const evidenceExp = [...new Set(usedExpenses.map((e) => `${e.source === "purchase" ? "achat" : "charge"}:${e.id}`))];
  const ratioStatus: DataStatus = !s.length ? "missing" : "estimated";

  const mkRatio = (key: string, label: string, code: ExpenseCategory | "prime", value: Money): Figure => ({
    ...base,
    key,
    label,
    value: s.length && (code === "prime" || byCat.has(code)) ? pct(value, revenueHt) : null,
    unit: "percent",
    status: s.length && (code === "prime" || byCat.has(code)) ? ratioStatus : "missing",
    reliability: code !== "prime" && !byCat.has(code) ? "none" : reliability,
    formula: `${label} = charges HT proratisées « ${code} » ÷ CA HT × 100`,
    sources: [...salesSources, ...expenseSources],
    validation: "not_validated",
    evidence: [...evidenceSales, ...evidenceExp],
    warnings: code !== "prime" && !byCat.has(code) ? ["Aucune charge saisie pour cette catégorie sur la période."] : [],
  });

  const primeCost = cat("food").add(cat("beverage")).add(cat("payroll"));

  return {
    revenueHt: {
      ...base, key: "revenue_ht", label: "Chiffre d'affaires HT", value: s.length ? revenueHt.toFixed() : null, unit: "EUR",
      status: salesStatus, reliability: s.length ? "high" : "none", formula: "Σ montant HT des ventes de la période",
      sources: salesSources, validation: "not_validated", evidence: evidenceSales, warnings: s.length ? [] : ["Aucune vente importée sur la période."],
    },
    revenueTtc: {
      ...base, key: "revenue_ttc", label: "Chiffre d'affaires TTC", value: s.length ? revenueTtc.toFixed() : null, unit: "EUR",
      status: salesStatus, reliability: s.length ? "high" : "none", formula: "Σ montant TTC des ventes de la période",
      sources: salesSources, validation: "not_validated", evidence: evidenceSales, warnings: [],
    },
    covers: {
      ...base, key: "covers", label: "Couverts", value: coversKnown.length ? String(covers) : null, unit: "count",
      status: coversKnown.length ? salesStatus : "missing", reliability: coversKnown.length === s.length && s.length ? "high" : coversKnown.length ? "medium" : "none",
      formula: "Σ couverts renseignés", sources: salesSources, validation: "not_validated", evidence: evidenceSales,
      warnings: coversKnown.length < s.length ? [`${s.length - coversKnown.length} ligne(s) de vente sans nombre de couverts.`] : [],
    },
    averageTicketTtc: {
      ...base, key: "average_ticket_ttc", label: "Panier moyen TTC par couvert",
      value: covers > 0 && coversKnown.length === s.length ? revenueTtc.div(covers).round().toFixed() : null, unit: "EUR_per_cover",
      status: covers > 0 && coversKnown.length === s.length ? salesStatus : "missing", reliability: covers > 0 && coversKnown.length === s.length ? "high" : "none",
      formula: "CA TTC ÷ couverts (calculé seulement si toutes les lignes ont des couverts)", sources: salesSources, validation: "not_validated", evidence: evidenceSales, warnings: [],
    },
    chargesHt: {
      ...base, key: "charges_ht", label: "Charges d'exploitation HT", value: usedExpenses.length ? chargesHt.toFixed() : null, unit: "EUR",
      status: expenseStatus, reliability: missingCategories.length ? "low" : "medium",
      formula: "Σ (charge HT × jours de chevauchement ÷ jours de la période de la charge)", sources: expenseSources, validation: "not_validated", evidence: evidenceExp,
      warnings: missingCategories.length ? [`Catégories manquantes : ${missingCategories.join(", ")}`] : [],
    },
    operatingResult: {
      ...base, key: "operating_result", label: "Résultat opérationnel estimé", value: s.length ? result.toFixed() : null, unit: "EUR",
      status: s.length ? "estimated" : "missing", reliability, formula: "CA HT − charges d'exploitation HT proratisées",
      sources: [...salesSources, ...expenseSources], validation: "not_validated", evidence: [...evidenceSales, ...evidenceExp], warnings,
    },
    operatingMargin: {
      ...base, key: "operating_margin", label: "Marge opérationnelle estimée", value: s.length ? pct(result, revenueHt) : null, unit: "percent",
      status: s.length ? "estimated" : "missing", reliability, formula: "Résultat opérationnel estimé ÷ CA HT × 100",
      sources: [...salesSources, ...expenseSources], validation: "not_validated", evidence: [], warnings: [],
    },
    foodCostRatio: mkRatio("food_cost", "Food cost", "food", cat("food")),
    beverageCostRatio: mkRatio("beverage_cost", "Beverage cost", "beverage", cat("beverage")),
    laborCostRatio: mkRatio("labor_cost", "Labor cost", "payroll", cat("payroll")),
    primeCostRatio: mkRatio("prime_cost", "Prime cost", "prime", primeCost),
    chargesByCategory: [...byCat.entries()].map(([category, v]) => ({
      category,
      label: EXPENSE_CATEGORIES.find((c) => c.code === category)?.label ?? category,
      amountHt: v.amount.toFixed(),
      entries: v.ids.size,
    })),
    dailyRevenueHt,
    salesDaysCovered,
    periodDays,
    missingCategories,
  };
}
