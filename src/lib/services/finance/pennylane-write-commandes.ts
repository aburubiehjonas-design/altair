import { sql, and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Fetcher, PennylaneError } from "@/lib/pennylane/client";
import { D, Money, fromHT } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import {
  target,
  creationKey,
  guardedCreate,
  upload,
  post,
  ATTEMPT_DONE,
} from "@/lib/services/finance/pennylane-write-commun";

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
