import { Money } from "./money";
import {
  EXPENSE_CATEGORIES,
  type OperatingResultInput,
  type OperatingResult,
  COEFFICIENT_MISSING_RESULT,
  notComputed,
} from "./operating-result-commun";
import { chiffresDeLaMarge, chiffresDesVentes, chiffresDuResultat } from "./operating-result-chiffres";
import { lireResultat } from "./operating-result-lecture";
import { partsDesVentes } from "./operating-result-parts";

export {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  EXPENSE_CATEGORY_CODES,
  ESSENTIAL_CATEGORIES,
  BOOKS_BATCH,
  type SaleInput,
  type ExpenseInput,
  type OperatingResultInput,
  type ExcludedExpense,
  type OperatingResult,
  FEE_ESTIMATE_SOURCE_LABEL,
  COGS_METHOD_LABEL,
} from "./operating-result-commun";

/**
 * Calcul déterministe du résultat opérationnel ESTIMÉ.
 * Formule : Résultat = CA HT − Σ (charge HT × prorata jours).
 * Ce résultat n'est jamais un résultat comptable : son statut est au mieux « estimé ».
 */
export function computeOperatingResult(input: OperatingResultInput): OperatingResult {
  const l = lireResultat(input);
  const {
    base,
    periodDays,
    fromBooks,
    anyBooks,
    dailyRevenueHt,
    salesDaysCovered,
    byCat,
    missingCategories,
    pay,
    payrollUsed,
    payrollMethodLabel,
    cogsDetail,
    method,
    methodLabel,
    excluded,
  } = l;
  return {
    ...chiffresDesVentes(l),
    ...chiffresDuResultat(l),
    ...partsDesVentes(l),
    ...chiffresDeLaMarge(l),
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
