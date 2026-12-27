import { cache } from "react";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { accord, pluriel } from "@/lib/format/pluriel";
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_CODES,
  Money,
  RECURRENCE_CODES,
  addDays,
  dedupPurchaseWindow,
  detectDoubleCounting,
  expandExpenses,
  firstOccurrenceEnd,
  fromHT,
  isDedupCategory,
  isPurchaseLikeCategory,
  parseVatRate,
  type CogsPurchaseInput,
  type DataStatus,
  type DoubleCountDecision,
  type DoubleCountFlag,
  type ExpenseCategory,
  type ExpenseForDedup,
  type ExpenseInput,
  type Period,
  type Recurrence,
} from "@/lib/finance";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import type { AltairPurchaseDoc } from "@/lib/pennylane/categories";
import { deliveredOrderOf, stockEntryDate } from "@/lib/services/purchasing/stock-entry-date";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError, NotFoundError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
// Deux décimales au plus : « 1.200 » (point des milliers) devenait 1,20 € sans rien dire.
const decimalStr = z
  .string()
  .trim()
  .transform((v) => typedNumber(v))
  .refine(
    (v) => /^\d{1,13}(\.\d{1,2})?$/.test(v),
    "Montant positif invalide (ex. 1250,00, sans point pour les milliers)",
  );

export const expenseSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    category: z.enum(EXPENSE_CATEGORY_CODES),
    label: z.string().trim().min(2, "Libellé obligatoire").max(160),
    supplier: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((v) => v || null),
    periodStart: isoDate,
    /** Ignorée pour une charge récurrente : la fin de la première échéance est calculée. */
    periodEnd: z
      .string()
      .optional()
      .transform((v) => v?.trim() || null),
    amountHt: decimalStr,
    vatRate: z.string().trim().min(1, "Taux de TVA obligatoire"),
    dataStatus: z.enum(["real_unvalidated", "provisional", "estimated", "forecast"]),
    /** none : montant pour la période saisie ; sinon montant HT par échéance (FIN-ALLOC-003). */
    recurrence: z.enum(RECURRENCE_CODES).default("none"),
    recurrenceUntil: z
      .string()
      .optional()
      .transform((v) => v?.trim() || null),
  })
  .superRefine((v, c) => {
    const ok = (d: string | null) => d === null || isCalendarDay(d);
    if (v.recurrence === "none") {
      if (!v.periodEnd || !ok(v.periodEnd))
        c.addIssue({
          code: "custom",
          message: "Date incomplète : choisissez le jour, le mois et l'année.",
          path: ["periodEnd"],
        });
      else if (v.periodStart > v.periodEnd)
        c.addIssue({ code: "custom", message: "La fin de période doit suivre le début", path: ["periodEnd"] });
      if (v.recurrenceUntil)
        c.addIssue({
          code: "custom",
          message: "Une date de fin de récurrence ne s'applique qu'à une charge récurrente",
          path: ["recurrenceUntil"],
        });
    } else if (!ok(v.recurrenceUntil))
      c.addIssue({
        code: "custom",
        message: "Date incomplète : choisissez le jour, le mois et l'année.",
        path: ["recurrenceUntil"],
      });
    else if (v.recurrenceUntil && v.recurrenceUntil < v.periodStart)
      c.addIssue({
        code: "custom",
        message: "La fin de récurrence doit suivre la première échéance",
        path: ["recurrenceUntil"],
      });
  });

/** Avertissement de double comptage (K-020) : nul si la catégorie ne recoupe pas les factures d'achat. */
export type DoubleCountWarning = { category: ExpenseCategory; purchaseInvoices: number; message: string };

export async function createExpense(ctx: AccessContext, input: z.input<typeof expenseSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  const data = expenseSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const b = fromHT(Money.of(data.amountHt), parseVatRate(data.vatRate));
  const periodEnd =
    data.recurrence === "none" ? data.periodEnd! : firstOccurrenceEnd(data.periodStart, data.recurrence);
  // Mois clos (FIN-004) : la charge, ou chaque occurrence d'une charge récurrente, ne peut pas y tomber.
  await assertPeriodOpen(dbx, ctx.organizationId, data.establishmentId, {
    from: data.periodStart,
    to: data.recurrence === "none" ? periodEnd : (data.recurrenceUntil ?? "9999-12-31"),
  });
  const saisie = {
    organizationId: ctx.organizationId,
    establishmentId: data.establishmentId,
    category: data.category,
    label: data.label,
    supplier: data.supplier,
    periodStart: data.periodStart,
    periodEnd,
    amountHt: b.ht.toFixed(),
    vatRate: b.rate.toFixed(4),
    vatAmount: b.vat.toFixed(),
    amountTtc: b.ttc.toFixed(),
    dataStatus: data.dataStatus,
    source: "manual" as const,
    recurrence: data.recurrence,
    recurrenceUntil: data.recurrence === "none" ? null : data.recurrenceUntil,
    createdBy: ctx.userId,
  };
  const [row] = await dbx.transaction(async (tx) => {
    // Une charge envoyée deux fois compterait double dans le bénéfice.
    const deja = await dejaSaisi(tx, schema.expenseEntries, `charge:${data.establishmentId}`, {
      ...saisie,
      deletedAt: null,
    });
    if (deja) return [deja];
    const r = await tx.insert(schema.expenseEntries).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "expense.create",
      entityType: "expense",
      entityId: r[0]!.id,
      after: r[0],
    });
    return r;
  });
  return row!;
}

/** Suppression logique tracée : la ligne reste en base avec motif, auteur et date. */
export async function deleteExpense(ctx: AccessContext, input: { id: string; reason: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.delete");
  const reason = motifSaisi(input.reason);
  if (reason.length < 3) throw new DomainError("Un motif de suppression est obligatoire.");
  if (!isUuid(input.id)) throw new NotFoundError("Charge introuvable.");
  const [before] = await dbx
    .select()
    .from(schema.expenseEntries)
    .where(
      and(
        eq(schema.expenseEntries.id, input.id),
        eq(schema.expenseEntries.organizationId, ctx.organizationId),
        isNull(schema.expenseEntries.deletedAt),
      ),
    );
  if (!before) throw new NotFoundError("Charge introuvable.");
  await requireEstablishment(ctx, before.establishmentId, dbx);
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, {
    from: before.periodStart,
    to: before.recurrence === "none" ? before.periodEnd : (before.recurrenceUntil ?? "9999-12-31"),
  });
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.expenseEntries)
      .set({ deletedAt: new Date(), deletedBy: ctx.userId, deletionReason: reason.slice(0, 300) })
      .where(eq(schema.expenseEntries.id, input.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "expense.delete",
      entityType: "expense",
      entityId: input.id,
      before,
      after: { reason },
    });
  });
}

export class StopExpenseError extends DomainError {}

/**
 * Arrête une charge récurrente (C19-047) : dernier jour compté, les échéances passées restent dans le résultat. Avant, il
 * fallait la supprimer, ce qui l'effaçait aussi des mois passés, et c'était impossible dès qu'un mois était clôturé.
 * Un nouveau montant (loyer révisé) : arrêter l'ancienne la veille, puis saisir la nouvelle. Seuls les jours qui changent
 * doivent être dans des mois ouverts. Droit « expenses.delete », tracé.
 */
export async function stopExpense(ctx: AccessContext, input: { id: string; lastDay: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.delete");
  const x = schema.expenseEntries;
  if (!z.string().uuid().safeParse(input.id).success)
    throw new StopExpenseError("Charge introuvable.", { code: "introuvable" });
  if (!isCalendarDay(input.lastDay)) throw new StopExpenseError("Indiquez le dernier jour compté.");
  const [before] = await dbx
    .select()
    .from(x)
    .where(and(eq(x.id, input.id), eq(x.organizationId, ctx.organizationId), isNull(x.deletedAt)));
  if (!before) throw new StopExpenseError("Charge introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  if (before.recurrence === "none") throw new StopExpenseError("Cette charge ne se répète pas : rien à arrêter.");
  if (input.lastDay < before.periodStart)
    throw new StopExpenseError(
      `Cette charge commence le ${before.periodStart.split("-").reverse().join("/")} : le dernier jour ne peut pas être avant. Pour l'enlever entièrement, supprimez-la.`,
    );
  const until = before.recurrenceUntil;
  if (until === input.lastDay) return;
  // Jours dont le montant change : entre l'ancienne fin et la nouvelle, à partir du lendemain de la plus proche.
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, {
    from: addDays(until !== null && until < input.lastDay ? until : input.lastDay, 1),
    to: until === null ? "9999-12-31" : until > input.lastDay ? until : input.lastDay,
  });
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(x)
      .set({ recurrenceUntil: input.lastDay })
      .where(and(eq(x.id, before.id), eq(x.organizationId, ctx.organizationId), isNull(x.deletedAt)))
      .returning({ id: x.id });
    if (!done.length) throw new StopExpenseError("Charge introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "expense.stop",
      entityType: "expense",
      entityId: before.id,
      before: { recurrenceUntil: until },
      after: { recurrenceUntil: input.lastDay },
    });
  });
}

/**
 * Charges actives qui touchent la fenêtre analysée : période qui la chevauche, ou charge récurrente
 * commencée avant sa fin et pas encore terminée à son début.
 */
export async function listExpenses(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "expenses.view");
  if (!establishmentIds.length) return [];
  const x = schema.expenseEntries;
  return dbx
    .select()
    .from(x)
    .where(
      and(
        eq(x.organizationId, ctx.organizationId),
        inArray(x.establishmentId, establishmentIds),
        isNull(x.deletedAt),
        // Salaires et cotisations : à qui lit le coût du travail (C13-112, C13-123), ou à la personne qui les a notés.
        seesLaborCost(ctx) ? undefined : or(ne(x.category, "payroll"), eq(x.createdBy, ctx.userId)),
        lte(x.periodStart, period.to),
        or(
          gte(x.periodEnd, period.from),
          and(ne(x.recurrence, "none"), or(isNull(x.recurrenceUntil), gte(x.recurrenceUntil, period.from))),
        ),
      ),
    )
    .orderBy(desc(x.periodStart));
}

/** Charges de la fenêtre prêtes pour le moteur : les récurrentes sont déroulées en échéances (FIN-ALLOC-003). */
export async function expenseInputs(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<ExpenseInput[]> {
  return (await expenseInputsForDedup(ctx, establishmentIds, period, dbx)).map(
    ({ supplier: _s, decision: _d, label: _l, ...e }) => e,
  );
}

/** Échéances de la fenêtre avec établissement, fournisseur et décision de double comptage (FIN-RESULT-002). */
export async function expenseInputsForDedup(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<ExpenseForDedup[]> {
  const rows = await listExpenses(ctx, establishmentIds, period, dbx);
  const meta = new Map(
    rows.map((e) => [
      e.id,
      {
        establishmentId: e.establishmentId,
        supplier: e.supplier,
        decision: (e.doubleCountDecision as DoubleCountDecision | null) ?? null,
        label: e.label,
      },
    ]),
  );
  return expandExpenses(
    rows.map((e) => ({
      id: e.id,
      establishmentId: e.establishmentId,
      category: e.category as ExpenseCategory,
      periodStart: e.periodStart,
      periodEnd: e.periodEnd,
      amountHt: e.amountHt,
      status: e.dataStatus as DataStatus,
      recurrence: e.recurrence as Recurrence,
      recurrenceUntil: e.recurrenceUntil,
    })),
    period,
  ).map((e) => ({ ...e, ...meta.get(e.id)! }));
}

/**
 * Achats nets par pièce et par catégorie (HT signé : avoir négatif), pièces annulées exclues, datés du jour de la facture,
 * filtrés sur l'organisation. Base du coût des marchandises (FIN-RESULT-001) et du double comptage (FIN-RESULT-002).
 * `withDeliveries` : ajoute les pièces datées hors de la période mais livrées dedans (coût des marchandises, C19-216).
 * Interne aux services : l'appelant vérifie la permission et le périmètre d'établissements.
 */
export async function queryPurchaseLines(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
  opts: { withDeliveries?: boolean } = {},
): Promise<readonly CogsPurchaseInput[]> {
  if (!establishmentIds.length) return [];
  // Une période n'est relue que si une facture, une ligne ou un fournisseur a changé.
  if (dbx !== defaultDb) return purchaseLinesUncached(ctx, establishmentIds, period, dbx, opts);
  const org = ctx.organizationId,
    ids = [...establishmentIds].sort();
  return KEPT_LINES.lire(
    `${org}|${ids.join(",")}|${period.from}|${period.to}|${opts.withDeliveries ? 1 : 0}`,
    () => linesPrint(org, Boolean(opts.withDeliveries)),
    () => purchaseLinesUncached(ctx, ids, period, dbx, opts),
  );
}

/** Empreinte des achats de l'organisation (commandes : seules les reçues comptent), relue à chaque page, une seule fois par page (plusieurs périodes la demandent). */
const linesPrint = cache((org: string, withDeliveries: boolean) =>
  empreinteDe(defaultDb, [
    { suivie: "purchase_invoices", org },
    { suivie: "purchase_invoice_lines", org },
    { suivie: "suppliers", org },
    // La catégorie d'un produit décide de celle de ses achats entre deux inventaires (C19-390).
    { table: schema.purchaseItems, where: eq(schema.purchaseItems.organizationId, org) },
    // Le motif d'un avoir décide de son jour d'entrée en stock (neverDelivered).
    { table: schema.creditRequestLines, where: eq(schema.creditRequestLines.organizationId, org) },
    ...(withDeliveries ? [{ suivie: "purchase_orders" as const, org, recues: true }] : []),
  ]),
);
const KEPT_LINES = new LectureGardee<readonly CogsPurchaseInput[]>((v) => v.length, 60_000);

async function purchaseLinesUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
  opts: { withDeliveries?: boolean } = {},
): Promise<CogsPurchaseInput[]> {
  const i = schema.purchaseInvoices,
    l = schema.purchaseInvoiceLines;
  const rows = await dbx
    .select({
      invoiceId: i.id,
      establishmentId: i.establishmentId,
      kind: i.kind,
      date: i.invoiceDate,
      stockDate: sql<string>`(${stockEntryDate()})::text`,
      status: i.dataStatus,
      category: l.category,
      itemCategory: schema.purchaseItems.category,
      lineHt: l.lineHt,
      supplier: schema.suppliers.name,
      number: i.invoiceNumber,
      totalHt: i.totalHt,
    })
    .from(l)
    .innerJoin(i, eq(i.id, l.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
    .leftJoin(schema.purchaseOrders, deliveredOrderOf())
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, l.itemId))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(l.organizationId, ctx.organizationId),
        inArray(i.establishmentId, establishmentIds),
        or(
          and(gte(i.invoiceDate, period.from), lte(i.invoiceDate, period.to)),
          opts.withDeliveries
            ? and(
                gte(schema.purchaseOrders.receivedDate, period.from),
                lte(schema.purchaseOrders.receivedDate, period.to),
              )
            : undefined,
        ),
        isNull(i.cancelledAt),
      ),
    );
  const grouped = new Map<string, CogsPurchaseInput & { total: Money }>();
  for (const r of rows) {
    const amount = r.kind === "credit_note" ? Money.of(r.lineHt).negate() : Money.of(r.lineHt);
    const stockCategory = (r.itemCategory ?? r.category) as ExpenseCategory;
    const key = `${r.invoiceId}:${r.category}:${stockCategory}:${r.stockDate}`;
    const cur = grouped.get(key);
    if (cur) {
      cur.total = cur.total.add(amount);
      continue;
    }
    grouped.set(key, {
      invoiceId: r.invoiceId,
      establishmentId: r.establishmentId,
      category: r.category as ExpenseCategory,
      date: r.date,
      ...(r.stockDate !== r.date && { stockDate: r.stockDate }),
      ...(stockCategory !== r.category && { stockCategory }),
      amountHt: "0",
      supplier: r.supplier,
      status: r.status as DataStatus,
      number: r.number,
      invoiceTotalHt: r.kind === "credit_note" ? Money.of(r.totalHt).negate().toFixed() : r.totalHt,
      total: amount,
    });
  }
  return [...grouped.values()].map(({ total, ...p }) => ({ ...p, amountHt: total.toFixed() }));
}

/**
 * En-têtes des factures d'achat ALTAIR d'une fenêtre (FIN-001), pour le seul rapprochement avec Pennylane : la fenêtre est
 * celle des pièces Pennylane lues (jusqu'à 11 mois avant, pour l'étalement), pas celle du coût des marchandises. Un avoir
 * porte un total négatif. Interne : l'appelant a vérifié « finance.view » et les établissements.
 */
export async function purchaseDocHeaders(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
): Promise<readonly AltairPurchaseDoc[]> {
  if (!establishmentIds.length) return [];
  if (dbx !== defaultDb) return purchaseDocHeadersUncached(ctx, establishmentIds, period, dbx);
  const org = ctx.organizationId,
    ids = [...establishmentIds].sort();
  // Même empreinte que les achats de la page : elle couvre les factures et les fournisseurs, sans requête de plus.
  return KEPT_DOCS.lire(
    `${org}|${ids.join(",")}|${period.from}|${period.to}`,
    () => linesPrint(org, true),
    () => purchaseDocHeadersUncached(ctx, ids, period, dbx),
  );
}
const KEPT_DOCS = new LectureGardee<readonly AltairPurchaseDoc[]>((v) => v.length, 60_000);
async function purchaseDocHeadersUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
): Promise<readonly AltairPurchaseDoc[]> {
  const i = schema.purchaseInvoices;
  const rows = await dbx
    .select({
      invoiceId: i.id,
      establishmentId: i.establishmentId,
      kind: i.kind,
      date: i.invoiceDate,
      supplier: schema.suppliers.name,
      number: i.invoiceNumber,
      totalHt: i.totalHt,
    })
    .from(i)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        inArray(i.establishmentId, establishmentIds),
        gte(i.invoiceDate, period.from),
        lte(i.invoiceDate, period.to),
        isNull(i.cancelledAt),
      ),
    );
  return rows.map((r) => ({
    invoiceId: r.invoiceId,
    establishmentId: r.establishmentId,
    date: r.date,
    supplier: r.supplier,
    number: r.number,
    totalHt: r.totalHt === null ? null : r.kind === "credit_note" ? Money.of(r.totalHt).negate().toFixed() : r.totalHt,
  }));
}

/** Signalements de double comptage des charges de la fenêtre (page Charges), par id de charge. */
export async function doubleCountFlags(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<Map<string, DoubleCountFlag>> {
  assertPermission(ctx, "expenses.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const expenses = await expenseInputsForDedup(ctx, establishmentIds, period, dbx);
  const purchases = await queryPurchaseLines(ctx, establishmentIds, dedupPurchaseWindow(expenses, period), dbx);
  return new Map(detectDoubleCounting(expenses, purchases, period).flags.map((f) => [f.expenseId, f]));
}

export class DoubleCountDecisionError extends DomainError {}

/** Avertissement à la saisie d'une charge « salaires et cotisations » (FIN-PAYROLL-003). */
export const PAYROLL_CHARGE_WARNING =
  "« Salaires et cotisations » : ALTAIR estime déjà la masse salariale chargée à partir du planning publié, des pointages et des contrats. Sur les jours couverts par cette charge, la charge remplace l'estimation (elle fait foi), sauf si vous indiquez dans Finance › Résultat qu'elle « s'ajoute à l'estimation » (prime, mutuelle, médecine du travail…). Rien n'est supprimé.";

/**
 * Décision de l'utilisateur sur une charge suspecte de double comptage (FIN-RESULT-002) : « keep » la remet dans le résultat
 * estimé, « exclude » confirme l'exclusion, null revient au traitement par défaut (exclue tant qu'une facture la recoupe).
 * Charge « salaires et cotisations » (FIN-PAYROLL-003) : null = la charge remplace la masse salariale estimée des jours
 * qu'elle couvre, « keep » = elle s'y ajoute (prime, mutuelle…), « exclude » = elle est exclue et l'estimation retenue.
 * Les montants ne changent jamais (trigger 0001) ; la décision est tracée dans le journal d'audit.
 */
export async function setDoubleCountDecision(
  ctx: AccessContext,
  input: { id: string; decision: DoubleCountDecision | null; reason?: string },
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "expenses.create");
  if (input.decision !== null && input.decision !== "keep" && input.decision !== "exclude")
    throw new DoubleCountDecisionError("Décision inconnue.");
  if (!z.string().uuid().safeParse(input.id).success)
    throw new DoubleCountDecisionError("Charge introuvable.", { code: "introuvable" });
  const x = schema.expenseEntries;
  const [before] = await dbx
    .select()
    .from(x)
    .where(and(eq(x.id, input.id), eq(x.organizationId, ctx.organizationId), isNull(x.deletedAt)));
  if (!before || (before.category === "payroll" && before.createdBy !== ctx.userId && !seesLaborCost(ctx)))
    throw new DoubleCountDecisionError("Charge introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, {
    from: before.periodStart,
    to: before.recurrence === "none" ? before.periodEnd : (before.recurrenceUntil ?? "9999-12-31"),
  });
  if (!isDedupCategory(before.category))
    throw new DoubleCountDecisionError(
      "Seules les charges « achats alimentaires », « boissons » ou « salaires et cotisations » peuvent recouper un calcul d'ALTAIR (factures d'achat ou masse salariale estimée).",
    );
  const reason = input.reason?.trim().slice(0, 300) || null;
  await dbx.transaction(async (tx) => {
    const [after] = await tx
      .update(x)
      .set({
        doubleCountDecision: input.decision,
        doubleCountDecidedBy: input.decision ? ctx.userId : null,
        doubleCountDecidedAt: input.decision ? new Date() : null,
      })
      .where(and(eq(x.id, input.id), eq(x.organizationId, ctx.organizationId)))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "expense.double_count_decision",
      entityType: "expense",
      entityId: input.id,
      before: {
        doubleCountDecision: before.doubleCountDecision,
        doubleCountDecidedBy: before.doubleCountDecidedBy,
        doubleCountDecidedAt: before.doubleCountDecidedAt,
      },
      after: {
        doubleCountDecision: after!.doubleCountDecision,
        doubleCountDecidedAt: after!.doubleCountDecidedAt,
        reason,
      },
    });
  });
}

/**
 * Risque de double comptage avec les factures d'achat (K-020) : une charge « achats alimentaires » ou
 * « boissons » recoupe ce que le module Achats compte déjà. L'avertissement est renforcé quand des factures
 * de la même catégorie existent pour l'établissement sur la période couverte par la charge.
 */
export async function doubleCountWarning(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    category: string;
    periodStart: string;
    periodEnd: string | null;
    recurrence?: string;
    recurrenceUntil?: string | null;
  },
  dbx: DB = defaultDb,
): Promise<DoubleCountWarning | null> {
  assertPermission(ctx, "expenses.view");
  if (input.category === "payroll") {
    await requireEstablishment(ctx, input.establishmentId, dbx);
    return { category: "payroll", purchaseInvoices: 0, message: PAYROLL_CHARGE_WARNING };
  }
  if (!isPurchaseLikeCategory(input.category)) return null;
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const recurring = input.recurrence && input.recurrence !== "none";
  const to = recurring ? (input.recurrenceUntil ?? null) : input.periodEnd;
  // Même critère que detectDoubleCounting : factures (hors avoirs et pièces nettes nulles ou négatives) de la catégorie,
  // du même établissement, datées dans la période de la charge.
  const lines = await queryPurchaseLines(
    ctx,
    [input.establishmentId],
    { from: input.periodStart, to: to ?? "9999-12-31" },
    dbx,
  );
  const n = new Set(
    lines
      .filter(
        (p) => p.category === input.category && !Money.of(p.amountHt).isNegative() && !Money.of(p.amountHt).isZero(),
      )
      .map((p) => p.invoiceId),
  ).size;
  const label = EXPENSE_CATEGORIES.find((c) => c.code === input.category)?.label ?? input.category;
  const message =
    n > 0
      ? recurring
        ? `Double comptage probable : ${pluriel(n, "facture")} d'achat « ${label} » ${accord(n, "existe", "existent")} déjà sur la durée de cette charge récurrente et ${accord(n, "est comptée", "sont comptées")} dans le résultat estimé. Chaque échéance dont la période contient ${accord(n, "cette facture", "une de ces factures")} sera exclue du résultat estimé tant que vous n'avez pas confirmé qu'il s'agit d'un autre achat.`
        : `Double comptage probable : ${pluriel(n, "facture")} d'achat « ${label} » ${accord(n, "existe", "existent")} déjà sur cette période et ${accord(n, "est comptée", "sont comptées")} dans le résultat estimé. Cette charge sera exclue du résultat estimé tant que vous n'avez pas confirmé qu'il s'agit d'un autre achat.`
      : `« ${label} » : ces achats sont aussi comptés via le module Achats. Si une facture « ${label} » est saisie dans Achats sur la même période, cette charge sera signalée et exclue automatiquement du résultat estimé (double comptage), sans être supprimée.`;
  return { category: input.category as ExpenseCategory, purchaseInvoices: n, message };
}
