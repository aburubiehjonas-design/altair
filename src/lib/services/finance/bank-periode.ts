import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { classifyTransaction } from "@/lib/bank/cash-rules";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listRules } from "@/lib/services/finance/bank";
import { activeAccount } from "@/lib/services/finance/bank-commun";
import { txCategories, type Rec } from "@/lib/services/finance/cash-position-commun";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane-connexion";

export interface BankMove {
  date: string;
  label: string;
  amount: string;
  category: string | null;
}

/**
 * Toutes les opérations bancaires d'une période, sans page : lues dans Pennylane s'il les donne, sinon dans les relevés
 * importés (même ordre que la page Trésorerie). Jamais les deux : la même opération serait comptée deux fois (C19-326).
 */
export async function bankMoves(
  ctx: AccessContext,
  establishmentId: string,
  period: { from: string; to: string },
  dbx: DB = defaultDb,
): Promise<{ source: "pennylane" | "releves"; moves: BankMove[]; foreign: number }> {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const pl = await getPennylaneSettings(ctx, establishmentId, dbx);
  const read = pl.lastSync.transaction;
  if (pl.hasToken && pl.status !== "disabled" && read && !read.error) {
    const R = schema.pennylaneRecords;
    const [rows, rules] = await Promise.all([
      dbx
        .select({
          date: R.date,
          label: R.label,
          amount: R.amount,
          currency: R.currency,
          raw: sql<Rec["raw"]>`jsonb_build_object('categories', ${R.raw}->'categories')`,
        })
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            eq(R.establishmentId, establishmentId),
            eq(R.kind, "transaction"),
            isNotNull(R.amount),
            gte(R.date, period.from),
            lte(R.date, period.to),
          ),
        )
        .orderBy(desc(R.date), desc(R.externalId)),
      listRules(ctx, dbx),
    ]);
    const euros = rows.filter((r) => !r.currency || r.currency === "EUR");
    return {
      source: "pennylane",
      foreign: rows.length - euros.length,
      moves: euros.map((r) => ({
        date: r.date!,
        label: r.label ?? "Sans libellé",
        amount: r.amount!,
        category: classifyTransaction({ label: r.label, amount: r.amount!, categories: txCategories(r) }, rules)
          .category,
      })),
    };
  }
  const t = schema.bankTransactions;
  const moves = await dbx
    .select({ date: t.bookingDate, label: t.label, amount: t.amount, category: t.category })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        activeAccount(t.accountId),
        gte(t.bookingDate, period.from),
        lte(t.bookingDate, period.to),
      ),
    )
    .orderBy(desc(t.bookingDate), desc(t.createdAt), desc(t.id));
  return { source: "releves", moves, foreign: 0 };
}

/** Dernier relevé importé d'un établissement, tous comptes ouverts confondus ; `null` si aucun. */
export async function lastStatement(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.bankImports,
    a = schema.bankAccounts;
  const [row] = await dbx
    .select({ fileName: i.fileName, at: i.createdAt, from: i.periodFrom, to: i.periodTo, account: a.name })
    .from(i)
    .innerJoin(a, eq(a.id, i.accountId))
    .where(and(eq(i.organizationId, ctx.organizationId), eq(a.establishmentId, establishmentId), isNull(a.archivedAt)))
    .orderBy(desc(i.createdAt))
    .limit(1);
  return row ?? null;
}
