import { eq, and, isNull, sql, gte, lte, desc } from "drizzle-orm";
import { phraseOuMots } from "@/lib/db/contient";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { isBankCategory, matchScore } from "@/lib/bank/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isUuid, activeAccount, BankError, isoDate } from "@/lib/services/finance/bank-commun";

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

export async function openInvoices(dbx: DB, ctx: AccessContext, establishmentId: string) {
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
    term.length >= 2 ? phraseOuMots(t.label, term) : undefined,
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
      .where(
        and(
          eq(schema.bankTransactions.id, id),
          // Rapprochée d'une facture par quelqu'un d'autre entre-temps : elle reste un paiement de fournisseur (C19-509).
          category === "fournisseurs" ? undefined : isNull(schema.bankTransactions.purchaseInvoiceId),
        ),
      )
      .returning();
    if (!row)
      throw new BankError("Opération rapprochée d'une facture : retirez d'abord le rapprochement.", {
        code: "conflit",
      });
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
