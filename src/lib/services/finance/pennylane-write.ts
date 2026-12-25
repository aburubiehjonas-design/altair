/**
 * Écrire dans Pennylane (Finance lot 6, v0.457 ; audit Finance F-06/F-07, v0.458) : chaque geste sur un clic d'une personne dans ALTAIR, jamais
 * automatiques ni rejoués : contester une facture fournisseur (PUT /supplier_invoices/{id}/e_invoice_status, motif
 * normalisé de la facturation électronique) et la marquer payée (PUT /supplier_invoices/{id}/payment_status, pour un
 * paiement fait hors Pennylane : chèque, espèces). Références lues le 15/12/2026 sur pennylane.readme.io (scope
 * supplier_invoices:all, jeton « Lecture et écriture »). Droit « pennylane.write » (direction, audit F-10), établissement contrôlé, organisation
 * filtrée, journal d'audit. La fiche locale est mise à jour ; la synchronisation suivante relit l'état réel.
 */
import { sql, and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Fetcher, PennylaneError } from "@/lib/pennylane/client";
import { writeAudit } from "@/lib/services/core/audit";
import { isCalendarDay } from "@/lib/format/date-heure";
import { target, put, write } from "@/lib/services/finance/pennylane-write-commun";

/** Motifs de contestation acceptés par Pennylane (facturation électronique), libellés courts. */
export const DISPUTE_REASONS = [
  { code: "incorrect_unit_prices", label: "Prix unitaires faux" },
  { code: "incorrect_billed_quantity", label: "Quantités fausses" },
  { code: "incorrect_billed_item", label: "Article facturé en trop" },
  { code: "defective_delivered_item", label: "Produit abîmé" },
  { code: "delivery_issue", label: "Problème de livraison" },
  { code: "incorrect_vat_rate", label: "Taux de TVA faux" },
  { code: "incorrect_payment_terms", label: "Conditions de paiement fausses" },
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number]["code"];
export const isDisputeReason = (v: unknown): v is DisputeReason => DISPUTE_REASONS.some((r) => r.code === v);

/**
 * Gestes de facturation électronique (PUT /supplier_invoices/{id}/e_invoice_status, changelog Pennylane du 17/04/2026) :
 * contester (motif obligatoire), refuser une facture en double (« duplicate_invoice ») ou retirer la contestation
 * (« approved », sans motif). Pennylane ne les accepte que pour une facture électronique (objet e_invoicing présent) :
 * ALTAIR ne les propose pas ailleurs (audit Finance F-06). Le fournisseur en est informé par la plateforme.
 */
export type EInvoiceAction = "dispute" | "refuse_duplicate" | "approve";
const AUDIT_ACTION: Record<EInvoiceAction, string> = {
  dispute: "pennylane.invoice.dispute",
  refuse_duplicate: "pennylane.invoice.refuse",
  approve: "pennylane.invoice.undispute",
};

export async function setEInvoiceStatus(
  ctx: AccessContext,
  recordId: string,
  action: EInvoiceAction,
  reason: DisputeReason | null,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  if (action === "dispute" && !isDisputeReason(reason)) throw new PennylaneError("Motif inconnu.");
  const { r, token, connId } = await target(ctx, recordId, dbx);
  const ei = (r.raw as Record<string, unknown>).e_invoicing;
  if (!ei || typeof ei !== "object")
    throw new PennylaneError(
      "Ce n'est pas une facture électronique : Pennylane ne permet pas de la contester. Écrivez au fournisseur.",
      422,
    );
  const body =
    action === "dispute"
      ? { status: "disputed", reason: reason! }
      : action === "refuse_duplicate"
        ? { status: "refused", reason: "duplicate_invoice" }
        : { status: "approved" };
  await put(connId, token, `/supplier_invoices/${r.externalId}/e_invoice_status`, body, dbx, fetcher);
  const R = schema.pennylaneRecords;
  const newReason = "reason" in body ? body.reason : null;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        raw: sql`jsonb_set(${R.raw}, '{e_invoicing}', coalesce(${R.raw}->'e_invoicing', '{}'::jsonb) || jsonb_build_object('status', ${body.status}::text, 'reason', ${newReason}::text))`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AUDIT_ACTION[action],
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { status: (ei as Record<string, unknown>).status ?? null },
      after: { number: r.number, status: body.status, reason: newReason },
    });
  });
}

/** Conteste la facture dans Pennylane (le fournisseur en est informé par la plateforme de facturation électronique). */
export async function disputeInPennylane(
  ctx: AccessContext,
  recordId: string,
  reason: DisputeReason,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  return setEInvoiceStatus(ctx, recordId, "dispute", reason, dbx, fetcher);
}

/** Marque la facture payée dans Pennylane (paiement fait hors Pennylane). */
export async function markPaidInPennylane(
  ctx: AccessContext,
  recordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await target(ctx, recordId, dbx);
  if (r.paymentStatus === "paid") throw new PennylaneError("Cette facture est déjà payée.");
  await put(
    connId,
    token,
    `/supplier_invoices/${r.externalId}/payment_status`,
    { payment_status: "paid" },
    dbx,
    fetcher,
  );
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        paymentStatus: "paid",
        remaining: "0.00",
        raw: sql`jsonb_set(${R.raw}, '{payment_status}', '"paid_offline"'::jsonb)`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.mark_paid",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { paymentStatus: r.paymentStatus },
      after: { number: r.number, paymentStatus: "paid" },
    });
  });
}

/* ───────── v0.540 : la facture comme dans Pennylane (lu le 17/12/2026 sur pennylane.readme.io) ───────── */

export interface InvoiceEdit {
  number: string;
  date: string;
  deadline: string | null;
  label: string | null;
}

/**
 * Modifier la facture dans Pennylane (PUT /supplier_invoices/{id} : invoice_number, date, deadline, label). Les montants
 * et les lignes restent ceux de Pennylane (comptabilité officielle) : on ne les change pas depuis ALTAIR.
 */
export async function updateInvoiceInPennylane(
  ctx: AccessContext,
  recordId: string,
  edit: InvoiceEdit,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const number = edit.number.trim().slice(0, 100);
  const label = edit.label?.trim().slice(0, 2000) || null;
  if (!number) throw new PennylaneError("Numéro de facture obligatoire.", 422);
  if (!isCalendarDay(edit.date) || (edit.deadline && !isCalendarDay(edit.deadline)))
    throw new PennylaneError("Date incomplète : choisissez le jour, le mois et l'année.", 422);
  const { r, token, connId } = await target(ctx, recordId, dbx);
  const body: Record<string, unknown> = { invoice_number: number, date: edit.date, label };
  if (edit.deadline) body.deadline = edit.deadline;
  await put(connId, token, `/supplier_invoices/${r.externalId}`, body, dbx, fetcher);
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      // FI-14 (v0.600) : un libellé vidé l'est des deux côtés (Pennylane reçoit null, ALTAIR aussi).
      .set({ number, date: edit.date, dueDate: edit.deadline ?? r.dueDate, label })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.update",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { number: r.number, date: r.date, deadline: r.dueDate, label: r.label },
      after: { number, date: edit.date, deadline: edit.deadline ?? r.dueDate, label },
    });
  });
}

/** Remettre la facture « à payer » dans Pennylane (PUT payment_status to_be_paid). */
export async function markToBePaidInPennylane(
  ctx: AccessContext,
  recordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await target(ctx, recordId, dbx);
  await put(
    connId,
    token,
    `/supplier_invoices/${r.externalId}/payment_status`,
    { payment_status: "to_be_paid" },
    dbx,
    fetcher,
  );
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        paymentStatus: "unpaid",
        remaining: r.amount,
        raw: sql`jsonb_set(${R.raw}, '{payment_status}', '"to_be_paid"'::jsonb)`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.mark_to_be_paid",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { paymentStatus: r.paymentStatus },
      after: { number: r.number, paymentStatus: "unpaid" },
    });
  });
}

/**
 * Ranger la facture dans une catégorie Pennylane (PUT …/categories, poids 1 : toute la facture). Audit Finance FI-07
 * (v0.600) : une facture que le comptable a ventilée sur plusieurs catégories n'est remise sur une seule qu'avec
 * `replaceSplit` (confirmation de la personne), sinon refus clair.
 */
export async function categorizeInPennylane(
  ctx: AccessContext,
  recordId: string,
  category: { id: string; label: string; groupId: string | null },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  opts: { replaceSplit?: boolean } = {},
) {
  if (!/^\d+$/.test(category.id)) throw new PennylaneError("Catégorie inconnue.", 422);
  const { r, token, connId } = await target(ctx, recordId, dbx);
  if (Array.isArray(r.categories) && r.categories.length > 1 && !opts.replaceSplit)
    throw new PennylaneError(
      "Facture ventilée sur plusieurs catégories par le comptable : confirmez pour la remettre sur une seule.",
      422,
    );
  await write(
    connId,
    token,
    "PUT",
    `/supplier_invoices/${r.externalId}/categories`,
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
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.categorize",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { categories: r.categories ?? null },
      after: { number: r.number, categories: next },
    });
  });
}

/** Valider la comptabilité de la facture (PUT …/validate_accounting : état « complete »). */
export async function validateAccountingInPennylane(
  ctx: AccessContext,
  recordId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await target(ctx, recordId, dbx);
  await write(connId, token, "PUT", `/supplier_invoices/${r.externalId}/validate_accounting`, null, dbx, fetcher);
  const R = schema.pennylaneRecords;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({ raw: sql`jsonb_set(${R.raw}, '{accounting_status}', '"complete"'::jsonb)` })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.validate_accounting",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { accountingStatus: (r.raw as Record<string, unknown>).accounting_status ?? null },
      after: { number: r.number, accountingStatus: "complete" },
    });
  });
}
