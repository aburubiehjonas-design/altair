import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { REGISTER_KINDS, type RegisterKind } from "@/lib/admin/registers";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { relatedTo } from "@/lib/admin/corrections";

export class RegisterError extends DomainError {}
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);
const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");

export const registerEntrySchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(REGISTER_KINDS.map((k) => k.code) as [RegisterKind, ...RegisterKind[]], { message: "Registre inconnu" }),
  topic: z.string().trim().min(1, "Type obligatoire").max(40),
  title: optText(160),
  employeeId: optUuid("Salarié invalide"),
  supplierId: optUuid("Fournisseur invalide"),
  organism: optText(160),
  performedOn: isoDate,
  /** Vide : échéance proposée par ALTAIR selon la périodicité du type. */
  nextDueOn: optDate,
  quantity: optInt(1, 1000, "Quantité entre 1 et 1 000"),
  size: optText(20),
  result: z
    .enum(["conforme", "reserves", "non_conforme", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  participants: optInt(0, 10000, "Nombre de participants invalide"),
  durationMinutes: optInt(1, 1440, "Durée entre 1 et 1 440 minutes"),
  observations: optText(2000),
  documentId: optUuid("Document invalide"),
});
export type RegisterEntryInput = z.input<typeof registerEntrySchema>;

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function ownDocument(ctx: AccessContext, documentId: string, establishmentId: string, dbx: DB) {
  const [doc] = await dbx
    .select({ id: schema.businessDocuments.id })
    .from(schema.businessDocuments)
    .where(
      and(
        eq(schema.businessDocuments.id, documentId),
        eq(schema.businessDocuments.organizationId, ctx.organizationId),
        eq(schema.businessDocuments.establishmentId, establishmentId),
      ),
    );
  if (!doc) throw new RegisterError("Document introuvable dans cet établissement.", { code: "introuvable" });
}

export const correctionRef = (id: string) => `correction:${id}`;

/** Ligne écrite à la main, sans rapport ni intervention derrière elle. */
export const isTyped = (e: { source: string; sourceRef: string | null; documentId: string | null }) =>
  e.source === "saisie" && !e.documentId && (!e.sourceRef || e.sourceRef.startsWith("correction:"));

/** Les autres versions de la même ligne, avant et après chaque correction. */
export async function otherVersions(ctx: AccessContext, establishmentId: string, id: string, tx: Pick<DB, "select">) {
  const r = schema.registerEntries;
  const links = (
    await tx
      .select({ id: r.id, ref: r.sourceRef, cancelledAt: r.cancelledAt })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.establishmentId, establishmentId),
          like(r.sourceRef, "correction:%"),
        ),
      )
  ).map((x) => ({ ...x, corrects: x.ref!.slice("correction:".length).split("#")[0]! }));
  const family = relatedTo(
    id,
    links.map((x) => [x.id, x.corrects]),
  );
  family.delete(id);
  return family;
}
