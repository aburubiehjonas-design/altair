/**
 * Commercial (module « Commercial », phase 6) : demandes de groupes, privatisations, séminaires et traiteur,
 * suivies par étape jusqu'au devis accepté, avec relances datées et historique.
 * Droits : ceux des devis (`quotes.view`, `quotes.manage`).
 */
import type { LEAD_ACTIVITY_KIND_CODES } from "@/lib/db/value-lists";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { EVENT_KINDS } from "@/lib/quotes/rules";
import {
  ACTIVITY_KINDS,
  LEAD_SOURCES,
  LEAD_STAGES,
  LOST_REASONS,
  OPEN_STAGES,
  isDue,
  isOverdue,
  lostReasonLabel,
  pipelineStats,
  stageAfterQuote,
  stageLabel,
  type LeadStage,
} from "@/lib/commercial/rules";
import { isDepositPending } from "@/lib/commercial/payments";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { likePattern } from "@/lib/services/core/search";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class LeadError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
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
    .transform((v) => (v ? v.replace(/[\s  €]/g, "").replace(",", ".") : null))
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

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new LeadError("Demande introuvable.", { code: "introuvable" });
  const [l] = await dbx
    .select()
    .from(schema.leads)
    .where(and(eq(schema.leads.id, id), eq(schema.leads.organizationId, ctx.organizationId)));
  if (!l) throw new LeadError("Demande introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, l.establishmentId, dbx);
  return l;
}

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

export async function updateLead(ctx: AccessContext, id: string, input: LeadInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const before = await load(ctx, id, dbx);
  const v = leadSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await checkCustomer(ctx, v.customerId, dbx);
  return dbx.transaction(async (tx) => {
    const [l] = await tx
      .update(schema.leads)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(schema.leads.id, id))
      .returning();
    if (before.nextActionOn !== v.nextActionOn && v.nextActionOn)
      await log(
        tx,
        ctx.organizationId,
        id,
        "etape",
        `Relance prévue le ${frDate(v.nextActionOn)}${v.nextAction ? ` : ${v.nextAction}` : ""}.`,
        ctx.userId,
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.update",
      entityType: "lead",
      entityId: id,
      before,
      after: l,
    });
    return l!;
  });
}

const frDate = (d: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(
    new Date(`${d}T12:00:00Z`),
  );

export async function setStage(
  ctx: AccessContext,
  id: string,
  stage: string,
  opts: { lostReason?: string | null; note?: string | null } = {},
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.manage");
  const before = await load(ctx, id, dbx);
  if (!LEAD_STAGES.some((s) => s.code === stage)) throw new LeadError("Étape invalide.");
  if (before.stage === stage) throw new LeadError("La demande est déjà à cette étape.");
  const lostReason = stage === "perdu" ? opts.lostReason || null : null;
  if (stage === "perdu" && !LOST_REASONS.some((r) => r.code === lostReason))
    throw new LeadError("Indiquez pourquoi la demande est perdue.");
  const closing = stage === "gagne" || stage === "perdu";
  return dbx.transaction(async (tx) => {
    const [l] = await tx
      .update(schema.leads)
      .set({
        stage,
        lostReason,
        closedAt: closing ? now : null,
        nextActionOn: closing ? null : before.nextActionOn,
        nextAction: closing ? null : before.nextAction,
        updatedAt: now,
      })
      .where(eq(schema.leads.id, id))
      .returning();
    const note = opts.note?.trim();
    await log(
      tx,
      ctx.organizationId,
      id,
      "etape",
      `${stageLabel(before.stage)} → ${stageLabel(stage)}${lostReason ? ` (${lostReasonLabel(lostReason)})` : ""}${note ? ` : ${note.slice(0, 300)}` : ""}`,
      ctx.userId,
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.stage",
      entityType: "lead",
      entityId: id,
      before: { stage: before.stage },
      after: { stage, lostReason },
    });
    return l!;
  });
}

const activitySchema = z.object({
  kind: z.enum(codes(ACTIVITY_KINDS).filter((k) => k !== "etape" && k !== "devis") as ["note", ...string[]], {
    message: "Type invalide",
  }),
  text: z.string().trim().min(2, "Écrivez quelques mots").max(2000),
  nextActionOn: optDate,
  nextAction: opt(200),
});

/** Note, appel, e-mail ou visite ; peut reprogrammer la prochaine relance. */
export async function addActivity(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof activitySchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.manage");
  const l = await load(ctx, id, dbx);
  const v = activitySchema.parse(input);
  await dbx.transaction(async (tx) => {
    await log(tx, ctx.organizationId, id, v.kind as (typeof LEAD_ACTIVITY_KIND_CODES)[number], v.text, ctx.userId);
    const moveToContacted = l.stage === "nouveau" && v.kind !== "note";
    if (v.nextActionOn || moveToContacted) {
      await tx
        .update(schema.leads)
        .set({
          ...(v.nextActionOn ? { nextActionOn: v.nextActionOn, nextAction: v.nextAction } : {}),
          ...(moveToContacted ? { stage: "contacte" } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.leads.id, id));
      if (moveToContacted)
        await log(
          tx,
          ctx.organizationId,
          id,
          "etape",
          `${stageLabel("nouveau")} → ${stageLabel("contacte")}`,
          ctx.userId,
        );
      if (v.nextActionOn)
        await log(
          tx,
          ctx.organizationId,
          id,
          "etape",
          `Relance prévue le ${frDate(v.nextActionOn)}${v.nextAction ? ` : ${v.nextAction}` : ""}.`,
          ctx.userId,
        );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.activity",
      entityType: "lead",
      entityId: id,
      after: { kind: v.kind },
    });
  });
}

/** Rattache un devis à la demande (création depuis la fiche, ou devis existant). */
export async function attachQuote(ctx: AccessContext, leadId: string, quoteId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const l = await load(ctx, leadId, dbx);
  if (!isUuid(quoteId)) throw new LeadError("Devis introuvable.", { code: "introuvable" });
  const [q] = await dbx
    .select()
    .from(schema.quotes)
    .where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.organizationId, ctx.organizationId)));
  if (!q) throw new LeadError("Devis introuvable.", { code: "introuvable" });
  if (q.establishmentId !== l.establishmentId)
    throw new LeadError("Le devis et la demande ne sont pas du même établissement.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.quotes).set({ leadId }).where(eq(schema.quotes.id, quoteId));
    await log(
      tx,
      ctx.organizationId,
      leadId,
      "devis",
      `Devis ${q.number} rattaché (${Money.of(q.totalTtc).toFixed().replace(".", ",")} € TTC).`,
      ctx.userId,
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.attach_quote",
      entityType: "lead",
      entityId: leadId,
      after: { quoteId },
    });
  });
  if (q.status !== "brouillon")
    await onQuoteEvent(
      dbx,
      ctx.organizationId,
      quoteId,
      q.status === "accepte" ? "accepted" : q.status === "refuse" ? "refused" : "sent",
      ctx.userId,
    );
}

/**
 * Appelé par le module Devis : un devis lié envoyé, accepté ou refusé fait avancer la demande
 * (jamais de retour en arrière, jamais « perdu » automatiquement).
 */
export async function onQuoteEvent(
  dbx: DB,
  organizationId: string,
  quoteId: string,
  event: "sent" | "accepted" | "refused",
  userId: string | null,
) {
  const [q] = await dbx
    .select({ leadId: schema.quotes.leadId, number: schema.quotes.number })
    .from(schema.quotes)
    .where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.organizationId, organizationId)));
  if (!q?.leadId) return;
  const [l] = await dbx
    .select()
    .from(schema.leads)
    .where(and(eq(schema.leads.id, q.leadId), eq(schema.leads.organizationId, organizationId)));
  if (!l) return;
  const verb = event === "sent" ? "envoyé" : event === "accepted" ? "accepté par le client" : "refusé par le client";
  const next = stageAfterQuote(l.stage, event);
  await dbx.transaction(async (tx) => {
    await log(tx, organizationId, l.id, "devis", `Devis ${q.number} ${verb}.`, userId);
    if (next) {
      const closing = next === "gagne";
      await tx
        .update(schema.leads)
        .set({
          stage: next,
          closedAt: closing ? new Date() : null,
          ...(closing ? { nextActionOn: null, nextAction: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.leads.id, l.id));
      await log(tx, organizationId, l.id, "etape", `${stageLabel(l.stage)} → ${stageLabel(next)}`, userId);
    }
    // Trace d'audit, comme pour un changement d'étape à la main (setStage) ; userId nul quand le client répond en ligne.
    await writeAudit(
      tx,
      next
        ? {
            organizationId,
            userId,
            action: "lead.stage",
            entityType: "lead",
            entityId: l.id,
            before: { stage: l.stage },
            after: { stage: next, via: `quote:${quoteId}` },
          }
        : {
            organizationId,
            userId,
            action: "lead.quote_event",
            entityType: "lead",
            entityId: l.id,
            after: { event, via: `quote:${quoteId}` },
          },
    );
  });
}

export type LeadFilter = "en_cours" | "a_relancer" | "encaissements" | "gagnes" | "perdus" | "tous";

/** Demandes de l'établissement (ou de tous), avec devis liés et relances. */
export async function listLeads(
  ctx: AccessContext,
  opts: { selection: string | "all"; filter?: LeadFilter; q?: string },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.view");
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ests.length) return { leads: [], stats: pipelineStats([]), due: 0, paymentFollowUps: 0 };
  const q = opts.q?.trim().slice(0, 80);
  const all = await dbx
    .select({ l: schema.leads, est: schema.establishments.name })
    .from(schema.leads)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.leads.establishmentId))
    .where(
      and(
        eq(schema.leads.organizationId, ctx.organizationId),
        inArray(schema.leads.establishmentId, ests),
        ...(q
          ? [
              or(
                ilike(schema.leads.title, likePattern(q)),
                ilike(schema.leads.contactName, likePattern(q)),
                ilike(schema.leads.company, likePattern(q)),
              )!,
            ]
          : []),
      ),
    )
    .orderBy(sql`${schema.leads.nextActionOn} ASC NULLS LAST`, desc(schema.leads.createdAt));
  const ids = all.map((r) => r.l.id);
  const Q = schema.quotes;
  const L = schema.leads;
  const quotes = ids.length
    ? await dbx
        .select({
          id: Q.id,
          leadId: L.id,
          number: Q.number,
          status: Q.status,
          totalTtc: Q.totalTtc,
          createdAt: Q.createdAt,
          eventDate: Q.eventDate,
          depositAmount: Q.depositAmount,
          depositReceivedOn: Q.depositReceivedOn,
        })
        .from(Q)
        .innerJoin(L, and(eq(Q.leadId, L.id), eq(Q.establishmentId, L.establishmentId)))
        .where(and(eq(Q.organizationId, ctx.organizationId), inArray(Q.establishmentId, ests), inArray(L.id, ids)))
        .orderBy(desc(Q.createdAt))
    : [];
  const quotesByLead = new Map<string, typeof quotes>();
  for (const quote of quotes) {
    const list = quotesByLead.get(quote.leadId);
    if (list) list.push(quote);
    else quotesByLead.set(quote.leadId, [quote]);
  }
  const rows = all.map(({ l, est }) => {
    const leadQuotes = quotesByLead.get(l.id) ?? [];
    const pendingDeposits = leadQuotes.filter(isDepositPending);
    return {
      ...l,
      establishmentName: est,
      quotes: leadQuotes,
      overdue: isOverdue(l, today),
      due: isDue(l, today),
      paymentFollowUp: leadQuotes.some((quote) => quote.status === "accepte"),
      pendingDeposit: pendingDeposits.length > 0,
      eventReachedWithPendingDeposit: pendingDeposits.some((quote) => {
        const eventDate = quote.eventDate ?? l.eventDate;
        return eventDate !== null && eventDate <= today;
      }),
    };
  });
  // Indicateurs sur les 12 derniers mois (demandes créées ou clôturées).
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000);
  const stats = pipelineStats(
    rows.filter((r) => OPEN_STAGES.includes(r.stage as LeadStage) || (r.closedAt && r.closedAt >= since)),
  );
  const f = opts.filter ?? "en_cours";
  const paymentFollowUps = rows.filter((r) => r.paymentFollowUp);
  const shown =
    f === "encaissements"
      ? paymentFollowUps.sort(
          (a, b) =>
            Number(b.eventReachedWithPendingDeposit) - Number(a.eventReachedWithPendingDeposit) ||
            Number(b.pendingDeposit) - Number(a.pendingDeposit),
        )
      : rows.filter((r) =>
          f === "tous"
            ? true
            : f === "gagnes"
              ? r.stage === "gagne"
              : f === "perdus"
                ? r.stage === "perdu"
                : f === "a_relancer"
                  ? r.due
                  : OPEN_STAGES.includes(r.stage as LeadStage),
        );
  return { leads: shown, stats, due: rows.filter((r) => r.due).length, paymentFollowUps: paymentFollowUps.length };
}

export async function getLead(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  const l = await load(ctx, id, dbx);
  const activities = await dbx
    .select({ a: schema.leadActivities, by: schema.users.displayName })
    .from(schema.leadActivities)
    .leftJoin(schema.users, eq(schema.users.id, schema.leadActivities.createdBy))
    .where(eq(schema.leadActivities.leadId, id))
    .orderBy(desc(schema.leadActivities.createdAt));
  const quotes = await dbx
    .select()
    .from(schema.quotes)
    .where(
      and(
        eq(schema.quotes.organizationId, ctx.organizationId),
        eq(schema.quotes.establishmentId, l.establishmentId),
        eq(schema.quotes.leadId, id),
      ),
    )
    .orderBy(desc(schema.quotes.createdAt));
  const free = await dbx
    .select({
      id: schema.quotes.id,
      number: schema.quotes.number,
      title: schema.quotes.title,
      clientName: schema.quotes.clientName,
    })
    .from(schema.quotes)
    .where(
      and(
        eq(schema.quotes.organizationId, ctx.organizationId),
        eq(schema.quotes.establishmentId, l.establishmentId),
        sql`${schema.quotes.leadId} IS NULL`,
      ),
    )
    .orderBy(desc(schema.quotes.createdAt))
    .limit(30);
  const [owner] = l.ownerUserId
    ? await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, l.ownerUserId))
    : [];
  return {
    lead: l,
    overdue: isOverdue(l, today),
    activities: activities.map((r) => ({ ...r.a, by: r.by })),
    quotes,
    attachable: free,
    owner: owner?.name ?? null,
  };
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
