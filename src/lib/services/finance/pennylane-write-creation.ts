import { createHash } from "node:crypto";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Fetcher, PennylaneError, pennylaneUpload } from "@/lib/pennylane/client";
import { Money, D } from "@/lib/finance";
import { clearPennylaneLists } from "@/lib/services/finance/pennylane-lists";
import { writeAudit } from "@/lib/services/core/audit";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  establishmentTarget,
  creationKey,
  createPartyOnce,
  write,
  guardedCreate,
  uploadedFile,
  FILE_UPLOADED,
  markReadOnly,
  FILE_USED,
  ATTEMPT_DONE,
} from "@/lib/services/finance/pennylane-write-commun";
import { pennylaneVatCode } from "@/lib/services/finance/pennylane-write-commandes";
import { typedNumber } from "@/lib/format/nombre-saisi";

export interface NewSupplier {
  name: string;
  siret: string | null;
  vatNumber: string | null;
  email: string | null;
  address: { address: string; postalCode: string; city: string } | null;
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
  return createPartyOnce(ctx, establishmentId, "pennylane.supplier.create", key, dbx, async () => {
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
  });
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
  // « 1 234,50 € » recopié de la facture est accepté (C11-131).
  const montant = typedNumber(inv.amountTtc);
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(montant)) throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
  const ttc = Money.of(montant);
  if (ttc.isZero() || ttc.isNegative()) throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
  // TTC saisi → HT et TVA par taux (arrondis au centime, TVA = TTC − HT).
  const parts: { ttc: Money; rate: string; code: string }[] = [];
  if (inv.second?.amountTtc.trim()) {
    const code2 = pennylaneVatCode(inv.second.vatRate);
    if (!code2) throw new PennylaneError("Second taux de TVA inconnu.", 422);
    const montant2 = typedNumber(inv.second.amountTtc);
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(montant2)) throw new PennylaneError("Montant illisible (ex. 150,50).", 422);
    const ttc2 = Money.of(montant2);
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
      (await uploadedFile(ctx, establishmentId, fileHash, dbx)) ??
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
