import { pluriel } from "@/lib/format/pluriel";
import { and, eq, isNull, asc, gte, lte, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, type Figure } from "@/lib/finance";
import {
  type PastTx,
  readUntil,
  habitualOutflows,
  plannedOver,
  upcomingPurchases,
  ESSENTIAL_CATEGORIES,
} from "@/lib/bank/habitual";
import { applySupplierCredits, creditSuffix, creditNotes } from "@/lib/bank/supplier-credits";
import {
  isBankCategory,
  BANK_CATEGORIES,
  type Flow,
  occurrences,
  bankCategoryLabel,
  projectBalance,
} from "@/lib/bank/rules";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { amountStr, isoDate, isUuid, BankError, activeAccount } from "@/lib/services/finance/bank-commun";
import { listAccounts } from "@/lib/services/finance/bank";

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
        .where(and(eq(schema.cashPlanItems.id, id), eq(schema.cashPlanItems.organizationId, ctx.organizationId)));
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
    const [row] = await tx
      .insert(schema.cashPlanItems)
      .values({
        ...values,
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        createdBy: ctx.userId,
      })
      .returning();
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
    await tx.update(schema.cashPlanItems).set({ archivedAt: new Date() }).where(eq(schema.cashPlanItems.id, id));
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

const baseFigure = (
  key: string,
  label: string,
  value: string | null,
  from: string,
  to: string,
  status: Figure["status"],
  formula: string,
  sources: string[],
  extra: Partial<Figure> = {},
): Figure => ({
  key,
  label,
  value,
  unit: "EUR",
  status,
  reliability: value === null ? "none" : status === "forecast" ? "low" : "medium",
  formula,
  sources,
  period: { from, to },
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
  ...extra,
});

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
  const lastImport =
    accounts
      .map((a) => a.lastImport)
      .filter((x): x is Date => !!x)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const lastOp =
    accounts
      .map((a) => a.lastOperation)
      .filter((x): x is string => !!x)
      .sort()
      .at(-1) ?? null;
  const since = accounts.map((a) => a.account.openingDate).sort()[0]!;

  // Factures fournisseurs à payer (depuis l'ouverture du premier compte) : échéance, sinon date + délai du fournisseur, sinon + 30 jours.
  const i = schema.purchaseInvoices;
  const unpaid = await dbx
    .select({
      id: i.id,
      number: i.invoiceNumber,
      kind: i.kind,
      totalTtc: i.totalTtc,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate,
      supplierId: i.supplierId,
      supplier: schema.suppliers.name,
      terms: schema.suppliers.paymentTermsDays,
    })
    .from(i)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        isNull(i.cancelledAt),
        isNull(i.paidAt),
        gte(i.invoiceDate, addDays(since, -120)),
        sql`not exists (select 1 from ${schema.bankTransactions} bt where bt.purchase_invoice_id = ${i.id})`,
      ),
    )
    .orderBy(asc(i.invoiceDate));
  // C19-017 : un avoir diminue les factures à payer du même fournisseur, il n'est jamais une entrée d'argent.
  const dueOf = (u: (typeof unpaid)[number]) => u.dueDate ?? addDays(u.invoiceDate, u.terms ?? 30);
  const openBills = unpaid.filter((u) => u.kind !== "credit_note" && dueOf(u) >= since);
  const credits = unpaid.filter((u) => u.kind === "credit_note");
  const credited = applySupplierCredits(
    openBills.map((u) => ({ id: u.id, supplier: u.supplierId, due: dueOf(u), amount: Money.of(u.totalTtc) })),
    credits.map((u) => ({
      supplier: u.supplierId,
      number: u.number,
      date: u.invoiceDate,
      amount: Money.of(u.totalTtc),
    })),
  );
  const invoiceFlows: (Flow & { overdue: boolean; supplier: string; id: string })[] = openBills
    .map((u) => ({
      id: u.id,
      date: dueOf(u),
      amount: credited.rest.get(u.id)!.negate().toFixed(),
      label: `${u.supplier} · facture ${u.number}${creditSuffix(credited.usedOn.get(u.id))}`,
      kind: "facture" as const,
      ref: u.id,
      overdue: dueOf(u) < today,
      supplier: u.supplier,
    }))
    .filter((f) => f.date <= end && !Money.of(f.amount).isZero());

  const plans = await listPlanItems(ctx, establishmentId, dbx);
  const planFlows: Flow[] = plans.flatMap((p) =>
    occurrences(p, today, end).map((d) => ({
      date: d,
      amount: Money.of(p.amount).toFixed(),
      label: p.label,
      kind: "prevu" as const,
      ref: p.id,
    })),
  );

  // Encaissements de ventes estimés : moyenne par jour de la semaine sur 8 semaines (catégories « ventes »), seulement avec 4 semaines d'historique.
  const t = schema.bankTransactions;
  // Relevé en retard : la moyenne s'arrête au dernier jour lu (C19-120), sinon les jours pas encore importés comptent pour 0 €.
  const readTo = readUntil(lastOp ? [lastOp] : [], today);
  const histFrom = addDays(readTo, -56);
  const received = await dbx
    .select({ d: t.bookingDate, total: sql<string>`sum(${t.amount})::text` })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.bookingDate, histFrom),
        lte(t.bookingDate, today),
        inArray(t.category, ["ventes_cb", "ventes_especes", "ventes_autres"]),
        sql`${t.amount} > 0`,
        activeAccount(t.accountId),
      ),
    )
    .groupBy(t.bookingDate);
  const hist = received.filter((h) => h.d < readTo);
  // Encaissements du jour déjà lus : ils sont dans le solde (C19-253).
  const todaySales = Money.of(received.find((h) => h.d === today)?.total ?? "0");
  const histDays = hist.length ? (Date.parse(readTo) - Date.parse(hist.map((h) => h.d).sort()[0]!)) / 86_400_000 : 0;
  const salesFlows: Flow[] = [];
  let salesNote: string | null = null;
  if (opts.includeSales !== false && histDays >= 28) {
    // Semaines entières seulement (C19-002) : sinon un jour de semaine compte une fois de plus que le diviseur.
    const weeks = Math.floor(Math.min(56, histDays) / 7);
    const byWeekday = new Map<number, Money>();
    for (const h of hist.filter((x) => x.d >= addDays(readTo, -7 * weeks))) {
      const wd = new Date(`${h.d}T12:00:00Z`).getUTCDay();
      byWeekday.set(wd, (byWeekday.get(wd) ?? Money.zero()).add(Money.of(h.total)));
    }
    for (let k = 0; k < days; k++) {
      const d = addDays(today, k);
      const mean = (byWeekday.get(new Date(`${d}T12:00:00Z`).getUTCDay()) ?? Money.zero()).div(weeks).round();
      const avg = k === 0 ? mean.sub(todaySales) : mean;
      if (!avg.isZero() && !avg.isNegative())
        salesFlows.push({ date: d, amount: avg.toFixed(), label: "Encaissements de ventes estimés", kind: "ventes" });
    }
    salesNote = `Moyenne par jour de la semaine des encaissements de ventes classés sur ${pluriel(weeks, "semaine")}.${readTo < today ? ` Dernière opération lue le ${lastOp!.split("-").reverse().join("/")}.` : ""}`;
  } else if (opts.includeSales !== false)
    salesNote =
      "Pas assez d'historique (4 semaines de relevés classés « ventes ») pour estimer les encaissements : ils ne sont pas comptés.";

  // C19-019 : les encaissements estimés ne vont jamais sans les sorties habituelles, comme sur la page Trésorerie.
  const habitualFlows: Flow[] = [];
  let missingOutflows: string[] = [];
  let planNotes: string[] = [];
  if (salesFlows.length) {
    const past = await statementHistory(ctx, establishmentId, addDays(today, -215), today, dbx);
    const planned = plannedOver(plans, today, end);
    const known = habitualOutflows(past, today, end, planned.replaced);
    const habitual = planned.keep(known);
    const far = addDays(today, 230);
    planNotes = [...planned.notes, ...planned.smaller(habitualOutflows(past, today, far, new Set()), far)];
    const purchases = upcomingPurchases(
      past,
      [
        ...invoiceFlows.filter((f) => !f.overdue),
        ...plans
          .filter((p) => p.category === "fournisseurs" && Money.of(p.amount).isNegative())
          .flatMap((p) => occurrences(p, today, end).map((date) => ({ date, amount: p.amount }))),
      ].map((f) => ({ date: f.date, amount: Money.of(f.amount).negate().toFixed() })),
      today,
      end,
    );
    for (const f of [...habitual, ...(purchases?.flows ?? [])])
      habitualFlows.push({ date: f.date, amount: f.amount, label: f.label, kind: "prevu" });
    const seen = new Set<string>([
      ...planned.categories,
      ...known.map((f) => f.category),
      ...habitualOutflows(past, today, addDays(today, 100), planned.replaced).map((f) => f.category),
    ]);
    missingOutflows = ESSENTIAL_CATEGORIES.filter((c) => !seen.has(c)).map((c) => bankCategoryLabel(c));
  }

  const proj = projectBalance(start, today, days, [...invoiceFlows, ...planFlows, ...salesFlows, ...habitualFlows]);
  const threshold = Money.sum(accounts.map((a) => Money.of(a.account.alertThreshold)));
  const breach = proj.series.find((s) => Money.of(s.balance).compare(threshold) < 0) ?? null;
  const sum = (f: Flow[]) => Money.sum(f.map((x) => Money.of(x.amount))).toFixed();
  const toClassify = accounts.reduce((a, x) => a + x.toClassify, 0);
  const balanceWarnings = [
    ...(lastOp && lastOp < addDays(today, -7)
      ? [`Dernière opération importée le ${lastOp.split("-").reverse().join("/")} : importez un relevé récent.`]
      : []),
    ...accounts
      .filter((a) => a.statementGap)
      .map(
        (a) =>
          `${a.account.name} : écart de ${a.statementGap} € avec le solde du relevé (vérifiez le solde d'ouverture).`,
      ),
  ];
  const figures = {
    balance: baseFigure(
      "bank.balance",
      "Solde bancaire",
      start,
      since,
      lastOp ?? today,
      "real_unvalidated",
      "Solde d'ouverture de chaque compte + opérations des relevés importés depuis sa date d'ouverture",
      ["Relevés bancaires importés"],
      { lastSyncAt: lastImport?.toISOString() ?? null, warnings: balanceWarnings, isDemo },
    ),
    end: baseFigure(
      "bank.forecast_end",
      `Solde prévu dans ${days} jours`,
      proj.end,
      today,
      end,
      "forecast",
      "Solde actuel + factures fournisseurs à payer + flux prévus" +
        (salesFlows.length
          ? " + encaissements de ventes estimés + sorties habituelles (salaires, cotisations, loyer, achats…)"
          : ""),
      [
        "Relevés bancaires",
        "Factures fournisseurs non payées",
        "Flux prévus",
        ...(salesFlows.length ? ["Historique des encaissements"] : []),
      ],
      {
        isDemo,
        warnings: [
          ...(salesNote ? [salesNote] : []),
          ...planNotes,
          ...(missingOutflows.length
            ? [
                `Solde prévu trop optimiste : ces sorties ne sont ni reconnues dans les relevés ni saisies dans Flux prévus : ${missingOutflows.join(", ")}.`,
              ]
            : []),
          ...creditNotes(credited),
          ...(toClassify ? [`${pluriel(toClassify, "opération")} à classer.`] : []),
        ],
      },
    ),
    low: baseFigure(
      "bank.forecast_low",
      "Point le plus bas",
      proj.low.balance,
      today,
      end,
      "forecast",
      `Solde prévu le plus bas, le ${proj.low.date.split("-").reverse().join("/")}`,
      ["Prévision de trésorerie"],
      {
        isDemo,
        warnings: breach ? [`Passage sous le seuil d'alerte le ${breach.date.split("-").reverse().join("/")}.`] : [],
      },
    ),
    payables: baseFigure(
      "bank.payables",
      "Factures fournisseurs à payer",
      invoiceFlows.length ? Money.of(sum(invoiceFlows)).negate().toFixed() : "0.00",
      today,
      end,
      "real_unvalidated",
      "Somme TTC des factures non payées et non rapprochées dont l'échéance tombe avant la fin de la période (en retard comprises), avoirs du même fournisseur déduits",
      ["Achats › factures fournisseurs"],
      {
        isDemo,
        warnings: [
          ...(invoiceFlows.some((f) => f.overdue)
            ? [
                `${pluriel(invoiceFlows.filter((f) => f.overdue).length, "facture en retard ou déjà payée", "factures en retard ou déjà payées")} hors relevé : à vérifier.`,
              ]
            : []),
          ...creditNotes(credited),
        ],
      },
    ),
  };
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
