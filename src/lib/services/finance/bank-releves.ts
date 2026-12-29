import { and, eq, gte, inArray, lte, ne, type SQL, sql, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, addDays } from "@/lib/finance";
import { invoicesByAmount, matchScore, categorize } from "@/lib/bank/rules";
import { quotesNumber } from "@/lib/bank/names";
import { parseStatement } from "@/lib/bank/statement";
import { souffleur } from "@/lib/web/souffleur";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadAccount, BankError, isUuid } from "@/lib/services/finance/bank-commun";
import { listRules } from "@/lib/services/finance/bank";
import { openInvoices } from "@/lib/services/finance/bank-mouvements";

/**
 * Même compte importé en CSV puis en OFX (ou l'inverse) : les empreintes diffèrent, et chaque opération comptait deux fois
 * (C19-315). Une opération du même jour et du même montant déjà lue dans l'autre format est la même ; chacune ne sert qu'une
 * fois, deux paiements identiques restent donc deux paiements.
 * `shifted` : opérations gardées dont une jumelle de l'autre format tombe à quelques jours près (CA19-244). Certaines banques
 * datent autrement selon le format ; rien n'est retiré, l'import le signale.
 */
const SHIFT_DAYS = 3;
async function withoutOtherFormat<R extends { bookingDate: string; amount: string }>(
  tx: DB,
  accountId: string,
  format: "csv" | "ofx",
  rows: R[],
): Promise<{ fresh: R[]; shifted: number }> {
  if (!rows.length) return { fresh: rows, shifted: 0 };
  const t = schema.bankTransactions,
    i = schema.bankImports;
  const days = rows.map((r) => r.bookingDate).sort();
  const others = await tx
    .select({ date: t.bookingDate, amount: t.amount })
    .from(t)
    .innerJoin(i, eq(i.id, t.importId))
    .where(
      and(
        eq(t.accountId, accountId),
        ne(i.format, format),
        gte(t.bookingDate, addDays(days[0]!, -SHIFT_DAYS)),
        lte(t.bookingDate, addDays(days.at(-1)!, SHIFT_DAYS)),
      ),
    );
  const key = (date: string, amount: string) => `${date}|${Money.of(amount).toFixed()}`;
  const left = new Map<string, number>();
  for (const o of others) left.set(key(o.date, o.amount), (left.get(key(o.date, o.amount)) ?? 0) + 1);
  const take = (date: string, amount: string) => {
    const k = key(date, amount);
    const n = left.get(k) ?? 0;
    if (n) left.set(k, n - 1);
    return n > 0;
  };
  const fresh = rows.filter((r) => !take(r.bookingDate, r.amount));
  const near = Array.from({ length: SHIFT_DAYS }, (_, n) => [n + 1, -n - 1]).flat();
  const shifted = fresh.filter((r) => near.some((n) => take(addDays(r.bookingDate, n), r.amount))).length;
  return { fresh, shifted };
}

/**
 * Solde écrit par la banque dans le fichier, comparé au solde calculé le même jour (C19-325) ; null : pas de solde, ou même
 * montant. Une opération manquante ou comptée deux fois se voit ici, le jour de l'import.
 */
async function bankGap(
  tx: DB,
  account: { id: string; openingDate: string; openingBalance: string },
  closing: { date: string; balance: string } | null | undefined,
) {
  if (!closing || closing.date < account.openingDate) return null;
  const t = schema.bankTransactions;
  const [r] = await tx
    .select({ total: sql<string>`coalesce(sum(${t.amount}), 0)::text` })
    .from(t)
    .where(and(eq(t.accountId, account.id), gte(t.bookingDate, account.openingDate), lte(t.bookingDate, closing.date)));
  const computed = Money.of(account.openingBalance).add(Money.of(r!.total)).round();
  const bank = Money.of(closing.balance).round();
  return computed.equals(bank) ? null : { date: closing.date, bank: bank.toFixed(), computed: computed.toFixed() };
}

/** Importe un relevé : renvoie les lignes ajoutées, les doublons ignorés, les classements et rapprochements faits. */
export async function importStatement(
  ctx: AccessContext,
  input: { accountId: string; fileName: string; content: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const importable = async (lu: DB) => {
    const a = await loadAccount(ctx, input.accountId, lu);
    if (a.archivedAt) throw new BankError("Compte archivé : réactivez-le pour importer.");
    return a;
  };
  const { id: accountId } = await importable(dbx);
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
    // Un relevé à la fois par compte : le CSV et l'OFX du même mois, envoyés ensemble, ne se voyaient pas (C19-508).
    await unSeulGeste(tx, `releve:${accountId}`);
    // Relu : supprimé pendant ce temps, le compte donnait « Erreur technique » (C12-372).
    const account = await importable(tx);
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
    const unread = parsed.rows.flatMap((r) => {
      const known = present.get(r.rowHash);
      if (known === undefined) return [r];
      // Même identifiant de banque, autre montant : ce n'est pas la même opération.
      if (r.altHash && !Money.of(known).equals(Money.of(r.amount)) && !present.has(r.altHash))
        return [{ ...r, rowHash: r.altHash }];
      return [];
    });
    const { fresh, shifted } = await withoutOtherFormat(tx as unknown as DB, account.id, parsed.format, unread);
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
    // Un libellé qui dit le numéro d'une facture la prend avant tout autre du même montant (C19-322).
    const quoted = new Map<(typeof fresh)[number], string>();
    for (const r of fresh) {
      const said = invoicesFor(r.amount).filter((inv) => !used.has(inv.id) && quotesNumber(r.label, inv.invoiceNumber));
      if (said.length !== 1 || matchScore(r, said[0]!) < 80) continue;
      quoted.set(r, said[0]!.id);
      used.add(said[0]!.id);
    }
    for (const r of fresh) {
      await souffle();
      let category = categorize(r.label, r.amount, rules);
      let source: string | null = category ? "rule" : null;
      // Rapprochement automatique : un seul candidat au montant exact avec le nom du fournisseur dans le libellé.
      const cands = invoicesFor(r.amount)
        .filter((inv) => !used.has(inv.id))
        .map((inv) => ({ inv, s: matchScore(r, inv) }))
        .filter((c) => c.s >= 80);
      const invoiceId = quoted.get(r) ?? (cands.length === 1 ? cands[0]!.inv.id : null);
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
    const gap = await bankGap(tx as unknown as DB, account, parsed.closing);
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
      /** Opérations sans doute comptées deux fois ; 0 tant que ce peut être le hasard (moins de 3, ou moins de la moitié). */
      maybeTwice: shifted >= 3 && shifted * 2 >= inserted.length ? shifted : 0,
      bankGap: gap,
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
  await loadAccount(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    // Un relevé en cours d'import se termine d'abord : ses opérations partent aussi, au lieu de bloquer la suppression (C12-372).
    await unSeulGeste(tx, `releve:${id}`);
    const a = await loadAccount(ctx, id, tx);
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
