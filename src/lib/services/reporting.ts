import { and, eq, inArray, max } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { computeOperatingResult, type DataStatus, type ExpenseCategory, type Period } from "@/lib/finance";
import { listExpenses } from "./expenses";
import { listSales } from "./sales";
import { getOrganization } from "./structure";

export async function getOperatingResult(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const [org, sales, expenses] = await Promise.all([
    getOrganization(ctx, dbx),
    listSales(ctx, establishmentIds, period, dbx),
    listExpenses(ctx, establishmentIds, period, dbx),
  ]);
  const [last] = establishmentIds.length
    ? await dbx.select({ at: max(schema.salesImportBatches.createdAt) }).from(schema.salesImportBatches)
        .where(and(eq(schema.salesImportBatches.organizationId, ctx.organizationId), inArray(schema.salesImportBatches.establishmentId, establishmentIds)))
    : [];
  return computeOperatingResult({
    period,
    sales: sales.map((s) => ({ id: s.id, businessDate: s.businessDate, amountHt: s.amountHt, amountTtc: s.amountTtc, covers: s.covers, status: s.dataStatus as DataStatus, batchId: s.batchId })),
    expenses: expenses.map((e) => ({ id: e.id, category: e.category as ExpenseCategory, periodStart: e.periodStart, periodEnd: e.periodEnd, amountHt: e.amountHt, status: e.dataStatus as DataStatus })),
    lastSyncAt: last?.at ? new Date(last.at).toISOString() : null,
    isDemo: org?.isDemo ?? false,
  });
}
