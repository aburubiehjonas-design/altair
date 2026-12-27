/**
 * Commercial (module « Commercial », phase 6) : demandes de groupes, privatisations, séminaires et traiteur,
 * suivies par étape jusqu'au devis accepté, avec relances datées et historique.
 * Droits : ceux des devis (`quotes.view`, `quotes.manage`).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import type { LEAD_ACTIVITY_KIND_CODES } from "@/lib/db/value-lists";
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { EVENT_KINDS } from "@/lib/quotes/rules";
import { LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES, type LeadStage } from "@/lib/commercial/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { COUNTED_STATUSES, normalizePhone } from "@/lib/reservations/rules";
import { isCalendarDay } from "@/lib/format/date-heure";
import { todayParis } from "@/lib/web/scope";

export class LeadError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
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
    .email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).")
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
      establishmentId: schema.leads.establishmentId,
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

/** Durée d'affichage d'une demande classée dans Groupes ; un groupe accepté reste jusqu'à son jour. */
export const CLOSED_LEAD_DAYS = 30;

/** Demandes de groupe d'un établissement : toutes celles en cours, puis celles acceptées à venir ou classées depuis moins de 30 jours. */
export async function listLeads(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const l = schema.leads;
  const today = todayParis(now);
  const rows = await dbx
    .select({
      id: l.id,
      title: l.title,
      eventKind: l.eventKind,
      eventDate: l.eventDate,
      guests: l.guests,
      contactName: l.contactName,
      company: l.company,
      email: l.email,
      phone: l.phone,
      notes: l.notes,
      source: l.source,
      stage: l.stage,
      createdAt: l.createdAt,
    })
    .from(l)
    .where(
      and(
        eq(l.organizationId, ctx.organizationId),
        eq(l.establishmentId, establishmentId),
        or(
          inArray(l.stage, OPEN_STAGES),
          gte(l.closedAt, new Date(now.getTime() - CLOSED_LEAD_DAYS * 86_400_000)),
          // Mariage accepté en janvier pour juin : la demande quittait l'écran en février (C04-323).
          and(eq(l.stage, "gagne"), gte(l.eventDate, today)),
        ),
      ),
    )
    .orderBy(desc(l.createdAt), asc(l.id));
  const bookings = await leadBookings(ctx, establishmentId, rows, dbx);
  const rank = (s: string) => (s === "nouveau" ? 0 : OPEN_STAGES.includes(s as LeadStage) ? 1 : 2);
  return rows
    .map((r) => ({ ...r, stage: r.stage as LeadStage, ...bookings(r) }))
    .sort((a, b) => rank(a.stage) - rank(b.stage));
}

type LeadContact = {
  stage: string;
  eventDate: string | null;
  guests: number | null;
  phone: string | null;
  email: string | null;
  createdAt: Date;
};

/**
 * Demandes acceptées déjà notées dans les réservations (C04-289) : même téléphone ou même e-mail, le même jour. Déplacée à
 * une autre date avec le client, elle se reconnaît à son nombre de personnes ; annulée, elle est dite annulée (C04-326).
 */
async function leadBookings(ctx: AccessContext, establishmentId: string, leads: LeadContact[], dbx: DB) {
  const won = leads.filter((l) => l.stage === "gagne" && l.eventDate);
  const r = schema.reservations;
  const phones = won.flatMap((l) => normalizePhone(l.phone) ?? []),
    emails = won.flatMap((l) => l.email?.toLowerCase() ?? []);
  const booked =
    phones.length || emails.length
      ? await dbx
          .select({
            day: r.day,
            covers: r.covers,
            phone: r.phone,
            email: r.email,
            status: r.status,
            createdAt: r.createdAt,
          })
          .from(r)
          .where(
            and(
              eq(r.organizationId, ctx.organizationId),
              eq(r.establishmentId, establishmentId),
              or(
                phones.length ? inArray(r.phone, phones) : undefined,
                emails.length ? inArray(sql`lower(${r.email})`, emails) : undefined,
              ),
            ),
          )
      : [];
  const same = (a: string | null, b: string | null) => !!a && a.toLowerCase() === b?.toLowerCase();
  return (l: LeadContact): { noted: boolean; cancelled: boolean } => {
    if (l.stage !== "gagne" || !l.eventDate) return { noted: false, cancelled: false };
    const mine = booked.filter(
      (b) =>
        (same(normalizePhone(l.phone), b.phone) || same(l.email, b.email)) &&
        (b.day === l.eventDate || (b.createdAt >= l.createdAt && b.covers === l.guests)),
    );
    const noted = mine.some((b) => b.status !== "annulee");
    return { noted, cancelled: !noted && mine.length > 0 };
  };
}

/** Groupes acceptés à venir que personne n'a notés dans les réservations (C04-324) : la salle ne les attend pas. */
export async function acceptedNotBooked(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ id: string; eventDate: string }[]> {
  assertPermission(ctx, "quotes.view");
  const today = todayParis(now);
  return (await listLeads(ctx, establishmentId, now, dbx))
    .flatMap((l) =>
      l.stage === "gagne" && l.eventDate && l.eventDate >= today && !l.noted && !l.cancelled
        ? [{ id: l.id, eventDate: l.eventDate }]
        : [],
    )
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
}

/** Couverts déjà réservés les jours demandés par des groupes (C04-325) : on accepte en sachant ce qui est pris. */
export async function coversOnDays(
  ctx: AccessContext,
  establishmentId: string,
  days: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, number>> {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!days.length) return new Map();
  const r = schema.reservations;
  const rows = await dbx
    .select({ day: r.day, covers: sql<number>`sum(${r.covers})::int` })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        inArray(r.day, [...new Set(days)]),
        inArray(r.status, [...COUNTED_STATUSES]),
      ),
    )
    .groupBy(r.day);
  return new Map(rows.map((x) => [x.day, x.covers]));
}
export type LeadItem = Awaited<ReturnType<typeof listLeads>>[number];

/** Change l'étape d'une demande. Rien n'est envoyé au client : l'équipe l'appelle ou lui écrit. */
export async function setLeadStage(ctx: AccessContext, id: string, stage: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const next = LEAD_STAGES.find((s) => s.code === stage);
  if (!next) throw new LeadError("Étape inconnue.");
  if (!z.string().uuid().safeParse(id).success) throw new LeadError("Demande introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const l = schema.leads;
    const [cur] = await tx
      .select({ id: l.id, stage: l.stage, establishmentId: l.establishmentId })
      .from(l)
      .where(and(eq(l.id, id), eq(l.organizationId, ctx.organizationId)))
      .for("update");
    if (!cur) throw new LeadError("Demande introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, cur.establishmentId, tx as unknown as DB);
    if (cur.stage === next.code) return next;
    const closed = !OPEN_STAGES.includes(next.code);
    await tx
      .update(l)
      .set({
        stage: next.code,
        closedAt: closed ? new Date() : null,
        // La relance « répondre à la demande » est faite dès que l'équipe a pris la demande en main.
        nextActionOn: null,
        nextAction: null,
        updatedAt: new Date(),
      })
      .where(and(eq(l.id, id), eq(l.organizationId, ctx.organizationId)));
    await log(tx, ctx.organizationId, id, "etape", `Étape : ${next.label}.`, ctx.userId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.stage",
      entityType: "lead",
      entityId: id,
      before: { stage: cur.stage },
      after: { stage: next.code },
    });
    return next;
  });
}
