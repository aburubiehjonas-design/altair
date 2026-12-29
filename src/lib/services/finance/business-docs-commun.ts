import { typedNumber } from "@/lib/format/nombre-saisi";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import {
  isDocCategory,
  SENSITIVITY,
  canReadSensitivity,
  DOC_CATEGORIES,
  effectiveSensitivity,
} from "@/lib/business-docs/rules";
import { checklistSlot } from "@/lib/business-docs/checklist";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export class DocError extends DomainError {}
export const MAX_DOC_BYTES = Math.floor(4.5 * 1024 * 1024);
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optDate = isoDate
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const docSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    category: z.string().refine(isDocCategory, "Catégorie obligatoire"),
    title: z.string().trim().min(2, "Intitulé obligatoire").max(120),
    party: opt(120),
    reference: opt(80),
    issuedOn: optDate,
    expiresOn: optDate,
    reminderDays: z.coerce
      .number()
      .int()
      .min(0, "Rappel : 0 à 365 jours")
      .max(365, "Rappel : 0 à 365 jours")
      .optional(),
    annualCost: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Montant annuel invalide (ex. 1 250,00)"),
    notes: opt(2000),
    /** Date de préavis saisie (jamais calculée par ALTAIR). */
    noticeOn: optDate,
    /** Absent (undefined) : niveau conservé en modification ; "" ou null : « Selon la catégorie » (niveau de la catégorie). */
    sensitivity: z
      .enum(SENSITIVITY, "Niveau de confidentialité invalide")
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => (v === undefined ? undefined : v || null)),
    /** Ligne de la liste « Pièces de l'établissement » (absent : inchangé en modification). */
    checklistCode: z
      .string()
      .optional()
      .nullable()
      .refine((v) => !v || !!checklistSlot(v), "Ligne de la liste inconnue")
      .transform((v) => v || undefined),
  })
  .refine((v) => !v.issuedOn || !v.expiresOn || v.expiresOn >= v.issuedOn, {
    message: "L'échéance précède la date du document.",
  })
  .refine((v) => !v.noticeOn || !v.expiresOn || v.noticeOn <= v.expiresOn, {
    message: "La date de préavis doit précéder l'échéance.",
  });
export type DocInput = z.input<typeof docSchema>;
export interface DocFile {
  fileName: string;
  bytes: Uint8Array;
}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Q = DB | Tx;

export function checkFile(f: DocFile | null) {
  if (!f || !f.bytes.length) return null;
  if (f.bytes.length > MAX_DOC_BYTES)
    throw new DocError("Fichier trop lourd : 4,5 Mo au maximum (photographiez la page ou compressez le PDF).");
  const mime = sniffMime(f.bytes);
  if (!mime) throw new DocError("Format accepté : PDF, JPEG, PNG ou WebP.");
  const fileName = f.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  return {
    fileName,
    mime,
    size: f.bytes.length,
    data: Buffer.from(f.bytes),
    sha256: fileSha256(f.bytes),
  };
}

/** Charge un document de l'organisation, dans le périmètre d'établissements et au niveau de sensibilité lisible par le rôle. */
export async function load(ctx: AccessContext, id: string, dbx: Q) {
  if (!isUuid(id)) throw new DocError("Document introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select(sansFichiers(schema.businessDocuments))
    .from(schema.businessDocuments)
    .where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId)));
  if (!d) throw new DocError("Document introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, d.establishmentId, dbx as DB);
  // Même message qu'un document absent : on ne révèle pas l'existence d'un document à accès restreint.
  if (!canReadSensitivity(ctx, d.sensitivity)) throw new DocError("Document introuvable.", { code: "introuvable" });
  return d;
}

export const values = (v: z.output<typeof docSchema>, keepSensitivity?: string | null) => ({
  establishmentId: v.establishmentId,
  category: v.category,
  title: v.title,
  party: v.party,
  reference: v.reference,
  issuedOn: v.issuedOn,
  expiresOn: v.expiresOn,
  reminderDays: v.reminderDays ?? DOC_CATEGORIES.find((c) => c.code === v.category)!.reminder,
  annualCost: v.annualCost,
  notes: v.notes,
  noticeOn: v.noticeOn,
  sensitivity: effectiveSensitivity(v.category, v.sensitivity === undefined ? keepSensitivity : v.sensitivity),
  // undefined : colonne non écrite (drizzle ignore les clés indéfinies), la ligne de la liste est conservée.
  checklistCode: v.checklistCode,
});

/** On n'écrit pas un document que l'on ne pourrait plus relire (ex. un gérant et la catégorie « Banque »). */
export function assertCanWriteLevel(ctx: AccessContext, level: string) {
  if (!canReadSensitivity(ctx, level))
    throw new DocError(
      "Document à accès restreint (banque, impôts…) : seuls la direction et le comptable peuvent l'ajouter ou le modifier.",
    );
}

/** Empreinte d'un fichier, celle que compare `findDuplicate`. */
export const fileSha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
