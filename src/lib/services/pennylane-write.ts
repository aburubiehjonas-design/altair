/**
 * Écrire dans Pennylane (Finance lot 6, v0.457) : deux gestes, chacun sur un clic d'une personne dans ALTAIR, jamais
 * automatiques ni rejoués : contester une facture fournisseur (PUT /supplier_invoices/{id}/e_invoice_status, motif
 * normalisé de la facturation électronique) et la marquer payée (PUT /supplier_invoices/{id}/payment_status, pour un
 * paiement fait hors Pennylane : chèque, espèces). Références lues le 15/12/2026 sur pennylane.readme.io (scope
 * supplier_invoices:all, jeton « Lecture et écriture »). Droit « bank.manage », établissement contrôlé, organisation
 * filtrée, journal d'audit. La fiche locale est mise à jour ; la synchronisation suivante relit l'état réel.
 */
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { PennylaneError, pennylanePut, type Fetcher } from "@/lib/pennylane/client";
import { connection } from "./pennylane";
import { requireEstablishment } from "./scope";
import { writeAudit } from "./audit";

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
  assertPermission(ctx, "bank.manage");
  const R = schema.pennylaneRecords;
  const [r] = await dbx.select().from(R).where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "supplier_invoice")));
  if (!r) throw new PennylaneError("Facture Pennylane introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled") throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: open(c.secretEnc) };
}

/** Conteste la facture dans Pennylane (le fournisseur en est informé par la plateforme de facturation électronique). */
export async function disputeInPennylane(ctx: AccessContext, recordId: string, reason: DisputeReason, dbx: DB = defaultDb, fetcher?: Fetcher) {
  if (!isDisputeReason(reason)) throw new PennylaneError("Motif inconnu.");
  const { r, token } = await target(ctx, recordId, dbx);
  await pennylanePut(token, `/supplier_invoices/${r.externalId}/e_invoice_status`, { status: "disputed", reason }, fetcher);
  const R = schema.pennylaneRecords;
  await dbx.update(R).set({ raw: sql`jsonb_set(${R.raw}, '{e_invoicing}', coalesce(${R.raw}->'e_invoicing', '{}'::jsonb) || jsonb_build_object('status', 'disputed', 'reason', ${reason}::text))` })
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "pennylane.invoice.dispute", entityType: "pennylane_record", entityId: r.id, establishmentId: r.establishmentId, after: { number: r.number, disputeReason: reason } });
}

/** Marque la facture payée dans Pennylane (paiement fait hors Pennylane). */
export async function markPaidInPennylane(ctx: AccessContext, recordId: string, dbx: DB = defaultDb, fetcher?: Fetcher) {
  const { r, token } = await target(ctx, recordId, dbx);
  if (r.paymentStatus === "paid") throw new PennylaneError("Cette facture est déjà payée.");
  await pennylanePut(token, `/supplier_invoices/${r.externalId}/payment_status`, { payment_status: "paid" }, fetcher);
  const R = schema.pennylaneRecords;
  await dbx.update(R).set({ paymentStatus: "paid", remaining: "0.00", raw: sql`jsonb_set(${R.raw}, '{payment_status}', '"paid_offline"'::jsonb)` })
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "pennylane.invoice.mark_paid", entityType: "pennylane_record", entityId: r.id, establishmentId: r.establishmentId, before: { paymentStatus: r.paymentStatus }, after: { number: r.number, paymentStatus: "paid" } });
}
