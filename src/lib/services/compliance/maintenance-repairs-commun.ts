import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { jourParis, isCalendarDay } from "@/lib/format/date-heure";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR, toDecimal } from "@/lib/finance";
import { DOCUMENT_MAX_BYTES, sniffDocumentMime, readRepairDocument } from "@/lib/maintenance/document-reader";
import { companyKey } from "@/lib/administratif/directory";
import { type ReadDocument } from "@/lib/maintenance/invoice-text";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const Q = schema.maintenanceQuotes,
  I = schema.maintenanceInvoices,
  P = schema.maintenanceIssues,
  V = schema.maintenanceInterventions,
  R = schema.pennylaneRecords;
/**
 * Devis validé dont le coût reste à venir : ni facture rattachée, ni panne réparée par une visite chiffrée depuis l'accord
 * (C06-253). Sans cela, la visite comptait dans les coûts et le devis restait « engagé », puis réclamé chaque semaine.
 */
export const costAwaited = sql`(NOT EXISTS (
    SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${Q.issueId} AND mi.cancelled_at IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM maintenance_interventions mv JOIN maintenance_issues mp ON mp.id = mv.issue_id
    WHERE mv.issue_id = ${Q.issueId} AND mp.status = 'resolu' AND mv.cancelled_at IS NULL AND mv.cost_ht IS NOT NULL
      AND mv.created_at > ${Q.decidedAt}
      AND mv.performed_on >= (${Q.decidedAt} AT TIME ZONE 'Europe/Paris')::date))`;
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => jourParis(d);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
export const eur = (v: string | null) => (v === null ? null : formatEUR(Money.of(toDecimal(v, "Montant").toFixed(2))));
export const amountText = (ht: string | null, ttc: string | null) =>
  [ht && `${eur(ht)} HT`, ttc && `${eur(ttc)} TTC`].filter(Boolean).join(" · ");

export interface UploadedDocument {
  bytes: Uint8Array;
  name: string | null;
}

/** Contrôle du fichier déposé (PDF ou photo, 4,5 Mo) et lecture automatique des montants (PDF seulement). */
export async function takeDocument(doc: UploadedDocument | null) {
  if (!doc || !doc.bytes.length) return null;
  if (doc.bytes.length > DOCUMENT_MAX_BYTES) throw new MaintenanceError("Document trop lourd : 4,5 Mo au maximum.");
  const mime = sniffDocumentMime(doc.bytes);
  if (!mime) throw new MaintenanceError("Le document doit être un PDF ou une photo (JPEG, PNG, WebP).");
  const read = await readRepairDocument(doc.bytes, mime);
  return {
    bytes: Buffer.from(doc.bytes),
    mime,
    name: (doc.name ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 120) || null,
    read,
  };
}

/**
 * Nom du réparateur lu dans le PDF. Une facture à la française commence souvent par le client : le restaurant devenait son
 * propre réparateur, et « Qui appeler » le proposait à la panne suivante (C06-474).
 */
export async function readRepairer(
  read: ReadDocument | null,
  organizationId: string,
  establishmentId: string,
  dbx: DB | Tx,
): Promise<string | null> {
  const key = read?.seller ? companyKey(read.seller) : "";
  if (!read?.seller || !key) return null;
  const [own] = await dbx
    .select({ name: schema.establishments.name, legalName: schema.companies.legalName })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  return own && [own.name, own.legalName].some((n) => companyKey(n) === key) ? null : read.seller;
}

/** HT au-dessus du TTC : les deux montants sont inversés ou l'un est faux (C06-083). Le coût HT de l'année en dépend. */
export function checkAmounts(amountHt: string | null, amountTtc: string | null) {
  if (amountHt && amountTtc && toDecimal(amountHt, "Montant HT").gt(toDecimal(amountTtc, "Montant TTC")))
    throw new MaintenanceError("Le montant HT dépasse le montant TTC : vérifiez les deux montants.");
}

/**
 * Montants saisis, complétés par ceux du PDF. Un montant tapé qui contredit le PDF dit que la lecture est fausse : l'autre
 * montant lu n'est pas repris. Corriger le seul TTC gardait un HT faux dans les coûts (C06-302).
 */
export function fillAmounts(typed: { amountHt: string | null; amountTtc: string | null }, read: ReadDocument | null) {
  const { amountHt, amountTtc } = typed;
  const agrees = (a: string | null, b: string | null | undefined) =>
    !a || !b || toDecimal(a, "Montant").eq(toDecimal(b, "Montant"));
  // Réparation gratuite, sous garantie : 0 € TTC fait 0 € HT, ce n'est pas un montant manquant (C06-377).
  const free = !!amountTtc && toDecimal(amountTtc, "Montant TTC").isZero();
  return {
    amountHt: amountHt ?? (free ? "0.00" : agrees(amountTtc, read?.totalTtc) ? (read?.totalHt ?? null) : null),
    amountTtc: amountTtc ?? (agrees(amountHt, read?.totalHt) ? (read?.totalTtc ?? null) : null),
  };
}

export const extractedJson = (r: ReadDocument | null | undefined) => (r ? { ...r } : null);

/* ──────────────── Notifications ──────────────── */

export async function notifyApprovers(
  tx: Tx | DB,
  organizationId: string,
  establishmentId: string,
  except: string | null,
  n: { kind: string; title: string; body: string; href: string },
) {
  const to = await membersWith(tx, organizationId, "maintenance.approve", establishmentId, except);
  if (!to.length) return false;
  return reachedSomeone(
    await dispatchNotification(tx, organizationId, to, { category: "maintenance", establishmentId, ...n }),
  );
}

/** Un devis arrive ou est retenu : la panne encore « ouverte » passe « prise en charge », et le journal le garde. */
export async function takenInCharge(tx: Tx, ctx: AccessContext, issueId: string, quoteId: string) {
  const [row] = await tx
    .update(P)
    .set({ status: "en_cours" })
    .where(and(eq(P.id, issueId), eq(P.organizationId, ctx.organizationId), eq(P.status, "ouvert")))
    .returning({ id: P.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "ouvert" },
    after: { status: "en_cours", quoteId },
  });
}
export async function hasValidQuote(tx: DB | Tx, issueId: string) {
  const [v] = await tx
    .select({ id: Q.id })
    .from(Q)
    .where(and(eq(Q.issueId, issueId), eq(Q.status, "valide")))
    .limit(1);
  return !!v;
}
