import { pluriel } from "@/lib/format/pluriel";
import { formatEUR } from "./money";
import { type Reliability, weakestStatus } from "./data-status";
import { categoryName, type OperatingResult, pct } from "./operating-result-commun";
import type { Lecture } from "./operating-result-lecture";

/** Chiffre d'affaires, couverts et panier moyen. */
export function chiffresDesVentes(
  l: Lecture,
): Pick<OperatingResult, "revenueHt" | "revenueTtc" | "covers" | "averageTicketTtc"> {
  const {
    base,
    s,
    revenueHt,
    revenueTtc,
    coversKnown,
    allLines,
    knownLines,
    tillLines,
    covers,
    seatedTtc,
    unseatedTtc,
    salesStatus,
    fromBooks,
    anyBooks,
    salesSources,
    evidenceSales,
  } = l;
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
      value: covers > 0 ? seatedTtc.div(covers).round().toFixed() : null,
      unit: "EUR_per_cover",
      status: covers > 0 ? salesStatus : "missing",
      reliability: covers > 0 ? (unseatedTtc.isZero() ? "high" : "medium") : "none",
      formula: "CA TTC des tickets avec couverts ÷ couverts",
      sources: salesSources,
      validation: "not_validated",
      evidence: evidenceSales,
      warnings:
        covers > 0 && !unseatedTtc.isZero()
          ? [`${formatEUR(unseatedTtc)} TTC de tickets sans couverts (bar, vente à emporter) : hors de ce calcul.`]
          : [],
    },
  };
}

/** Coût des marchandises de la période, et la méthode qui l'a donné. */
function coutDesMarchandises({ byCat, cat, method }: Lecture) {
  const hasFood = byCat.has("food"),
    hasBev = byCat.has("beverage");
  const cogs = cat("food").add(cat("beverage"));
  const anyCogs = hasFood || hasBev;
  const cogsFormula =
    method === "purchases"
      ? "achats nets à la date de facture (factures − avoirs)"
      : method === "mixed"
        ? "consommation ou achats selon l'établissement"
        : "consommation = stock initial + achats nets − stock final";
  return { hasFood, hasBev, cogs, anyCogs, cogsFormula };
}

/** Coût des marchandises, marge brute et son taux (FIN-MARGIN-001). */
export function chiffresDeLaMarge(
  l: Lecture,
): Pick<OperatingResult, "costOfGoods" | "grossMargin" | "grossMarginRate"> {
  const {
    base,
    periodDays,
    s,
    revenueHt,
    salesDaysCovered,
    salesSources,
    evidenceSales,
    noShare,
    usedExpenses,
    cogsWarnings,
    capRel,
    transferEvidence,
    expenseSources,
    evidenceOf,
    excludedWarning,
  } = l;
  const { hasFood, hasBev, cogs, anyCogs, cogsFormula } = coutDesMarchandises(l);
  // Marge brute (FIN-MARGIN-001)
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
  const cogsEvidence = [
    ...new Set([
      ...usedExpenses.filter((e) => e.category === "food" || e.category === "beverage").flatMap(evidenceOf),
      ...transferEvidence,
    ]),
  ];

  return {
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
  };
}

/** Charges, salaires, résultat et marge opérationnelle. */
const NO_CHARGE_WARNING = "Aucune charge connue sur la période : sans elles, le résultat ne peut pas être estimé.";

export function chiffresDuResultat(
  l: Lecture,
): Pick<OperatingResult, "chargesHt" | "operatingResult" | "operatingMargin" | "payrollChargesHt"> {
  const {
    base,
    reliability,
    s,
    revenueHt,
    salesSources,
    evidenceSales,
    byCat,
    usedExpenses,
    forecastPart,
    chargesHt,
    cat,
    missingCategories,
    payrollUsed,
    capPay,
    payrollWarnings,
    expenseStatus,
    cogsDetail,
    cogsWarnings,
    capRel,
    expenseSources,
    evidenceExp,
    warnings,
    excludedWarning,
    extra,
  } = l;
  const result = revenueHt.sub(chargesHt);
  // Aucune charge connue (premiers jours du mois) : les ventes seules ne sont pas un résultat (FIN-RESULT-001, C19-352).
  const connu = s.length > 0 && usedExpenses.some((e) => e.source !== "stock_transfer");
  const statut = connu ? (forecastPart.isZero() ? "estimated" : "forecast") : "missing";
  const alertes = s.length && !connu ? [NO_CHARGE_WARNING, ...warnings] : warnings;

  const { anyCogs, cogsFormula } = coutDesMarchandises(l);
  // Le résultat contient le coût des marchandises : sa fiabilité ne peut pas dépasser celle de ce coût (consommation négative,
  // repli sur les achats…), et sa formule indique la méthode utilisée (FIN-RESULT-001).
  const resultRel: Reliability = capPay(cogsDetail.length && anyCogs ? capRel(reliability) : reliability);
  const cogsNote = cogsDetail.length && anyCogs ? ` (dont achats alimentaires et boissons : ${cogsFormula})` : "";

  return {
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
      value: connu ? result.toFixed() : null,
      unit: "EUR",
      status: statut,
      reliability: connu ? resultRel : "none",
      formula: `CA HT − charges d'exploitation HT proratisées${cogsNote}`,
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [...evidenceSales, ...evidenceExp],
      warnings: alertes,
    },
    operatingMargin: {
      ...base,
      key: "operating_margin",
      label: "Marge opérationnelle estimée",
      value: connu ? pct(result, revenueHt) : null,
      unit: "percent",
      status: statut,
      reliability: connu ? resultRel : "none",
      formula: "Résultat opérationnel estimé ÷ CA HT × 100",
      sources: [...salesSources, ...expenseSources],
      validation: "not_validated",
      evidence: [],
      warnings: alertes,
    },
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
  };
}
