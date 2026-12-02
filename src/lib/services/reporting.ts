import { and, eq, gte, inArray, lte, max, sql } from "drizzle-orm";
import { isCategoryTarget, pennylaneChargeLines, replacedByPennylane, supplierInvoiceHt, type AltairPurchaseDoc, type CategoryTarget, type MatchDecision, type PennylaneInvoiceInput, type PennylaneSkipped } from "@/lib/pennylane/categories";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  Money, addDays, prorataFactor, computeOperatingResult, computePayrollEstimate, computeSalesMetrics, ticketFiguresFromTotals, costOfGoodsInputs, dedupPurchaseWindow, detectDoubleCounting, isPayrollCharge, valuationLabel,
  type CogsPurchaseInput, type DataStatus, type ExpenseInput, type InventorySnapshot, type Period, type SalesMetrics,
} from "@/lib/finance";
import { expenseInputsForDedup, purchaseDocHeaders, queryPurchaseLines } from "./expenses";
import { listSalePayments, listSales, listSalesTotals } from "./sales";
import { familyRulesForMetrics, servicePeriodsForMetrics } from "./sales-settings";
import { getOrganization } from "./structure";
import { requireEstablishment } from "./scope";
import { getValuationMethod } from "./valuation";
import { transferValuesByCategoryUnchecked } from "./stock-transfer-moves";
import { payrollCostInputs } from "./payroll-cost";
import { estimateFees, type FeeRule, type RealCharge } from "@/lib/finance/fee-estimates";
import { feeRulesUnchecked } from "./fee-rules";
import { depreciationExpenses } from "@/lib/finance/depreciation";

async function purchaseLines(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB): Promise<CogsPurchaseInput[]> {
  assertPermission(ctx, "finance.view");
  return queryPurchaseLines(ctx, establishmentIds, period, dbx);
}

/**
 * Factures d'achat de la période transformées en charges (une entrée par facture et par catégorie),
 * datées du jour de la facture (FIN-PURCH-001). Sert de repli quand aucun inventaire n'encadre la période.
 */
export async function purchaseExpenseInputs(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb): Promise<ExpenseInput[]> {
  const lines = await purchaseLines(ctx, establishmentIds, period, dbx);
  return lines.map((p) => ({ id: p.invoiceId, source: "purchase", establishmentId: p.establishmentId, category: p.category, periodStart: p.date, periodEnd: p.date, amountHt: p.amountHt, status: p.status }));
}

/**
 * Inventaires validés utiles à la fenêtre, par établissement : le dernier compté au plus tard la veille du début,
 * ceux de la fenêtre, et le premier compté le dernier jour ou après. Valeurs figées à la validation, sommées par catégorie.
 * Droit « finance.view » (et non « stock.view ») : la page Résultat ne dépend pas du droit Stocks.
 */
export async function validatedInventorySnapshots(ctx: AccessContext, establishmentIds: string[], around: Period, dbx: DB = defaultDb): Promise<InventorySnapshot[]> {
  assertPermission(ctx, "finance.view");
  if (!establishmentIds.length) return [];
  const inv = schema.inventories;
  const all = await dbx.select({ id: inv.id, establishmentId: inv.establishmentId, countDate: inv.countDate }).from(inv)
    .where(and(eq(inv.organizationId, ctx.organizationId), inArray(inv.establishmentId, establishmentIds), eq(inv.status, "validated")));
  const eve = addDays(around.from, -1);
  const picked = establishmentIds.flatMap((est) => {
    const mine = all.filter((x) => x.establishmentId === est).sort((a, b) => (a.countDate < b.countDate ? -1 : 1));
    const before = mine.filter((x) => x.countDate <= eve).pop();
    const after = mine.find((x) => x.countDate >= around.to);
    const inside = mine.filter((x) => x.countDate > eve && x.countDate < around.to);
    return [...(before ? [before] : []), ...inside, ...(after && after !== before ? [after] : [])];
  });
  if (!picked.length) return [];
  const l = schema.inventoryLines, it = schema.purchaseItems;
  const sums = await dbx.select({ inventoryId: l.inventoryId, category: it.category, value: sql<string>`coalesce(sum(${l.value}), 0)::text` })
    .from(l).innerJoin(it, eq(it.id, l.itemId))
    .where(and(eq(l.organizationId, ctx.organizationId), inArray(l.inventoryId, picked.map((p) => p.id))))
    .groupBy(l.inventoryId, it.category);
  return picked.map((p) => ({
    id: p.id, establishmentId: p.establishmentId, countDate: p.countDate,
    byCategory: Object.fromEntries(sums.filter((x) => x.inventoryId === p.id).map((x) => [x.category, Money.of(x.value).toStorage()])),
  }));
}

export async function lastSalesImport(ctx: AccessContext, establishmentIds: string[], dbx: DB): Promise<string | null> {
  const [last] = establishmentIds.length
    ? await dbx.select({ at: max(schema.salesImportBatches.createdAt) }).from(schema.salesImportBatches)
        .where(and(eq(schema.salesImportBatches.organizationId, ctx.organizationId), inArray(schema.salesImportBatches.establishmentId, establishmentIds)))
    : [];
  return last?.at ? new Date(last.at).toISOString() : null;
}

/**
 * Résultat opérationnel estimé (FINANCIAL_RULES §7, §7 bis) : coût des marchandises par variation de stock quand deux
 * inventaires validés encadrent la période (FIN-RESULT-001), sinon achats à la date de facture ; charges suspectes de
 * double comptage exclues sans suppression (FIN-RESULT-002) ; marge brute (FIN-MARGIN-001) ; masse salariale chargée estimée
 * depuis le planning publié, la pointeuse et les contrats, sans double comptage avec les charges « salaires » saisies
 * (FIN-PAYROLL-001 à 003). Le détail par salarié n'est rendu qu'avec le droit « team.view ».
 */
export async function getOperatingResult(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const inputs = await loadOperatingInputs(ctx, establishmentIds, period, dbx);
  return operatingResultFromInputs(inputs, period, establishmentIds, hasPermission(ctx, "team.view"));
}

export type OperatingInputs = Awaited<ReturnType<typeof loadOperatingInputs>>;

/**
 * Lecture unique des données du résultat estimé pour une fenêtre (ventes, achats, inventaires, transferts, charges,
 * heures). Interne : l'appelant a vérifié « finance.view » et chaque établissement. `operatingResultFromInputs` peut
 * ensuite calculer n'importe quelle sous-période de la fenêtre sans relire la base (vue Bénéfice par jour, semaine, mois).
 */
export async function loadOperatingInputs(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  const inventories = await validatedInventorySnapshots(ctx, establishmentIds, period, dbx);
  const dates = inventories.map((i) => i.countDate);
  const wide: Period = {
    from: dates.length ? [period.from, ...dates.map((d) => addDays(d, 1))].sort()[0]! : period.from,
    to: dates.length ? [period.to, ...dates].sort().pop()! : period.to,
  };
  const expenses = await expenseInputsForDedup(ctx, establishmentIds, period, dbx);
  // Une seule lecture des achats : fenêtre des inventaires (consommation) ∪ périodes complètes des charges (double comptage).
  // Le coût des marchandises filtre lui-même les dates qui le concernent.
  const dedupWin = dedupPurchaseWindow(expenses, period);
  const fetch: Period = { from: dedupWin.from < wide.from ? dedupWin.from : wide.from, to: dedupWin.to > wide.to ? dedupWin.to : wide.to };
  const A = schema.fixedAssets;
  const [org, sales, purchases, transfers, method, lastSyncAt, payrollInputs, pennylane, feeRules, assets] = await Promise.all([
    getOrganization(ctx, dbx),
    listSalesTotals(ctx, establishmentIds, period, dbx),
    purchaseLines(ctx, establishmentIds, fetch, dbx),
    // Transferts entre établissements (FIN-STOCK-008) : montants signés, jamais des achats (exclus du double comptage).
    transferValuesByCategoryUnchecked(ctx, establishmentIds, fetch, dbx),
    getValuationMethod(ctx, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
    payrollCostInputs(ctx, establishmentIds, period, dbx),
    pennylaneChargeInputs(ctx, establishmentIds, fetch, dbx),
    feeRulesUnchecked(ctx, establishmentIds, dbx),
    // Immobilisations achetées (FIN-008) : leur facture sort des charges du jour, leur coût est réparti sur leur durée d'usage.
    establishmentIds.length ? dbx.select({ id: A.id, establishmentId: A.establishmentId, label: A.label, acquiredOn: A.acquiredOn, amountHt: A.amountHt, usefulLifeMonths: A.usefulLifeMonths,
      disposedOn: A.disposedOn, purchaseInvoiceId: A.purchaseInvoiceId, pennylaneRecordId: A.pennylaneRecordId })
      .from(A).where(and(eq(A.organizationId, ctx.organizationId), inArray(A.establishmentId, establishmentIds), eq(A.financing, "achat"))) : [],
  ]);
  return { isDemo: org?.isDemo ?? false, inventories, expenses, sales, purchases, transfers, method, lastSyncAt, payrollInputs, pennylane, feeRules: feeRules as FeeRule[], assets };
}

const pennyMemo = new WeakMap<object, Map<string, ReturnType<typeof pennylaneChargeLines>>>();

/** Calcul pur du résultat estimé d'une période (ou d'une sous-période de la fenêtre lue) pour des établissements. */
export function operatingResultFromInputs(inp: OperatingInputs, period: Period, establishmentIds: string[], withDetail: boolean) {
  const ests = new Set(establishmentIds);
  // FIN-008 : une facture inscrite au registre des immobilisations n'est pas une charge du jour ; sa dotation l'est.
  const assets = (inp.assets ?? []).filter((a) => ests.has(a.establishmentId));
  const assetInvoices = new Set(assets.map((a) => a.purchaseInvoiceId).filter((x): x is string => !!x));
  const assetRecords = new Set(assets.map((a) => a.pennylaneRecordId).filter((x): x is string => !!x));
  // Bien inscrit sans pièce liée : sa pièce est retrouvée si une seule charge a le même montant HT, au centime, à 7 jours
  // de la date d'acquisition, dans le même établissement (facture ALTAIR, pièce Pennylane ou charge saisie) ; elle sort alors
  // des charges et le bien est amorti. Sans pièce retrouvée, son coût n'est dans aucune charge lue : il est amorti aussi.
  const assetExpenses = new Set<string>();
  const autoLinked: string[] = [];
  {
    const near = (a: { acquiredOn: string }, d: string) => Math.abs(Date.parse(`${a.acquiredOn}T00:00:00Z`) - Date.parse(`${d.slice(0, 10)}T00:00:00Z`)) <= 7 * 86_400_000;
    const same = (x: string | null | undefined, y: string | null) => { if (!x || !y) return false; const d = Money.of(x).sub(Money.of(y)); return (d.isNegative() ? d.negate() : d).compare(Money.of("0.01")) <= 0; };
    const invTotals = new Map<string, { establishmentId: string; date: string; total: Money; declared: string | null }>();
    for (const p of inp.purchases) {
      const t = invTotals.get(p.invoiceId) ?? { establishmentId: p.establishmentId, date: p.date, total: Money.of(0), declared: p.invoiceTotalHt ?? null };
      t.total = t.total.add(Money.of(p.amountHt));
      invTotals.set(p.invoiceId, t);
    }
    for (const a of assets.filter((x) => !x.purchaseInvoiceId && !x.pennylaneRecordId && x.amountHt)) {
      const inv = [...invTotals.entries()].filter(([id, t]) => !assetInvoices.has(id) && t.establishmentId === a.establishmentId && near(a, t.date) && (same(t.declared, a.amountHt) || same(t.total.toFixed(), a.amountHt)));
      const rec = inp.pennylane.invoices.filter((r) => !assetRecords.has(r.id) && r.establishmentId === a.establishmentId && near(a, r.date) && same(supplierInvoiceHt(r.raw), a.amountHt));
      const exp = inp.expenses.filter((e) => (!e.source || e.source === "expense") && !assetExpenses.has(e.id) && e.establishmentId === a.establishmentId && near(a, e.periodStart) && same(e.amountHt, a.amountHt));
      if (inv.length + rec.length + exp.length !== 1) continue;
      if (inv[0]) assetInvoices.add(inv[0][0]);
      if (rec[0]) assetRecords.add(rec[0].id);
      if (exp[0]) assetExpenses.add(exp[0].id);
      autoLinked.push(a.label);
    }
  }
  const transfers = inp.transfers.filter((p) => ests.has(p.establishmentId));
  const inventories = inp.inventories.filter((i) => ests.has(i.establishmentId));
  // Factures Pennylane catégorisées (FIN-PENNY-002) : jamais en double avec les achats ALTAIR ; elles remplacent les charges
  // saisies du même poste sur la même période (la saisie n'est qu'un secours).
  // Rapprochement pièce à pièce (FIN-001) : seule la même facture n'est comptée qu'une fois ; les achats de marchandises
  // Pennylane absents d'ALTAIR entrent dans le coût des marchandises.
  // Jumelles cherchées sur toute la fenêtre des pièces Pennylane (FIN-001) : une facture d'assurance saisie dans ALTAIR il y
  // a 5 mois écarte sa jumelle Pennylane étalée sur 12 mois, quel que soit le mois affiché.
  const docs = inp.pennylane.altairDocs.filter((d) => ests.has(d.establishmentId));
  // Calcul fait une fois par jeu d'entrées et d'établissements, réutilisé par chaque tranche de la vue Bénéfice (NEW-001).
  const memoKey = [...ests].sort().join(",");
  let memo = pennyMemo.get(inp.pennylane);
  if (!memo) { memo = new Map(); pennyMemo.set(inp.pennylane, memo); }
  const penny = memo.get(memoKey) ?? pennylaneChargeLines({
    invoices: inp.pennylane.invoices.filter((x) => ests.has(x.establishmentId)),
    mapping: inp.pennylane.mapping,
    altairPurchases: docs,
    spreads: inp.pennylane.spreads,
    decisions: inp.pennylane.decisions,
  });
  memo.set(memoKey, penny);
  // Bien lié à sa pièce Pennylane alors que la même facture existe dans les achats ALTAIR (jumelle FIN-001) : la facture
  // ALTAIR est aussi retirée, sinon le bien serait compté en entier ET amorti (une jumelle simple, jamais un relevé).
  // Jumelle exacte ou proche (« à confirmer ») : dans les deux cas la pièce Pennylane est écartée au profit de la facture ALTAIR.
  for (const x of penny.skipped) if ((x.reason === "altair_purchases" || x.reason === "to_confirm") && !x.statementOf && x.matchedInvoiceId && assetRecords.has(x.recordId)) assetInvoices.add(x.matchedInvoiceId);
  const purchases = inp.purchases.filter((p) => ests.has(p.establishmentId) && !assetInvoices.has(p.invoiceId));
  const pennyPurchases = penny.purchases.filter((p) => !assetRecords.has(p.invoiceId.split(":")[1] ?? "")).map((p) => ({ ...p, status: "real_unvalidated" as DataStatus, source: "pennylane" as const }));
  const allPurchases = [...purchases, ...pennyPurchases];
  const touches = (a: string, b: string) => a <= period.to && b >= period.from;
  const pennyLines = penny.lines.filter((l) => touches(l.periodStart, l.periodEnd) && !assetRecords.has(l.recordId));
  // Les achats de marchandises Pennylane remplacent aussi une saisie du même poste sur les jours qu'ils couvrent.
  const pennyCover = [...pennyLines, ...penny.purchases.filter((p) => touches(p.date, p.date)).map((p) => ({ id: p.invoiceId, recordId: p.invoiceId, establishmentId: p.establishmentId, category: p.category, date: p.date, periodStart: p.date, periodEnd: p.date, amountHt: p.amountHt, label: "", supplier: p.supplier }))];
  const replaced = replacedByPennylane(inp.expenses.filter((e) => (!e.establishmentId || ests.has(e.establishmentId)) && !assetExpenses.has(e.id)), pennyCover);
  const expenses = [
    ...replaced.kept,
    ...pennyLines.map((l) => ({ id: l.id, source: "pennylane" as const, establishmentId: l.establishmentId, category: l.category, periodStart: l.periodStart, periodEnd: l.periodEnd,
      amountHt: l.amountHt, status: "real_unvalidated" as DataStatus, supplier: l.supplier, decision: null, label: l.label })),
  ];
  const extraWarnings = pennylaneWarnings(penny.skipped.filter((x) => !assetRecords.has(x.recordId) && x.date <= period.to && (x.until ?? x.date) >= period.from), period, replaced.replaced.filter((e) => touches(e.periodStart, e.periodEnd)).length);
  const pennyCogs = pennyPurchases.filter((p) => p.date >= period.from && p.date <= period.to);
  if (pennyCogs.length) extraWarnings.push(`${Money.sum(pennyCogs.map((p) => Money.of(p.amountHt))).round().toFixed().replace(".", ",")} € HT d'achats de marchandises lus dans Pennylane (${new Set(pennyCogs.map((p) => p.invoiceId.split(":")[1])).size} facture(s) absente(s) des achats ALTAIR) inclus dans le coût des marchandises.`);
  const cogs = costOfGoodsInputs({ period, establishmentIds, inventories, purchases: [...allPurchases, ...transfers] });
  // Les charges « salaires et cotisations » saisies passent par FIN-PAYROLL-003 (et non FIN-RESULT-002).
  const dedup = detectDoubleCounting(expenses.filter((e) => !isPayrollCharge(e)), allPurchases, period);
  const pi = inp.payrollInputs;
  const payroll = computePayrollEstimate({
    period, establishmentIds, days: pi.days.filter((d) => ests.has(d.establishmentId)), bonuses: (pi.bonuses ?? []).filter((x) => ests.has(x.establishmentId)), contextDays: (pi.contextDays ?? []).filter((d) => ests.has(d.establishmentId)), versions: pi.versions.filter((v) => ests.has(v.establishmentId)), notes: pi.notes.filter((n) => ests.has(n.establishmentId)),
    // K-109 : sans « team.view », un établissement d'un seul salarié valorisé voit montants et heures masqués.
    payrollCharges: expenses.filter(isPayrollCharge), withDetail, confidential: false, employeeNames: withDetail ? pi.employeeNames : undefined, isDemo: inp.isDemo,
  });
  const sales = inp.sales.filter((s) => ests.has(s.establishmentId));
  // Commissions des plateformes et redevances (FIN-FEES-001) : estimées sur les ventes, sauf les jours couverts par une
  // charge réelle du même poste (charge saisie, Pennylane, ou facture d'achat : son mois entier).
  const monthOf = (d: string) => ({ periodStart: `${d.slice(0, 7)}-01`, periodEnd: addDays(`${addDays(`${d.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1) });
  const real: RealCharge[] = [
    ...dedup.kept.map((e) => ({ establishmentId: e.establishmentId, category: e.category, periodStart: e.periodStart, periodEnd: e.periodEnd })),
    ...allPurchases.map((p) => ({ establishmentId: p.establishmentId, category: p.category, ...monthOf(p.date) })),
  ];
  // Dotations (FIN-008) : chaque bien acheté du registre, sa pièce d'achat (liée ou retrouvée) étant sortie des charges.
  const dotations = depreciationExpenses(assets, period);
  if (dotations.length) {
    const total = Money.sum(dotations.map((d) => Money.of(d.amountHt).mul(prorataFactor({ from: d.periodStart, to: d.periodEnd }, period))));
    extraWarnings.push(`Dotations aux amortissements estimées : ${dotations.length} bien(s) du registre des immobilisations, ${total.round().toFixed().replace(".", ",")} € HT sur la période (coût d'achat réparti en ligne droite sur la durée d'usage, rangé dans « Autres charges »). Leurs pièces d'achat ne sont pas comptées le jour de l'achat. Le plan officiel reste celui de l'expert-comptable.`);
  }
  if (autoLinked.length) extraWarnings.push(`${autoLinked.length} bien(s) du registre des immobilisations rapproché(s) de leur pièce d'achat (même montant HT au centime, date à 7 jours près) : ${autoLinked.slice(0, 5).join(", ")}${autoLinked.length > 5 ? "…" : ""}. Cette pièce n'est pas comptée en charge.`);
  const orphan = assets.filter((a) => !a.purchaseInvoiceId && !a.pennylaneRecordId && !autoLinked.includes(a.label) && a.acquiredOn <= period.to && a.acquiredOn >= addDays(period.from, -7));
  if (orphan.length) extraWarnings.push(`${orphan.length} bien(s) acquis sur la période sans pièce d'achat retrouvée (${orphan.slice(0, 5).map((a) => a.label).join(", ")}) : amorti(s) ; si l'achat est aussi saisi en charge sous un autre montant ou une autre date, il est compté deux fois, à vérifier.`);
  const fees = estimateFees({ rules: (inp.feeRules ?? []).filter((r) => ests.has(r.establishmentId)), sales, real, period });
  const feeReplaced = fees.detail.filter((d) => d.replacedDays > 0).length;
  if (feeReplaced) extraWarnings.push(`${feeReplaced} commission(s) ou redevance(s) estimée(s) remplacée(s) par les charges réelles du même poste sur les jours qu'elles couvrent.`);
  return computeOperatingResult({
    period,
    sales: sales.map((s) => ({ id: s.id, businessDate: s.businessDate, amountHt: s.amountHt, amountTtc: s.amountTtc, covers: s.covers, status: s.dataStatus as DataStatus, batchId: s.batchId, lines: s.lines })),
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
  if (unsorted.n) out.push(`${unsorted.n} facture(s) Pennylane non catégorisée(s) ou à ranger (${fmt(unsorted.total)} € HT) : non comptées, le résultat est surestimé. Catégorisez-les dans Pennylane ou rangez la catégorie dans Finance › Catégories Pennylane.`);
  const noHt = sum(["no_ht"]);
  if (noHt.n) out.push(`${noHt.n} facture(s) Pennylane sans montant HT lisible : non comptées.`);
  const pay = sum(["payroll"]);
  if (pay.n) out.push(`${fmt(pay.total)} € HT de factures Pennylane « personnel » non ajoutés : la masse salariale vient du planning, des pointages et des contrats.`);
  const twins = sum(["altair_purchases"]);
  if (twins.n) out.push(`${twins.n} facture(s) Pennylane déjà présente(s) dans les achats ALTAIR (${fmt(twins.total)} € HT) : chaque pièce n'est comptée qu'une fois.`);
  const near = sum(["to_confirm"]);
  if (near.n) {
    // Liste nominative (NEW-003) : jusqu'à 5 pièces, avec fournisseur, date et montant, pour les retrouver sans chercher.
    const docs = [...new Map(skipped.filter((x) => x.reason === "to_confirm").map((x) => [x.recordId, x])).values()];
    const fr = (d: string) => d.split("-").reverse().join("/");
    const list = docs.slice(0, 5).map((x) => `${x.label}${x.supplier ? ` (${x.supplier})` : ""} du ${fr(x.date)}, ${fmt(Money.of(x.amountHt))} € HT${x.date < period.from ? ", facture d'un mois précédent étalée sur cette période" : ""}`).join(" ; ");
    out.push(`${near.n} facture(s) Pennylane à confirmer (${fmt(near.total)} € HT) : ${list}${docs.length > 5 ? ` ; et ${docs.length - 5} autre(s)` : ""}. Elles ressemblent à une facture d'achat ALTAIR sans correspondre exactement (numéro, fournisseur ou montant). Non comptées pour ne pas doubler la consommation : tranchez-les dans Finance › Catégories Pennylane (« Même pièce » ou « Pièce distincte, à compter »).`);
  }
  if (replacedCount) out.push(`${replacedCount} charge(s) saisie(s) remplacée(s) par les factures Pennylane du même poste (conservées, non comptées).`);
  return out;
}

/**
 * Factures fournisseurs Pennylane des établissements (mois civils complets autour de la fenêtre) et correspondances de
 * catégories de l'organisation. Interne : l'appelant a vérifié « finance.view » et les établissements.
 */
export async function pennylaneChargeInputs(ctx: AccessContext, establishmentIds: string[], window: Period, dbx: DB = defaultDb) {
  const mapping = new Map<string, CategoryTarget | null>();
  const spreads = new Map<string, number>();
  const decisions = new Map<string, MatchDecision>();
  if (!establishmentIds.length) return { invoices: [] as PennylaneInvoiceInput[], mapping, spreads, decisions, altairDocs: [] as AltairPurchaseDoc[] };
  const R = schema.pennylaneRecords, M = schema.pennylaneCategoryMappings, S = schema.pennylaneCategorySpreads, X = schema.pennylaneMatchDecisions;
  // Une pièce étalée (jusqu'à 12 mois) peut couvrir la fenêtre : lecture depuis 11 mois avant son début.
  const from = `${addDays(`${window.from.slice(0, 7)}-01`, -334).slice(0, 7)}-01`;
  const to = addDays(window.to, 31);
  const [rows, maps, spreadRows, altairDocs, decisionRows] = await Promise.all([
    dbx.select({ id: R.id, establishmentId: R.establishmentId, date: R.date, number: R.number, thirdParty: R.thirdParty, raw: R.raw, categories: R.categories }).from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.establishmentId, establishmentIds), eq(R.kind, "supplier_invoice"), gte(R.date, from), lte(R.date, to))),
    dbx.select({ key: M.categoryKey, target: M.target }).from(M).where(eq(M.organizationId, ctx.organizationId)),
    dbx.select({ key: S.categoryKey, months: S.months }).from(S).where(eq(S.organizationId, ctx.organizationId)),
    // Factures d'achat ALTAIR sur la même fenêtre (à 3 jours près de chaque bord), pour le seul rapprochement pièce à pièce.
    purchaseDocHeaders(ctx, establishmentIds, { from: addDays(from, -5), to: addDays(to, 5) }, dbx),
    // Décisions « même pièce / distincte » sur les quasi-jumelles (NEW-002).
    dbx.select({ recordId: X.pennylaneRecordId, purchaseInvoiceId: X.purchaseInvoiceId, decision: X.decision, coveredInvoiceIds: X.coveredInvoiceIds }).from(X)
      .where(and(eq(X.organizationId, ctx.organizationId), inArray(X.establishmentId, establishmentIds))),
  ]);
  for (const d of decisionRows) if (d.decision === "same" || d.decision === "distinct") decisions.set(d.recordId, { purchaseInvoiceId: d.purchaseInvoiceId, decision: d.decision, coveredInvoiceIds: Array.isArray(d.coveredInvoiceIds) ? d.coveredInvoiceIds : null });
  for (const m of maps) mapping.set(m.key, isCategoryTarget(m.target) ? m.target : null);
  for (const r of spreadRows) spreads.set(r.key, r.months);
  return {
    spreads,
    decisions,
    altairDocs,
    invoices: rows.filter((r) => r.date).map((r) => ({ id: r.id, establishmentId: r.establishmentId, date: r.date!, number: r.number, thirdParty: r.thirdParty, raw: (r.raw ?? {}) as Record<string, unknown>, categories: r.categories ?? null })),
    mapping,
  };
}

/**
 * Tickets et tickets moyens calculés EN BASE (TEC-001) : le Centre de commande n'a besoin que de ces chiffres pour ses
 * trois périodes ; plus aucune ligne de vente n'est chargée en mémoire pour eux. Mêmes valeurs que getSalesMetrics.
 */
export async function getTicketMetrics(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  const ref = sql`regexp_replace(${e.ticketRef}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
  const [org, lastSyncAt, rows] = await Promise.all([
    getOrganization(ctx, dbx), lastSalesImport(ctx, establishmentIds, dbx),
    establishmentIds.length ? dbx.select({
      tickets: sql<number>`count(DISTINCT (${e.establishmentId}, ${e.businessDate}, ${ref}))::int`,
      ttc: sql<string>`coalesce(sum(${e.amountTtc}), 0)::text`, ht: sql<string>`coalesce(sum(${e.amountHt}), 0)::text`,
      lines: sql<number>`count(*)::int`, v1Lines: sql<number>`(count(*) FILTER (WHERE coalesce(${e.formatVersion}, 1) <> 2))::int`,
      statuses: sql<string[] | null>`array_agg(DISTINCT ${e.dataStatus}::text)`, batchIds: sql<string[] | null>`array_agg(DISTINCT ${e.batchId}::text)`,
    }).from(e).where(and(eq(e.organizationId, ctx.organizationId), inArray(e.establishmentId, establishmentIds), gte(e.businessDate, period.from), lte(e.businessDate, period.to))) : Promise.resolve([]),
  ]);
  const r = rows[0];
  return ticketFiguresFromTotals({
    period, lastSyncAt, isDemo: org?.isDemo ?? false,
    totals: { tickets: r?.tickets ?? 0, ttc: r?.ttc ?? "0", ht: r?.ht ?? "0", lines: r?.lines ?? 0, v1Lines: r?.v1Lines ?? 0, statuses: (r?.statuses ?? []) as DataStatus[], batchIds: r?.batchIds ?? [] },
  });
}

/**
 * Indicateurs de ventes (FIN-SALES-001 à 005) : TVA par taux, tickets, ticket moyen, modes de paiement (lignes de paiement
 * v2 comprises), répartitions par catégorie, famille, heure, service, canal, serveur, produits, remises et offerts.
 * Les champs absents des ventes importées restent « Donnée manquante ». Le détail par serveur exige « team.view ».
 */
export async function getSalesMetrics(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb): Promise<SalesMetrics> {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [org, sales, lastSyncAt, payments, families, servicePeriods] = await Promise.all([
    getOrganization(ctx, dbx), listSales(ctx, establishmentIds, period, dbx), lastSalesImport(ctx, establishmentIds, dbx),
    listSalePayments(ctx, establishmentIds, period, dbx), familyRulesForMetrics(ctx, dbx), servicePeriodsForMetrics(ctx, establishmentIds, dbx),
  ]);
  return computeSalesMetrics({
    period,
    sales: sales.map((s) => ({
      id: s.id, establishmentId: s.establishmentId, businessDate: s.businessDate, ticketRef: s.ticketRef, amountHt: s.amountHt, amountTtc: s.amountTtc,
      vatRate: s.vatRate, vatAmount: s.vatAmount, covers: s.covers, paymentMethod: s.paymentMethod, status: s.dataStatus as DataStatus, batchId: s.batchId,
      formatVersion: s.formatVersion, category: s.category, product: s.product, quantity: s.quantity, soldTime: s.soldTime, service: s.service,
      channel: s.channel, serverName: s.serverName, discountTtc: s.discountTtc, compTtc: s.compTtc,
    })),
    payments: payments.map((p) => ({ establishmentId: p.establishmentId, businessDate: p.businessDate, ticketRef: p.ticketRef, method: p.method, amountTtc: p.amountTtc, status: p.dataStatus as DataStatus, batchId: p.batchId })),
    families,
    servicePeriods,
    withServerDetail: hasPermission(ctx, "team.view"),
    lastSyncAt,
    isDemo: org?.isDemo ?? false,
  });
}
