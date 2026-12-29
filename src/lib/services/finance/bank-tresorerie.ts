import { and, eq, isNull, asc, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { type PastTx } from "@/lib/bank/habitual";
import { plannedFlows } from "@/lib/bank/planned";
import { isBankCategory, BANK_CATEGORIES, type Flow, projectBalance } from "@/lib/bank/rules";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { amountStr, isoDate, isUuid, BankError, activeAccount } from "@/lib/services/finance/bank-commun";
import { listAccounts } from "@/lib/services/finance/bank";
import { TX_HISTORY_DAYS } from "@/lib/services/finance/cash-position-commun";
import { unpaidSupplierInvoices } from "@/lib/services/finance/bank-tresorerie-factures";
import { estimatedReceipts } from "@/lib/services/finance/bank-tresorerie-ventes";
import { habitualSide } from "@/lib/services/finance/bank-tresorerie-sorties";
import { sum, treasuryFigures } from "@/lib/services/finance/bank-tresorerie-chiffres";

/* ───────── Flux prévus ───────── */

export const planSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    label: z.string().trim().min(2, "Libellé obligatoire").max(120),
    category: z.string().refine(isBankCategory, "Catégorie invalide"),
    direction: z.enum(["in", "out"]),
    // Zod 4 passe aussi ce contrôle quand le format est déjà refusé : sans garde, « abc » levait une erreur serveur.
    amount: amountStr(false).refine(
      (v) => !/^\d{1,13}(\.\d{1,2})?$/.test(v) || !Money.of(v).isZero(),
      "Montant obligatoire",
    ),
    startDate: isoDate,
    recurrence: z.enum(["once", "weekly", "monthly", "quarterly"]),
    endDate: isoDate
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
  })
  .refine((v) => !v.endDate || v.endDate >= v.startDate, { message: "La fin doit suivre le début." })
  // Un loyer laissé dans « Encaissements carte » (première catégorie de la liste) n'était pas reconnu comme loyer : la
  // prévision le retirait deux fois (C19-190).
  .refine((v) => ["any", v.direction].includes(BANK_CATEGORIES.find((c) => c.code === v.category)?.dir ?? "any"), {
    message: "La catégorie ne va pas avec le sens : choisissez une catégorie de sortie ou d'entrée.",
    path: ["category"],
  });

export async function listPlanItems(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.cashPlanItems;
  return dbx
    .select()
    .from(p)
    .where(and(eq(p.organizationId, ctx.organizationId), eq(p.establishmentId, establishmentId), isNull(p.archivedAt)))
    .orderBy(asc(p.startDate), asc(p.label));
}

export async function savePlanItem(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof planSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const d = planSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const amount = d.direction === "out" ? Money.of(d.amount).negate().toFixed() : Money.of(d.amount).toFixed();
  const values = {
    label: d.label,
    category: d.category,
    amount,
    startDate: d.startDate,
    recurrence: d.recurrence,
    endDate: d.endDate,
  };
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new BankError("Flux introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(schema.cashPlanItems)
        .where(
          and(
            eq(schema.cashPlanItems.id, id),
            eq(schema.cashPlanItems.organizationId, ctx.organizationId),
            isNull(schema.cashPlanItems.archivedAt),
          ),
        )
        .for("update");
      if (!before || before.establishmentId !== d.establishmentId)
        throw new BankError("Flux introuvable.", { code: "introuvable" });
      const [row] = await tx
        .update(schema.cashPlanItems)
        .set(values)
        .where(eq(schema.cashPlanItems.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cash_plan.update",
        entityType: "cash_plan_item",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const nouveau = {
      ...values,
      organizationId: ctx.organizationId,
      establishmentId: d.establishmentId,
      createdBy: ctx.userId,
    };
    // Envoyé deux fois, le même flux était prévu deux fois et comptait double dans la trésorerie (C19-505).
    const deja = await dejaSaisi(tx, schema.cashPlanItems, `flux:${ctx.organizationId}`, {
      ...nouveau,
      archivedAt: null,
    });
    if (deja) return deja;
    const [row] = await tx.insert(schema.cashPlanItems).values(nouveau).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cash_plan.create",
      entityType: "cash_plan_item",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function archivePlanItem(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(id)) throw new BankError("Flux introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select()
    .from(schema.cashPlanItems)
    .where(and(eq(schema.cashPlanItems.id, id), eq(schema.cashPlanItems.organizationId, ctx.organizationId)));
  if (!p) throw new BankError("Flux introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, p.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    // Retiré deux fois (deux onglets) : la première date et une seule ligne au journal restent (C12-184).
    const removed = await tx
      .update(schema.cashPlanItems)
      .set({ archivedAt: new Date() })
      .where(and(eq(schema.cashPlanItems.id, id), isNull(schema.cashPlanItems.archivedAt)))
      .returning({ id: schema.cashPlanItems.id });
    if (!removed.length) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cash_plan.archive",
      entityType: "cash_plan_item",
      entityId: id,
      before: p,
    });
  });
}

/* ───────── Trésorerie ───────── */

/** Opérations des relevés importés entre deux dates, pour reconnaître les sorties habituelles. */
export async function statementHistory(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<PastTx[]> {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.bankTransactions;
  const rows = await dbx
    .select({ date: t.bookingDate, amount: t.amount, category: t.category, invoiceId: t.purchaseInvoiceId })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.bookingDate, from),
        lte(t.bookingDate, to),
        activeAccount(t.accountId),
      ),
    );
  return rows.map((r) => ({ date: r.date, amount: r.amount, category: r.category, invoiced: !!r.invoiceId }));
}

/**
 * Trésorerie d'un établissement : solde des comptes, prévision sur `horizon` jours (7, 30, 90 ou 365),
 * factures à payer, flux prévus et encaissements de ventes estimés (moyenne par jour de la semaine des 8 dernières semaines de relevés).
 */
export async function treasury(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  horizon: number,
  opts: { includeSales?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const isDemo = !!(
    await dbx
      .select({ d: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId))
  )[0]?.d;
  const accounts = await listAccounts(ctx, establishmentId, {}, dbx);
  const days = [7, 30, 90, 365].includes(horizon) ? horizon : 30;
  const end = addDays(today, days - 1);
  if (!accounts.length) return { accounts, days, hasData: false as const, establishment: est.name };
  const start = Money.sum(accounts.map((a) => Money.of(a.balance))).toFixed();
  const lastOp =
    accounts
      .map((a) => a.lastOperation)
      .filter((x): x is string => !!x)
      .sort()
      .at(-1) ?? null;
  const since = accounts.map((a) => a.account.openingDate).sort()[0]!;
  const { invoiceFlows, credits, credited } = await unpaidSupplierInvoices(
    ctx,
    establishmentId,
    { today, end, since },
    dbx,
  );
  const plans = await listPlanItems(ctx, establishmentId, dbx);
  const { salesFlows, salesNote } = await estimatedReceipts(
    ctx,
    establishmentId,
    { today, days, lastOp, include: opts.includeSales !== false },
    dbx,
  );
  const past =
    plans.length || salesFlows.length
      ? await statementHistory(ctx, establishmentId, addDays(today, -TX_HISTORY_DAYS), today, dbx)
      : [];
  // C12-182, C12-183 : un flux déjà passé en banque est dans le solde ; une sortie pas encore lue reste à compter.
  const flowsDue = plannedFlows(plans, past, today, end);
  const planFlows: Flow[] = flowsDue.flows.map((f) => ({
    date: f.date,
    amount: Money.of(f.item.amount).toFixed(),
    label: f.late ? `${f.item.label} (pas encore lu en banque)` : f.item.label,
    kind: "prevu" as const,
    ref: f.item.id,
  }));

  // C19-019 : les encaissements estimés ne vont jamais sans les sorties habituelles, comme sur la page Trésorerie.
  const habitual = salesFlows.length
    ? habitualSide(past, plans, flowsDue, invoiceFlows, today, end)
    : { habitualFlows: [], missingOutflows: [], planNotes: [] };
  const { habitualFlows, missingOutflows } = habitual;
  const planNotes = [...flowsDue.notes, ...habitual.planNotes];

  const proj = projectBalance(start, today, days, [...invoiceFlows, ...planFlows, ...salesFlows, ...habitualFlows]);
  const threshold = Money.sum(accounts.map((a) => Money.of(a.account.alertThreshold)));
  const breach = proj.series.find((s) => Money.of(s.balance).compare(threshold) < 0) ?? null;
  const figures = treasuryFigures({
    accounts,
    today,
    end,
    days,
    since,
    start,
    lastOp,
    isDemo,
    proj,
    breach,
    invoiceFlows,
    salesFlows,
    salesNote,
    planNotes,
    missingOutflows,
    credited,
  });
  return {
    accounts,
    days,
    hasData: true as const,
    establishment: est.name,
    today,
    end,
    start,
    figures,
    series: proj.series,
    low: proj.low,
    breach,
    threshold: threshold.toFixed(),
    invoices: invoiceFlows.sort((a, b) => a.date.localeCompare(b.date)),
    plans: planFlows.sort((a, b) => a.date.localeCompare(b.date)),
    salesTotal: salesFlows.length ? sum(salesFlows) : null,
    salesNote,
    missingOutflows,
    planNotes,
    credits: credits.map((u) => ({
      id: u.id,
      supplier: u.supplier,
      number: u.number,
      date: u.invoiceDate,
      amount: u.totalTtc,
    })),
    habitualTotal: habitualFlows.length ? sum(habitualFlows) : null,
    totals: {
      invoices: sum(invoiceFlows),
      planIn: sum(planFlows.filter((f) => !Money.of(f.amount).isNegative())),
      planOut: sum(planFlows.filter((f) => Money.of(f.amount).isNegative())),
    },
  };
}

/** Répartition des opérations d'une période par catégorie (entrées et sorties). */
export async function categoryBreakdown(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.bankTransactions;
  const rows = await dbx
    .select({ category: t.category, total: sql<string>`sum(${t.amount})::text`, n: sql<number>`count(*)::int` })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.bookingDate, from),
        lte(t.bookingDate, to),
        activeAccount(t.accountId),
      ),
    )
    .groupBy(t.category);
  const order = new Map<string, number>(BANK_CATEGORIES.map((c, k) => [c.code, k]));
  return rows.sort((a, b) => (order.get(a.category ?? "") ?? 99) - (order.get(b.category ?? "") ?? 99));
}
