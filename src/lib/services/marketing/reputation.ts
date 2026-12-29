/**
 * Réputation : avis clients saisis à la main ou importés (CSV), réponses préparées puis copiées sur la plateforme,
 * indicateurs (note moyenne, répartition, taux de réponse, avis négatifs en attente), lien et QR code « laisser un avis ».
 * Droits : `reviews.view` (lecture), `reviews.manage` (saisie, import, réponse, réglages).
 * Google (v0.132) : avis lus par API et réponses publiées automatiquement quand le porteur l'a activé (services google-business
 * et review-autopublish) ; l'accès à l'API Business Profile doit d'abord être accordé par Google (K-221).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { REVIEW_SOURCES, type ReviewSource, reviewFingerprint, parseReviewsCsv } from "@/lib/reputation/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";
import { httpsUrl, ReviewError, V } from "@/lib/services/marketing/reputation-commun";
import { applyReviewRules } from "@/lib/services/marketing/reputation-regles";

export const reviewSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  source: z.enum(REVIEW_SOURCES.map((s) => s.code) as [ReviewSource, ...ReviewSource[]], {
    message: "Plateforme invalide",
  }),
  reviewedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  rating: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 5, "Note invalide (1 à 5 étoiles)"),
  author: z
    .string()
    .trim()
    .max(120, "Nom du client trop long : 120 caractères au plus.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  text: z
    .string()
    .trim()
    .max(5000, "Avis trop long : 5 000 caractères au plus.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  url: httpsUrl,
});
export type ReviewInput = z.input<typeof reviewSchema>;

export async function addReview(ctx: AccessContext, input: ReviewInput, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const v = reviewSchema.parse(input);
  if (v.reviewedOn > today) throw new ReviewError("La date de l'avis est dans le futur.");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const fingerprint = reviewFingerprint(v);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(V)
      .values({ organizationId: ctx.organizationId, ...v, fingerprint, createdBy: ctx.userId })
      .onConflictDoNothing()
      .returning();
    if (!r) throw new ReviewError("Cet avis est déjà enregistré.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.create",
      entityType: "review",
      entityId: r.id,
      after: { source: r.source, rating: r.rating, reviewedOn: r.reviewedOn },
    });
    const applied = await applyReviewRules(tx, ctx, v.establishmentId, [r], today, "single");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.rule",
      entityType: "review",
      entityId: r.id,
      after: {
        action: applied.actions.get(r.id) ?? null,
        notified: applied.notified,
        emailed: applied.emailed,
        assignedTo: applied.assignedTo,
      },
    });
    const [fresh] = await tx.select().from(V).where(eq(V.id, r.id));
    return fresh ?? r;
  });
}

/** Import d'un fichier : les lignes valides sont ajoutées, les doublons ignorés, les erreurs rendues ligne par ligne. */
export async function importReviews(
  ctx: AccessContext,
  establishmentId: string,
  content: string,
  defaultSource: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!REVIEW_SOURCES.some((s) => s.code === defaultSource)) throw new ReviewError("Plateforme invalide.");
  if (Buffer.byteLength(content, "utf8") > 2 * 1024 * 1024)
    throw new ReviewError("Fichier trop volumineux (2 Mo au plus).");
  const parsed = parseReviewsCsv(content, defaultSource as ReviewSource, today);
  if (!parsed.rows.length) return { added: 0, duplicates: 0, errors: parsed.errors };
  return dbx.transaction(async (tx) => {
    const inserted = await tx
      .insert(V)
      .values(
        parsed.rows.map((r) => ({
          organizationId: ctx.organizationId,
          establishmentId,
          source: r.source,
          reviewedOn: r.reviewedOn,
          rating: r.rating,
          author: r.author,
          text: r.text,
          fingerprint: reviewFingerprint(r),
          createdBy: ctx.userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: V.id, rating: V.rating, reviewedOn: V.reviewedOn, source: V.source });
    const applied = await applyReviewRules(tx, ctx, establishmentId, inserted, today, "import");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.import",
      entityType: "establishment",
      entityId: establishmentId,
      after: {
        added: inserted.length,
        lines: parsed.rows.length,
        errors: parsed.errors.length,
        alerted: applied.alerted,
        assigned: applied.assigned,
        notified: applied.notified,
        emailed: applied.emailed,
      },
    });
    return { added: inserted.length, duplicates: parsed.rows.length - inserted.length, errors: parsed.errors };
  });
}
