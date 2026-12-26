import { Money } from "./money";
import { type DataStatus, type Figure } from "./data-status";
import {
  type ExpenseCategory,
  categoryName,
  type OperatingResult,
  pct,
  COGS_OTHER,
  COEFFICIENT_MISSING_RESULT,
  PAYROLL_ESTIMATE_DISCLAIMER_RESULT,
} from "./operating-result-commun";
import type { Lecture } from "./operating-result-lecture";

/** Part d'une catégorie dans les ventes ; « Donnée manquante » sans vente ou sans la charge. */
function calculDesParts(l: Lecture) {
  const {
    base,
    reliability,
    s,
    revenueHt,
    salesSources,
    evidenceSales,
    noShare,
    byCat,
    pay,
    payrollUsed,
    capPay,
    payrollWarnings,
    payrollMethodLabel,
    cogsDetail,
    catMethod,
    cogsWarnings,
    capRel,
    expenseSources,
    evidenceExp,
  } = l;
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
  const mkRatio = (...a: Parameters<typeof ratioOf>): Figure => {
    const f = ratioOf(...a);
    if (!s.length || !noShare || f.status === "missing") return f;
    const why = "Ventes nulles ou remboursements supérieurs aux ventes : la part des ventes ne se calcule pas.";
    return { ...f, status: "missing", reliability: "none", warnings: [why, ...f.warnings] };
  };
  return mkRatio;
}

/** Coût nourriture, boissons, personnel et coûts principaux, en part des ventes. */
export function partsDesVentes(
  l: Lecture,
): Pick<OperatingResult, "foodCostRatio" | "beverageCostRatio" | "laborCostRatio" | "primeCostRatio"> {
  const { cat } = l;
  const mkRatio = calculDesParts(l);
  const primeCost = cat("food").add(cat("beverage")).add(cat("payroll"));
  return {
    foodCostRatio: mkRatio("food_cost", "Coût nourriture", "food", cat("food")),
    beverageCostRatio: mkRatio("beverage_cost", "Coût boissons", "beverage", cat("beverage")),
    laborCostRatio: mkRatio("labor_cost", "Coût du personnel", "payroll", cat("payroll")),
    primeCostRatio: mkRatio("prime_cost", "Coûts principaux", "prime", primeCost),
  };
}
