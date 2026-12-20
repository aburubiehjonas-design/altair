/**
 * Devis (lot 8, étape 1) : privatisations, repas de groupe, séminaires, traiteur.
 * - Saisie en TTC, TVA ventilée par taux, acompte en pourcentage ; numéro DEV-AAAA-0001.
 * - Envoi par e-mail (boîte Gmail d'ALTAIR) avec un lien personnel : le client lit, télécharge le PDF, accepte ou refuse en ligne.
 *   Sans boîte configurée, le lien est donné à copier. Seule l'empreinte du jeton est gardée.
 * - Acceptation horodatée (nom saisi, case cochée, adresse IP, navigateur) ; acompte reçu noté à la main.
 */
import { EVENT_KIND_CODES } from "@/lib/db/value-lists";
import { randomBytes } from "node:crypto";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { renderPdf } from "@/lib/documents/pdf";
import {
  DEFAULT_TERMS,
  canMove,
  computeQuote,
  isExpired,
  nextQuoteNumber,
  quoteDoc,
  type QuoteStatus,
} from "@/lib/quotes/rules";
import { quoteAnsweredMail, quoteMail } from "@/lib/mail/messages";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { hashToken } from "@/lib/services/core/auth";
import { onQuoteEvent } from "@/lib/services/marketing/commercial";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { likePattern } from "@/lib/services/core/search";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class QuoteError extends DomainError {}
type Meta = { ip: string | null; userAgent: string | null };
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
const num = (re: RegExp, msg: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s  €%]/g, "").replace(",", "."))
    .refine((v) => re.test(v), msg);

export const lineSchema = z.object({
  label: z.string().trim().min(1, "Désignation obligatoire").max(160),
  description: opt(500),
  quantity: num(/^\d{1,6}(\.\d{1,3})?$/, "Quantité invalide").refine((v) => Number(v) > 0, "Quantité invalide"),
  unitPriceTtc: num(/^-?\d{1,9}(\.\d{1,2})?$/, "Prix TTC invalide (ex. 45,00)"),
  vatRate: z.enum(["0", "5.5", "10", "20"], { message: "Taux de TVA invalide" }),
});

export const quoteSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z.string().trim().min(2, "Objet du devis obligatoire").max(160),
  eventKind: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .pipe(z.enum(EVENT_KIND_CODES).nullable()),
  eventDate: isoDate
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  eventTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide")
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  guests: z.coerce
    .number()
    .int()
    .min(1, "Nombre de personnes invalide")
    .max(5000)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v === "" || v == null ? null : Number(v))),
  customerId: z
    .string()
    .uuid()
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  clientName: z.string().trim().min(2, "Nom du client obligatoire").max(120),
  clientCompany: opt(120),
  clientEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("E-mail du client invalide")
    .max(200)
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  clientPhone: opt(30),
  clientAddress: opt(300),
  validUntil: isoDate,
  depositPercent: num(/^(\d{1,2}(\.\d{1,2})?|100)?$/, "Acompte : pourcentage de 0 à 100")
    .optional()
    .nullable()
    .transform((v) => (v && Number(v) > 0 ? v : null)),
  notes: opt(2000),
  terms: opt(3000),
  lines: z.array(lineSchema).min(1, "Ajoutez au moins une ligne").max(80, "80 lignes au plus"),
});
export type QuoteInput = z.input<typeof quoteSchema>;

function totals(v: z.output<typeof quoteSchema>) {
  const t = computeQuote(v.lines, v.depositPercent);
  if (Money.of(t.ttc).isZero() || Money.of(t.ttc).isNegative())
    throw new QuoteError("Le total du devis doit être positif.");
  return t;
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new QuoteError("Devis introuvable.", { code: "introuvable" });
  const [q] = await dbx
    .select()
    .from(schema.quotes)
    .where(and(eq(schema.quotes.id, id), eq(schema.quotes.organizationId, ctx.organizationId)));
  if (!q) throw new QuoteError("Devis introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, q.establishmentId, dbx);
  return q;
}

async function checkCustomer(ctx: AccessContext, customerId: string | null, dbx: DB) {
  if (!customerId) return;
  const [c] = await dbx
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .where(and(eq(schema.customers.id, customerId), eq(schema.customers.organizationId, ctx.organizationId)));
  if (!c) throw new QuoteError("Client introuvable.", { code: "introuvable" });
}

export async function createQuote(ctx: AccessContext, input: QuoteInput, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const v = quoteSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await checkCustomer(ctx, v.customerId, dbx);
  if (v.validUntil < today) throw new QuoteError("La date de validité est déjà passée.");
  const t = totals(v);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`quotes:${ctx.organizationId}`}))`);
    const year = Number(today.slice(0, 4));
    const existing = await tx
      .select({ n: schema.quotes.number })
      .from(schema.quotes)
      .where(and(eq(schema.quotes.organizationId, ctx.organizationId), ilike(schema.quotes.number, `DEV-${year}-%`)));
    const number = nextQuoteNumber(
      year,
      existing.map((e) => e.n),
    );
    const [q] = await tx
      .insert(schema.quotes)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        number,
        title: v.title,
        eventKind: v.eventKind,
        eventDate: v.eventDate,
        eventTime: v.eventTime,
        guests: v.guests,
        customerId: v.customerId,
        clientName: v.clientName,
        clientCompany: v.clientCompany,
        clientEmail: v.clientEmail,
        clientPhone: v.clientPhone,
        clientAddress: v.clientAddress,
        issuedOn: today,
        validUntil: v.validUntil,
        lines: t.lines,
        totalHt: t.ht,
        totalVat: t.vat,
        totalTtc: t.ttc,
        depositPercent: v.depositPercent,
        depositAmount: v.depositPercent ? t.deposit : null,
        notes: v.notes,
        terms: v.terms ?? DEFAULT_TERMS,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "quote.create",
      entityType: "quote",
      entityId: q!.id,
      after: { number, totalTtc: t.ttc },
    });
    return q!;
  });
}

/** Modification : seulement en brouillon (un devis envoyé repasse d'abord en brouillon, son lien cesse de fonctionner). */
export async function updateQuote(ctx: AccessContext, id: string, input: QuoteInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const q = await load(ctx, id, dbx);
  if (q.status !== "brouillon")
    throw new QuoteError("Seul un brouillon se modifie : repassez d'abord le devis en brouillon.");
  const v = quoteSchema.parse(input);
  if (v.establishmentId !== q.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  await checkCustomer(ctx, v.customerId, dbx);
  if (v.validUntil < q.issuedOn) throw new QuoteError("La date de validité précède la date du devis.");
  const t = totals(v);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.quotes)
      .set({
        establishmentId: v.establishmentId,
        title: v.title,
        eventKind: v.eventKind,
        eventDate: v.eventDate,
        eventTime: v.eventTime,
        guests: v.guests,
        customerId: v.customerId,
        clientName: v.clientName,
        clientCompany: v.clientCompany,
        clientEmail: v.clientEmail,
        clientPhone: v.clientPhone,
        clientAddress: v.clientAddress,
        validUntil: v.validUntil,
        lines: t.lines,
        totalHt: t.ht,
        totalVat: t.vat,
        totalTtc: t.ttc,
        depositPercent: v.depositPercent,
        depositAmount: v.depositPercent ? t.deposit : null,
        notes: v.notes,
        terms: v.terms,
        updatedAt: new Date(),
      })
      .where(eq(schema.quotes.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "quote.update",
      entityType: "quote",
      entityId: id,
      before: { totalTtc: q.totalTtc },
      after: { totalTtc: t.ttc },
    });
  });
}

/** Copie en brouillon (nouveau numéro, date du jour, validité de 30 jours). */
export async function duplicateQuote(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  const q = await load(ctx, id, dbx);
  const valid = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  return createQuote(
    ctx,
    {
      establishmentId: q.establishmentId,
      title: q.title,
      eventKind: q.eventKind,
      eventDate: null,
      eventTime: q.eventTime,
      guests: q.guests,
      customerId: q.customerId,
      clientName: q.clientName,
      clientCompany: q.clientCompany,
      clientEmail: q.clientEmail,
      clientPhone: q.clientPhone,
      clientAddress: q.clientAddress,
      validUntil: valid,
      depositPercent: q.depositPercent,
      notes: q.notes,
      terms: q.terms,
      lines: q.lines.map((l) => ({
        label: l.label,
        description: l.description,
        quantity: l.quantity,
        unitPriceTtc: l.unitPriceTtc,
        vatRate: l.vatRate as "10",
      })),
    },
    today,
    dbx,
  );
}

export const QUOTE_FILTERS = [
  "tous",
  "en_cours",
  "brouillon",
  "envoye",
  "accepte",
  "refuse",
  "expire",
  "annule",
] as const;

export async function listQuotes(
  ctx: AccessContext,
  opts: { selection: string | "all"; filter?: string; q?: string },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.view");
  const ids = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ids.length)
    return {
      rows: [],
      stats: { pending: "0.00", pendingCount: 0, accepted: "0.00", acceptedCount: 0, depositsDue: 0 },
    };
  const conds = [eq(schema.quotes.organizationId, ctx.organizationId), inArray(schema.quotes.establishmentId, ids)];
  const term = opts.q?.trim();
  if (term) {
    const like = likePattern(term);
    conds.push(
      or(
        ilike(schema.quotes.clientName, like),
        ilike(schema.quotes.number, like),
        ilike(schema.quotes.title, like),
        ilike(schema.quotes.clientCompany, like),
      )!,
    );
  }
  const all = await dbx
    .select({ q: schema.quotes, establishment: schema.establishments.name })
    .from(schema.quotes)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.quotes.establishmentId))
    .where(and(...conds))
    .orderBy(desc(schema.quotes.createdAt))
    .limit(500);
  const rows = all.map((r) => ({ ...r.q, establishment: r.establishment, expired: isExpired(r.q, today) }));
  const f = opts.filter ?? "en_cours";
  const shown = rows.filter((r) =>
    f === "tous"
      ? true
      : f === "en_cours"
        ? ["brouillon", "envoye"].includes(r.status) && !r.expired
        : f === "expire"
          ? r.expired
          : f === "envoye"
            ? r.status === "envoye" && !r.expired
            : r.status === f,
  );
  const pending = rows.filter((r) => r.status === "envoye" && !r.expired);
  const month = today.slice(0, 7);
  const accepted = rows.filter(
    (r) => r.status === "accepte" && r.acceptedAt && todayParis(r.acceptedAt).slice(0, 7) === month,
  ); // mois de Paris, pas UTC
  return {
    rows: shown,
    stats: {
      pending: Money.sum(pending.map((r) => Money.of(r.totalTtc))).toFixed(),
      pendingCount: pending.length,
      accepted: Money.sum(accepted.map((r) => Money.of(r.totalTtc))).toFixed(),
      acceptedCount: accepted.length,
      depositsDue: rows.filter((r) => r.status === "accepte" && r.depositAmount && !r.depositReceivedOn).length,
    },
  };
}

export async function getQuote(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  const q = await load(ctx, id, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, q.establishmentId));
  return {
    ...q,
    establishment: est?.name ?? "",
    expired: isExpired(q, today),
    byRate: computeQuote(q.lines, q.depositPercent).byRate,
  };
}

/* ───────── Document ───────── */

async function seller(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select({ e: schema.establishments, c: schema.companies })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  if (!r) throw new QuoteError("Établissement introuvable.", { code: "introuvable" });
  const address = [r.e.addressLine, [r.e.postalCode, r.e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const legal = [
    [r.c.legalName, r.c.legalForm].filter(Boolean).join(" "),
    address || null,
    r.e.siret ? `SIRET ${r.e.siret}` : r.c.siren ? `SIREN ${r.c.siren}` : null,
    r.c.vatNumber ? `TVA intracommunautaire ${r.c.vatNumber}` : null,
  ].filter((x): x is string => !!x);
  return { name: r.e.name, legal };
}

type QuoteRow = typeof schema.quotes.$inferSelect;
const parisStamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

async function pdfOf(q: QuoteRow, dbx: DB) {
  const s = await seller(q.organizationId, q.establishmentId, dbx);
  const bytes = await renderPdf(
    quoteDoc({
      number: q.number,
      title: q.title,
      issuedOn: q.issuedOn,
      validUntil: q.validUntil,
      eventKind: q.eventKind,
      eventDate: q.eventDate,
      eventTime: q.eventTime,
      guests: q.guests,
      seller: s,
      client: {
        name: q.clientName,
        company: q.clientCompany,
        email: q.clientEmail,
        phone: q.clientPhone,
        address: q.clientAddress,
      },
      totals: computeQuote(q.lines, q.depositPercent),
      depositPercent: q.depositPercent,
      terms: q.terms,
      notes: q.notes,
      accepted:
        q.status === "accepte" && q.acceptedAt && q.acceptedName
          ? { name: q.acceptedName, at: parisStamp(q.acceptedAt) }
          : null,
    }),
    { title: `Devis ${q.number}`, author: s.name, subject: q.title, footer: `${s.name} · Devis ${q.number}` },
  );
  return { bytes, fileName: `devis-${q.number}.pdf` };
}

export async function quotePdf(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  return pdfOf(await load(ctx, id, dbx), dbx);
}

/* ───────── Envoi et suivi ───────── */

/**
 * Passe le devis à « Envoyé » avec un nouveau lien personnel (l'ancien cesse de fonctionner).
 * E-mail au client si la boîte d'envoi est active et qu'il a une adresse ; le lien est toujours renvoyé pour être copié.
 */
export async function sendQuote(
  ctx: AccessContext,
  id: string,
  appUrl: string,
  opts: { email: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.manage");
  const q = await load(ctx, id, dbx);
  if (!["brouillon", "envoye"].includes(q.status)) throw new QuoteError("Ce devis n'est plus à envoyer.");
  const token = randomBytes(32).toString("base64url");
  const link = `${appUrl}/devis-client#jeton=${token}`;
  const cfg = opts.email && q.clientEmail ? await activeMailConfig(ctx.organizationId, dbx) : null;
  let emailed = false;
  await dbx.transaction(async (tx) => {
    // Garde de statut et de jeton : si le devis a changé entre-temps (accepté, annulé, ou renvoyé par un
    // double clic sur « Renvoyer »), rien n'est écrit ni envoyé : le premier lien reçu par le client reste valable.
    const done = await tx
      .update(schema.quotes)
      .set({ status: "envoye", tokenHash: hashToken(token), sentAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.quotes.id, id),
          eq(schema.quotes.status, q.status),
          q.tokenHash ? eq(schema.quotes.tokenHash, q.tokenHash) : isNull(schema.quotes.tokenHash),
        ),
      )
      .returning({ id: schema.quotes.id });
    if (!done.length) throw new QuoteError("Ce devis vient de changer : rechargez la page.");
    if (cfg && q.clientEmail) {
      const [org] = await tx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.id, q.establishmentId));
      emailed = await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "devis",
          to: q.clientEmail,
          ...quoteMail({
            clientName: q.clientName,
            title: q.title,
            number: q.number,
            total: formatEUR(Money.of(q.totalTtc)),
            validUntil: q.validUntil,
            organization: org?.name ?? "",
            link,
            sender: cfg.senderName,
          }),
        },
        cfg,
      );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "quote.send",
      entityType: "quote",
      entityId: id,
      after: { emailed },
    });
  });
  if (q.status === "brouillon") await onQuoteEvent(dbx, ctx.organizationId, id, "sent", ctx.userId);
  return { link, emailed };
}

/** Changement de statut à la main : accepté (signé sur papier, accord par téléphone…), refusé, annulé, retour en brouillon. */
export async function setQuoteStatus(
  ctx: AccessContext,
  id: string,
  to: QuoteStatus,
  info: { name?: string | null; reason?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.manage");
  const q = await load(ctx, id, dbx);
  if (!canMove(q.status, to)) throw new QuoteError("Changement de statut impossible pour ce devis.");
  const name = info.name?.trim().slice(0, 120) || null;
  if (to === "accepte" && !name) throw new QuoteError("Indiquez qui a donné son accord.");
  const patch: Partial<QuoteRow> = { status: to, updatedAt: new Date() };
  if (to === "accepte")
    Object.assign(patch, { acceptedAt: new Date(), acceptedName: name, acceptedVia: "manuel", acceptedMeta: null });
  if (to === "refuse") patch.refusedReason = info.reason?.trim().slice(0, 500) || null;
  if (to === "brouillon" || to === "annule" || to === "refuse") patch.tokenHash = null;
  if (to === "brouillon")
    Object.assign(patch, {
      acceptedAt: null,
      acceptedName: null,
      acceptedVia: null,
      acceptedMeta: null,
      refusedReason: null,
    });
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(schema.quotes)
      .set(patch)
      .where(and(eq(schema.quotes.id, id), eq(schema.quotes.status, q.status)))
      .returning({ id: schema.quotes.id });
    if (!done.length) throw new QuoteError("Ce devis vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "quote.status",
      entityType: "quote",
      entityId: id,
      before: { status: q.status },
      after: { status: to, name, reason: patch.refusedReason ?? null },
    });
  });
  if (to === "accepte" || to === "refuse")
    await onQuoteEvent(dbx, ctx.organizationId, id, to === "accepte" ? "accepted" : "refused", ctx.userId);
}

export async function setDepositReceived(ctx: AccessContext, id: string, on: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const q = await load(ctx, id, dbx);
  if (on !== null) isoDate.parse(on);
  if (q.status !== "accepte" || !q.depositAmount) throw new QuoteError("Pas d'acompte attendu sur ce devis.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.quotes)
      .set({ depositReceivedOn: on, updatedAt: new Date() })
      .where(eq(schema.quotes.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "quote.deposit",
      entityType: "quote",
      entityId: id,
      before: { on: q.depositReceivedOn },
      after: { on },
    });
  });
}

/* ───────── Côté client (lien personnel) ───────── */

async function byToken(token: string, dbx: DB) {
  if (!token || token.length > 256) throw new QuoteError("Lien invalide.");
  const [q] = await dbx
    .select()
    .from(schema.quotes)
    .where(eq(schema.quotes.tokenHash, hashToken(token)))
    .limit(1);
  if (!q) throw new QuoteError("Ce lien n'est plus valable. Demandez un nouveau devis au restaurant.");
  return q;
}

export async function publicQuoteView(token: string, today: string, dbx: DB = defaultDb) {
  const q = await byToken(token, dbx);
  if (!q.viewedAt && q.status === "envoye")
    await dbx.update(schema.quotes).set({ viewedAt: new Date() }).where(eq(schema.quotes.id, q.id));
  const s = await seller(q.organizationId, q.establishmentId, dbx);
  return {
    restaurant: s.name,
    number: q.number,
    title: q.title,
    eventKind: q.eventKind,
    eventDate: q.eventDate,
    eventTime: q.eventTime,
    guests: q.guests,
    clientName: q.clientName,
    lines: q.lines,
    byRate: computeQuote(q.lines, q.depositPercent).byRate,
    totalHt: Money.of(q.totalHt).toFixed(),
    totalVat: Money.of(q.totalVat).toFixed(),
    totalTtc: Money.of(q.totalTtc).toFixed(),
    depositPercent: q.depositPercent,
    depositAmount: q.depositAmount ? Money.of(q.depositAmount).toFixed() : null,
    validUntil: q.validUntil,
    notes: q.notes,
    terms: q.terms,
    status: isExpired(q, today) ? "expire" : q.status,
    acceptedName: q.acceptedName,
    acceptedAt: q.acceptedAt,
  };
}

export async function publicQuotePdf(token: string, dbx: DB = defaultDb) {
  return pdfOf(await byToken(token, dbx), dbx);
}

export const answerSchema = z.object({
  accept: z.boolean(),
  name: z.string().trim().max(120).optional().default(""),
  consent: z.boolean().optional().default(false),
  note: z.string().trim().max(500).optional().default(""),
});

/**
 * Réponse du client : accord (nom + case « Bon pour accord ») ou refus (message facultatif). Le restaurant est prévenu par e-mail.
 * Le lien de l'e-mail vient de l'adresse enregistrée avec la boîte d'envoi, jamais de l'en-tête Host de la requête publique.
 */
export async function answerQuote(
  token: string,
  input: z.input<typeof answerSchema>,
  meta: Meta,
  today: string,
  dbx: DB = defaultDb,
) {
  const v = answerSchema.parse(input);
  const q = await byToken(token, dbx);
  if (q.status !== "envoye")
    throw new QuoteError(q.status === "accepte" ? "Ce devis est déjà accepté." : "Ce devis n'attend plus de réponse.");
  if (isExpired(q, today)) throw new QuoteError("Ce devis a expiré : contactez le restaurant pour le renouveler.");
  if (v.accept && v.name.length < 3) throw new QuoteError("Saisissez vos nom et prénom.");
  if (v.accept && !v.consent) throw new QuoteError("Cochez « Bon pour accord » pour accepter le devis.");
  const cfg = await activeMailConfig(q.organizationId, dbx);
  await dbx.transaction(async (tx) => {
    // Garde : une seule réponse passe (double clic, deux onglets) ; la seconde ne modifie rien et n'envoie rien.
    const done = await tx
      .update(schema.quotes)
      .set(
        v.accept
          ? {
              status: "accepte",
              acceptedAt: new Date(),
              acceptedName: v.name,
              acceptedVia: "lien",
              acceptedMeta: { ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) ?? null },
              updatedAt: new Date(),
            }
          : { status: "refuse", refusedReason: v.note || null, tokenHash: null, updatedAt: new Date() },
      )
      .where(
        and(
          eq(schema.quotes.id, q.id),
          eq(schema.quotes.status, "envoye"),
          eq(schema.quotes.tokenHash, hashToken(token)),
        ),
      )
      .returning({ id: schema.quotes.id });
    if (!done.length) throw new QuoteError("Ce devis n'attend plus de réponse.");
    if (cfg)
      await enqueueMail(
        tx,
        q.organizationId,
        {
          kind: v.accept ? "devis_accepte" : "devis_refuse",
          to: cfg.address,
          ...quoteAnsweredMail({
            number: q.number,
            title: q.title,
            client: v.accept ? v.name : q.clientName,
            accepted: v.accept,
            note: v.note || null,
            link: `${cfg.appUrl}/devis/${q.id}`,
            sender: cfg.senderName,
          }),
        },
        cfg,
      );
    await writeAudit(tx, {
      organizationId: q.organizationId,
      userId: null,
      action: v.accept ? "quote.accept_online" : "quote.refuse_online",
      entityType: "quote",
      entityId: q.id,
      ip: meta.ip,
      after: { name: v.accept ? v.name : null },
    });
  });
  await onQuoteEvent(dbx, q.organizationId, q.id, v.accept ? "accepted" : "refused", null);
  return { organizationId: q.organizationId, accepted: v.accept };
}
