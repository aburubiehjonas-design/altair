import { and, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { EXPENSE_CATEGORY_CODES, Money, fromHT, parseVatRate, type Period } from "@/lib/finance";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ");
const decimalStr = z.string().trim().transform((v) => v.replace(/[\s ]/g, "").replace(",", "."))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Montant positif invalide (ex. 1250,00)");

export const expenseSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  category: z.enum(EXPENSE_CATEGORY_CODES),
  label: z.string().trim().min(2, "Libellé obligatoire").max(160),
  supplier: z.string().trim().max(120).optional().transform((v) => v || null),
  periodStart: isoDate,
  periodEnd: isoDate,
  amountHt: decimalStr,
  vatRate: z.string().trim().min(1, "Taux de TVA obligatoire"),
  dataStatus: z.enum(["real_unvalidated", "provisional", "estimated", "forecast"]),
}).refine((v) => v.periodStart <= v.periodEnd, { message: "La fin de période doit suivre le début", path: ["periodEnd"] });

export async function createExpense(ctx: AccessContext, input: z.input<typeof expenseSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  const data = expenseSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const b = fromHT(Money.of(data.amountHt), parseVatRate(data.vatRate));
  const [row] = await dbx.transaction(async (tx) => {
    const r = await tx.insert(schema.expenseEntries).values({
      organizationId: ctx.organizationId, establishmentId: data.establishmentId, category: data.category, label: data.label,
      supplier: data.supplier, periodStart: data.periodStart, periodEnd: data.periodEnd,
      amountHt: b.ht.toFixed(), vatRate: b.rate.toFixed(4), vatAmount: b.vat.toFixed(), amountTtc: b.ttc.toFixed(),
      dataStatus: data.dataStatus, source: "manual", createdBy: ctx.userId,
    }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "expense.create", entityType: "expense", entityId: r[0]!.id, after: r[0] });
    return r;
  });
  return row!;
}

/** Suppression logique tracée : la ligne reste en base avec motif, auteur et date. */
export async function deleteExpense(ctx: AccessContext, input: { id: string; reason: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.delete");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error("Un motif de suppression est obligatoire.");
  const [before] = await dbx.select().from(schema.expenseEntries)
    .where(and(eq(schema.expenseEntries.id, input.id), eq(schema.expenseEntries.organizationId, ctx.organizationId), isNull(schema.expenseEntries.deletedAt)));
  if (!before) throw new Error("Charge introuvable.");
  await requireEstablishment(ctx, before.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.expenseEntries).set({ deletedAt: new Date(), deletedBy: ctx.userId, deletionReason: reason.slice(0, 300) })
      .where(eq(schema.expenseEntries.id, input.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "expense.delete", entityType: "expense", entityId: input.id, before, after: { reason } });
  });
}

/** Charges actives dont la période chevauche la fenêtre analysée. */
export async function listExpenses(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.view");
  if (!establishmentIds.length) return [];
  return dbx.select().from(schema.expenseEntries).where(and(
    eq(schema.expenseEntries.organizationId, ctx.organizationId),
    inArray(schema.expenseEntries.establishmentId, establishmentIds),
    isNull(schema.expenseEntries.deletedAt),
    lte(schema.expenseEntries.periodStart, period.to),
    gte(schema.expenseEntries.periodEnd, period.from),
  )).orderBy(desc(schema.expenseEntries.periodStart));
}
