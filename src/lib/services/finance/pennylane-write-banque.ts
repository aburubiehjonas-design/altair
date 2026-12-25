import { and, eq, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { type Fetcher, PennylaneError, notDueInPennylane } from "@/lib/pennylane/client";
import { connection } from "@/lib/services/finance/pennylane-commun";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { target, post, write } from "@/lib/services/finance/pennylane-write-commun";

/** Rapprocher un paiement bancaire Pennylane de la facture (POST /supplier_invoices/{id}/matched_transactions). */
export async function matchTransactionInPennylane(
  ctx: AccessContext,
  recordId: string,
  transactionRecordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await target(ctx, recordId, dbx);
  if (!isUuid(transactionRecordId)) throw new PennylaneError("Paiement introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [t] = await dbx
    .select()
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.id, transactionRecordId),
        eq(R.kind, "transaction"),
        eq(R.establishmentId, r.establishmentId),
      ),
    );
  if (!t || !/^\d+$/.test(t.externalId)) throw new PennylaneError("Paiement introuvable.", null, "introuvable");
  await post(
    connId,
    token,
    `/supplier_invoices/${r.externalId}/matched_transactions`,
    { transaction_id: Number(t.externalId) },
    dbx,
    fetcher,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        raw: sql`jsonb_set(jsonb_set(${R.raw}, '{reconciled}', 'true'::jsonb), '{altair_matched_transactions}', coalesce(${R.raw}->'altair_matched_transactions', '[]'::jsonb) || to_jsonb(${t.externalId}::text))`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    // Même effet que depuis la banque : l'opération n'est plus « à justifier » (C19-043).
    await tx
      .update(R)
      .set({ raw: sql`jsonb_set(${R.raw}, '{attachment_required}', 'false'::jsonb)` })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, t.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.match_transaction",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: null,
      after: { number: r.number, transaction: t.externalId, amount: t.amount, date: t.date },
    });
  });
}

/** Pièce sans ce paiement ; sans aucun paiement restant, la facture n'est plus marquée rapprochée. */
function withoutMatch(transactionExternalId: string) {
  const raw = schema.pennylaneRecords.raw;
  return sql`(select case when jsonb_array_length(m) = 0 then jsonb_set(x, '{reconciled}', 'false'::jsonb) else x end
    from (select jsonb_set(${raw}, '{altair_matched_transactions}', m) as x, m
      from (select coalesce(${raw}->'altair_matched_transactions', '[]'::jsonb) - ${transactionExternalId}::text as m) a) b)`;
}

/** Défaire un rapprochement bancaire (DELETE …/matched_transactions/{id}). */
export async function unmatchTransactionInPennylane(
  ctx: AccessContext,
  recordId: string,
  transactionExternalId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  if (!/^\d+$/.test(transactionExternalId)) throw new PennylaneError("Paiement introuvable.", null, "introuvable");
  const { r, token, connId } = await target(ctx, recordId, dbx, { evenCancelled: true });
  await write(
    connId,
    token,
    "DELETE",
    `/supplier_invoices/${r.externalId}/matched_transactions/${transactionExternalId}`,
    null,
    dbx,
    fetcher,
  );
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        // FI-15 (v0.600) : sans paiement rapproché restant, la facture n'est plus marquée rapprochée.
        raw: withoutMatch(transactionExternalId),
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.unmatch_transaction",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { transaction: transactionExternalId },
      after: { number: r.number },
    });
  });
}

/* ───────── Lot 3 Pennylane dans ALTAIR : banque (lu le 17/12/2026 sur pennylane.readme.io) ───────── */

/** Opération bancaire Pennylane de l'organisation, établissement contrôlé, jeton déchiffré. */
async function txTarget(ctx: AccessContext, recordId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  if (!isUuid(recordId)) throw new PennylaneError("Opération bancaire introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [t] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "transaction")));
  if (!t) throw new PennylaneError("Opération bancaire introuvable.", null, "introuvable");
  await requireEstablishment(ctx, t.establishmentId, dbx);
  if (!/^\d+$/.test(t.externalId)) throw new PennylaneError("Cette opération n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, t.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { t, token: openPennylaneToken(c.secretEnc), connId: c.id };
}

/** Classer une opération bancaire (PUT /transactions/{id}/categories, toute l'opération ; scope transactions:all). */
export async function categorizeTransactionInPennylane(
  ctx: AccessContext,
  recordId: string,
  category: { id: string; label: string; groupId: string | null },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  if (!/^\d+$/.test(category.id)) throw new PennylaneError("Catégorie inconnue.", 422);
  const { t, token, connId } = await txTarget(ctx, recordId, dbx);
  await write(
    connId,
    token,
    "PUT",
    `/transactions/${t.externalId}/categories`,
    [{ id: Number(category.id), weight: "1" }],
    dbx,
    fetcher,
  );
  const R = schema.pennylaneRecords;
  const next = [{ id: category.id, label: category.label.slice(0, 150), weight: "1", groupId: category.groupId }];
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({ categories: next })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, t.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.transaction.categorize",
      entityType: "pennylane_record",
      entityId: t.id,
      establishmentId: t.establishmentId,
      before: { categories: t.categories ?? null },
      after: { label: t.label, categories: next },
    });
  });
}

/** Justifier une opération par une facture (fournisseur pour une sortie, client pour une entrée). */
export async function matchInvoiceToTransaction(
  ctx: AccessContext,
  recordId: string,
  invoiceRecordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { t, token, connId } = await txTarget(ctx, recordId, dbx);
  if (!isUuid(invoiceRecordId)) throw new PennylaneError("Facture introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [inv] = await dbx
    .select()
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.id, invoiceRecordId),
        eq(R.establishmentId, t.establishmentId),
      ),
    );
  if (!inv || !["supplier_invoice", "customer_invoice"].includes(inv.kind) || !/^\d+$/.test(inv.externalId))
    throw new PennylaneError("Facture introuvable.", null, "introuvable");
  if (notDueInPennylane(inv.raw as Record<string, unknown>))
    throw new PennylaneError("Facture annulée ou en brouillon dans Pennylane.", 422);
  const base = inv.kind === "supplier_invoice" ? "supplier_invoices" : "customer_invoices";
  await write(
    connId,
    token,
    "POST",
    `/${base}/${inv.externalId}/matched_transactions`,
    { transaction_id: Number(t.externalId) },
    dbx,
    fetcher,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        raw: sql`jsonb_set(jsonb_set(${R.raw}, '{reconciled}', 'true'::jsonb), '{altair_matched_transactions}', coalesce(${R.raw}->'altair_matched_transactions', '[]'::jsonb) || to_jsonb(${t.externalId}::text))`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, inv.id)));
    await tx
      .update(R)
      .set({ raw: sql`jsonb_set(${R.raw}, '{attachment_required}', 'false'::jsonb)` })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, t.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.transaction.match_invoice",
      entityType: "pennylane_record",
      entityId: t.id,
      establishmentId: t.establishmentId,
      before: null,
      after: { transaction: t.externalId, invoice: inv.externalId, kind: inv.kind, number: inv.number },
    });
  });
}

/** Défaire la justification d'une opération (DELETE /{supplier|customer}_invoices/{id}/matched_transactions/{tx}). */
export async function unmatchInvoiceFromTransaction(
  ctx: AccessContext,
  recordId: string,
  invoice: { type: "supplier" | "customer"; id: string },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  if (!/^\d+$/.test(invoice.id)) throw new PennylaneError("Facture introuvable.", null, "introuvable");
  const { t, token, connId } = await txTarget(ctx, recordId, dbx);
  const base = invoice.type === "supplier" ? "supplier_invoices" : "customer_invoices";
  await write(
    connId,
    token,
    "DELETE",
    `/${base}/${invoice.id}/matched_transactions/${t.externalId}`,
    null,
    dbx,
    fetcher,
  );
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        raw: withoutMatch(t.externalId),
      })
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, t.establishmentId),
          eq(R.kind, `${invoice.type}_invoice`),
          eq(R.externalId, invoice.id),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.transaction.unmatch_invoice",
      entityType: "pennylane_record",
      entityId: t.id,
      establishmentId: t.establishmentId,
      before: { invoice: invoice.id, type: invoice.type },
      after: { transaction: t.externalId },
    });
  });
}
