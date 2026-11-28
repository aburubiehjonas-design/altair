import { and, eq, gte, inArray, isNull, lte, max } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, computeOperatingResult, type DataStatus, type ExpenseCategory, type ExpenseInput, type Period } from "@/lib/finance";
import { listExpenses } from "./expenses";
import { listSales } from "./sales";
import { getOrganization } from "./structure";

/**
 * Factures d'achat de la période transformées en charges (une entrée par facture et par catégorie),
 * datées du jour de la facture. Approximation : achats ≠ consommation (pas de variation de stock).
 */
export async function purchaseExpenseInputs(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb): Promise<ExpenseInput[]> {
  assertPermission(ctx, "finance.view");
  if (!establishmentIds.length) return [];
  const rows = await dbx.select({
    invoiceId: schema.purchaseInvoices.id, kind: schema.purchaseInvoices.kind, date: schema.purchaseInvoices.invoiceDate,
    status: schema.purchaseInvoices.dataStatus, category: schema.purchaseInvoiceLines.category, lineHt: schema.purchaseInvoiceLines.lineHt,
  })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(and(
      eq(schema.purchaseInvoices.organizationId, ctx.organizationId), inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
      gte(schema.purchaseInvoices.invoiceDate, period.from), lte(schema.purchaseInvoices.invoiceDate, period.to), isNull(schema.purchaseInvoices.cancelledAt),
    ));
  const grouped = new Map<string, ExpenseInput & { total: Money }>();
  for (const r of rows) {
    const key = `${r.invoiceId}:${r.category}`;
    const amount = r.kind === "credit_note" ? Money.of(r.lineHt).negate() : Money.of(r.lineHt);
    const cur = grouped.get(key);
    if (cur) { cur.total = cur.total.add(amount); continue; }
    grouped.set(key, { id: r.invoiceId, source: "purchase", category: r.category as ExpenseCategory, periodStart: r.date, periodEnd: r.date, amountHt: "0", status: r.status as DataStatus, total: amount });
  }
  return [...grouped.values()].map(({ total, ...e }) => ({ ...e, amountHt: total.toFixed() }));
}

export async function getOperatingResult(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const [org, sales, expenses, purchases] = await Promise.all([
    getOrganization(ctx, dbx),
    listSales(ctx, establishmentIds, period, dbx),
    listExpenses(ctx, establishmentIds, period, dbx),
    purchaseExpenseInputs(ctx, establishmentIds, period, dbx),
  ]);
  const [last] = establishmentIds.length
    ? await dbx.select({ at: max(schema.salesImportBatches.createdAt) }).from(schema.salesImportBatches)
        .where(and(eq(schema.salesImportBatches.organizationId, ctx.organizationId), inArray(schema.salesImportBatches.establishmentId, establishmentIds)))
    : [];
  return computeOperatingResult({
    period,
    sales: sales.map((s) => ({ id: s.id, businessDate: s.businessDate, amountHt: s.amountHt, amountTtc: s.amountTtc, covers: s.covers, status: s.dataStatus as DataStatus, batchId: s.batchId })),
    expenses: expenses.map((e) => ({ id: e.id, category: e.category as ExpenseCategory, periodStart: e.periodStart, periodEnd: e.periodEnd, amountHt: e.amountHt, status: e.dataStatus as DataStatus })).concat(purchases),
    lastSyncAt: last?.at ? new Date(last.at).toISOString() : null,
    isDemo: org?.isDemo ?? false,
  });
}
