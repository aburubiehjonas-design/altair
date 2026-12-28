/** Calcul du résultat d'exploitation à partir des données lues. Estimation, jamais un résultat comptable. */
import { CalculsGardes } from "@/lib/cache/memes-entrees";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { findDuplicates } from "@/lib/pennylane/duplicates";
import { pluriel, accord } from "@/lib/format/pluriel";
import { pennylaneChargeLines, replacedByPennylane, type PennylaneSkipped } from "@/lib/pennylane/categories";
import {
  type Period,
  type SaleInput,
  Money,
  BOOKS_BATCH,
  computePayrollEstimate,
  addDays,
  type DataStatus,
  booksPayrollCharges,
  isPayrollCharge,
  prorataFactor,
  costOfGoodsInputs,
  detectDoubleCounting,
  computeOperatingResult,
  valuationLabel,
} from "@/lib/finance";
import { uninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { passeSuffisant } from "@/lib/services/team/payroll-cost-morceaux";
import { type RealCharge, estimateFees } from "@/lib/finance/fee-estimates";
import { depreciationExpenses } from "@/lib/finance/depreciation";
import { type BooksRevenueInput, type OperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { monthBounds, parisToday } from "@/lib/services/steering/reporting-commun";

/**
 * Le chiffre d'affaires du comptable tient lieu de ventes, mois par mois, pour un établissement sans vente de caisse ce
 * mois-là (C19-080 : une caisse branchée en juin ne fait pas disparaître janvier à mai). Audit Finance FI-06 (v0.599) : le
 * comptable donne un montant par mois, jamais par jour. Un mois n'est donc compté que s'il est entièrement dans la période
 * (aucun CA inventé jour par jour ou heure par heure) ; un mois pas encore fini (mois en cours) est « provisoire ». Les mois
 * coupés par la période sont rendus pour l'avertissement.
 * Société à plusieurs restaurants (C19-081) : le montant les couvre tous. Il ne compte que si tous sont dans la vue, moins
 * les ventes de caisse déjà comptées ce mois-là ; sinon le mois est rendu dans `sharedMonths`, pour l'avertissement.
 */
export function booksSales(
  books: readonly BooksRevenueInput[],
  ests: Set<string>,
  period: Period,
  today: string,
  till: readonly { establishmentId: string; businessDate: string; amountHt: string }[] = [],
): { sales: SaleInput[]; cutMonths: string[]; sharedMonths: string[] } {
  const sales: SaleInput[] = [];
  const cut = new Set<string>();
  const shared = new Set<string>();
  const tillOf = new Map<string, Money>();
  if (books.length)
    for (const x of till) {
      if (x.businessDate < period.from || x.businessDate > period.to) continue;
      const k = `${x.establishmentId}|${x.businessDate.slice(0, 7)}`;
      tillOf.set(k, (tillOf.get(k) ?? Money.zero()).add(Money.of(x.amountHt)));
    }
  for (const b of books) {
    if (!ests.has(b.establishmentId)) continue;
    const m = monthBounds(b.month);
    if (m.to < period.from || m.from > period.to) continue;
    const covered = [b.establishmentId, ...(b.sharedWith ?? [])];
    const tillFor = (id: string) => tillOf.get(`${id}|${b.month}`);
    if (!covered.every((id) => ests.has(id))) {
      if (!tillFor(b.establishmentId)) shared.add(b.month);
      continue;
    }
    if (covered.every((id) => tillFor(id))) continue;
    if (m.from < period.from || m.to > period.to) {
      cut.add(b.month);
      continue;
    }
    const known = covered.map(tillFor).filter((x): x is Money => !!x);
    const rest = Money.of(b.amountHt).sub(Money.sum(known)).round();
    // La caisse dépasse déjà la saisie du comptable (mois pas fini de saisir) : elle suffit.
    if (known.length && (rest.isNegative() || rest.isZero())) continue;
    sales.push({
      id: `compta:${b.establishmentId}:${b.month}`,
      businessDate: m.from,
      amountHt: rest.toFixed(),
      amountTtc: rest.toFixed(),
      covers: null,
      status: m.to >= today ? "provisional" : "real_unvalidated",
      batchId: BOOKS_BATCH,
      fromBooks: true,
    });
  }
  return { sales, cutMonths: [...cut].sort(), sharedMonths: [...shared].sort() };
}

const MONTH_NAMES = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthName = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

type PayrollEntries = Parameters<typeof computePayrollEstimate>[0];
/** Deux ans de mois pour un groupe de six sociétés. */
const KEPT_PAYROLLS = new CalculsGardes<ReturnType<typeof computePayrollEstimate>>(200);
/**
 * Masse salariale déjà calculée sur les mêmes heures gardées (`payrollCostInputs`, figées : toute modification en base donne un
 * autre objet). Le Pré-bilan et le Bénéfice demandent la même année pour le résultat et pour le taux d'impôt. Un mois fini
 * (C10-129) ne dépend que des semaines passées : un pointage du jour faisait recalculer les onze mois d'avant.
 * L'heure est dans la clé : « Calculé le » a une heure au plus. Les tranches d'un jour ou d'une semaine ne sont pas gardées.
 */
function keptPayroll(inputs: object, entries: PayrollEntries) {
  const { period, establishmentIds, payrollCharges, withDetail, isDemo, versions, notes, companyOf } = entries;
  if (!Object.isFrozen(inputs) || addDays(period.from, 27) > period.to) return computePayrollEstimate(entries);
  const key = JSON.stringify([
    new Date().toISOString().slice(0, 13),
    period,
    establishmentIds,
    payrollCharges,
    withDetail,
    entries.confidential,
    isDemo,
    // Rangés avec les semaines en cours, donc à comparer quand seul le passé sert de repère.
    versions,
    notes,
    companyOf,
    withDetail ? entries.employeeNames : null,
  ]);
  return KEPT_PAYROLLS.lire(passeSuffisant(inputs, period) ?? inputs, key, () => computePayrollEstimate(entries));
}

/**
 * Partie du calcul qui ne dépend pas de la période (rapprochement Pennylane, biens, lignes des établissements) : faite une fois
 * par jeu d'entrées et d'établissements, réutilisée par chaque tranche de la vue Bénéfice (NEW-001, audit vitesse 360° lot 7).
 * Partagée entre les tranches : jamais modifiée.
 */
function preparedInputs(inp: OperatingInputs, establishmentIds: readonly string[]) {
  const key = [...new Set(establishmentIds)].sort().join(",");
  let memo = preparedMemo.get(inp);
  if (!memo) preparedMemo.set(inp, (memo = new Map()));
  let prepared = memo.get(key);
  if (!prepared) memo.set(key, (prepared = prepareInputs(inp, new Set(establishmentIds))));
  return prepared;
}

/**
 * À appeler juste avant le premier `operatingResultFromInputs` d'un jeu d'entrées : le rangement des pièces, qui est la moitié
 * du calcul sur trois ans, est fait d'abord, puis le serveur répond aux autres personnes (C13-212). Mêmes chiffres.
 */
export async function readyInputs(inp: OperatingInputs, establishmentIds: readonly string[]): Promise<void> {
  preparedInputs(inp, establishmentIds);
  await auTourSuivant();
}
const preparedMemo = new WeakMap<OperatingInputs, Map<string, ReturnType<typeof prepareInputs>>>();

function prepareInputs(inp: OperatingInputs, ests: ReadonlySet<string>) {
  // FIN-008 : une facture inscrite au registre des immobilisations n'est pas une charge du jour ; sa dotation l'est.
  const assets = (inp.assets ?? []).filter((a) => ests.has(a.establishmentId));
  const assetInvoices = new Set(assets.map((a) => a.purchaseInvoiceId).filter((x): x is string => !!x));
  const assetRecords = new Set(assets.map((a) => a.pennylaneRecordId).filter((x): x is string => !!x));
  const transfers = inp.transfers.filter((p) => ests.has(p.establishmentId));
  const inventories = inp.inventories.filter((i) => ests.has(i.establishmentId));
  // Factures Pennylane catégorisées (FIN-PENNY-002) : jamais en double avec les achats ALTAIR ; elles remplacent les charges
  // saisies du même poste sur la même période (la saisie n'est qu'un secours).
  // Rapprochement pièce à pièce (FIN-001) : seule la même facture n'est comptée qu'une fois ; les achats de marchandises
  // Pennylane absents d'ALTAIR entrent dans le coût des marchandises.
  // Jumelles cherchées sur toute la fenêtre des pièces Pennylane (FIN-001) : une facture d'assurance saisie dans ALTAIR il y
  // a 5 mois écarte sa jumelle Pennylane étalée sur 12 mois, quel que soit le mois affiché.
  const docs = inp.pennylane.altairDocs.filter((d) => ests.has(d.establishmentId));
  const penny = pennylaneChargeLines({
    invoices: inp.pennylane.invoices.filter((x) => ests.has(x.establishmentId)),
    mapping: inp.pennylane.mapping,
    altairPurchases: docs,
    spreads: inp.pennylane.spreads,
    decisions: inp.pennylane.decisions,
  });
  // Bien lié à sa pièce Pennylane alors que la même facture existe dans les achats ALTAIR (jumelle FIN-001) : la facture
  // ALTAIR est aussi retirée, sinon le bien serait compté en entier ET amorti (une jumelle simple, jamais un relevé).
  // Pièce d'un bien qui récapitule plusieurs factures ALTAIR (« même pièce » confirmé) : elles sortent seulement si leur total
  // HT égale au centime le coût des biens liés à cette pièce (acompte et solde d'un four). Un relevé mixte (bien et
  // marchandises) ne retire rien : il est signalé, la facture ALTAIR du bien est à lier à la place.
  const docTotal = new Map(docs.map((d) => [d.invoiceId, d.totalHt] as const));
  const assetCostByRecord = new Map<string, Money>();
  for (const a of assets)
    if (a.pennylaneRecordId && a.amountHt)
      assetCostByRecord.set(
        a.pennylaneRecordId,
        (assetCostByRecord.get(a.pennylaneRecordId) ?? Money.of(0)).add(Money.of(a.amountHt)),
      );
  const mixedStatements: { label: string; assets: string; count: number; total: string | null; dates: string[] }[] = [];
  for (const x of penny.skipped) {
    if (x.reason !== "altair_purchases" || !assetRecords.has(x.recordId)) continue;
    if (!x.statementOf) {
      if (x.matchedInvoiceId) assetInvoices.add(x.matchedInvoiceId);
      continue;
    }
    const totals = x.statementOf.map((id) => docTotal.get(id) ?? null);
    const total = totals.every((t) => t !== null) ? Money.sum(totals.map((t) => Money.of(t!))) : null;
    const cost = assetCostByRecord.get(x.recordId) ?? null;
    if (total && cost && total.equals(cost)) {
      for (const id of x.statementOf) assetInvoices.add(id);
      continue;
    }
    mixedStatements.push({
      label: x.label,
      assets: assets
        .filter((a) => a.pennylaneRecordId === x.recordId)
        .map((a) => a.label)
        .join(", "),
      count: x.statementOf.length,
      total: total?.toFixed() ?? null,
      dates: [
        x.date,
        ...x.statementOf.map((id) => docs.find((d) => d.invoiceId === id)?.date).filter((d): d is string => !!d),
      ],
    });
  }
  // Jumelle proche (« à confirmer ») de la pièce d'un bien : rien n'est retiré avant la décision « même pièce » ; signalé.
  const assetNearTwins = penny.skipped.filter(
    (x) =>
      x.reason === "to_confirm" &&
      x.matchedInvoiceId &&
      assetRecords.has(x.recordId) &&
      !assetInvoices.has(x.matchedInvoiceId),
  );
  const purchases = inp.purchases.filter((p) => ests.has(p.establishmentId) && !assetInvoices.has(p.invoiceId));
  const pennyPurchases = penny.purchases
    .filter((p) => !assetRecords.has(p.invoiceId.split(":")[1] ?? ""))
    .map((p) => ({ ...p, status: "real_unvalidated" as DataStatus, source: "pennylane" as const }));
  const allPurchases = [...purchases, ...pennyPurchases];
  // Facture Pennylane reçue deux fois : Pennylane fait foi, rien n'est retiré, mais la charge comptée deux fois est dite
  // (C19-119). Le montant de chaque part suit sa période.
  const billed = [
    ...penny.lines.map((l) => ({ id: l.recordId, from: l.periodStart, to: l.periodEnd, ht: l.amountHt })),
    ...penny.purchases.map((p) => ({ id: p.invoiceId.split(":")[1] ?? "", from: p.date, to: p.date, ht: p.amountHt })),
  ].filter((x) => !assetRecords.has(x.id) && !Money.of(x.ht).isNegative());
  const billedIds = new Set(billed.map((x) => x.id));
  const twice = findDuplicates(
    inp.pennylane.invoices
      .filter((x) => billedIds.has(x.id))
      .map((x) => ({ ...x, supplier: x.thirdParty, paid: x.raw.payment_status === "fully_paid" })),
  );
  const pi = inp.payrollInputs;
  return {
    assets,
    assetRecords,
    transfers,
    inventories,
    docs,
    penny,
    mixedStatements,
    assetNearTwins,
    allPurchases,
    pennyPurchases,
    /** Factures qui peuvent couvrir une livraison ; un avoir n'en est pas une. */
    billed: [
      ...docs.filter((d) => !d.totalHt || !Money.of(d.totalHt).isNegative()),
      ...inp.pennylane.invoices.map((x) => ({ ...x, supplier: x.thirdParty })),
    ],
    billedTwice: billed.filter((x) => twice.has(x.id)),
    expenses: inp.expenses.filter((e) => !e.establishmentId || ests.has(e.establishmentId)),
    sales: inp.sales.filter((s) => ests.has(s.establishmentId)),
    payroll: {
      days: pi.days.filter((d) => ests.has(d.establishmentId)),
      bonuses: (pi.bonuses ?? []).filter((x) => ests.has(x.establishmentId)),
      contextDays: (pi.contextDays ?? []).filter((d) => ests.has(d.establishmentId)),
      // Heures faites hors de ces établissements : elles ne servent qu'au seuil des heures supplémentaires (C19-021).
      siblingDays: [...pi.days, ...pi.contextDays, ...pi.siblingDays].filter((d) => !ests.has(d.establishmentId)),
      companyOf: pi.companyOf,
      leaveDays: pi.leaveDays,
      versions: pi.versions.filter((v) => ests.has(v.establishmentId)),
      notes: pi.notes.filter((n) => ests.has(n.establishmentId)),
    },
  };
}

/** Une lecture peut servir toute la journée (C10-098) : le nombre de périodes gardées est borné. */
const KEPT_RESULTS = new CalculsGardes<ReturnType<typeof operatingResultFromInputs>>(12);

/**
 * Le même calcul, fait une seule fois tant que les données lues servent (C10-082). Mon argent demande le résultat de la même
 * période pour ses cartes, puis pour le total du tableau. Réservé à une période entière : les tranches (jusqu'à un an de
 * jours) ne sont pas gardées en mémoire. Résultat partagé : ne pas le modifier.
 */
export function operatingResultKept(
  inp: OperatingInputs,
  period: Period,
  establishmentIds: string[],
  withDetail: boolean,
) {
  const key = `${period.from}|${period.to}|${withDetail ? 1 : 0}|${establishmentIds.join(",")}`;
  return KEPT_RESULTS.lire(inp, key, () => operatingResultFromInputs(inp, period, establishmentIds, withDetail));
}

/**
 * Calcul pur du résultat estimé d'une période (ou d'une sous-période de la fenêtre lue) pour des établissements.
 * `amountOnly` : l'appelant ne garde que le montant (taux d'impôt).
 */
export function operatingResultFromInputs(
  inp: OperatingInputs,
  period: Period,
  establishmentIds: string[],
  withDetail: boolean,
  { amountOnly = false }: { amountOnly?: boolean } = {},
) {
  const ests = new Set(establishmentIds);
  const { assets, assetRecords, transfers, inventories, docs, penny, mixedStatements, ...prepared } = preparedInputs(
    inp,
    establishmentIds,
  );
  const { assetNearTwins, allPurchases, pennyPurchases, billedTwice, sales } = prepared;
  const touches = (a: string, b: string) => a <= period.to && b >= period.from;
  const pennyLines = penny.lines.filter((l) => touches(l.periodStart, l.periodEnd) && !assetRecords.has(l.recordId));
  // Les achats de marchandises Pennylane remplacent aussi une saisie du même poste sur les jours qu'ils couvrent.
  const pennyCover = [
    ...pennyLines,
    ...penny.purchases
      .filter((p) => touches(p.date, p.date))
      .map((p) => ({
        id: p.invoiceId,
        recordId: p.invoiceId,
        establishmentId: p.establishmentId,
        category: p.category,
        date: p.date,
        periodStart: p.date,
        periodEnd: p.date,
        amountHt: p.amountHt,
        label: "",
        supplier: p.supplier,
      })),
  ];
  const replaced = replacedByPennylane(prepared.expenses, pennyCover);
  // Mois finis passés par le comptable (comptes 64) : le vrai coût du personnel remplace l'estimation du planning, sauf si une
  // charge salariale est déjà saisie sur ce mois (audit « chiffres complets », 20/12/2026).
  const extraWarningsEarly: string[] = [];
  const booksPay = booksPayrollCharges(
    inp.booksPayroll ?? [],
    ests,
    period,
    inp.today ?? parisToday(),
    replaced.kept.filter(isPayrollCharge),
  );
  if (inp.booksPayrollShared?.some((id) => ests.has(id)))
    extraWarningsEarly.push(
      "Salaires du comptable non repris : ils couvrent plusieurs restaurants de la même société. Le coût du personnel vient du planning et des pointages de chaque restaurant.",
    );
  if (booksPay.length)
    extraWarningsEarly.push(
      `Salaires et charges des mois finis repris de la balance du comptable (Pennylane, comptes 64) : ${booksPay
        .map((b) => monthName(b.periodStart.slice(0, 7)))
        .join(", ")}. Ils remplacent l'estimation du planning sur ces mois.`,
    );
  const expenses = [
    ...replaced.kept,
    ...booksPay,
    ...pennyLines.map((l) => ({
      id: l.id,
      source: "pennylane" as const,
      establishmentId: l.establishmentId,
      category: l.category,
      periodStart: l.periodStart,
      periodEnd: l.periodEnd,
      amountHt: l.amountHt,
      status: "real_unvalidated" as DataStatus,
      supplier: l.supplier,
      decision: null,
      label: l.label,
    })),
  ];
  const extraWarnings = [
    ...extraWarningsEarly,
    ...pennylaneWarnings(
      penny.skipped.filter(
        (x) =>
          !(assetRecords.has(x.recordId) && ["uncategorized", "unmapped", "no_category"].includes(x.reason)) &&
          x.date <= period.to &&
          (x.until ?? x.date) >= period.from,
      ),
      period,
      replaced.replaced.filter((e) => touches(e.periodStart, e.periodEnd)).length,
    ),
  ];
  const doubled = billedTwice.filter((x) => touches(x.from, x.to));
  if (doubled.length) {
    const n = new Set(doubled.map((x) => x.id)).size;
    extraWarnings.push(
      `${pluriel(n, "facture Pennylane reçue deux fois", "factures Pennylane reçues deux fois")} (même fournisseur, même numéro, ${Money.sum(
        doubled.map((x) => Money.of(x.ht).mul(prorataFactor({ from: x.from, to: x.to }, period))),
      )
        .round()
        .toFixed()
        .replace(
          ".",
          ",",
        )} € HT) : la charge est comptée deux fois. Vérifiez dans Finance › Factures, puis supprimez le double dans Pennylane.`,
    );
  }
  const pennyCogs = pennyPurchases.filter((p) => p.date >= period.from && p.date <= period.to);
  if (pennyCogs.length)
    extraWarnings.push(
      `${Money.sum(pennyCogs.map((p) => Money.of(p.amountHt)))
        .round()
        .toFixed()
        .replace(
          ".",
          ",",
        )} € HT d'achats de marchandises lus dans Pennylane (${pluriel(new Set(pennyCogs.map((p) => p.invoiceId.split(":")[1])).size, "facture absente")} des achats ALTAIR) inclus dans le coût des marchandises.`,
    );
  const uninvoiced = amountOnly
    ? null
    : uninvoicedWarning(
        (inp.deliveries ?? []).filter(
          (d) => ests.has(d.establishmentId) && d.date >= period.from && d.date <= period.to,
        ),
        prepared.billed,
        expenses,
      );
  if (uninvoiced) extraWarnings.push(uninvoiced);
  const cogs = costOfGoodsInputs({ period, establishmentIds, inventories, purchases: [...allPurchases, ...transfers] });
  // Les charges « salaires et cotisations » saisies passent par FIN-PAYROLL-003 (et non FIN-RESULT-002).
  const dedup = detectDoubleCounting(
    expenses.filter((e) => !isPayrollCharge(e)),
    allPurchases,
    period,
  );
  const pi = inp.payrollInputs;
  const payrollEntries: PayrollEntries = {
    period,
    establishmentIds,
    ...prepared.payroll,
    // K-109 : sans « team.view », un établissement d'un seul salarié valorisé voit montants et heures masqués.
    payrollCharges: expenses.filter(isPayrollCharge),
    withDetail,
    confidential: false,
    employeeNames: withDetail ? pi.employeeNames : undefined,
    isDemo: inp.isDemo,
  };
  const payroll = keptPayroll(pi, payrollEntries);
  // Commissions des plateformes et redevances (FIN-FEES-001) : estimées sur les ventes, sauf les jours couverts par une
  // charge réelle du même poste (charge saisie, Pennylane, ou facture d'achat : son mois entier).
  const months = new Map<string, { periodStart: string; periodEnd: string }>();
  const monthOf = (d: string) => {
    const key = d.slice(0, 7);
    let m = months.get(key);
    if (!m) {
      const b = monthBounds(key);
      months.set(key, (m = { periodStart: b.from, periodEnd: b.to }));
    }
    return m;
  };
  // Le tri des doubles retire fournisseur et libellé : relus par identifiant.
  const textOf = new Map(expenses.map((e) => [e.id, `${e.supplier ?? ""} ${e.label ?? ""}`]));
  const real: RealCharge[] = [
    ...dedup.kept.map((e) => ({
      text: textOf.get(e.id),
      establishmentId: e.establishmentId,
      category: e.category,
      periodStart: e.periodStart,
      periodEnd: e.periodEnd,
    })),
    ...allPurchases.map((p) => ({
      establishmentId: p.establishmentId,
      category: p.category,
      text: p.supplier ?? undefined,
      ...monthOf(p.date),
    })),
  ];
  // Dotations (FIN-008) : chaque bien acheté du registre, sa pièce d'achat (liée ou retrouvée) étant sortie des charges.
  const dotations = depreciationExpenses(assets, period);
  if (dotations.length) {
    const total = Money.sum(
      dotations.map((d) => Money.of(d.amountHt).mul(prorataFactor({ from: d.periodStart, to: d.periodEnd }, period))),
    );
    extraWarnings.push(
      `Dotations aux amortissements estimées : ${pluriel(dotations.length, "bien")} du registre des immobilisations, ${total.round().toFixed().replace(".", ",")} € HT sur la période (coût d'achat réparti en ligne droite sur la durée d'usage, rangé dans « Autres charges »). Les pièces d'achat liées ne sont pas comptées le jour de l'achat. Le plan officiel reste celui de l'expert-comptable.`,
    );
  }
  // Bien sans pièce liée : amorti (le registre fait foi) ; si sa facture est aussi en charge, elle est comptée deux fois.
  const depreciated = new Set(dotations.map((d) => d.id));
  const unlinked = assets.filter(
    (a) => !a.purchaseInvoiceId && !a.pennylaneRecordId && depreciated.has(`dotation:${a.id}`),
  );
  if (unlinked.length)
    extraWarnings.push(
      `${pluriel(unlinked.length, "bien")} du registre des immobilisations sans pièce d'achat liée (${unlinked
        .slice(0, 5)
        .map((a) => a.label)
        .join(
          ", ",
        )}${unlinked.length > 5 ? "…" : ""}), mais amorti. Si la facture est aussi saisie en charge (achats, Pennylane ou charge saisie), elle est comptée deux fois.`,
    );
  for (const m of mixedStatements.filter((x) => x.dates.some((d) => d >= period.from && d <= period.to)))
    extraWarnings.push(
      `La pièce Pennylane ${m.label} liée au bien ${m.assets} récapitule ${m.count} factures ALTAIR pour ${m.total ? `${m.total.replace(".", ",")} € HT` : "un total inconnu"}, différent du coût du bien : rien n'est retiré des achats, le bien est donc compté deux fois (achat et dotation).`,
    );
  for (const x of assetNearTwins.filter(
    (t) =>
      (t.date <= period.to && (t.until ?? t.date) >= period.from) ||
      (t.statementOf ?? [t.matchedInvoiceId!]).some((id) => {
        const d = docs.find((y) => y.invoiceId === id)?.date;
        return !!d && d >= period.from && d <= period.to;
      }),
  ))
    extraWarnings.push(
      `Pièce Pennylane ${x.label} d'un bien du registre : ${x.statementOf ? `${x.statementOf.length} factures ALTAIR qu'elle semble récapituler (acompte et solde, par exemple) sont encore comptées` : "une facture ALTAIR proche (même fournisseur, date ou montant voisins) est encore comptée"} en charge. Si c'est la même pièce, confirmez « même pièce » dans Finance › Catégories Pennylane, sinon le bien est compté deux fois (achat et dotation).`,
    );
  const fees = estimateFees({
    rules: (inp.feeRules ?? []).filter((r) => ests.has(r.establishmentId)),
    sales: inp.platformPaid?.length ? [...sales, ...inp.platformPaid] : sales,
    real,
    period,
  });
  const feeReplaced = fees.detail.filter((d) => d.replacedDays > 0).length;
  if (feeReplaced)
    extraWarnings.push(
      `${pluriel(feeReplaced, "commission ou redevance estimée remplacée", "commissions ou redevances estimées remplacées")} par les charges réelles de la même plateforme ou du même poste sur les jours qu'elles couvrent.`,
    );
  // Par établissement et par mois (audit Finance 18/12, C19-080) : un mois sans aucune vente de caisse prend le CA du
  // comptable, même si un autre mois ou un autre établissement de la vue en a.
  const books = booksSales(inp.books ?? [], ests, period, inp.today ?? parisToday(), sales);
  const fromBooks = books.sales;
  if (books.cutMonths.length)
    extraWarnings.push(
      `Chiffre d'affaires du comptable connu par mois entier seulement : ${books.cutMonths.map(monthName).join(", ")} non compté sur cette période (aucun CA inventé jour par jour).`,
    );
  if (books.sharedMonths.length)
    extraWarnings.push(
      `Chiffre d'affaires du comptable non repris (${books.sharedMonths.map(monthName).join(", ")}) : il couvre plusieurs restaurants de la même société. Affichez tous ses restaurants ensemble pour le compter.`,
    );
  if (fromBooks.some((x) => x.status === "provisional"))
    extraWarnings.push(
      "Mois en cours : le comptable ne l'a peut-être pas fini de saisir. Chiffre d'affaires provisoire.",
    );
  return computeOperatingResult({
    period,
    sales: [
      ...sales.map((s) => ({
        id: s.id,
        businessDate: s.businessDate,
        amountHt: s.amountHt,
        amountTtc: s.amountTtc,
        covers: s.covers,
        seatedTtc: s.seatedTtc,
        status: s.dataStatus as DataStatus,
        batchId: s.batchId,
        lines: s.lines,
      })),
      ...fromBooks,
    ],
    expenses: dedup.kept.concat(cogs.expenses, payroll.charges, payroll.expenses, fees.expenses, dotations),
    lastSyncAt: inp.lastSyncAt,
    isDemo: inp.isDemo,
    cogs: cogs.detail,
    doubleCount: dedup.flags,
    valuationLabel: valuationLabel(inp.method),
    payroll,
    extraWarnings,
  });
}

/** Avertissements Pennylane d'une période : montants non comptés, par motif. */
function pennylaneWarnings(skipped: readonly PennylaneSkipped[], period: Period, replacedCount: number): string[] {
  const sum = (r: PennylaneSkipped["reason"][]) => {
    const xs = skipped.filter((x) => r.includes(x.reason));
    return { n: new Set(xs.map((x) => x.recordId)).size, total: Money.sum(xs.map((x) => Money.of(x.amountHt))) };
  };
  const fmt = (m: Money) => m.round().toFixed().replace(".", ",");
  const out: string[] = [];
  const unsorted = sum(["uncategorized", "unmapped", "no_category"]);
  if (unsorted.n)
    out.push(
      `${pluriel(unsorted.n, "facture Pennylane non catégorisée", "factures Pennylane non catégorisées")} ou à ranger (${fmt(unsorted.total)} € HT) : non ${accord(unsorted.n, "comptée")}, le résultat est surestimé. ${accord(unsorted.n, "Catégorisez-la", "Catégorisez-les")} dans Pennylane ou rangez la catégorie dans Finance › Catégories Pennylane.`,
    );
  const noHt = sum(["no_ht"]);
  if (noHt.n)
    out.push(`${pluriel(noHt.n, "facture")} Pennylane sans montant HT lisible : non ${accord(noHt.n, "comptée")}.`);
  const pay = sum(["payroll"]);
  if (pay.n)
    out.push(
      `${fmt(pay.total)} € HT de factures Pennylane « personnel » non ajoutés : la masse salariale vient du planning, des pointages et des contrats.`,
    );
  const twins = sum(["altair_purchases"]);
  if (twins.n)
    out.push(
      `${pluriel(twins.n, "facture Pennylane déjà présente", "factures Pennylane déjà présentes")} dans les achats ALTAIR (${fmt(twins.total)} € HT) : chaque pièce n'est comptée qu'une fois.`,
    );
  const near = sum(["to_confirm"]);
  if (near.n) {
    // Liste nominative (NEW-003) : jusqu'à 5 pièces, avec fournisseur, date et montant, pour les retrouver sans chercher.
    const docs = [...new Map(skipped.filter((x) => x.reason === "to_confirm").map((x) => [x.recordId, x])).values()];
    const fr = (d: string) => d.split("-").reverse().join("/");
    const list = docs
      .slice(0, 5)
      .map(
        (x) =>
          `${x.label}${x.supplier ? ` (${x.supplier})` : ""} du ${fr(x.date)}, ${fmt(Money.of(x.amountHt))} € HT${x.date < period.from ? ", facture d'un mois précédent étalée sur cette période" : ""}`,
      )
      .join(" ; ");
    out.push(
      `${pluriel(near.n, "facture")} Pennylane à confirmer (${fmt(near.total)} € HT) : ${list}${docs.length > 5 ? ` ; et ${pluriel(docs.length - 5, "autre")}` : ""}. Elles ressemblent à une facture d'achat ALTAIR sans correspondre exactement (numéro, fournisseur ou montant). Non comptées pour ne pas doubler la consommation : tranchez-les dans Finance › Catégories Pennylane (« Même pièce » ou « Pièce distincte, à compter »).`,
    );
  }
  if (replacedCount)
    out.push(
      `${pluriel(replacedCount, "charge saisie remplacée")} par les factures Pennylane du même poste (${accord(replacedCount, "conservée")}, non ${accord(replacedCount, "comptée")}).`,
    );
  return out;
}
