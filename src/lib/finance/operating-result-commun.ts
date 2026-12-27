import { D } from "./decimal";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability } from "./data-status";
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
export const categoryName = (code: string) =>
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
  /** Part du TTC des tickets qui portent des couverts (C19-307). Absente : le TTC de la vente si elle a des couverts. */
  seatedTtc?: string;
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
export function pct(num: Money, den: Money): string | null {
  if (den.isZero() || den.isNegative()) return null;
  return num.amount.div(den.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

export const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
/** Avertissements propres à l'autre catégorie, retirés du ratio d'une catégorie. */
export const COGS_OTHER: Record<string, RegExp> = {
  food: /^Boissons|\(Boissons,/,
  beverage: /^Achats alimentaires|\(Achats alimentaires,/,
};

export const TRANSFER_SOURCE_LABEL =
  "Transferts de stock entre établissements — module ALTAIR Stocks (valorisés au coût de sortie, somme nulle sur l'organisation)";
export const PENNYLANE_SOURCE_LABEL =
  "Factures fournisseurs Pennylane, rangées par leur catégorie Pennylane (Finance › Catégories Pennylane)";
export const PAYROLL_SOURCE_LABEL =
  "Planning publié, pointages et contrats — module ALTAIR Équipe (masse salariale chargée estimée, coefficient à valider par l'expert-comptable)";
export const COEFFICIENT_MISSING_RESULT =
  "Masse salariale chargée : Donnée manquante — coefficient de charges patronales non renseigné ; rien n'est injecté dans le résultat (catégorie « salaires et cotisations » toujours manquante sans charge saisie).";
export const PAYROLL_ESTIMATE_DISCLAIMER_RESULT =
  "Estimation de gestion : ne remplace ni les bulletins de paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.";

export function notComputed(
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
