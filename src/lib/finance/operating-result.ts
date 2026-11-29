import { D } from "./decimal";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { daysInPeriod, eachDay, prorataFactor } from "./period";
import type { CogsByEstablishment, CogsMethod } from "./cost-of-goods";
import type { DoubleCountFlag } from "./double-count";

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
  /**
   * Origine : charge saisie (défaut), facture d'achat (montant HT signé, avoir négatif) ou consommation calculée
   * entre deux inventaires validés (FIN-RESULT-001, charge synthétique « conso:<initial>:<final>:<catégorie> »).
   */
  source?: "expense" | "purchase" | "consumption";
  establishmentId?: string;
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
  /** Méthode du coût des marchandises par établissement (FIN-RESULT-001). Absent : achats à la date de facture. */
  cogs?: readonly CogsByEstablishment[];
  /** Charges signalées pour double comptage (FIN-RESULT-002) ; les exclues ne figurent déjà plus dans `expenses`. */
  doubleCount?: readonly DoubleCountFlag[];
  /** Méthode de valorisation des inventaires (libellé), citée dans les sources. */
  valuationLabel?: string;
}

export interface ExcludedExpense {
  id: string;
  category: ExpenseCategory;
  amountHt: string;
  confidence: "certain" | "probable";
  reason: string;
  invoiceIds: string[];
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
  /** Coût des marchandises (food + beverage) après prorata (FIN-RESULT-001 ou FIN-PURCH-001). */
  costOfGoods: Figure;
  /** Marge brute = CA HT − coût des marchandises (FIN-MARGIN-001). */
  grossMargin: Figure;
  grossMarginRate: Figure;
  cogsMethod: { method: CogsMethod | "mixed"; label: string; detail: CogsByEstablishment[] };
  /** Charges exclues pour double comptage, toujours conservées en base (FIN-RESULT-002). */
  excludedExpenses: ExcludedExpense[];
}

export const COGS_METHOD_LABEL: Record<CogsMethod | "mixed", string> = {
  stock_variation: "Consommation entre deux inventaires (stock initial + achats − stock final)",
  stock_variation_prorata: "Consommation entre inventaires (stock initial + achats − stock final), proratisée aux jours de la période",
  purchases: "Achats à la date de facture (pas d'inventaires encadrant la période)",
  mixed: "Méthode différente selon l'établissement (voir le détail)",
};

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
  const cogsDetail = input.cogs ?? [];
  const usesStock = usedExpenses.some((e) => e.source === "consumption");
  const expenseSources = [
    "Charges saisies — module ALTAIR Finance",
    ...(usedExpenses.some((e) => e.source === "purchase") || usesStock ? ["Factures et avoirs d'achat — module ALTAIR Achats"] : []),
    ...(usesStock ? [`Inventaires validés — module ALTAIR Stocks${input.valuationLabel ? ` (valorisation : ${input.valuationLabel})` : ""}`] : []),
  ];
  const evidenceSales = batchIds.map((b) => `import:${b}`);
  const evidenceOf = (e: ExpenseInput) => {
    if (e.source !== "consumption") return [`${e.source === "purchase" ? "achat" : "charge"}:${e.id}`];
    const [, a, b] = e.id.split(":");
    return [`inventaire:${a}`, `inventaire:${b}`];
  };
  const evidenceExp = [...new Set(usedExpenses.flatMap(evidenceOf))];
  const ratioStatus: DataStatus = !s.length ? "missing" : "estimated";

  const isCogs = (code: ExpenseCategory | "prime") => code === "food" || code === "beverage";
  const mkRatio = (key: string, label: string, code: ExpenseCategory | "prime", value: Money): Figure => ({
    ...base,
    key,
    label,
    value: s.length && (code === "prime" || byCat.has(code)) ? pct(value, revenueHt) : null,
    unit: "percent",
    status: s.length && (code === "prime" || byCat.has(code)) ? ratioStatus : "missing",
    reliability: code !== "prime" && !byCat.has(code) ? "none" : cogsDetail.length && (isCogs(code) || code === "prime") ? capRel(reliability) : reliability,
    formula: cogsDetail.length && isCogs(code)
      ? `${label} = ${catMethod(code as ExpenseCategory)} « ${code} », proratisée, ÷ CA HT × 100`
      : `${label} = charges HT proratisées « ${code} » ÷ CA HT × 100`,
    sources: [...salesSources, ...expenseSources],
    validation: "not_validated",
    evidence: [...evidenceSales, ...evidenceExp],
    warnings: code !== "prime" && !byCat.has(code) ? ["Aucune charge saisie pour cette catégorie sur la période."]
      : cogsDetail.length && isCogs(code) ? cogsWarnings.filter((w) => !COGS_OTHER[code as string]?.test(w)) : [],
  });

  const primeCost = cat("food").add(cat("beverage")).add(cat("payroll"));

  // Méthode du coût des marchandises (FIN-RESULT-001)
  const methods = [...new Set(cogsDetail.map((d) => d.method))];
  const method: CogsMethod | "mixed" = methods.length === 0 ? "purchases" : methods.length === 1 ? methods[0]! : "mixed";
  const methodLabel = cogsDetail.length === 1 ? cogsDetail[0]!.reason : COGS_METHOD_LABEL[method];
  const stockFor = (c: ExpenseCategory) => cogsDetail.filter((d) => d.method !== "purchases" && !d.fallbackCategories.some((f) => f.category === c));
  const catMethod = (c: ExpenseCategory) => {
    const n = stockFor(c).length;
    return n === 0 ? "achats à la date de facture" : n === cogsDetail.length ? "consommation (stock initial + achats − stock final)" : "consommation ou achats selon l'établissement";
  };
  const cogsWarnings = [
    ...cogsDetail.filter((d) => d.method === "purchases").map((d) => d.reason),
    ...cogsDetail.flatMap((d) => d.fallbackCategories.map((f) => `${f.reason}.`)),
    ...cogsDetail.flatMap((d) => d.warnings),
  ];
  const cogsReliability: Reliability = cogsDetail.length ? cogsDetail.map((d) => d.reliability).reduce((a, b) => (RANK[b] < RANK[a] ? b : a)) : reliability;
  const capRel = (r: Reliability) => (RANK[cogsReliability] < RANK[r] ? cogsReliability : r);

  // Double comptage (FIN-RESULT-002)
  const flags = input.doubleCount ?? [];
  const excluded = flags.filter((f) => f.excluded);
  const excludedAmount = Money.sum(excluded.map((f) => Money.of(f.amountHt)));
  const excludedWarning = excluded.length
    ? [`${excluded.length} charge(s) exclue(s) pour double comptage probable avec les factures d'achat : ${excludedAmount.toFixed().replace(".", ",")} € HT (conservées, voir le détail).`]
    : [];
  warnings.splice(warnings.length - 1, 0, ...cogsWarnings, ...excludedWarning);

  // Marge brute (FIN-MARGIN-001)
  const hasFood = byCat.has("food"), hasBev = byCat.has("beverage");
  const cogs = cat("food").add(cat("beverage"));
  const anyCogs = hasFood || hasBev;
  const cogsStatuses = usedExpenses.filter((e) => e.category === "food" || e.category === "beverage").map((e) => e.status);
  const oneMissing = anyCogs && !(hasFood && hasBev) ? [hasFood ? "Boissons manquantes : marge surestimée." : "Achats alimentaires manquants : marge surestimée."] : [];
  const marginOk = s.length > 0 && anyCogs;
  const marginRel: Reliability = !marginOk ? "none" : oneMissing.length ? "low" : capRel(salesDaysCovered < periodDays ? "medium" : "high");
  const grossMargin = revenueHt.sub(cogs);
  const cogsFormula = method === "purchases" ? "achats nets à la date de facture (factures − avoirs)" : method === "mixed" ? "consommation ou achats selon l'établissement" : "consommation = stock initial + achats nets − stock final";
  // Le résultat contient le coût des marchandises : sa fiabilité ne peut pas dépasser celle de ce coût (consommation négative,
  // repli sur les achats…), et sa formule indique la méthode utilisée (FIN-RESULT-001).
  const resultRel: Reliability = cogsDetail.length && anyCogs ? capRel(reliability) : reliability;
  const cogsNote = cogsDetail.length && anyCogs ? ` (dont achats alimentaires et boissons : ${cogsFormula})` : "";
  const cogsEvidence = [...new Set(usedExpenses.filter((e) => e.category === "food" || e.category === "beverage").flatMap(evidenceOf))];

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
      formula: `Σ (charge HT × jours de chevauchement ÷ jours de la période de la charge)${cogsNote}`, sources: expenseSources, validation: "not_validated", evidence: evidenceExp,
      warnings: [...(missingCategories.length ? [`Catégories manquantes : ${missingCategories.join(", ")}`] : []), ...cogsWarnings, ...excludedWarning],
    },
    operatingResult: {
      ...base, key: "operating_result", label: "Résultat opérationnel estimé", value: s.length ? result.toFixed() : null, unit: "EUR",
      status: s.length ? "estimated" : "missing", reliability: resultRel, formula: `CA HT − charges d'exploitation HT proratisées${cogsNote}`,
      sources: [...salesSources, ...expenseSources], validation: "not_validated", evidence: [...evidenceSales, ...evidenceExp], warnings,
    },
    operatingMargin: {
      ...base, key: "operating_margin", label: "Marge opérationnelle estimée", value: s.length ? pct(result, revenueHt) : null, unit: "percent",
      status: s.length ? "estimated" : "missing", reliability: resultRel, formula: "Résultat opérationnel estimé ÷ CA HT × 100",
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
    costOfGoods: {
      ...base, key: "cost_of_goods", label: "Coût des marchandises", value: anyCogs ? cogs.toFixed() : null, unit: "EUR",
      status: anyCogs ? (cogsStatuses.length ? weakestStatus(["estimated", ...cogsStatuses]) : "estimated") : "missing",
      reliability: !anyCogs ? "none" : oneMissing.length ? "low" : capRel("high"),
      formula: `Achats alimentaires + boissons : ${cogsFormula}, proratisé aux jours de la période`,
      sources: expenseSources, validation: "not_validated", evidence: cogsEvidence,
      warnings: anyCogs ? [...oneMissing, ...cogsWarnings, ...excludedWarning] : ["Aucun achat alimentaire ni boisson sur la période (ni facture, ni inventaire, ni charge)."],
    },
    grossMargin: {
      ...base, key: "gross_margin", label: "Marge brute estimée", value: marginOk ? grossMargin.toFixed() : null, unit: "EUR",
      status: marginOk ? "estimated" : "missing", reliability: marginRel,
      formula: `CA HT − coût des marchandises (${cogsFormula})`,
      sources: [...salesSources, ...expenseSources], validation: "not_validated", evidence: [...evidenceSales, ...cogsEvidence],
      warnings: !s.length ? ["Aucune vente importée sur la période."] : !anyCogs ? ["Coût des marchandises : Donnée manquante."] : [...oneMissing, ...cogsWarnings, "Estimation de gestion : ne remplace pas la marge comptable établie dans Pennylane."],
    },
    grossMarginRate: {
      ...base, key: "gross_margin_rate", label: "Taux de marge brute estimé", value: marginOk ? pct(grossMargin, revenueHt) : null, unit: "percent",
      status: marginOk && !revenueHt.isZero() ? "estimated" : "missing", reliability: marginOk && !revenueHt.isZero() ? marginRel : "none",
      formula: "Marge brute estimée ÷ CA HT × 100, arrondie à 0,01",
      sources: [...salesSources, ...expenseSources], validation: "not_validated", evidence: [], warnings: oneMissing,
    },
    cogsMethod: { method, label: methodLabel, detail: cogsDetail.map((d) => ({ ...d })) },
    excludedExpenses: excluded.map((f) => ({ id: f.expenseId, category: f.category, amountHt: Money.of(f.amountHt).toFixed(), confidence: f.confidence, reason: f.reason, invoiceIds: f.invoiceIds })),
  };
}

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
/** Avertissements propres à l'autre catégorie, retirés du ratio d'une catégorie. */
const COGS_OTHER: Record<string, RegExp> = { food: /^Boissons|\(Boissons,/, beverage: /^Achats alimentaires|\(Achats alimentaires,/ };
