import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { SUBJECT_KINDS, REQUEST_TYPES, REQUEST_CHANNELS, REQUEST_STATUSES } from "@/lib/privacy/templates";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class PrivacyError extends DomainError {}
/** Export individuel au-delà du plafond (K-133) : rien n'est préparé ni tracé. */
export class PrivacyExportTooLargeError extends PrivacyError {}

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
const optUuid = z
  .string()
  .uuid()
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const codes = <T extends readonly { code: string }[]>(l: T) =>
  l.map((x) => x.code) as [T[number]["code"], ...T[number]["code"][]];

export const privacyRequestSchema = z
  .object({
    subjectKind: z.enum(codes(SUBJECT_KINDS), "Personne concernée : salarié, client ou autre"),
    employeeId: optUuid,
    customerId: optUuid,
    subjectLabel: z
      .string()
      .trim()
      .max(160)
      .optional()
      .nullable()
      .transform((v) => v || null),
    establishmentId: optUuid,
    requestType: z.enum(codes(REQUEST_TYPES), "Type de demande obligatoire"),
    channel: z.enum(codes(REQUEST_CHANNELS), "Canal de réception obligatoire"),
    receivedOn: isoDate,
    targetOn: optDate,
  })
  .refine((v) => !v.targetOn || v.targetOn >= v.receivedOn, {
    message: "La date visée ne peut pas précéder la date de réception.",
  });

export const privacyUpdateSchema = z.object({
  status: z.enum(codes(REQUEST_STATUSES), "Statut invalide"),
  respondedOn: optDate,
  outcome: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Absent : date visée inchangée ; "" ou null : date visée effacée. */
  targetOn: isoDate
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v === undefined ? undefined : v || null)),
});
const CLOSED = ["traitee", "refusee", "sans_suite"] as const;
export const isClosed = (s: string) => (CLOSED as readonly string[]).includes(s);

export const P = schema.privacyRequests;

export async function loadRequest(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  else if (ctx.establishmentIds !== null) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  return r;
}
