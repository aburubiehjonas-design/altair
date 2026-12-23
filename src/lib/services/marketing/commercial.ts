/**
 * Commercial (module « Commercial », phase 6) : demandes de groupes, privatisations, séminaires et traiteur,
 * suivies par étape jusqu'au devis accepté, avec relances datées et historique.
 * Droits : ceux des devis (`quotes.view`, `quotes.manage`).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import type { LEAD_ACTIVITY_KIND_CODES } from "@/lib/db/value-lists";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { EVENT_KINDS } from "@/lib/quotes/rules";
import { LEAD_SOURCES, OPEN_STAGES } from "@/lib/commercial/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class LeadError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
  .refine(isCalendarDay, "Date invalide");
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = isoDate
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const codes = <T extends readonly { code: string }[]>(list: T) =>
  list.map((x) => x.code) as [T[number]["code"], ...T[number]["code"][]];

export const leadSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z.string().trim().min(2, "Objet de la demande obligatoire").max(160),
  eventKind: z
    .enum(codes(EVENT_KINDS))
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  eventDate: optDate,
  guests: z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v) => (v === "" || v == null ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 5000), "Nombre de personnes invalide"),
  budgetTtc: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Budget invalide (ex. 2500 ou 2 500,00)"),
  contactName: z.string().trim().min(2, "Nom du contact obligatoire").max(120),
  company: opt(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("E-mail invalide")
    .max(200)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  phone: opt(30),
  source: z
    .enum(codes(LEAD_SOURCES))
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  nextActionOn: optDate,
  nextAction: opt(200),
  notes: opt(3000),
  customerId: z
    .string()
    .uuid()
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
});
export type LeadInput = z.input<typeof leadSchema>;

async function checkCustomer(ctx: AccessContext, customerId: string | null, dbx: DB) {
  if (!customerId) return;
  const [c] = await dbx
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .where(and(eq(schema.customers.id, customerId), eq(schema.customers.organizationId, ctx.organizationId)));
  if (!c) throw new LeadError("Client introuvable.", { code: "introuvable" });
}

async function log(
  tx: DB | Tx,
  organizationId: string,
  leadId: string,
  kind: (typeof LEAD_ACTIVITY_KIND_CODES)[number],
  text: string,
  userId: string | null,
) {
  await tx.insert(schema.leadActivities).values({ organizationId, leadId, kind, text, createdBy: userId });
}

export async function createLead(ctx: AccessContext, input: LeadInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const v = leadSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await checkCustomer(ctx, v.customerId, dbx);
  return dbx.transaction(async (tx) => {
    const [l] = await tx
      .insert(schema.leads)
      .values({ organizationId: ctx.organizationId, ...v, ownerUserId: ctx.userId, createdBy: ctx.userId })
      .returning();
    await log(tx, ctx.organizationId, l!.id, "etape", "Demande enregistrée.", ctx.userId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.create",
      entityType: "lead",
      entityId: l!.id,
      after: l,
    });
    return l!;
  });
}

/** Relances dues (aujourd'hui ou en retard), pour les alertes et l'accueil. */
export async function dueFollowUps(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      id: schema.leads.id,
      title: schema.leads.title,
      contactName: schema.leads.contactName,
      nextActionOn: schema.leads.nextActionOn,
      nextAction: schema.leads.nextAction,
    })
    .from(schema.leads)
    .where(
      and(
        eq(schema.leads.organizationId, ctx.organizationId),
        inArray(schema.leads.establishmentId, establishmentIds),
        inArray(schema.leads.stage, OPEN_STAGES),
        sql`${schema.leads.nextActionOn} <= ${today}`,
      ),
    )
    .orderBy(asc(schema.leads.nextActionOn));
}
