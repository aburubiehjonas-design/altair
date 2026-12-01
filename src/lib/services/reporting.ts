import { and, eq, inArray, max, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  Money, addDays, computeOperatingResult, computePayrollEstimate, computeSalesMetrics, costOfGoodsInputs, dedupPurchaseWindow, detectDoubleCounting, isPayrollCharge, valuationLabel,
  type CogsPurchaseInput, type DataStatus, type ExpenseInput, type InventorySnapshot, type Period, type SalesMetrics,
} from "@/lib/finance";
import { expenseInputsForDedup, queryPurchaseLines } from "./expenses";
import { listSalePayments, listSales, listSalesTotals } from "./sales";
import { familyRulesForMetrics, servicePeriodsForMetrics } from "./sales-settings";
import { getOrganization } from "./structure";
import { requireEstablishment } from "./scope";
import { getValuationMethod } from "./valuation";
import { transferValuesByCategoryUnchecked } from "./stock-transfer-moves";
import { payrollCostInputs } from "./payroll-cost";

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
  const [org, sales, purchases, transfers, method, lastSyncAt, payrollInputs] = await Promise.all([
    getOrganization(ctx, dbx),
    listSalesTotals(ctx, establishmentIds, period, dbx),
    purchaseLines(ctx, establishmentIds, fetch, dbx),
    // Transferts entre établissements (FIN-STOCK-008) : montants signés, jamais des achats (exclus du double comptage).
    transferValuesByCategoryUnchecked(ctx, establishmentIds, fetch, dbx),
    getValuationMethod(ctx, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
    payrollCostInputs(ctx, establishmentIds, period, dbx),
  ]);
  return { isDemo: org?.isDemo ?? false, inventories, expenses, sales, purchases, transfers, method, lastSyncAt, payrollInputs };
}

/** Calcul pur du résultat estimé d'une période (ou d'une sous-période de la fenêtre lue) pour des établissements. */
export function operatingResultFromInputs(inp: OperatingInputs, period: Period, establishmentIds: string[], withDetail: boolean) {
  const ests = new Set(establishmentIds);
  const purchases = inp.purchases.filter((p) => ests.has(p.establishmentId));
  const transfers = inp.transfers.filter((p) => ests.has(p.establishmentId));
  const expenses = inp.expenses.filter((e) => !e.establishmentId || ests.has(e.establishmentId));
  const cogs = costOfGoodsInputs({ period, establishmentIds, inventories: inp.inventories.filter((i) => ests.has(i.establishmentId)), purchases: [...purchases, ...transfers] });
  // Les charges « salaires et cotisations » saisies passent par FIN-PAYROLL-003 (et non FIN-RESULT-002).
  const dedup = detectDoubleCounting(expenses.filter((e) => !isPayrollCharge(e)), purchases, period);
  const pi = inp.payrollInputs;
  const payroll = computePayrollEstimate({
    period, establishmentIds, days: pi.days.filter((d) => ests.has(d.establishmentId)), versions: pi.versions.filter((v) => ests.has(v.establishmentId)), notes: pi.notes.filter((n) => ests.has(n.establishmentId)),
    // K-109 : sans « team.view », un établissement d'un seul salarié valorisé voit montants et heures masqués.
    payrollCharges: expenses.filter(isPayrollCharge), withDetail, confidential: false, employeeNames: withDetail ? pi.employeeNames : undefined, isDemo: inp.isDemo,
  });
  const sales = inp.sales.filter((s) => ests.has(s.establishmentId));
  return computeOperatingResult({
    period,
    sales: sales.map((s) => ({ id: s.id, businessDate: s.businessDate, amountHt: s.amountHt, amountTtc: s.amountTtc, covers: s.covers, status: s.dataStatus as DataStatus, batchId: s.batchId })),
    expenses: dedup.kept.concat(cogs.expenses, payroll.charges, payroll.expenses),
    lastSyncAt: inp.lastSyncAt,
    isDemo: inp.isDemo,
    cogs: cogs.detail,
    doubleCount: dedup.flags,
    valuationLabel: valuationLabel(inp.method),
    payroll,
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
