import { pluriel } from "@/lib/format/pluriel";
import { Money, formatEUR } from "./money";
import { type Reliability, weakestStatus } from "./data-status";
import { daysInPeriod, eachDay, prorataFactor } from "./period";
import type { CogsMethod } from "./cost-of-goods";
import {
  type ExpenseCategory,
  categoryName,
  ESSENTIAL_CATEGORIES,
  BOOKS_BATCH,
  type SaleInput,
  type ExpenseInput,
  type OperatingResultInput,
  FEE_ESTIMATE_SOURCE_LABEL,
  COGS_METHOD_LABEL,
  RANK,
  TRANSFER_SOURCE_LABEL,
  PENNYLANE_SOURCE_LABEL,
  PAYROLL_SOURCE_LABEL,
  COEFFICIENT_MISSING_RESULT,
} from "./operating-result-commun";

/** Ventes de la période : montants, couverts, jours couverts et provenance. */
function lireVentes(input: OperatingResultInput) {
  const { period, sales } = input;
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
  // Dépense par couvert (C19-307) : les tickets sans couverts (bar, vente à emporter) n'y entrent pas.
  const seatedTtc = Money.sum(s.map((x) => Money.of(x.seatedTtc ?? (x.covers ? x.amountTtc : "0"))));
  const unseatedTtc = Money.sum(s.filter((x) => !x.fromBooks).map((x) => Money.of(x.amountTtc))).sub(seatedTtc);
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
  const salesSources = fromBooks
    ? ["Pennylane › balance du comptable (comptes 70)"]
    : anyBooks
      ? ["Ventes importées (CSV) — module ALTAIR Ventes", "Pennylane › balance du comptable (comptes 70)"]
      : ["Ventes importées (CSV) — module ALTAIR Ventes"];
  const evidenceSales = batchIds.filter((b) => b !== BOOKS_BATCH).map((b) => `import:${b}`);
  const noShare = revenueHt.isZero() || revenueHt.isNegative();
  return {
    periodDays,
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
    dailyRevenueHt,
    salesDaysCovered,
    salesSources,
    evidenceSales,
    noShare,
  };
}

const estTransfert = (e: ExpenseInput) => e.source === "stock_transfer";

/**
 * Seulement des transferts de stock entre les restaurants affichés : ils s'annulent, et ce ne sont pas des charges connues
 * (CA19-248). Reçu d'un restaurant hors de la vue, un transfert garde sa valeur dans le coût des marchandises.
 */
function sansTransfertsInternes(expenses: readonly ExpenseInput[]): readonly ExpenseInput[] {
  if (!expenses.length || !expenses.every(estTransfert)) return expenses;
  const parCategorie = new Map<ExpenseCategory, Money>();
  for (const e of expenses)
    parCategorie.set(e.category, (parCategorie.get(e.category) ?? Money.zero()).add(Money.of(e.amountHt)));
  return [...parCategorie.values()].every((m) => m.isZero()) ? [] : expenses;
}

/** Charges de la période, ramenées aux jours, et masse salariale retenue. */
function lireCharges(input: OperatingResultInput) {
  const { period } = input;
  const dansPeriode = input.expenses.filter(
    (e) => !prorataFactor({ from: e.periodStart, to: e.periodEnd }, period).isZero(),
  );
  const expenses = sansTransfertsInternes(dansPeriode);
  // Charges proratisées
  const byCat = new Map<ExpenseCategory, { amount: Money; ids: Set<string> }>();
  const usedExpenses: ExpenseInput[] = [];
  // FIN-016 : part des charges saisies « prévisionnelles » dans le résultat, chiffrée et affichée à part.
  let forecastPart = Money.zero();
  for (const e of expenses) {
    const f = prorataFactor({ from: e.periodStart, to: e.periodEnd }, period);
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
  const payrollMethodLabel = !pay
    ? ""
    : payrollUsed
      ? "masse salariale = heures validées, sinon pointées, sinon planning publié × taux horaire brut du contrat × (1 + coefficient de charges patronales à valider par l'expert-comptable)"
      : "aucune masse salariale estimée injectée";

  return {
    byCat,
    usedExpenses,
    forecastPart,
    chargesHt,
    cat,
    missingCategories,
    chargeConnue: usedExpenses.some((e) => !estTransfert(e)),
    pay,
    payrollUsed,
    payrollRel,
    capPay,
    tempStaff,
    payrollWarnings,
    expenseStatus,
    payrollMethodLabel,
  };
}

type Ventes = ReturnType<typeof lireVentes>;
type Charges = ReturnType<typeof lireCharges>;

/** Confiance d'ensemble : ventes de tous les jours et catégories essentielles présentes. */
function fiabilite({ s, salesDaysCovered, periodDays }: Ventes, { missingCategories }: Charges): Reliability {
  return !s.length
    ? "none"
    : missingCategories.length >= 3
      ? "low"
      : missingCategories.length > 0 || salesDaysCovered < periodDays
        ? "medium"
        : "high";
}

/** Méthode du coût des marchandises, par établissement (FIN-RESULT-001). */
function lireMarchandises(input: OperatingResultInput, reliability: Reliability) {
  const cogsDetail = input.cogs ?? [];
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

  return { cogsDetail, methods, method, methodLabel, stockFor, catMethod, cogsWarnings, cogsReliability, capRel };
}

type Marchandises = ReturnType<typeof lireMarchandises>;

/** D'où viennent les charges, et les pièces qui les prouvent. */
function lirePreuves(input: OperatingResultInput, c: Charges, m: Marchandises) {
  const { usedExpenses, payrollUsed } = c;
  const { cogsDetail } = m;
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
  return { usesStock, transferEvidence, expenseSources, evidenceOf, evidenceExp };
}

/** Avertissements, du plus propre au résultat au plus général, et charges écartées (FIN-RESULT-002). */
function lireAvertissements(input: OperatingResultInput, v: Ventes, c: Charges, m: Marchandises) {
  const { periodDays, fromBooks, anyBooks, salesDaysCovered } = v;
  const { forecastPart, missingCategories, payrollWarnings } = c;
  const { cogsWarnings } = m;
  const warnings: string[] = [];
  if (salesDaysCovered < periodDays)
    warnings.push(
      `Ventes présentes sur ${pluriel(salesDaysCovered, "jour")} sur ${periodDays} : la période est incomplète ou l'établissement était fermé.`,
    );
  if (missingCategories.length)
    warnings.push(
      `Catégories essentielles sans charge saisie : ${missingCategories.map(categoryName).join(", ")}.${c.chargeConnue ? " Le résultat est surestimé." : ""}`,
    );
  if (anyBooks)
    warnings.push(
      fromBooks
        ? "Aucune vente de caisse : chiffre d'affaires saisi par le comptable dans Pennylane (comptes 70), par mois entiers."
        : "Mois ou établissements sans vente de caisse : leur chiffre d'affaires vient du comptable dans Pennylane (comptes 70), par mois entiers.",
    );
  warnings.push("Estimation de gestion : ne remplace pas le résultat comptable établi dans Pennylane.");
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

  return { warnings, excluded, excludedWarning, extra };
}

/** Tout ce que les chiffres du résultat ont en commun, lu une seule fois. */
export function lireResultat(input: OperatingResultInput) {
  const { period, isDemo } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt,
    isDemo,
  };
  const v = lireVentes(input);
  const c = lireCharges(input);
  const reliability = fiabilite(v, c);
  const m = lireMarchandises(input, reliability);
  return { base, reliability, ...v, ...c, ...m, ...lirePreuves(input, c, m), ...lireAvertissements(input, v, c, m) };
}
export type Lecture = ReturnType<typeof lireResultat>;
