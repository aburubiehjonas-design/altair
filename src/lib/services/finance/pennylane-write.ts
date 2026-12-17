/**
 * Écrire dans Pennylane (Finance lot 6, v0.457 ; audit Finance F-06/F-07, v0.458) : chaque geste sur un clic d'une personne dans ALTAIR, jamais
 * automatiques ni rejoués : contester une facture fournisseur (PUT /supplier_invoices/{id}/e_invoice_status, motif
 * normalisé de la facturation électronique) et la marquer payée (PUT /supplier_invoices/{id}/payment_status, pour un
 * paiement fait hors Pennylane : chèque, espèces). Références lues le 15/12/2026 sur pennylane.readme.io (scope
 * supplier_invoices:all, jeton « Lecture et écriture »). Droit « pennylane.write » (direction, audit F-10), établissement contrôlé, organisation
 * filtrée, journal d'audit. La fiche locale est mise à jour ; la synchronisation suivante relit l'état réel.
 */
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { PennylaneError, pennylanePut, type Fetcher } from "@/lib/pennylane/client";
import { connection } from "@/lib/services/finance/pennylane";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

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

async function target(ctx: AccessContext, recordId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "supplier_invoice")));
  if (!r) throw new PennylaneError("Facture Pennylane introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: open(c.secretEnc), connId: c.id };
}

/**
 * Écrit dans Pennylane et retient si le jeton accepte l'écriture (audit Finance F-04) : un refus 403 marque la
 * connexion « lecture seule » (badge et conseil sur la page Pennylane), une réussite efface la marque.
 */
async function put(
  connId: string,
  token: string,
  path: string,
  body: Record<string, unknown>,
  dbx: DB,
  fetcher?: Fetcher,
) {
  const C = schema.integrationConnections;
  const mark = (readOnly: boolean) =>
    dbx
      .update(C)
      .set({
        publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || jsonb_build_object('readOnlyToken', ${readOnly}::boolean)`,
      })
      .where(eq(C.id, connId));
  try {
    await pennylanePut(token, path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await mark(true);
    throw e;
  }
  await mark(false);
}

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
  await dbx
    .update(R)
    .set({
      raw: sql`jsonb_set(${R.raw}, '{e_invoicing}', coalesce(${R.raw}->'e_invoicing', '{}'::jsonb) || jsonb_build_object('status', ${body.status}::text, 'reason', ${newReason}::text))`,
    })
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: AUDIT_ACTION[action],
    entityType: "pennylane_record",
    entityId: r.id,
    establishmentId: r.establishmentId,
    before: { status: (ei as Record<string, unknown>).status ?? null },
    after: { number: r.number, status: body.status, reason: newReason },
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
  await dbx
    .update(R)
    .set({
      paymentStatus: "paid",
      remaining: "0.00",
      raw: sql`jsonb_set(${R.raw}, '{payment_status}', '"paid_offline"'::jsonb)`,
    })
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "pennylane.invoice.mark_paid",
    entityType: "pennylane_record",
    entityId: r.id,
    establishmentId: r.establishmentId,
    before: { paymentStatus: r.paymentStatus },
    after: { number: r.number, paymentStatus: "paid" },
  });
}
