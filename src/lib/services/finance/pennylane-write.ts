/**
 * Écrire dans Pennylane (Finance lot 6, v0.457 ; audit Finance F-06/F-07, v0.458) : chaque geste sur un clic d'une personne dans ALTAIR, jamais
 * automatiques ni rejoués : contester une facture fournisseur (PUT /supplier_invoices/{id}/e_invoice_status, motif
 * normalisé de la facturation électronique) et la marquer payée (PUT /supplier_invoices/{id}/payment_status, pour un
 * paiement fait hors Pennylane : chèque, espèces). Références lues le 15/12/2026 sur pennylane.readme.io (scope
 * supplier_invoices:all, jeton « Lecture et écriture »). Droit « pennylane.write » (direction, audit F-10), établissement contrôlé, organisation
 * filtrée, journal d'audit. La fiche locale est mise à jour ; la synchronisation suivante relit l'état réel.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import {
  PennylaneError,
  cancelledInPennylane,
  notDueInPennylane,
  pennylanePut,
  pennylaneUpload,
  pennylaneWrite,
  type Fetcher,
} from "@/lib/pennylane/client";
import { D, Money, fromHT } from "@/lib/finance";
import { connection } from "@/lib/services/finance/pennylane";
import { clearPennylaneLists } from "@/lib/services/finance/pennylane-lists";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { isCalendarDay } from "@/lib/format/date-heure";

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

async function target(ctx: AccessContext, recordId: string, dbx: DB, opts: { evenCancelled?: boolean } = {}) {
  assertPermission(ctx, "pennylane.write");
  if (!isUuid(recordId)) throw new PennylaneError("Facture Pennylane introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "supplier_invoice")));
  if (!r) throw new PennylaneError("Facture Pennylane introuvable.", null, "introuvable");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  // Annulée ou retirée de Pennylane : ni payée, ni rapprochée, ni reliée (C19-202) ; seul un ancien rapprochement se défait.
  if (!opts.evenCancelled && cancelledInPennylane(r.raw as Record<string, unknown>))
    throw new PennylaneError("Facture annulée ou retirée dans Pennylane.", 422);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: openPennylaneToken(c.secretEnc), connId: c.id };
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

/** Taux de TVA ALTAIR (fraction) → code Pennylane des demandes d'achat ; null si inconnu. */
export function pennylaneVatCode(rate: string | null): string | null {
  if (rate === null) return null;
  const k = new D(rate).toFixed(4);
  return (
    (
      { "0.0000": "exempt", "0.0210": "FR_21", "0.0550": "FR_55", "0.1000": "FR_100", "0.2000": "FR_200" } as Record<
        string,
        string
      >
    )[k] ?? null
  );
}
/** Unité ALTAIR → unité Pennylane : kilogramme, sinon pièce (Pennylane n'a pas le litre ni le colis). */
export const pennylaneUnit = (u: string | null) => (/^kg$/i.test(u ?? "") ? "kilogram" : "piece");

export interface OrderForPennylane {
  orderId: string;
  number: string;
  orderedOn: string;
  expectedOn: string | null;
  pdf: { fileName: string; bytes: Uint8Array };
  address: { address: string; postalCode: string; city: string };
  lines: {
    name: string;
    quantity: string;
    unit: string | null;
    unitPriceHt: string;
    lineHt: string;
    vatRate: string | null;
  }[];
}

/**
 * Rapprocher la commande ALTAIR et la facture dans Pennylane : le bon de commande PDF est envoyé (POST /file_attachments),
 * la commande devient une demande d'achat validée (POST /purchase_requests/imports), puis elle est reliée à la facture
 * (POST /supplier_invoices/{id}/linked_purchase_requests). Cases du token : « Fichiers », « Demandes d'achat » et
 * « Factures fournisseurs » en écriture. Un seul envoi par facture : la demande créée est retenue sur la pièce.
 */
export async function linkOrderInPennylane(
  ctx: AccessContext,
  recordId: string,
  order: OrderForPennylane,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await target(ctx, recordId, dbx);
  const raw = r.raw as Record<string, unknown>;
  if (raw.altair_purchase_request_id) throw new PennylaneError("Cette commande est déjà reliée dans Pennylane.", 422);
  const supplierId = Number((raw.supplier as Record<string, unknown> | undefined)?.id ?? raw.supplier_id);
  if (!Number.isInteger(supplierId) || supplierId <= 0)
    throw new PennylaneError("Fournisseur Pennylane inconnu pour cette facture.", 422);
  if (!order.lines.length) throw new PennylaneError("Commande sans ligne.", 422);
  let ht = Money.zero(),
    vat = Money.zero();
  const lines = order.lines.map((l) => {
    const code = pennylaneVatCode(l.vatRate);
    if (!code) throw new PennylaneError(`TVA manquante sur « ${l.name} » : choisissez-la dans le produit.`, 422);
    const b = fromHT(Money.of(l.lineHt), new D(l.vatRate!).toFixed(4));
    ht = ht.add(b.ht);
    vat = vat.add(b.vat);
    return {
      label: l.name.slice(0, 250),
      // Quantité : nombre JSON demandé par Pennylane (jamais utilisé pour un calcul ici).
      quantity: Number(new D(l.quantity).toFixed(3)),
      unit: pennylaneUnit(l.unit),
      unit_price: new D(l.unitPriceHt).toFixed(2),
      vat_rate: code,
      currency_amount: b.ttc.toFixed(),
      currency_tax: b.vat.toFixed(),
    };
  });
  const request = {
    reason: `Commande ALTAIR ${order.number}`,
    supplier_id: supplierId,
    purchase_order_number: order.number,
    currency_amount_before_tax: ht.toFixed(),
    currency_amount: ht.add(vat).toFixed(),
    currency_tax: vat.toFixed(),
    ...(order.expectedOn ? { estimated_delivery_date: order.expectedOn } : {}),
    delivery_address: {
      address: order.address.address,
      postal_code: order.address.postalCode,
      city: order.address.city,
      country_alpha2: "FR",
    },
    purchase_request_lines: lines,
  };
  const R = schema.pennylaneRecords;
  const key = creationKey("purchase_request", r.establishmentId, [r.id, request]);
  // Demande déjà créée par un essai dont le rattachement a échoué : reprise telle quelle, jamais créée en double (C19-200).
  const kept = raw.altair_purchase_request_pending as { key?: unknown; id?: unknown } | undefined;
  let prId = kept?.key === key ? Number(kept.id) : 0;
  if (!Number.isInteger(prId) || prId <= 0) {
    prId = await guardedCreate(ctx, r.establishmentId, "purchase_request", key, dbx, async (step) => {
      step.asked = false;
      const fileId = await upload(connId, token, order.pdf, dbx, fetcher);
      step.asked = true;
      const pr = await post(
        connId,
        token,
        "/purchase_requests/imports",
        { file_attachment_id: fileId, ...request },
        dbx,
        fetcher,
      );
      const id = Number(pr?.id);
      if (!Number.isInteger(id) || id <= 0) throw new PennylaneError("Pennylane n'a pas rendu la demande d'achat.");
      return id;
    });
    await dbx.transaction(async (tx) => {
      await tx
        .update(R)
        .set({
          raw: sql`${R.raw} || jsonb_build_object('altair_purchase_request_pending', jsonb_build_object('key', ${key}::text, 'id', ${String(prId)}::text))`,
        })
        .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: ATTEMPT_DONE,
        entityType: "pennylane_record",
        entityId: r.id,
        establishmentId: r.establishmentId,
        before: null,
        after: { key, kind: "purchase_request", pennylaneId: String(prId) },
      });
    });
  }
  await post(
    connId,
    token,
    `/supplier_invoices/${r.externalId}/linked_purchase_requests`,
    { purchase_request_id: prId },
    dbx,
    fetcher,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        raw: sql`(${R.raw} - 'altair_purchase_request_pending') || jsonb_build_object('altair_purchase_request_id', ${String(prId)}::text, 'altair_order_id', ${order.orderId}::text)`,
      })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.link_order",
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: null,
      after: { number: r.number, order: order.number, purchaseRequest: prId },
    });
  });
  return prId;
}

async function post(
  connId: string,
  token: string,
  path: string,
  body: Record<string, unknown>,
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneWrite(token, "POST", path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
}
async function upload(
  connId: string,
  token: string,
  pdf: { fileName: string; bytes: Uint8Array },
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneUpload(token, pdf.bytes, pdf.fileName, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
}
async function markReadOnly(connId: string, readOnly: boolean, dbx: DB) {
  const C = schema.integrationConnections;
  await dbx
    .update(C)
    .set({
      publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || jsonb_build_object('readOnlyToken', ${readOnly}::boolean)`,
    })
    .where(eq(C.id, connId));
}

/* ───────── Création chez Pennylane avec reprise sûre (audit ChatGPT OPS-20) ───────── */

const ATTEMPT = "pennylane.create.attempt";
const ATTEMPT_DONE = "pennylane.create.done";
const ATTEMPT_FAILED = "pennylane.create.failed";
const ATTEMPT_WINDOW_MS = 24 * 3600_000;

/** Empreinte stable d'une création (même facture, même fichier = même clé). */
export function creationKey(kind: string, establishmentId: string, body: unknown, fileBytes?: Uint8Array): string {
  const h = createHash("sha256").update(kind).update("\0").update(establishmentId).update("\0");
  h.update(JSON.stringify(body));
  if (fileBytes) h.update("\0").update(fileBytes);
  return h.digest("hex").slice(0, 32);
}

/**
 * Envoi identique déjà abouti (« fait ») ou interrompu en route (« coupe »). Même code 409 que Pennylane quand son PDF
 * n'est pas prêt, mais l'écran ne doit pas dire « réessayez dans une minute » (C19-041).
 */
export class PennylaneAlreadySentError extends PennylaneError {
  constructor(
    message: string,
    readonly state: "fait" | "coupe",
  ) {
    super(message, 409);
  }
}

/**
 * Où en est un envoi. `asked` faux : la création n'a pas encore été demandée à Pennylane (dépôt du fichier en cours), une
 * coupure à ce moment ne peut avoir fait naître aucune facture (C19-042).
 */
interface CreationStep {
  asked: boolean;
}

const FILE_UPLOADED = "pennylane.file.uploaded";
const FILE_USED = "pennylane.file.used";

/**
 * Fichier déjà déposé chez Pennylane dans les 24 h pour ce contenu et resté sans facture (import refusé, FI-18) : son
 * numéro, pour le réutiliser. Un fichier déjà porté par une facture n'est jamais repris.
 */
async function uploadedFile(ctx: AccessContext, fileHash: string, dbx: DB): Promise<number | null> {
  const A = schema.auditLog;
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.action, FILE_UPLOADED),
        sql`${A.after}->>'fileHash' = ${fileHash}`,
        gte(A.createdAt, new Date(Date.now() - ATTEMPT_WINDOW_MS)),
        sql`not exists (select 1 from ${A} u where u.organization_id = ${ctx.organizationId}
          and u.action = ${FILE_USED} and u.after->>'fileId' = ${A.after}->>'fileId')`,
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const id = (row?.after as { fileId?: unknown } | null)?.fileId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Pennylane n'offre pas de clé d'idempotence : une tentative est notée dans le journal AVANT l'appel. Si l'appel aboutit
 * chez Pennylane mais qu'ALTAIR n'enregistre pas le résultat (coupure, erreur), la même création est refusée pendant 24 h
 * avec « peut-être déjà créée chez Pennylane, synchronisation en attente » au lieu de partir en double. Un refus net de
 * Pennylane (erreur 4xx) libère la tentative.
 */
async function guardedCreate<T>(
  ctx: AccessContext,
  establishmentId: string,
  kind: string,
  key: string,
  dbx: DB,
  remote: (step: CreationStep) => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  // Audit Finance FI-08 (v0.600) : deux clics simultanés ne lisent plus tous deux « aucune tentative » : le contrôle et
  // l'inscription de la tentative se font sous un verrou propre à la clé, le second attend puis voit la tentative.
  await dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pennylane-create:${key}`}))`);
    const A = schema.auditLog;
    const since = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
    const rows = await tx
      .select({ action: A.action, at: A.createdAt })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          sql`${A.action} in (${ATTEMPT}, ${ATTEMPT_DONE}, ${ATTEMPT_FAILED})`,
          sql`${A.after}->>'key' = ${key}`,
          gte(A.createdAt, since),
        ),
      );
    const started = rows.filter((r) => r.action === ATTEMPT).length;
    const ended = rows.filter((r) => r.action !== ATTEMPT).length;
    if (rows.some((r) => r.action === ATTEMPT_DONE))
      throw new PennylaneAlreadySentError(
        kind === "purchase_request"
          ? "Cette commande vient déjà d'être envoyée à Pennylane : rien n'a été renvoyé."
          : "Cette facture vient déjà d'être créée chez Pennylane : rien n'a été renvoyé.",
        "fait",
      );
    if (started > ended)
      throw new PennylaneAlreadySentError(
        kind === "purchase_request"
          ? "Un envoi identique a été interrompu : la commande est peut-être déjà chez Pennylane. Vérifiez dans Pennylane avant de recommencer demain."
          : "Un envoi identique a été interrompu : la facture est peut-être déjà chez Pennylane (lecture en attente). Vérifiez dans Pennylane ou attendez la prochaine lecture avant de recommencer.",
        "coupe",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ATTEMPT,
      entityType: "pennylane_record",
      entityId: null,
      establishmentId,
      before: null,
      after: { key, kind },
    });
  });
  const step: CreationStep = { asked: true };
  try {
    return await remote(step);
  } catch (e) {
    const status = e instanceof PennylaneError ? e.status : null;
    // Refus net de Pennylane, ou création jamais demandée : rien n'existe, la tentative est close, on peut renvoyer.
    if (!step.asked || (status !== null && status >= 400 && status < 500 && status !== 408))
      await writeAudit(dbx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: ATTEMPT_FAILED,
        entityType: "pennylane_record",
        entityId: null,
        establishmentId,
        before: null,
        after: { key, kind, status },
      });
    throw e;
  }
}

/**
 * Fournisseur ou client créé par ALTAIR dans les 24 h avec exactement les mêmes informations (C19-040) : son numéro
 * Pennylane est repris. Sans cela, une facture refusée puis corrigée créait la même fiche une seconde fois.
 */
async function createdParty(
  ctx: AccessContext,
  action: "pennylane.supplier.create" | "pennylane.customer.create",
  key: string,
  dbx: DB,
): Promise<string | null> {
  const A = schema.auditLog;
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.action, action),
        sql`${A.after}->>'key' = ${key}`,
        gte(A.createdAt, new Date(Date.now() - ATTEMPT_WINDOW_MS)),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const id = (row?.after as { pennylaneId?: unknown } | null)?.pennylaneId;
  return typeof id === "string" && /^\d+$/.test(id) ? id : null;
}

/* ───────── Lot 2 Pennylane dans ALTAIR : fournisseurs, suite (lu le 17/12/2026 sur pennylane.readme.io) ───────── */

async function write(
  connId: string,
  token: string,
  method: "PUT" | "POST" | "DELETE",
  path: string,
  body: Record<string, unknown> | unknown[] | null,
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneWrite(token, method, path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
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

export interface NewSupplier {
  name: string;
  siret: string | null;
  vatNumber: string | null;
  email: string | null;
  address: { address: string; postalCode: string; city: string } | null;
}

/** Établissement relié à Pennylane : jeton déchiffré (droit « pennylane.write », établissement contrôlé). */
async function establishmentTarget(ctx: AccessContext, establishmentId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { token: openPennylaneToken(c.secretEnc), connId: c.id };
}

/** Créer un fournisseur dans Pennylane (POST /suppliers, scope suppliers:all) ; rend son identifiant Pennylane. */
export async function createSupplierInPennylane(
  ctx: AccessContext,
  establishmentId: string,
  s: NewSupplier,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  const name = s.name.trim().slice(0, 200);
  if (!name) throw new PennylaneError("Nom du fournisseur obligatoire.", 422);
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const siret = s.siret?.replace(/\s/g, "") ?? "";
  const body: Record<string, unknown> = { name };
  if (/^\d{14}$/.test(siret)) body.establishment_no = siret;
  if (s.vatNumber?.trim()) body.vat_number = s.vatNumber.trim();
  if (s.email?.trim()) body.emails = [s.email.trim()];
  if (s.address) body.postal_address = { ...s.address, postal_code: s.address.postalCode, country_alpha2: "FR" };
  if (body.postal_address) delete (body.postal_address as Record<string, unknown>).postalCode;
  const key = creationKey("supplier", establishmentId, body);
  const known = await createdParty(ctx, "pennylane.supplier.create", key, dbx);
  if (known) return known;
  const j = await write(connId, token, "POST", "/suppliers", body, dbx, fetcher);
  const id = String(j?.id ?? "");
  if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu le fournisseur.");
  clearPennylaneLists();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "pennylane.supplier.create",
    entityType: "establishment",
    entityId: establishmentId,
    establishmentId,
    before: null,
    after: { supplier: name, pennylaneId: id, key },
  });
  return id;
}

export interface NewInvoice {
  file: { bytes: Uint8Array; name: string; type: string };
  supplierId: string;
  supplierName: string;
  number: string | null;
  date: string;
  deadline: string;
  amountTtc: string;
  vatRate: string;
  /** Audit 60 métiers A-21 (v0.555) : part du TTC à un second taux (facture à deux taux), comprise dans amountTtc. */
  second?: { amountTtc: string; vatRate: string } | null;
}

/** Saisie d'une facture à déposer : tout est contrôlé avant le premier envoi, création du fournisseur comprise (C19-040). */
export function checkNewInvoice(inv: Omit<NewInvoice, "file" | "supplierId" | "supplierName" | "number">) {
  if (!isCalendarDay(inv.date) || !isCalendarDay(inv.deadline))
    throw new PennylaneError("Date incomplète : choisissez le jour, le mois et l'année.", 422);
  const code = pennylaneVatCode(inv.vatRate);
  if (!code) throw new PennylaneError("Taux de TVA inconnu.", 422);
  if (!/^\d{1,7}([.,]\d{1,2})?$/.test(inv.amountTtc.trim()))
    throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
  const ttc = Money.of(inv.amountTtc.trim().replace(",", "."));
  if (ttc.isZero() || ttc.isNegative()) throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
  // TTC saisi → HT et TVA par taux (arrondis au centime, TVA = TTC − HT).
  const parts: { ttc: Money; rate: string; code: string }[] = [];
  if (inv.second?.amountTtc.trim()) {
    const code2 = pennylaneVatCode(inv.second.vatRate);
    if (!code2) throw new PennylaneError("Second taux de TVA inconnu.", 422);
    if (!/^\d{1,7}([.,]\d{1,2})?$/.test(inv.second.amountTtc.trim()))
      throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
    const ttc2 = Money.of(inv.second.amountTtc.trim().replace(",", "."));
    const ttc1 = ttc.sub(ttc2);
    if (ttc2.isZero() || ttc2.isNegative() || ttc1.isZero() || ttc1.isNegative())
      throw new PennylaneError("Le montant au second taux doit être inférieur au total TTC.", 422);
    if (code2 === code) throw new PennylaneError("Choisissez deux taux différents.", 422);
    parts.push({ ttc: ttc1, rate: new D(inv.vatRate).toFixed(4), code });
    parts.push({ ttc: ttc2, rate: new D(inv.second.vatRate).toFixed(4), code: code2 });
  } else parts.push({ ttc, rate: new D(inv.vatRate).toFixed(4), code });
  return { ttc, parts };
}

/**
 * Déposer une facture fournisseur dans Pennylane depuis ALTAIR (photo ou PDF) : fichier envoyé (POST /file_attachments),
 * puis facture importée sur une ligne par taux choisi, deux au plus (POST /supplier_invoices/import). Elle apparaît tout de suite
 * dans Finance › Factures, et la synchronisation suivante relit sa version Pennylane.
 */
export async function importInvoiceToPennylane(
  ctx: AccessContext,
  establishmentId: string,
  inv: NewInvoice,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  if (!/^\d+$/.test(inv.supplierId)) throw new PennylaneError("Fournisseur inconnu.", 422);
  const { ttc, parts } = checkNewInvoice(inv);
  const lines = parts.map((p) => {
    const lineHt = p.ttc.div(new D(1).plus(p.rate)).round();
    return { ttc: p.ttc, ht: lineHt, tax: p.ttc.sub(lineHt), code: p.code };
  });
  const ht = lines.reduce((a, l) => a.add(l.ht), Money.zero());
  const tax = ttc.sub(ht);
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const key = creationKey(
    "supplier_invoice",
    establishmentId,
    [
      inv.supplierId,
      inv.date,
      inv.deadline,
      ttc.toFixed(),
      inv.number?.trim() ?? "",
      parts.map((p) => [p.code, p.ttc.toFixed()]),
    ],
    inv.file.bytes,
  );
  const { j, id } = await guardedCreate(ctx, establishmentId, "supplier_invoice", key, dbx, async (step) => {
    step.asked = false;
    // FI-18 (v0.600) : un fichier déjà déposé chez Pennylane (import refusé puis corrigé) est réutilisé, pas redéposé.
    const fileHash = createHash("sha256").update(establishmentId).update("\0").update(inv.file.bytes).digest("hex");
    const fileId =
      (await uploadedFile(ctx, fileHash, dbx)) ??
      (await (async () => {
        try {
          const uploaded = await pennylaneUpload(token, inv.file.bytes, inv.file.name, fetcher, inv.file.type);
          await writeAudit(dbx, {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            action: FILE_UPLOADED,
            entityType: "pennylane_record",
            entityId: null,
            establishmentId,
            before: null,
            after: { fileHash, fileId: uploaded },
          });
          return uploaded;
        } catch (e) {
          if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
          throw e;
        }
      })());
    const body: Record<string, unknown> = {
      file_attachment_id: fileId,
      supplier_id: Number(inv.supplierId),
      date: inv.date,
      deadline: inv.deadline,
      currency_amount_before_tax: ht.toFixed(),
      currency_amount: ttc.toFixed(),
      currency_tax: tax.toFixed(),
      invoice_lines: lines.map((l) => ({
        currency_amount: l.ttc.toFixed(),
        currency_tax: l.tax.toFixed(),
        vat_rate: l.code,
      })),
    };
    if (inv.number?.trim()) body.invoice_number = inv.number.trim().slice(0, 100);
    // FI-08 : la clé de création suit la facture dans Pennylane (repérable si un envoi coupé l'a quand même créée).
    body.external_reference = `altair-${key}`;
    step.asked = true;
    const j = await write(connId, token, "POST", "/supplier_invoices/import", body, dbx, fetcher);
    const id = String(j?.id ?? "");
    if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu la facture.");
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: FILE_USED,
      entityType: "pennylane_record",
      entityId: null,
      establishmentId,
      before: null,
      after: { fileId, pennylaneId: id },
    });
    return { j, id };
  });
  const R = schema.pennylaneRecords;
  // Miroir, journal et fin de tentative ensemble : tout ou rien.
  const row = await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        kind: "supplier_invoice",
        externalId: id,
        number: inv.number?.trim() || null,
        thirdParty: inv.supplierName.slice(0, 150),
        date: inv.date,
        dueDate: inv.deadline,
        amount: ttc.toFixed(),
        remaining: ttc.toFixed(),
        paymentStatus: "unpaid",
        currency: "EUR",
        tax: tax.toFixed(),
        raw: { ...(j ?? {}), supplier: { id: Number(inv.supplierId) }, altair_imported: true },
      })
      .onConflictDoNothing()
      .returning({ id: R.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.invoice.import",
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { supplier: inv.supplierName, number: inv.number, amountTtc: ttc.toFixed(), pennylaneId: id },
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ATTEMPT_DONE,
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { key, kind: "supplier_invoice", pennylaneId: id },
    });
    return row;
  });
  return row?.id ?? id;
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

/* ───────── Lot 4 Pennylane dans ALTAIR : ventes (factures client, lu le 17/12/2026 sur pennylane.readme.io) ───────── */

export interface NewCustomer {
  type: "company" | "individual";
  name: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  address: { address: string; postalCode: string; city: string };
}

/** Créer un client dans Pennylane (POST /customers, scope customers:all) ; rend son identifiant Pennylane. */
export async function createCustomerInPennylane(
  ctx: AccessContext,
  establishmentId: string,
  c: NewCustomer,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  const a = c.address;
  if (!a.address.trim() || !/^\d{5}$/.test(a.postalCode.trim()) || !a.city.trim())
    throw new PennylaneError("Adresse du client incomplète.", 422);
  const body: Record<string, unknown> = {
    customer_type: c.type,
    billing_address: {
      address: a.address.trim().slice(0, 200),
      postal_code: a.postalCode.trim(),
      city: a.city.trim().slice(0, 100),
      country_alpha2: "FR",
    },
  };
  if (c.type === "company") {
    const name = c.name.trim().slice(0, 200);
    if (!name) throw new PennylaneError("Nom du client obligatoire.", 422);
    body.name = name;
  } else {
    const first = c.firstName?.trim().slice(0, 100) ?? "",
      last = c.lastName?.trim().slice(0, 100) ?? "";
    if (!first || !last) throw new PennylaneError("Prénom et nom du client obligatoires.", 422);
    body.first_name = first;
    body.last_name = last;
  }
  if (c.email?.trim()) body.emails = [c.email.trim()];
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const key = creationKey("customer", establishmentId, body);
  const known = await createdParty(ctx, "pennylane.customer.create", key, dbx);
  if (known) return known;
  const j = await write(connId, token, "POST", "/customers", body, dbx, fetcher);
  const id = String(j?.id ?? "");
  if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu le client.");
  clearPennylaneLists();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "pennylane.customer.create",
    entityType: "establishment",
    entityId: establishmentId,
    establishmentId,
    before: null,
    after: { customer: body.name ?? `${body.first_name} ${body.last_name}`, pennylaneId: id, key },
  });
  return id;
}

export interface SaleLine {
  label: string;
  quantity: string;
  unitPriceHt: string;
  vatRate: string;
}
export interface NewCustomerInvoice {
  customerId: string;
  customerName: string;
  date: string;
  deadline: string;
  label: string | null;
  lines: SaleLine[];
  /** true : brouillon (modifiable dans Pennylane) ; false : facture finalisée, numérotée. */
  draft: boolean;
}

/** Totaux HT, TVA, TTC d'une facture client, au centime, ligne par ligne (Money, jamais de flottant). */
export function saleTotals(lines: SaleLine[]) {
  let ht = Money.zero(),
    tax = Money.zero();
  for (const l of lines) {
    const lineHt = Money.of(l.unitPriceHt).mul(l.quantity).round();
    ht = ht.add(lineHt);
    tax = tax.add(lineHt.mul(l.vatRate).round());
  }
  return { ht, tax, ttc: ht.add(tax) };
}

const QTY = /^\d{1,6}([.,]\d{1,3})?$/;
const PRICE = /^\d{1,7}([.,]\d{1,2})?$/;

/** Saisie d'une facture client : dates et lignes contrôlées avant le premier envoi, création du client comprise (C19-040). */
export function checkCustomerInvoice(inv: Pick<NewCustomerInvoice, "date" | "deadline" | "lines">): SaleLine[] {
  if (!isCalendarDay(inv.date) || !isCalendarDay(inv.deadline) || inv.deadline < inv.date)
    throw new PennylaneError("Date incomplète : choisissez le jour, le mois et l'année.", 422);
  const lines = inv.lines
    .map((l) => ({
      label: l.label.trim().slice(0, 200),
      quantity: l.quantity.trim().replace(",", "."),
      unitPriceHt: l.unitPriceHt.trim().replace(",", "."),
      vatRate: l.vatRate,
    }))
    .filter((l) => l.label || l.quantity || l.unitPriceHt);
  if (!lines.length || lines.length > 50) throw new PennylaneError("Ajoutez au moins une ligne.", 422);
  for (const l of lines) {
    if (!l.label || !QTY.test(l.quantity) || !PRICE.test(l.unitPriceHt) || !pennylaneVatCode(l.vatRate))
      throw new PennylaneError("Ligne incomplète.", 422);
    if (Money.of(l.quantity).isZero()) throw new PennylaneError("Ligne incomplète.", 422);
  }
  return lines;
}

/** Facturer un client depuis ALTAIR (POST /customer_invoices) : brouillon ou facture finalisée, lignes libres. */
export async function createCustomerInvoiceInPennylane(
  ctx: AccessContext,
  establishmentId: string,
  inv: NewCustomerInvoice,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  if (!/^\d+$/.test(inv.customerId)) throw new PennylaneError("Client inconnu.", 422);
  const lines = checkCustomerInvoice(inv);
  const t = saleTotals(lines);
  const body: Record<string, unknown> = {
    date: inv.date,
    deadline: inv.deadline,
    customer_id: Number(inv.customerId),
    draft: inv.draft,
    invoice_lines: lines.map((l) => ({
      label: l.label,
      quantity: Number(l.quantity),
      raw_currency_unit_price: l.unitPriceHt,
      unit: "piece",
      vat_rate: pennylaneVatCode(l.vatRate),
    })),
  };
  if (inv.label?.trim()) body.label = inv.label.trim().slice(0, 2000);
  const { token, connId } = await establishmentTarget(ctx, establishmentId, dbx);
  const key = creationKey("customer_invoice", establishmentId, body);
  const { j, id } = await guardedCreate(ctx, establishmentId, "customer_invoice", key, dbx, async () => {
    const j = (await write(connId, token, "POST", "/customer_invoices", body, dbx, fetcher)) as Record<
      string,
      unknown
    > | null;
    const id = String(j?.id ?? "");
    if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu la facture.");
    return { j, id };
  });
  // FI-16 (v0.600) : Pennylane peut arrondir la TVA sur le total : ses montants rendus font foi dès la création.
  const amt = (v: unknown, fallback: Money) =>
    typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Money.of(v) : fallback;
  const ttc = amt(j?.currency_amount, t.ttc);
  const tax = amt(j?.currency_tax, t.tax);
  const R = schema.pennylaneRecords;
  const row = await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        kind: "customer_invoice",
        externalId: id,
        number: typeof j?.invoice_number === "string" ? j.invoice_number : null,
        label: inv.label?.trim() || null,
        thirdParty: inv.customerName.slice(0, 150),
        date: inv.date,
        dueDate: inv.deadline,
        amount: ttc.toFixed(),
        remaining: inv.draft ? null : ttc.toFixed(),
        paymentStatus: inv.draft ? "unknown" : "unpaid",
        currency: "EUR",
        tax: tax.toFixed(),
        raw: { ...(j ?? {}), draft: inv.draft, customer: { id: Number(inv.customerId) }, altair_created: true },
      })
      .onConflictDoNothing()
      .returning({ id: R.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.customer_invoice.create",
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { customer: inv.customerName, ttc: ttc.toFixed(), draft: inv.draft, pennylaneId: id },
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ATTEMPT_DONE,
      entityType: "pennylane_record",
      entityId: row?.id ?? null,
      establishmentId,
      before: null,
      after: { key, kind: "customer_invoice", pennylaneId: id },
    });
    return row;
  });
  return row?.id ?? id;
}

/** Facture client de l'organisation, établissement contrôlé, jeton déchiffré. */
async function saleTarget(ctx: AccessContext, recordId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  if (!isUuid(recordId)) throw new PennylaneError("Facture client introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "customer_invoice")));
  if (!r) throw new PennylaneError("Facture client introuvable.", null, "introuvable");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: openPennylaneToken(c.secretEnc), connId: c.id };
}

export type SaleAction = "finalize" | "send" | "paid";

/**
 * Geste sur une facture client : finaliser (PUT …/finalize), envoyer par e-mail au client (POST …/send_by_email,
 * adresses du client dans Pennylane ; refusé si déjà envoyée), marquer payée (PUT …/mark_as_paid).
 */
export async function customerInvoiceAction(
  ctx: AccessContext,
  recordId: string,
  action: SaleAction,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  const { r, token, connId } = await saleTarget(ctx, recordId, dbx);
  const raw = r.raw as Record<string, unknown>;
  const R = schema.pennylaneRecords;
  // Annulée ou supprimée dans Pennylane : ni envoyée au client, ni marquée payée (C19-188).
  if (cancelledInPennylane(raw)) throw new PennylaneError("Facture annulée dans Pennylane.", 422);
  const base = `/customer_invoices/${r.externalId}`;
  let patch: Partial<typeof R.$inferInsert> = {};
  if (action === "finalize") {
    if (raw.draft !== true && raw.status !== "draft") throw new PennylaneError("Facture déjà finalisée.", 422);
    const j = (await write(connId, token, "PUT", `${base}/finalize`, null, dbx, fetcher)) as Record<
      string,
      unknown
    > | null;
    patch = {
      number: typeof j?.invoice_number === "string" ? j.invoice_number : r.number,
      paymentStatus: "unpaid",
      remaining: r.amount,
      raw: { ...raw, ...(j ?? {}), draft: false, status: "upcoming" },
    };
  } else if (action === "send") {
    if (raw.draft === true || raw.status === "draft") throw new PennylaneError("Finalisez la facture avant.", 422);
    if (raw.email_status === "sent" || raw.email_status === "opened")
      throw new PennylaneError("Facture déjà envoyée.", 422);
    await write(connId, token, "POST", `${base}/send_by_email`, {}, dbx, fetcher);
    patch = { raw: { ...raw, email_status: "sent" } };
  } else {
    if (raw.draft === true || raw.status === "draft") throw new PennylaneError("Finalisez la facture avant.", 422);
    await write(connId, token, "PUT", `${base}/mark_as_paid`, null, dbx, fetcher);
    patch = { paymentStatus: "paid", remaining: "0.0000", raw: { ...raw, paid: true, status: "paid" } };
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set(patch)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, r.id)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `pennylane.customer_invoice.${action}`,
      entityType: "pennylane_record",
      entityId: r.id,
      establishmentId: r.establishmentId,
      before: { status: raw.status ?? null, paymentStatus: r.paymentStatus },
      after: { number: patch.number ?? r.number, customer: r.thirdParty },
    });
  });
}
