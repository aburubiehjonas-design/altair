/**
 * Réputation : avis clients saisis à la main ou importés (CSV), réponses préparées puis copiées sur la plateforme,
 * indicateurs (note moyenne, répartition, taux de réponse, avis négatifs en attente), lien et QR code « laisser un avis ».
 * Droits : `reviews.view` (lecture), `reviews.manage` (saisie, import, réponse, réglages).
 * ALTAIR ne lit ni ne publie rien sur Google : l'API Business Profile doit d'abord être accordée par Google.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { REVIEW_SOURCES, isTheme, parseReviewsCsv, replyDraft, reviewFingerprint, reviewStats, themeStats, themesOf, type ReviewSource } from "@/lib/reputation/rules";
import { writeAudit } from "./audit";
import { requireEstablishment, resolveEstablishmentScope } from "./scope";

export class ReviewError extends Error {}
const V = schema.reviews;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const httpsUrl = z.string().trim().max(500).optional().nullable().or(z.literal("")).transform((v) => v || null)
  .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v), "Lien invalide : il doit commencer par https://");

export const reviewSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  source: z.enum(REVIEW_SOURCES.map((s) => s.code) as [ReviewSource, ...ReviewSource[]], { message: "Plateforme invalide" }),
  reviewedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide"),
  rating: z.union([z.number(), z.string()]).transform((v) => Number(v)).refine((v) => Number.isInteger(v) && v >= 1 && v <= 5, "Note invalide (1 à 5 étoiles)"),
  author: z.string().trim().max(120).optional().nullable().transform((v) => v || null),
  text: z.string().trim().max(5000).optional().nullable().transform((v) => v || null),
  url: httpsUrl,
});
export type ReviewInput = z.input<typeof reviewSchema>;

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ReviewError("Avis introuvable.");
  const [r] = await dbx.select().from(V).where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw new ReviewError("Avis introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function addReview(ctx: AccessContext, input: ReviewInput, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const v = reviewSchema.parse(input);
  if (v.reviewedOn > today) throw new ReviewError("La date de l'avis est dans le futur.");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const fingerprint = reviewFingerprint(v);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(V).values({ organizationId: ctx.organizationId, ...v, fingerprint, createdBy: ctx.userId }).onConflictDoNothing().returning();
    if (!r) throw new ReviewError("Cet avis est déjà enregistré.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "review.create", entityType: "review", entityId: r.id, after: { source: r.source, rating: r.rating, reviewedOn: r.reviewedOn } });
    return r;
  });
}

/** Import d'un fichier : les lignes valides sont ajoutées, les doublons ignorés, les erreurs rendues ligne par ligne. */
export async function importReviews(ctx: AccessContext, establishmentId: string, content: string, defaultSource: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!REVIEW_SOURCES.some((s) => s.code === defaultSource)) throw new ReviewError("Plateforme invalide.");
  if (Buffer.byteLength(content, "utf8") > 2 * 1024 * 1024) throw new ReviewError("Fichier trop volumineux (2 Mo au plus).");
  const parsed = parseReviewsCsv(content, defaultSource as ReviewSource, today);
  if (!parsed.rows.length) return { added: 0, duplicates: 0, errors: parsed.errors };
  return dbx.transaction(async (tx) => {
    const inserted = await tx.insert(V).values(parsed.rows.map((r) => ({
      organizationId: ctx.organizationId, establishmentId, source: r.source, reviewedOn: r.reviewedOn, rating: r.rating, author: r.author, text: r.text,
      fingerprint: reviewFingerprint(r), createdBy: ctx.userId,
    }))).onConflictDoNothing().returning({ id: V.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "review.import", entityType: "establishment", entityId: establishmentId, after: { added: inserted.length, lines: parsed.rows.length, errors: parsed.errors.length } });
    return { added: inserted.length, duplicates: parsed.rows.length - inserted.length, errors: parsed.errors };
  });
}

/** Réponse publiée sur la plateforme (copiée depuis ALTAIR) : on la garde avec sa date. Vide = réponse retirée. */
export async function saveReply(ctx: AccessContext, id: string, replyText: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  const text = replyText.trim().slice(0, 5000);
  if (text && text.length < 5) throw new ReviewError("Réponse trop courte.");
  await dbx.transaction(async (tx) => {
    await tx.update(V).set({ replyText: text || null, repliedAt: text ? (before.repliedAt ?? now) : null, repliedBy: text ? ctx.userId : null }).where(eq(V.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: text ? "review.reply" : "review.reply_removed", entityType: "review", entityId: id, before: { replied: !!before.repliedAt }, after: { replied: !!text } });
  });
}

export async function saveNote(ctx: AccessContext, id: string, note: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(V).set({ internalNote: note.trim().slice(0, 2000) || null }).where(eq(V.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "review.note", entityType: "review", entityId: id });
  });
}

export async function deleteReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(V).where(eq(V.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "review.delete", entityType: "review", entityId: id, before });
  });
}

export const REVIEW_FILTERS = ["a_repondre", "negatifs", "tous"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export async function listReviews(ctx: AccessContext, opts: { selection: string | "all"; filter?: ReviewFilter; source?: string; theme?: string }, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ests.length) return { rows: [], stats: reviewStats([], today), themes: themeStats([]) };
  const all = await dbx.select({ r: V, est: schema.establishments.name }).from(V).innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
    .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, ests))).orderBy(desc(V.reviewedOn), desc(V.createdAt));
  const stats = reviewStats(all.map((x) => x.r), today);
  const f = opts.filter ?? "tous";
  const theme = opts.theme && isTheme(opts.theme) ? opts.theme : null;
  const rows = all.map(({ r, est }) => ({ ...r, establishmentName: est, themes: themesOf(r.text) }))
    .filter((r) => (f === "a_repondre" ? !r.repliedAt : f === "negatifs" ? r.rating <= 2 : true) && (!opts.source || r.source === opts.source) && (!theme || r.themes.includes(theme)))
    .slice(0, 300);
  const yearAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  return { rows, stats, themes: themeStats(all.map(({ r }) => r).filter((r) => r.reviewedOn > yearAgo)) };
}

export async function getReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await load(ctx, id, dbx);
  const [est] = await dbx.select({ name: schema.establishments.name }).from(schema.establishments).where(eq(schema.establishments.id, r.establishmentId));
  const settings = await getSettings(ctx, r.establishmentId, dbx);
  const name = est?.name ?? "notre établissement";
  return { review: r, establishmentName: name, draft: replyDraft(r, name, settings.signature || `L'équipe de ${name}`) };
}

export async function getSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx.select().from(schema.reputationSettings).where(eq(schema.reputationSettings.establishmentId, establishmentId));
  return { reviewUrl: s?.reviewUrl ?? null, signature: s?.signature ?? null };
}

export async function saveSettings(ctx: AccessContext, establishmentId: string, input: { reviewUrl?: string | null; signature?: string | null }, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const v = z.object({ reviewUrl: httpsUrl, signature: z.string().trim().max(200).optional().nullable().transform((x) => x || null) }).parse(input);
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.reputationSettings).values({ establishmentId, organizationId: ctx.organizationId, ...v, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: schema.reputationSettings.establishmentId, set: { ...v, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "review.settings", entityType: "establishment", entityId: establishmentId, after: v });
  });
}

/** Avis négatifs (1-2 étoiles) sans réponse depuis plus de 2 jours, pour les alertes. */
export async function lateNegativeReviews(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  if (!establishmentIds.length) return [];
  const limit = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
  return dbx.select({ id: V.id, establishmentId: V.establishmentId, rating: V.rating, source: V.source, author: V.author, reviewedOn: V.reviewedOn }).from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, establishmentIds), isNull(V.repliedAt), sql`${V.rating} <= 2`, sql`${V.reviewedOn} <= ${limit}`))
    .orderBy(V.reviewedOn);
}
