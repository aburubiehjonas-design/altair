/**
 * Banque et trésorerie (lot 7, étape 1).
 * - Comptes bancaires par établissement (solde d'ouverture daté, seuil d'alerte), sans connexion directe à la banque.
 * - Import des relevés CSV/OFX : doublons ignorés (empreinte de ligne), classement automatique par règles,
 *   rapprochement automatique avec une facture fournisseur quand il n'y a qu'un candidat sûr.
 * - Prévision de trésorerie : solde actuel + factures fournisseurs à payer + flux prévus + encaissements estimés.
 *   Le solde vient des relevés (donnée réelle non validée) ; la prévision est toujours une donnée prévisionnelle.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { type SQL, and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { contient } from "@/lib/db/contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, type Figure } from "@/lib/finance";
import { ESSENTIAL_CATEGORIES, habitualOutflows, readUntil, upcomingPurchases, type PastTx } from "@/lib/bank/habitual";
import { applySupplierCredits, creditNotes, creditSuffix } from "@/lib/bank/supplier-credits";
import {
  BANK_CATEGORIES,
  DEFAULT_RULES,
  bankCategoryLabel,
  categorize,
  isBankCategory,
  invoicesByAmount,
  matchScore,
  occurrences,
  projectBalance,
  type Flow,
} from "@/lib/bank/rules";
import { parseStatement } from "@/lib/bank/statement";
import { addDays } from "@/lib/reservations/rules";
import { souffleur } from "@/lib/web/souffleur";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export class BankError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
/** Montant saisi : « 1 234,56 », « -850 » ; renvoie une chaîne décimale. */
const amountStr = (signed: boolean) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(
      (v) => (signed ? /^-?\d{1,13}(\.\d{1,2})?$/ : /^\d{1,13}(\.\d{1,2})?$/).test(v),
      signed ? "Montant invalide (ex. -1250,00)" : "Montant invalide (ex. 1250,00)",
    );

/* ───────── Comptes ───────── */

/** Filtre SQL : opération d'un compte non archivé (un compte archivé ne compte plus nulle part). */
export const activeAccount = (accountCol: typeof schema.bankTransactions.accountId) =>
  sql`exists (select 1 from ${schema.bankAccounts} ba where ba.id = ${accountCol} and ba.archived_at is null)`;

export const accountSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom du compte obligatoire").max(80),
  bankName: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null),
  ibanLast4: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\s/g, "").slice(-4) : null))
    .refine((v) => v === null || /^[0-9A-Z]{4}$/.test(v), "4 derniers caractères de l'IBAN"),
  openingBalance: amountStr(true),
  openingDate: isoDate,
  alertThreshold: amountStr(true).default("0"),
});

async function loadAccount(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new BankError("Compte introuvable.", { code: "introuvable" });
  const [a] = await dbx
    .select()
    .from(schema.bankAccounts)
    .where(and(eq(schema.bankAccounts.id, id), eq(schema.bankAccounts.organizationId, ctx.organizationId)));
  if (!a) throw new BankError("Compte introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  return a;
}

export async function saveAccount(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof accountSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const d = accountSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadAccount(ctx, id, tx);
      if (before.establishmentId !== d.establishmentId) throw new BankError("Un compte ne change pas d'établissement.");
      const [row] = await tx.update(schema.bankAccounts).set(d).where(eq(schema.bankAccounts.id, id)).returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "bank_account.update",
        entityType: "bank_account",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [row] = await tx
      .insert(schema.bankAccounts)
      .values({ ...d, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_account.create",
      entityType: "bank_account",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function setAccountArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const a = await loadAccount(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.bankAccounts)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.bankAccounts.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "bank_account.archive" : "bank_account.restore",
      entityType: "bank_account",
      entityId: id,
      before: { archivedAt: a.archivedAt },
    });
  });
}

/** Comptes d'un établissement avec solde (ouverture + opérations depuis la date d'ouverture), dernier import, opérations à classer. */
export async function listAccounts(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const a = schema.bankAccounts,
    t = schema.bankTransactions;
  const rows = await dbx
    .select()
    .from(a)
    .where(
      and(
        eq(a.organizationId, ctx.organizationId),
        eq(a.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(a.archivedAt),
      ),
    )
    .orderBy(asc(a.createdAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [sums, imports, lastTx] = await Promise.all([
    dbx
      .select({
        accountId: t.accountId,
        total: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.bookingDate} >= ${a.openingDate}), 0)::text`,
        count: sql<number>`count(*)::int`,
        toClassify: sql<number>`count(*) filter (where ${t.category} is null)::int`,
        last: sql<string | null>`max(${t.bookingDate})`,
      })
      .from(t)
      .innerJoin(a, eq(a.id, t.accountId))
      .where(inArray(t.accountId, ids))
      .groupBy(t.accountId),
    dbx
      .select({ accountId: schema.bankImports.accountId, at: sql<Date>`max(${schema.bankImports.createdAt})` })
      .from(schema.bankImports)
      .where(inArray(schema.bankImports.accountId, ids))
      .groupBy(schema.bankImports.accountId),
    // Dernier solde lu sur le relevé (contrôle).
    dbx
      .selectDistinctOn([t.accountId], { accountId: t.accountId, balanceAfter: t.balanceAfter, date: t.bookingDate })
      .from(t)
      .where(and(inArray(t.accountId, ids), isNotNull(t.balanceAfter)))
      .orderBy(t.accountId, desc(t.bookingDate), desc(t.createdAt)),
  ]);
  return rows.map((r) => {
    const s = sums.find((x) => x.accountId === r.id);
    const balance = Money.of(r.openingBalance)
      .add(Money.of(s?.total ?? "0"))
      .toFixed();
    const stmt = lastTx.find((x) => x.accountId === r.id);
    const gap =
      stmt?.balanceAfter && stmt.date === s?.last ? Money.of(stmt.balanceAfter).sub(Money.of(balance)).round() : null;
    return {
      account: r,
      balance,
      transactions: s?.count ?? 0,
      toClassify: s?.toClassify ?? 0,
      lastOperation: s?.last ?? null,
      lastImport: (() => {
        const v = imports.find((x) => x.accountId === r.id)?.at;
        return v ? new Date(v) : null;
      })(),
      statementGap: gap && !gap.isZero() ? gap.toFixed() : null,
    };
  });
}

/* ───────── Règles ───────── */

export const ruleSchema = z.object({
  keyword: z.string().trim().min(2, "Mot du libellé : 2 caractères au moins").max(60),
  direction: z.enum(["in", "out", "any"]).default("any"),
  category: z.string().refine(isBankCategory, "Catégorie invalide"),
});

export async function listRules(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  return dbx
    .select()
    .from(schema.bankRules)
    .where(eq(schema.bankRules.organizationId, ctx.organizationId))
    .orderBy(asc(schema.bankRules.keyword));
}

export const addRule = recommenceSiDoublon(addRuleUneFois);
async function addRuleUneFois(
  ctx: AccessContext,
  input: z.input<typeof ruleSchema>,
  opts: { applyToExisting?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const d = ruleSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const r = schema.bankRules;
    const [existing] = await tx
      .select({ id: r.id, category: r.category })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          sql`lower(${r.keyword}) = lower(${d.keyword})`,
          eq(r.direction, d.direction),
        ),
      );
    // Ajouter une règle est permis à tous ; changer le classement d'une règle qui existe touche les autres restaurants.
    if (existing && existing.category !== d.category) await requireAllEstablishments(ctx, tx as unknown as DB);
    const [row] = existing
      ? await tx.update(r).set({ category: d.category }).where(eq(r.id, existing.id)).returning()
      : await tx
          .insert(r)
          .values({ organizationId: ctx.organizationId, ...d, createdBy: ctx.userId })
          .returning();
    let applied = 0;
    if (opts.applyToExisting) {
      // Classe les opérations encore « à classer » de l'organisation que la nouvelle règle reconnaît.
      const t = schema.bankTransactions;
      const pending = await tx
        .select({ id: t.id, label: t.label, amount: t.amount, establishmentId: t.establishmentId })
        .from(t)
        .where(and(eq(t.organizationId, ctx.organizationId), isNull(t.category)));
      const ids = pending
        .filter(
          (p) =>
            (ctx.establishmentIds === null || ctx.establishmentIds.includes(p.establishmentId)) &&
            categorize(p.label, p.amount, [d]) === d.category,
        )
        .map((p) => p.id);
      if (ids.length)
        await tx.update(t).set({ category: d.category, categorySource: "rule" }).where(inArray(t.id, ids));
      applied = ids.length;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.save",
      entityType: "bank_rule",
      entityId: row!.id,
      after: { ...row, applied },
    });
    return { rule: row!, applied };
  });
}

export async function removeRule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(id)) throw new BankError("Règle introuvable.", { code: "introuvable" });
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    const [r] = await tx
      .delete(schema.bankRules)
      .where(and(eq(schema.bankRules.id, id), eq(schema.bankRules.organizationId, ctx.organizationId)))
      .returning();
    if (!r) throw new BankError("Règle introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.delete",
      entityType: "bank_rule",
      entityId: id,
      before: r,
    });
  });
}

/** Règles courantes proposées au démarrage (sans écraser celles qui existent). */
export async function createDefaultRules(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const rows = await dbx.transaction(async (tx) => {
    const rows = await tx
      .insert(schema.bankRules)
      .values(DEFAULT_RULES.map((r) => ({ ...r, organizationId: ctx.organizationId, createdBy: ctx.userId })))
      .onConflictDoNothing()
      .returning({ id: schema.bankRules.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.defaults",
      entityType: "bank_rule",
      entityId: null,
      after: { count: rows.length },
    });
    return rows;
  });
  return rows.length;
}

/* ───────── Import des relevés ───────── */

type InvoiceCandidate = {
  id: string;
  totalTtc: string;
  kind: string;
  invoiceDate: string;
  dueDate: string | null;
  supplier: string;
  invoiceNumber: string;
};

async function openInvoices(dbx: DB, ctx: AccessContext, establishmentId: string) {
  const i = schema.purchaseInvoices;
  return dbx
    .select({
      id: i.id,
      totalTtc: i.totalTtc,
      kind: i.kind,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate,
      supplier: schema.suppliers.name,
      invoiceNumber: i.invoiceNumber,
    })
    .from(i)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        isNull(i.cancelledAt),
        isNull(i.paidAt),
        sql`not exists (select 1 from ${schema.bankTransactions} bt where bt.purchase_invoice_id = ${i.id})`,
      ),
    ) as Promise<InvoiceCandidate[]>;
}

/** Importe un relevé : renvoie les lignes ajoutées, les doublons ignorés, les classements et rapprochements faits. */
export async function importStatement(
  ctx: AccessContext,
  input: { accountId: string; fileName: string; content: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const account = await loadAccount(ctx, input.accountId, dbx);
  if (account.archivedAt) throw new BankError("Compte archivé : réactivez-le pour importer.");
  const parsed = parseStatement(input.fileName, input.content);
  if (!parsed.rows.length)
    return {
      ok: false as const,
      errors: parsed.errors.length ? parsed.errors : [{ line: 0, message: "Aucune opération lue dans le fichier." }],
    };
  if (parsed.errors.length > Math.max(5, parsed.rows.length * 0.2))
    return { ok: false as const, errors: parsed.errors.slice(0, 50) };
  const rules = await listRules(ctx, dbx);
  return dbx.transaction(async (tx) => {
    const [imp] = await tx
      .insert(schema.bankImports)
      .values({
        organizationId: ctx.organizationId,
        accountId: account.id,
        fileName: input.fileName.slice(0, 200),
        fileSha256: parsed.fileSha256,
        format: parsed.format,
        rowsTotal: parsed.rows.length,
        rowsInserted: 0,
        periodFrom: parsed.periodFrom,
        periodTo: parsed.periodTo,
        createdBy: ctx.userId,
      })
      .returning();
    const used = new Set<string>();
    let categorized = 0,
      matched = 0;
    // C19-062 : une opération déjà présente ne prend plus la facture de l'opération nouvelle du même montant.
    const t = schema.bankTransactions;
    const present = new Map<string, string>();
    const hashes = [...new Set(parsed.rows.flatMap((r) => (r.altHash ? [r.rowHash, r.altHash] : [r.rowHash])))];
    for (let i = 0; i < hashes.length; i += 1000)
      for (const x of await tx
        .select({ h: t.rowHash, amount: t.amount })
        .from(t)
        .where(and(eq(t.accountId, account.id), inArray(t.rowHash, hashes.slice(i, i + 1000)))))
        present.set(x.h, x.amount);
    const fresh = parsed.rows.flatMap((r) => {
      const known = present.get(r.rowHash);
      if (known === undefined) return [r];
      // Même identifiant de banque, autre montant : ce n'est pas la même opération.
      if (r.altHash && !Money.of(known).equals(Money.of(r.amount)) && !present.has(r.altHash))
        return [{ ...r, rowHash: r.altHash }];
      return [];
    });
    // Factures lues puis tenues ici : payée, rapprochée ou annulée pendant l'import, elle n'est plus proposée (C12-072).
    const open = await openInvoices(tx as unknown as DB, ctx, account.establishmentId);
    const souffle = souffleur();
    const openFor = invoicesByAmount(open);
    const found = new Set<string>();
    for (const r of fresh) {
      for (const inv of openFor(r.amount)) if (!found.has(inv.id) && matchScore(r, inv) >= 80) found.add(inv.id);
      await souffle();
    }
    const likely = [...found];
    const I = schema.purchaseInvoices;
    if (likely.length)
      await tx.select({ id: I.id }).from(I).where(inArray(I.id, likely)).orderBy(I.id).for("no key update");
    const invoices = likely.length ? await openInvoices(tx as unknown as DB, ctx, account.establishmentId) : [];
    const invoicesFor = invoicesByAmount(invoices);
    const values: (typeof schema.bankTransactions.$inferInsert)[] = [];
    for (const r of fresh) {
      await souffle();
      let category = categorize(r.label, r.amount, rules);
      let source: string | null = category ? "rule" : null;
      // Rapprochement automatique : un seul candidat au montant exact avec le nom du fournisseur dans le libellé.
      const cands = invoicesFor(r.amount)
        .filter((inv) => !used.has(inv.id))
        .map((inv) => ({ inv, s: matchScore(r, inv) }))
        .filter((c) => c.s >= 80);
      const invoiceId = cands.length === 1 ? cands[0]!.inv.id : null;
      if (invoiceId) {
        used.add(invoiceId);
        category = "fournisseurs";
        source = "match";
      }
      values.push({
        organizationId: ctx.organizationId,
        establishmentId: account.establishmentId,
        accountId: account.id,
        importId: imp!.id,
        bookingDate: r.bookingDate,
        valueDate: r.valueDate,
        label: r.label,
        amount: r.amount,
        balanceAfter: r.balanceAfter,
        category,
        categorySource: source,
        purchaseInvoiceId: invoiceId,
        rowHash: r.rowHash,
      });
    }
    const inserted: { id: string; purchaseInvoiceId: string | null; bookingDate: string; category: string | null }[] =
      [];
    for (let i = 0; i < values.length; i += 500) {
      inserted.push(
        ...(await tx
          .insert(schema.bankTransactions)
          .values(values.slice(i, i + 500))
          .onConflictDoNothing({ target: [schema.bankTransactions.accountId, schema.bankTransactions.rowHash] })
          .returning({
            id: schema.bankTransactions.id,
            purchaseInvoiceId: schema.bankTransactions.purchaseInvoiceId,
            bookingDate: schema.bankTransactions.bookingDate,
            category: schema.bankTransactions.category,
          })),
      );
    }
    for (const x of inserted) {
      if (x.category) categorized++;
      if (x.purchaseInvoiceId) {
        matched++;
        await tx
          .update(schema.purchaseInvoices)
          .set({ paidAt: x.bookingDate })
          .where(eq(schema.purchaseInvoices.id, x.purchaseInvoiceId));
      }
    }
    await tx
      .update(schema.bankImports)
      .set({ rowsInserted: inserted.length })
      .where(eq(schema.bankImports.id, imp!.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank.import",
      entityType: "bank_import",
      entityId: imp!.id,
      after: {
        file: input.fileName,
        sha256: parsed.fileSha256,
        rows: parsed.rows.length,
        inserted: inserted.length,
        categorized,
        matched,
        errors: parsed.errors.length,
      },
    });
    return {
      ok: true as const,
      importId: imp!.id,
      rows: parsed.rows.length,
      inserted: inserted.length,
      duplicates: parsed.rows.length - inserted.length,
      categorized,
      matched,
      errors: parsed.errors,
      periodFrom: parsed.periodFrom,
      periodTo: parsed.periodTo,
      format: parsed.format,
    };
  });
}

/**
 * Suppression d'un relevé importé (ou de toutes les opérations d'un compte) : les opérations disparaissent de la trésorerie,
 * du tableau de bord, des rapports et des exports. Une facture que ce relevé avait marquée payée (rapprochement) est remise
 * à payer ; une facture marquée payée à la main n'est pas touchée. Le fichier peut être réimporté ensuite. Tout est tracé à l'audit.
 */
async function dropTransactions(tx: DB, ctx: AccessContext, where: SQL) {
  const t = schema.bankTransactions,
    I = schema.purchaseInvoices;
  // Les factures d'abord, puis les opérations : même ordre qu'un rapprochement, sinon les deux gestes se bloquent (C12-070).
  await tx
    .select({ id: I.id })
    .from(I)
    .where(
      inArray(
        I.id,
        tx
          .select({ id: t.purchaseInvoiceId })
          .from(t)
          .where(and(eq(t.organizationId, ctx.organizationId), where)),
      ),
    )
    .orderBy(I.id)
    .for("no key update");
  const rows = await tx
    .delete(t)
    .where(and(eq(t.organizationId, ctx.organizationId), where))
    .returning({ id: t.id, invoiceId: t.purchaseInvoiceId, date: t.bookingDate, amount: t.amount });
  let unpaid = 0;
  for (const r of rows.filter((x) => x.invoiceId)) {
    const done = await tx
      .update(schema.purchaseInvoices)
      .set({ paidAt: null })
      .where(
        and(
          eq(schema.purchaseInvoices.id, r.invoiceId!),
          eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
          eq(schema.purchaseInvoices.paidAt, r.date),
        ),
      )
      .returning({ id: schema.purchaseInvoices.id });
    unpaid += done.length;
  }
  return {
    removed: rows.length,
    total: Money.sum(rows.map((r) => Money.of(r.amount))).toFixed(),
    invoicesReopened: unpaid,
  };
}

/** Relevés importés d'un établissement (les plus récents d'abord), avec le nombre d'opérations encore présentes. */
export async function listImports(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.bankImports,
    a = schema.bankAccounts,
    t = schema.bankTransactions;
  return dbx
    .select({
      id: i.id,
      fileName: i.fileName,
      format: i.format,
      periodFrom: i.periodFrom,
      periodTo: i.periodTo,
      createdAt: i.createdAt,
      account: a.name,
      operations: sql<number>`(select count(*)::int from ${t} where ${t.importId} = ${i.id})`,
    })
    .from(i)
    .innerJoin(a, eq(a.id, i.accountId))
    .where(and(eq(i.organizationId, ctx.organizationId), eq(a.establishmentId, establishmentId)))
    .orderBy(desc(i.createdAt))
    .limit(100);
}

export async function deleteImport(ctx: AccessContext, importId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(importId)) throw new BankError("Relevé introuvable.", { code: "introuvable" });
  const [imp] = await dbx
    .select()
    .from(schema.bankImports)
    .where(and(eq(schema.bankImports.id, importId), eq(schema.bankImports.organizationId, ctx.organizationId)));
  if (!imp) throw new BankError("Relevé introuvable.", { code: "introuvable" });
  await loadAccount(ctx, imp.accountId, dbx);
  return dbx.transaction(async (tx) => {
    const r = await dropTransactions(tx, ctx, eq(schema.bankTransactions.importId, importId));
    await tx.delete(schema.bankImports).where(eq(schema.bankImports.id, importId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank.import_delete",
      entityType: "bank_import",
      entityId: importId,
      before: {
        file: imp.fileName,
        sha256: imp.fileSha256,
        period: [imp.periodFrom, imp.periodTo],
        rows: imp.rowsInserted,
      },
      after: r,
    });
    return r;
  });
}

/** Supprime un compte bancaire, ses relevés et toutes ses opérations (confirmation demandée dans l'écran). */
export async function deleteAccount(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const a = await loadAccount(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const r = await dropTransactions(tx, ctx, eq(schema.bankTransactions.accountId, id));
    const imports = await tx
      .delete(schema.bankImports)
      .where(and(eq(schema.bankImports.accountId, id), eq(schema.bankImports.organizationId, ctx.organizationId)))
      .returning({ id: schema.bankImports.id });
    await tx.delete(schema.bankAccounts).where(eq(schema.bankAccounts.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_account.delete",
      entityType: "bank_account",
      entityId: id,
      before: a,
      after: { ...r, imports: imports.length },
    });
    return { ...r, imports: imports.length };
  });
}

/* ───────── Opérations ───────── */

/** Opérations par page (audit UX lot 4, UX-27 : 100 lignes faisaient 13 000 px au téléphone). */
const BANK_PAGE_SIZE = 50;

export async function listTransactions(
  ctx: AccessContext,
  opts: {
    establishmentId: string;
    accountId?: string | null;
    from?: string | null;
    to?: string | null;
    category?: string | null;
    q?: string | null;
    page?: number;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, opts.establishmentId, dbx);
  const t = schema.bankTransactions;
  const term = (opts.q ?? "").trim().slice(0, 60);
  const where = and(
    eq(t.organizationId, ctx.organizationId),
    eq(t.establishmentId, opts.establishmentId),
    opts.accountId && isUuid(opts.accountId) ? eq(t.accountId, opts.accountId) : activeAccount(t.accountId),
    opts.from ? gte(t.bookingDate, opts.from) : undefined,
    opts.to ? lte(t.bookingDate, opts.to) : undefined,
    opts.category === "a_classer" ? isNull(t.category) : opts.category ? eq(t.category, opts.category) : undefined,
    term.length >= 2 ? contient(t.label, `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`) : undefined,
  );
  const page = Math.max(1, Math.min(2000, Math.floor(opts.page ?? 1)));
  const [rows, [agg]] = await Promise.all([
    dbx
      .select({
        t,
        account: schema.bankAccounts.name,
        invoiceNumber: schema.purchaseInvoices.invoiceNumber,
        supplier: schema.suppliers.name,
      })
      .from(t)
      .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.accountId))
      .leftJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, t.purchaseInvoiceId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
      .where(where)
      .orderBy(desc(t.bookingDate), desc(t.createdAt), desc(t.id))
      .limit(BANK_PAGE_SIZE)
      .offset((page - 1) * BANK_PAGE_SIZE),
    dbx
      .select({
        n: sql<number>`count(*)::int`,
        inflow: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.amount} > 0), 0)::text`,
        outflow: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.amount} < 0), 0)::text`,
      })
      .from(t)
      .where(where),
  ]);
  return {
    rows: rows.map((r) => ({
      ...r.t,
      account: r.account,
      invoice: r.invoiceNumber ? { number: r.invoiceNumber, supplier: r.supplier } : null,
    })),
    total: agg?.n ?? 0,
    inflow: agg?.inflow ?? "0",
    outflow: agg?.outflow ?? "0",
    page,
    pages: Math.max(1, Math.ceil((agg?.n ?? 0) / BANK_PAGE_SIZE)),
  };
}

async function loadTx(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new BankError("Opération introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.bankTransactions)
    .where(and(eq(schema.bankTransactions.id, id), eq(schema.bankTransactions.organizationId, ctx.organizationId)));
  if (!t) throw new BankError("Opération introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/** Classe une opération à la main (« null » la remet à classer) ; une note peut l'accompagner. */
export async function setCategory(
  ctx: AccessContext,
  id: string,
  category: string | null,
  note?: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  if (category !== null && !isBankCategory(category)) throw new BankError("Catégorie invalide.");
  const t = await loadTx(ctx, id, dbx);
  if (t.purchaseInvoiceId && category !== "fournisseurs")
    throw new BankError("Opération rapprochée d'une facture : retirez d'abord le rapprochement.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.bankTransactions)
      .set({
        category,
        categorySource: category ? "manual" : null,
        ...(note !== undefined ? { note: note?.trim().slice(0, 300) || null } : {}),
      })
      .where(eq(schema.bankTransactions.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_tx.category",
      entityType: "bank_transaction",
      entityId: id,
      before: { category: t.category },
      after: { category },
    });
    return row!;
  });
}

/** Factures fournisseurs candidates au rapprochement d'une opération (montant exact), les plus probables d'abord. */
/** Fiche d'une opération bancaire (compte, facture rapprochée, fournisseur), ou null si elle n'est pas dans la société. */
export async function getBankTransaction(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  const [row] = await dbx
    .select({
      t: schema.bankTransactions,
      account: schema.bankAccounts.name,
      invoiceNumber: schema.purchaseInvoices.invoiceNumber,
      supplier: schema.suppliers.name,
    })
    .from(schema.bankTransactions)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, schema.bankTransactions.accountId))
    .leftJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.bankTransactions.purchaseInvoiceId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(and(eq(schema.bankTransactions.id, id), eq(schema.bankTransactions.organizationId, ctx.organizationId)));
  if (!row) return null;
  await requireEstablishment(ctx, row.t.establishmentId, dbx);
  return row;
}

export async function matchSuggestions(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  const t = await loadTx(ctx, id, dbx);
  const inv = await openInvoices(dbx, ctx, t.establishmentId);
  return inv
    .map((i) => ({ ...i, score: matchScore(t, i) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

/** Rapproche une opération d'une facture fournisseur : la facture est marquée payée à la date de l'opération. */
export async function matchInvoice(ctx: AccessContext, id: string, invoiceId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const t = await loadTx(ctx, id, dbx);
  if (t.purchaseInvoiceId) throw new BankError("Opération déjà rapprochée.");
  if (!isUuid(invoiceId)) throw new BankError("Facture introuvable.", { code: "introuvable" });
  const cands = await openInvoices(dbx, ctx, t.establishmentId);
  const inv = cands.find((c) => c.id === invoiceId);
  if (!inv) throw new BankError("Facture introuvable, annulée ou déjà payée.", { code: "introuvable" });
  if (!matchScore(t, inv)) throw new BankError("Le montant de l'opération ne correspond pas au TTC de la facture.");
  return dbx.transaction(async (tx) => {
    // Facture d'abord, puis opération : une autre personne a pu rapprocher l'une ou l'autre au même moment (C12-063).
    const [payee] = await tx
      .update(schema.purchaseInvoices)
      .set({ paidAt: t.bookingDate })
      .where(
        and(
          eq(schema.purchaseInvoices.id, invoiceId),
          isNull(schema.purchaseInvoices.paidAt),
          isNull(schema.purchaseInvoices.cancelledAt),
        ),
      )
      .returning({ id: schema.purchaseInvoices.id });
    if (!payee) throw new BankError("Facture introuvable, annulée ou déjà payée.", { code: "conflit" });
    const [liee] = await tx
      .update(schema.bankTransactions)
      .set({ purchaseInvoiceId: invoiceId, category: "fournisseurs", categorySource: "match" })
      .where(and(eq(schema.bankTransactions.id, id), isNull(schema.bankTransactions.purchaseInvoiceId)))
      .returning({ id: schema.bankTransactions.id });
    if (!liee) throw new BankError("Opération déjà rapprochée.", { code: "conflit" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_tx.match",
      entityType: "bank_transaction",
      entityId: id,
      after: { invoiceId, invoice: inv.invoiceNumber, supplier: inv.supplier },
    });
    return inv;
  });
}

export async function unmatchInvoice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const t = await loadTx(ctx, id, dbx);
  if (!t.purchaseInvoiceId) throw new BankError("Opération non rapprochée.");
  await dbx.transaction(async (tx) => {
    // Même ordre qu'au rapprochement : la facture, puis l'opération.
    await tx
      .update(schema.purchaseInvoices)
      .set({ paidAt: null })
      .where(eq(schema.purchaseInvoices.id, t.purchaseInvoiceId!));
    // Déjà retirée, puis rapprochée d'une autre facture par quelqu'un d'autre : ce nouveau lien reste.
    const [retiree] = await tx
      .update(schema.bankTransactions)
      .set({ purchaseInvoiceId: null, categorySource: "manual" })
      .where(
        and(eq(schema.bankTransactions.id, id), eq(schema.bankTransactions.purchaseInvoiceId, t.purchaseInvoiceId!)),
      )
      .returning({ id: schema.bankTransactions.id });
    if (!retiree) throw new BankError("Opération non rapprochée.", { code: "conflit" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_tx.unmatch",
      entityType: "bank_transaction",
      entityId: id,
      before: { invoiceId: t.purchaseInvoiceId },
    });
  });
}

/** Marque une facture fournisseur payée (hors relevé : chèque, espèces…) ou la remet à payer. */
export async function setInvoicePaid(
  ctx: AccessContext,
  invoiceId: string,
  paidAt: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(invoiceId)) throw new BankError("Facture introuvable.", { code: "introuvable" });
  if (paidAt !== null) isoDate.parse(paidAt);
  const [inv] = await dbx
    .select()
    .from(schema.purchaseInvoices)
    .where(
      and(eq(schema.purchaseInvoices.id, invoiceId), eq(schema.purchaseInvoices.organizationId, ctx.organizationId)),
    );
  if (!inv || inv.cancelledAt) throw new BankError("Facture introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, inv.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    // Facture tenue avant de chercher un rapprochement : il ne peut pas arriver entre le contrôle et l'écriture (C12-063).
    const [held] = await tx
      .select({ cancelledAt: schema.purchaseInvoices.cancelledAt })
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.id, invoiceId))
      .for("no key update");
    if (!held || held.cancelledAt) throw new BankError("Facture introuvable.", { code: "introuvable" });
    const [linked] = await tx
      .select({ id: schema.bankTransactions.id })
      .from(schema.bankTransactions)
      .where(eq(schema.bankTransactions.purchaseInvoiceId, invoiceId));
    if (linked && paidAt === null)
      throw new BankError("Facture rapprochée d'une opération bancaire : retirez le rapprochement depuis l'opération.");
    await tx.update(schema.purchaseInvoices).set({ paidAt }).where(eq(schema.purchaseInvoices.id, invoiceId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_invoice.paid",
      entityType: "purchase_invoice",
      entityId: invoiceId,
      before: { paidAt: inv.paidAt },
      after: { paidAt },
    });
  });
}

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
  const hist = await dbx
    .select({ d: t.bookingDate, total: sql<string>`sum(${t.amount})::text` })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.bookingDate, histFrom),
        sql`${t.bookingDate} < ${readTo}`,
        inArray(t.category, ["ventes_cb", "ventes_especes", "ventes_autres"]),
        sql`${t.amount} > 0`,
        activeAccount(t.accountId),
      ),
    )
    .groupBy(t.bookingDate);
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
      const avg = (byWeekday.get(new Date(`${d}T12:00:00Z`).getUTCDay()) ?? Money.zero()).div(weeks).round();
      if (!avg.isZero())
        salesFlows.push({ date: d, amount: avg.toFixed(), label: "Encaissements de ventes estimés", kind: "ventes" });
    }
    salesNote = `Moyenne par jour de la semaine des encaissements de ventes classés sur ${pluriel(weeks, "semaine")}.${readTo < today ? ` Dernière opération lue le ${lastOp!.split("-").reverse().join("/")}.` : ""}`;
  } else if (opts.includeSales !== false)
    salesNote =
      "Pas assez d'historique (4 semaines de relevés classés « ventes ») pour estimer les encaissements : ils ne sont pas comptés.";

  // C19-019 : les encaissements estimés ne vont jamais sans les sorties habituelles, comme sur la page Trésorerie.
  const habitualFlows: Flow[] = [];
  let missingOutflows: string[] = [];
  if (salesFlows.length) {
    const past = await statementHistory(ctx, establishmentId, addDays(today, -215), today, dbx);
    const planned = new Set(
      plans
        .filter((p) => Money.of(p.amount).isNegative() && p.category && occurrences(p, today, end).length)
        .map((p) => p.category!),
    );
    const habitual = habitualOutflows(past, today, end, planned);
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
      ...planned,
      ...habitual.map((f) => f.category),
      ...habitualOutflows(past, today, addDays(today, 100), planned).map((f) => f.category),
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
