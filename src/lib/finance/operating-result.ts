import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money, formatEUR } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { daysInPeriod, eachDay, prorataFactor } from "./period";
import type { CogsByEstablishment, CogsMethod } from "./cost-of-goods";
import type { DoubleCountFlag, PayrollOverlap } from "./double-count";
import type { PayrollDetailRow, PayrollEstimate, PayrollEstablishmentEstimate } from "./payroll-cost";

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
  {
    code: "platform_commissions",
    label: "Commissions des plateformes (livraison, réservation)",
    group: "overhead",
    primeCost: false,
  },
  { code: "franchise_royalties", label: "Redevances de franchise et de marque", group: "overhead", primeCost: false },
  { code: "marketing", label: "Marketing et communication", group: "overhead", primeCost: false },
  { code: "taxes", label: "Impôts et taxes d'exploitation", group: "overhead", primeCost: false },
  { code: "other", label: "Autres charges d'exploitation", group: "overhead", primeCost: false },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["code"];
/** Nom français d'une catégorie dans une formule affichée, jamais son code (C03-171). */
const categoryName = (code: string) =>
  code === "prime"
    ? "achats alimentaires, achats boissons, salaires et cotisations"
    : (EXPENSE_CATEGORIES.find((c) => c.code === code)?.label.toLowerCase() ?? code);
export const EXPENSE_CATEGORY_CODES = EXPENSE_CATEGORIES.map((c) => c.code) as unknown as readonly [
  ExpenseCategory,
  ...ExpenseCategory[],
];

/** Catégories dont l'absence rend le résultat peu fiable. */
export const ESSENTIAL_CATEGORIES: readonly ExpenseCategory[] = ["food", "beverage", "payroll", "rent", "energy"];

/** Lot des ventes reconstituées depuis le chiffre d'affaires du comptable (aucune pièce d'import). */
export const BOOKS_BATCH = "compta";

export interface SaleInput {
  id: string;
  businessDate: string;
  amountHt: string;
  amountTtc: string;
  covers: number | null;
  status: DataStatus;
  batchId: string;
  /** Nombre de lignes de vente représentées (ventes agrégées en base, TEC-001) ; 1 par défaut. */
  lines?: number;
  /** Chiffre d'affaires du comptable (comptes 70 Pennylane, mois entiers), faute de fichier de caisse : HT seulement. */
  fromBooks?: boolean;
}

export interface ExpenseInput {
  id: string;
  /**
   * Origine : charge saisie (défaut), facture d'achat (montant HT signé, avoir négatif) ou consommation calculée
   * entre deux inventaires validés (FIN-RESULT-001, charge synthétique « conso:<initial>:<final>:<catégorie> »),
   * ou masse salariale chargée estimée (FIN-PAYROLL-002, charge synthétique « masse:<établissement>:<du>:<au> »),
   * ou transfert de stock entre établissements (FIN-STOCK-008, montant signé, id « transfert:<id> », statut estimé),
   * ou facture fournisseur Pennylane rangée par sa catégorie (FIN-PENNY-002, id « pennylane:<pièce>:<catégorie> »),
   * ou dotation aux amortissements estimée d'un bien du registre (FIN-008, id « dotation:<bien> », coût réparti sur sa durée d'usage).
   */
  source?:
    | "expense"
    | "purchase"
    | "consumption"
    | "payroll_estimate"
    | "stock_transfer"
    | "pennylane"
    | "fee_estimate"
    | "depreciation_estimate"
    // Salaires et charges du comptable (comptes 64 de la balance Pennylane) d'un mois fini, 20/12/2026.
    | "books_payroll";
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
  /**
   * Masse salariale estimée (FIN-PAYROLL-001 à 003) : ses charges synthétiques et les charges « payroll » retenues
   * figurent déjà dans `expenses` (les exclues en sont retirées). Sert à la méthode, aux plafonds de fiabilité et aux recoupements.
   */
  payroll?: PayrollEstimate;
  /** Avertissements de la lecture Pennylane (FIN-PENNY-002) : factures non catégorisées, charges remplacées… */
  extraWarnings?: readonly string[];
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
  /**
   * Audit v0.700 AX-03 (v0.701) : montant HT de la catégorie « salaires et cotisations » (charges saisies ou lues dans
   * Pennylane, masse salariale estimée injectée comprise). C'est le montant derrière « Coût du personnel » : affiché à
   * côté pour qu'un pourcentage ne voisine jamais une masse salariale « Donnée manquante » sans dire d'où il vient.
   */
  payrollChargesHt: Figure;
  primeCostRatio: Figure;
  chargesByCategory: { category: ExpenseCategory; label: string; amountHt: string; entries: number }[];
  dailyRevenueHt: { date: string; amountHt: string }[];
  salesDaysCovered: number;
  /** Part du CA venue du comptable (mois entiers, sans détail par jour) : « all », « some » ou null (audit FI-06). */
  revenueFromBooks: "all" | "some" | null;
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
  /** Masse salariale brute estimée (FIN-PAYROLL-001), « Donnée manquante » sans heures valorisables. */
  payrollGross: Figure;
  /** Masse salariale chargée estimée (FIN-PAYROLL-002), « Donnée manquante » sans coefficient de charges patronales. */
  payrollLoaded: Figure;
  payrollMethod: { label: string; detail: PayrollEstablishmentEstimate[] };
  /** Charges « salaires et cotisations » qui recoupent l'estimation (FIN-PAYROLL-003). */
  payrollOverlaps: PayrollOverlap[];
  /** Détail par salarié : seulement si l'appelant l'autorise (droit « team.view »). */
  payrollDetail?: PayrollDetailRow[];
}

/** Commissions des plateformes et redevances calculées depuis les ventes (v0.163, FIN-FEES-001). */
export const FEE_ESTIMATE_SOURCE_LABEL =
  "Commissions et redevances calculées sur les ventes (taux réglés dans Finance › Commissions et redevances)";

export const COGS_METHOD_LABEL: Record<CogsMethod | "mixed", string> = {
  stock_variation: "Consommation entre deux inventaires (stock initial + achats − stock final)",
  stock_variation_prorata:
    "Consommation entre inventaires (stock initial + achats − stock final), proratisée aux jours de la période",
  purchases: "Achats à la date de facture (moins de deux inventaires validés autour de la période)",
  mixed: "Méthode différente selon l'établissement (voir le détail)",
};

/** Part des ventes. Sans vente, ou avec plus de remboursements que de ventes, elle n'a pas de sens : une perte devenait « 382 % ». */
function pct(num: Money, den: Money): string | null {
  if (den.isZero() || den.isNegative()) return null;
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
  // Comptes en lignes de vente (une entrée peut regrouper plusieurs lignes agrégées en base).
  const lineCount = (rows: SaleInput[]) => rows.reduce((a, x) => a + (x.lines ?? 1), 0);
  const allLines = lineCount(s),
    knownLines = lineCount(coversKnown),
    tillLines = lineCount(s.filter((x) => !x.fromBooks));
  const covers = coversKnown.reduce((a, x) => a + (x.covers ?? 0), 0);
  const salesStatus = s.length ? weakestStatus(s.map((x) => x.status)) : "missing";
  // Vraies données 18/12/2026 : sans caisse, le CA du comptable (mois entiers) ; ni TTC, ni détail par jour.
  const fromBooks = s.length > 0 && s.every((x) => x.fromBooks);
  // Mois ou établissements sans caisse (CA du comptable), d'autres avec (audit Finance du 18/12).
  const anyBooks = s.some((x) => x.fromBooks);
  const batchIds = [...new Set(s.map((x) => x.batchId))];

  const daily = new Map<string, Money>();
  for (const x of s)
    if (!x.fromBooks) daily.set(x.businessDate, (daily.get(x.businessDate) ?? Money.zero()).add(Money.of(x.amountHt)));
  const dailyRevenueHt = eachDay(period).map((date) => ({
    date,
    amountHt: (daily.get(date) ?? Money.zero()).toFixed(),
  }));
  // Un mois connu par le seul comptable couvre ses jours ; un mois absent partout reste signalé comme manquant (C19-082).
  const tillMonths = new Set([...daily.keys()].map((d) => d.slice(0, 7)));
  const bookMonths = new Set(
    s.flatMap((x) => (x.fromBooks && !tillMonths.has(x.businessDate.slice(0, 7)) ? [x.businessDate.slice(0, 7)] : [])),
  );
  const salesDaysCovered = eachDay(period).filter((d) => daily.has(d) || bookMonths.has(d.slice(0, 7))).length;

  // Charges proratisées
  const byCat = new Map<ExpenseCategory, { amount: Money; ids: Set<string> }>();
  const usedExpenses: ExpenseInput[] = [];
  // FIN-016 : part des charges saisies « prévisionnelles » dans le résultat, chiffrée et affichée à part.
  let forecastPart = Money.zero();
  for (const e of expenses) {
    const f = prorataFactor({ from: e.periodStart, to: e.periodEnd }, period);
    if (f.isZero()) continue;
    usedExpenses.push(e);
    if (e.status === "forecast") forecastPart = forecastPart.add(Money.of(e.amountHt).mul(f));
    // Une charge récurrente arrive en plusieurs échéances (même id) : « entries » compte les charges, pas les échéances.
    const cur = byCat.get(e.category) ?? { amount: Money.zero(), ids: new Set<string>() };
    cur.ids.add(e.id);
    byCat.set(e.category, { amount: cur.amount.add(Money.of(e.amountHt).mul(f)), ids: cur.ids });
  }
  const chargesHt = Money.sum([...byCat.values()].map((v) => v.amount));
  const cat = (c: ExpenseCategory) => byCat.get(c)?.amount ?? Money.zero();
  const missingCategories = ESSENTIAL_CATEGORIES.filter((c) => !byCat.has(c));
  // Masse salariale estimée (FIN-PAYROLL-001 à 004)
  const pay = input.payroll;
  const payrollUsed = usedExpenses.some((e) => e.source === "payroll_estimate");
  const payrollRel: Reliability = payrollUsed && pay ? pay.reliability : "high";
  const capPay = (r: Reliability) => (RANK[payrollRel] < RANK[r] ? payrollRel : r);
  const tempStaff = usedExpenses.some((e) => e.source === "purchase" && e.category === "payroll");
  const payrollWarnings = [
    ...(pay && !payrollUsed && pay.hasGross ? [COEFFICIENT_MISSING_RESULT] : []),
    ...(pay?.overlaps.filter((o) => o.replaced).length
      ? [
          `${pluriel(pay.overlaps.filter((o) => o.replaced).length, "charge « salaires et cotisations » saisie remplace", "charges « salaires et cotisations » saisies remplacent")} la masse salariale estimée sur les jours couverts (voir le détail).`,
        ]
      : []),
    ...(pay?.overlaps.filter((o) => o.excluded).length
      ? [
          `${pluriel(pay.overlaps.filter((o) => o.excluded).length, "charge « salaires et cotisations » exclue", "charges « salaires et cotisations » exclues")} au profit de la masse salariale estimée (rien n'est effacé, voir le détail).`,
        ]
      : []),
    ...(tempStaff
      ? [
          "Factures d'achat « salaires et cotisations » (intérim) comptées en plus de l'estimation : personnes hors planning, jamais traitées comme un doublon.",
        ]
      : []),
  ];
  const expenseStatus = usedExpenses.length ? weakestStatus(usedExpenses.map((e) => e.status)) : "missing";

  const result = revenueHt.sub(chargesHt);

  const warnings: string[] = [];
  if (salesDaysCovered < periodDays)
    warnings.push(
      `Ventes présentes sur ${pluriel(salesDaysCovered, "jour")} sur ${periodDays} : la période est incomplète ou l'établissement était fermé.`,
    );
  if (missingCategories.length)
    warnings.push(
      `Catégories essentielles sans charge saisie : ${missingCategories.map(categoryName).join(", ")}. Le résultat est surestimé.`,
    );
  if (anyBooks)
    warnings.push(
      fromBooks
        ? "Aucune vente de caisse : chiffre d'affaires saisi par le comptable dans Pennylane (comptes 70), par mois entiers."
        : "Mois ou établissements sans vente de caisse : leur chiffre d'affaires vient du comptable dans Pennylane (comptes 70), par mois entiers.",
    );
  warnings.push("Estimation de gestion : ne remplace pas le résultat comptable établi dans Pennylane.");

  const reliability: Reliability = !s.length
    ? "none"
    : missingCategories.length >= 3
      ? "low"
      : missingCategories.length > 0 || salesDaysCovered < periodDays
        ? "medium"
        : "high";

  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt,
    isDemo,
  };
  const salesSources = fromBooks
    ? ["Pennylane › balance du comptable (comptes 70)"]
    : anyBooks
      ? ["Ventes importées (CSV) — module ALTAIR Ventes", "Pennylane › balance du comptable (comptes 70)"]
      : ["Ventes importées (CSV) — module ALTAIR Ventes"];
  const cogsDetail = input.cogs ?? [];
  const usesStock = usedExpenses.some((e) => e.source === "consumption");
  // Transferts entre établissements : charges de repli (« stock_transfer ») ou inclus dans les segments de consommation.
  const transferEvidence = [
    ...new Set([
      ...usedExpenses.filter((e) => e.source === "stock_transfer").map((e) => e.id),
      ...(usesStock ? cogsDetail.flatMap((d) => d.transferIds ?? []) : []),
    ]),
  ];
  const expenseSources = [
    "Charges saisies — module ALTAIR Finance",
    ...(usedExpenses.some((e) => e.source === "purchase") || usesStock
      ? ["Factures et avoirs d'achat — module ALTAIR Achats"]
      : []),
    ...(usesStock
      ? [
          `Inventaires validés — module ALTAIR Stocks${input.valuationLabel ? ` (valorisation : ${input.valuationLabel})` : ""}`,
        ]
      : []),
    ...(payrollUsed ? [PAYROLL_SOURCE_LABEL] : []),
    ...(transferEvidence.length ? [TRANSFER_SOURCE_LABEL] : []),
    ...(usedExpenses.some((e) => e.source === "pennylane") ? [PENNYLANE_SOURCE_LABEL] : []),
    ...(usedExpenses.some((e) => e.source === "fee_estimate") ? [FEE_ESTIMATE_SOURCE_LABEL] : []),
    ...(usedExpenses.some((e) => e.source === "books_payroll")
      ? ["Salaires et charges des mois finis — balance du comptable dans Pennylane (comptes 64)"]
      : []),
    ...(usedExpenses.some((e) => e.source === "depreciation_estimate")
      ? ["Registre des immobilisations — dotations estimées en ligne droite (FIN-008)"]
      : []),
  ];
  const evidenceSales = batchIds.filter((b) => b !== BOOKS_BATCH).map((b) => `import:${b}`);
  const evidenceOf = (e: ExpenseInput) => {
    if (e.source === "payroll_estimate") return [`masse-salariale:${e.id.slice("masse:".length)}`];
    if (
      e.source === "stock_transfer" ||
      e.source === "pennylane" ||
      e.source === "fee_estimate" ||
      e.source === "depreciation_estimate" ||
      e.source === "books_payroll"
    )
      return [e.id];
    if (e.source !== "consumption") return [`${e.source === "purchase" ? "achat" : "charge"}:${e.id}`];
    const [, a, b] = e.id.split(":");
    return [`inventaire:${a}`, `inventaire:${b}`];
  };
  const evidenceExp = [...new Set([...usedExpenses.flatMap(evidenceOf), ...transferEvidence])];
  const noShare = revenueHt.isZero() || revenueHt.isNegative();
  const mkRatio = (...a: Parameters<typeof ratioOf>): Figure => {
    const f = ratioOf(...a);
    if (!s.length || !noShare || f.status === "missing") return f;
    const why = "Ventes nulles ou remboursements supérieurs aux ventes : la part des ventes ne se calcule pas.";
    return { ...f, status: "missing", reliability: "none", warnings: [why, ...f.warnings] };
  };
  const ratioStatus: DataStatus = !s.length ? "missing" : "estimated";

  const isCogs = (code: ExpenseCategory | "prime") => code === "food" || code === "beverage";
  // Prime cost (FIN-007) : jamais calculé sans masse salariale ni sans aucun coût des marchandises ; partiel = fiabilité faible.
  const primeMissing = [
    ...(!byCat.has("food") ? ["coût nourriture"] : []),
    ...(!byCat.has("beverage") ? ["coût boissons"] : []),
    ...(!byCat.has("payroll") ? ["masse salariale"] : []),
  ];
  const primeImpossible = !byCat.has("payroll") || (!byCat.has("food") && !byCat.has("beverage"));
  const ratioOf = (key: string, label: string, code: ExpenseCategory | "prime", value: Money): Figure =>
    code === "prime" && primeImpossible
      ? {
          ...base,
          key,
          label,
          value: null,
          unit: "percent",
          status: "missing",
          reliability: "none",
          formula: `${label} = (nourriture + boissons + personnel) ÷ CA HT × 100`,
          sources: [...salesSources, ...expenseSources],
          validation: "not_validated",
          evidence: [],
          warnings: [`Donnée manquante sur la période (${primeMissing.join(", ")}).`],
        }
      : {
          ...base,
          key,
          label,
          value: s.length && (code === "prime" || byCat.has(code)) ? pct(value, revenueHt) : null,
          unit: "percent",
          status: s.length && (code === "prime" || byCat.has(code)) ? ratioStatus : "missing",
          reliability:
            code === "prime" && primeMissing.length
              ? "low"
              : code !== "prime" && !byCat.has(code)
                ? "none"
                : (code === "payroll" || code === "prime") && payrollUsed
                  ? capPay(cogsDetail.length && code === "prime" ? capRel(reliability) : reliability)
                  : cogsDetail.length && (isCogs(code) || code === "prime")
                    ? capRel(reliability)
                    : reliability,
          formula:
            cogsDetail.length && isCogs(code)
              ? `${label} = ${catMethod(code as ExpenseCategory)} « ${categoryName(code)} », proratisée, ÷ CA HT × 100`
              : code === "payroll" && pay
                ? `${label} = (charges « salaires et cotisations » retenues + masse salariale chargée estimée) ÷ CA HT × 100 ; ${payrollMethodLabel}`
                : `${label} = charges HT proratisées « ${categoryName(code)} » ÷ CA HT × 100`,
          sources: [...salesSources, ...expenseSources],
          validation: "not_validated",
          evidence: [...evidenceSales, ...evidenceExp],
          warnings:
            code === "payroll" && pay && !byCat.has(code)
              ? [
                  "Aucune charge saisie pour cette catégorie sur la période.",
                  ...(pay.hasGross ? [COEFFICIENT_MISSING_RESULT] : []),
                ]
              : code !== "prime" && !byCat.has(code)
                ? ["Aucune charge saisie pour cette catégorie sur la période."]
                : cogsDetail.length && isCogs(code)
                  ? cogsWarnings.filter((w) => !COGS_OTHER[code as string]?.test(w))
                  : code === "payroll" && payrollUsed && pay
                    ? [...pay.warnings, ...payrollWarnings, PAYROLL_ESTIMATE_DISCLAIMER_RESULT]
                    : code === "prime" && primeMissing.length
                      ? [`Coûts principaux partiel : composante absente sur la période (${primeMissing.join(", ")}).`]
                      : [],
        };
  const payrollMethodLabel = !pay
    ? ""
    : payrollUsed
      ? "masse salariale = heures validées, sinon pointées, sinon planning publié × taux horaire brut du contrat × (1 + coefficient de charges patronales à valider par l'expert-comptable)"
      : "aucune masse salariale estimée injectée";

  const primeCost = cat("food").add(cat("beverage")).add(cat("payroll"));

  // Méthode du coût des marchandises (FIN-RESULT-001)
  const methods = [...new Set(cogsDetail.map((d) => d.method))];
  const method: CogsMethod | "mixed" =
    methods.length === 0 ? "purchases" : methods.length === 1 ? methods[0]! : "mixed";
  const methodLabel = cogsDetail.length === 1 ? cogsDetail[0]!.reason : COGS_METHOD_LABEL[method];
  const stockFor = (c: ExpenseCategory) =>
    cogsDetail.filter((d) => d.method !== "purchases" && !d.fallbackCategories.some((f) => f.category === c));
  const catMethod = (c: ExpenseCategory) => {
    const n = stockFor(c).length;
    return n === 0
      ? "achats à la date de facture"
      : n === cogsDetail.length
        ? "consommation (stock initial + achats − stock final)"
        : "consommation ou achats selon l'établissement";
  };
  // Deux restaurants dans le même cas donnent la même phrase : elle n'est écrite qu'une fois.
  const cogsWarnings = [
    ...new Set([
      ...cogsDetail.filter((d) => d.method === "purchases").map((d) => d.reason),
      ...cogsDetail.flatMap((d) => d.fallbackCategories.map((f) => `${f.reason}.`)),
      ...cogsDetail.flatMap((d) => d.warnings),
    ]),
  ];
  const cogsReliability: Reliability = cogsDetail.length
    ? cogsDetail.map((d) => d.reliability).reduce((a, b) => (RANK[b] < RANK[a] ? b : a))
    : reliability;
  const capRel = (r: Reliability) => (RANK[cogsReliability] < RANK[r] ? cogsReliability : r);

  // Double comptage (FIN-RESULT-002)
  const flags = input.doubleCount ?? [];
  const excluded = flags.filter((f) => f.excluded);
  const excludedAmount = Money.sum(excluded.map((f) => Money.of(f.amountHt)));
  const excludedWarning = excluded.length
    ? [
        `${pluriel(excluded.length, "charge exclue")} pour double comptage probable avec les factures d'achat : ${formatEUR(excludedAmount)} HT (conservées, voir le détail).`,
      ]
    : [];
  const extra = [...(input.extraWarnings ?? [])];
  const forecastWarning = forecastPart.isZero()
    ? []
    : [
        `Dont ${forecastPart.round().toFixed().replace(".", ",")} € HT de charges prévisionnelles (montants prévus, pas encore constatés) : ce résultat mêle du réalisé et du prévu.`,
      ];
  extra.unshift(...forecastWarning);
  warnings.splice(warnings.length - 1, 0, ...cogsWarnings, ...excludedWarning, ...payrollWarnings, ...extra);

  // Marge brute (FIN-MARGIN-001)
  const hasFood = byCat.has("food"),
    hasBev = byCat.has("beverage");
  const cogs = cat("food").add(cat("beverage"));
  const anyCogs = hasFood || hasBev;
  const cogsStatuses = usedExpenses
    .filter((e) => e.category === "food" || e.category === "beverage")
    .map((e) => e.status);
  const oneMissing =
    anyCogs && !(hasFood && hasBev)
      ? [hasFood ? "Boissons manquantes : marge surestimée." : "Achats alimentaires manquants : marge surestimée."]
      : [];
  const marginOk = s.length > 0 && anyCogs;
  const marginRel: Reliability = !marginOk
    ? "none"
    : oneMissing.length
      ? "low"
      : capRel(salesDaysCovered < periodDays ? "medium" : "high");
  const grossMargin = revenueHt.sub(cogs);
  const cogsFormula =
    method === "purchases"
      ? "achats nets à la date de facture (factures − avoirs)"
      : method === "mixed"
        ? "consommation ou achats selon l'établissement"
        : "consommation = stock initial + achats nets − stock final";
  // Le résultat contient le coût des marchandises : sa fiabilité ne peut pas dépasser celle de ce coût (consommation négative,
  // repli sur les achats…), et sa formule indique la méthode utilisée (FIN-RESULT-001).
  const resultRel: Reliability = capPay(cogsDetail.length && anyCogs ? capRel(reliability) : reliability);
  const cogsNote = cogsDetail.length && anyCogs ? ` (dont achats alimentaires et boissons : ${cogsFormula})` : "";
  const cogsEvidence = [
    ...new Set([
      ...usedExpenses.filter((e) => e.category === "food" || e.category === "beverage").flatMap(evidenceOf),
      ...transferEvidence,
    ]),
  ];

  return {
    revenueHt: {
      ...base,
      key: "revenue_ht",
      label: "Chiffre d'affaires HT",
      value: s.length ? revenueHt.toFixed() : null,
      unit: "EUR",
      status: salesStatus,
      reliability: s.length ? "high" : "none",
      formula: fromBooks
        ? "Chiffre d'affaires HT saisi par le comptable (comptes 70 de la balance Pennylane), par mois entiers"
        : "Σ montant HT des ventes de la période",
      sources: salesSources,
      validation: "not_validated",
      evidence: evidenceSales,
      warnings: s.length
        ? fromBooks
          ? ["Aucune vente de caisse : chiffre d'affaires du comptable, sans détail par jour."]
          : []
        : ["Aucune vente importée sur la période."],
    },
    revenueTtc: {
      ...base,
      key: "revenue_ttc",
      label: "Chiffre d'affaires TTC",
      value: s.length && !anyBooks ? revenueTtc.toFixed() : null,
      unit: "EUR",
      status: anyBooks ? "missing" : salesStatus,
      reliability: s.length && !anyBooks ? "high" : "none",
      formula: "Σ montant TTC des ventes de la période",
      sources: salesSources,
      validation: "not_validated",
      evidence: evidenceSales,
      warnings: [],
    },
    covers: {
      ...base,
      key: "covers",
      label: "Couverts",
      value: coversKnown.length ? String(covers) : null,
      unit: "count",
      status: coversKnown.length ? salesStatus : "missing",
      reliability: knownLines === allLines && allLines ? "high" : knownLines ? "medium" : "none",
      formula: "Σ couverts renseignés",
      sources: salesSources,
      validation: "not_validated",
      evidence: evidenceSales,
      warnings:
        tillLines > knownLines ? [`${pluriel(tillLines - knownLines, "ligne")} de vente sans nombre de couverts.`] : [],
    },
    averageTicketTtc: {
      ...base,
      key: "average_ticket_ttc",
      label: "Panier moyen TTC par couvert",
      value: covers > 0 && knownLines === allLines ? revenueTtc.div(covers).round().toFixed() : null,
      unit: "EUR_per_cover",
      status: covers > 0 && knownLines === allLines ? salesStatus : "missing",
      reliability: covers > 0 && knownLines === allLines ? "high" : "none",
      formula: "CA TTC ÷ couverts (calculé seulement si toutes les lignes ont des couverts)",
      sources: salesSources,
      validation: "not_validated",
      evidence: evidenceSales,
      warnings: [],
    },
    chargesHt: {
      ...base,
      key: "charges_ht",
      label: "Charges d'exploitation HT",
      value: usedExpenses.length ? chargesHt.toFixed() : null,
      unit: "EUR",
      status: expenseStatus,
      reliability: capPay(missingCategories.length ? "low" : "medium"),
      formula: `Σ (charge HT × jours de chevauchement ÷ jours de la période de la charge)${cogsNote}`,
      sources: expenseSources,
      validation: "not_validated",
      evidence: evidenceExp,
      warnings: [
        ...(missingCategories.length
          ? [`Catégories manquantes : ${missingCategories.map(categoryName).join(", ")}`]
          : []),
        ...cogsWarnings,
        ...excludedWarning,
        ...payrollWarnings,
        ...extra,
      ],
    },
    operatingResult: {
      ...base,
      key: "operating_result",
      label: "Résultat opérationnel estimé",
      value: s.length ? result.toFixed() : null,
      unit: "EUR",
      status: s.length ? (forecastPart.isZero() ? "estimated" : "forecast") : "missing",
      reliability: resultRel,
      formula: `CA HT − charges d'exploitation HT proratisées${cogsNote}`,
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [...evidenceSales, ...evidenceExp],
      warnings,
    },
    operatingMargin: {
      ...base,
      key: "operating_margin",
      label: "Marge opérationnelle estimée",
      value: s.length ? pct(result, revenueHt) : null,
      unit: "percent",
      status: s.length ? (forecastPart.isZero() ? "estimated" : "forecast") : "missing",
      reliability: resultRel,
      formula: "Résultat opérationnel estimé ÷ CA HT × 100",
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [],
      warnings,
    },
    foodCostRatio: mkRatio("food_cost", "Coût nourriture", "food", cat("food")),
    beverageCostRatio: mkRatio("beverage_cost", "Coût boissons", "beverage", cat("beverage")),
    laborCostRatio: mkRatio("labor_cost", "Coût du personnel", "payroll", cat("payroll")),
    payrollChargesHt: {
      ...base,
      key: "payroll_charges_ht",
      label: "Salaires et cotisations (charges)",
      value: byCat.has("payroll") ? cat("payroll").toFixed() : null,
      unit: "EUR",
      status: byCat.has("payroll") ? expenseStatus : "missing",
      reliability: byCat.has("payroll") ? capPay("medium") : "none",
      formula: payrollUsed
        ? "Σ charges « salaires et cotisations » HT proratisées, masse salariale chargée estimée injectée comprise"
        : "Σ charges « salaires et cotisations » HT proratisées (saisies dans ALTAIR ou lues dans Pennylane)",
      sources: expenseSources,
      validation: "not_validated",
      evidence: [],
      warnings: byCat.has("payroll")
        ? []
        : ["Donnée manquante : aucune charge « salaires et cotisations » sur la période."],
    },
    primeCostRatio: mkRatio("prime_cost", "Coûts principaux", "prime", primeCost),
    chargesByCategory: [...byCat.entries()].map(([category, v]) => ({
      category,
      label: EXPENSE_CATEGORIES.find((c) => c.code === category)?.label ?? category,
      amountHt: v.amount.toFixed(),
      entries: v.ids.size,
    })),
    dailyRevenueHt,
    salesDaysCovered,
    revenueFromBooks: fromBooks ? "all" : anyBooks ? "some" : null,
    periodDays,
    missingCategories,
    costOfGoods: {
      ...base,
      key: "cost_of_goods",
      label: "Coût des marchandises",
      value: anyCogs ? cogs.toFixed() : null,
      unit: "EUR",
      status: anyCogs ? (cogsStatuses.length ? weakestStatus(["estimated", ...cogsStatuses]) : "estimated") : "missing",
      reliability: !anyCogs ? "none" : oneMissing.length ? "low" : capRel("high"),
      formula: `Achats alimentaires + boissons : ${cogsFormula}, proratisé aux jours de la période`,
      sources: expenseSources,
      validation: "not_validated",
      evidence: cogsEvidence,
      warnings: anyCogs
        ? [...oneMissing, ...cogsWarnings, ...excludedWarning]
        : ["Aucun achat alimentaire ni boisson sur la période (ni facture, ni inventaire, ni charge)."],
    },
    grossMargin: {
      ...base,
      key: "gross_margin",
      label: "Marge brute estimée",
      value: marginOk ? grossMargin.toFixed() : null,
      unit: "EUR",
      status: marginOk ? "estimated" : "missing",
      reliability: marginRel,
      formula: `CA HT − coût des marchandises (${cogsFormula})`,
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [...evidenceSales, ...cogsEvidence],
      warnings: !s.length
        ? ["Aucune vente importée sur la période."]
        : !anyCogs
          ? ["Coût des marchandises : Donnée manquante."]
          : [
              ...oneMissing,
              ...cogsWarnings,
              "Estimation de gestion : ne remplace pas la marge comptable établie dans Pennylane.",
            ],
    },
    grossMarginRate: {
      ...base,
      key: "gross_margin_rate",
      label: "Taux de marge brute estimé",
      value: marginOk ? pct(grossMargin, revenueHt) : null,
      unit: "percent",
      status: marginOk && !noShare ? "estimated" : "missing",
      reliability: marginOk && !noShare ? marginRel : "none",
      formula: "Marge brute estimée ÷ CA HT × 100, arrondie à 0,01",
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [],
      warnings: oneMissing,
    },
    cogsMethod: { method, label: methodLabel, detail: cogsDetail.map((d) => ({ ...d })) },
    excludedExpenses: excluded.map((f) => ({
      id: f.expenseId,
      category: f.category,
      amountHt: Money.of(f.amountHt).toFixed(),
      confidence: f.confidence,
      reason: f.reason,
      invoiceIds: f.invoiceIds,
    })),
    payrollGross: pay
      ? { ...pay.grossHt, lastSyncAt: input.lastSyncAt }
      : notComputed(base, "payroll_gross", "Masse salariale brute estimée"),
    payrollLoaded: pay
      ? { ...pay.loadedHt, lastSyncAt: input.lastSyncAt }
      : notComputed(base, "payroll_loaded", "Masse salariale chargée estimée"),
    payrollMethod: {
      label: pay
        ? payrollUsed
          ? `Masse salariale chargée estimée injectée : ${payrollMethodLabel}`
          : pay.hasGross
            ? COEFFICIENT_MISSING_RESULT
            : "Aucune heure de travail avec un salaire horaire."
        : "Masse salariale non calculée.",
      detail: pay?.byEstablishment ?? [],
    },
    payrollOverlaps: pay?.overlaps ?? [],
    ...(pay?.detail ? { payrollDetail: pay.detail } : {}),
  };
}

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
/** Avertissements propres à l'autre catégorie, retirés du ratio d'une catégorie. */
const COGS_OTHER: Record<string, RegExp> = {
  food: /^Boissons|\(Boissons,/,
  beverage: /^Achats alimentaires|\(Achats alimentaires,/,
};

const TRANSFER_SOURCE_LABEL =
  "Transferts de stock entre établissements — module ALTAIR Stocks (valorisés au coût de sortie, somme nulle sur l'organisation)";
const PENNYLANE_SOURCE_LABEL =
  "Factures fournisseurs Pennylane, rangées par leur catégorie Pennylane (Finance › Catégories Pennylane)";
const PAYROLL_SOURCE_LABEL =
  "Planning publié, pointages et contrats — module ALTAIR Équipe (masse salariale chargée estimée, coefficient à valider par l'expert-comptable)";
const COEFFICIENT_MISSING_RESULT =
  "Masse salariale chargée : Donnée manquante — coefficient de charges patronales non renseigné ; rien n'est injecté dans le résultat (catégorie « salaires et cotisations » toujours manquante sans charge saisie).";
const PAYROLL_ESTIMATE_DISCLAIMER_RESULT =
  "Estimation de gestion : ne remplace ni les bulletins de paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.";

function notComputed(
  base: { period: Period; lastSyncAt: string | null; computedAt: string; isDemo: boolean },
  key: string,
  label: string,
): Figure {
  return {
    ...base,
    key,
    label,
    value: null,
    unit: "EUR",
    status: "missing",
    reliability: "none",
    formula: "Non calculée",
    sources: [],
    validation: "not_validated",
    evidence: [],
    warnings: ["Masse salariale non calculée pour cette vue."],
  };
}
