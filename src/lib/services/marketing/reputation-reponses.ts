import { and, eq, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { reserverAvis } from "@/lib/services/marketing/avis-auto-commun";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { versionTexte, CHANGE_AVANT_SAISIE } from "@/lib/marketing/version-vue";
import { ReviewError, load, avisIntrouvable, V } from "@/lib/services/marketing/reputation-commun";

const REPLY_MAX = 5000;
const NOTE_MAX = 2000;
/** Texte trop long : refusé avec ce qu'il y a à enlever. Avant, la fin était coupée et l'écran disait « enregistrée ». */
function withinLimit(text: string, max: number, what: string): string {
  const t = text.replace(/\r\n?/g, "\n").trim();
  if (t.length > max)
    throw new ReviewError(
      `${what} trop longue : ${t.length.toLocaleString("fr-FR")} caractères, ${max.toLocaleString("fr-FR")} au plus. Rien n'est enregistré, raccourcissez-la.`,
    );
  return t;
}

/**
 * Réponse publiée sur la plateforme (copiée depuis ALTAIR) : on la garde avec sa date. Vide = réponse retirée.
 * `vue` : empreinte de la réponse affichée ; celle qu'un collègue vient d'enregistrer n'est jamais remplacée sans être lue.
 */
export async function saveReply(
  ctx: AccessContext,
  id: string,
  replyText: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  vue = "",
) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  const text = withinLimit(replyText, REPLY_MAX, "Réponse");
  if (text && text.length < 5) throw new ReviewError("Réponse trop courte.");
  // Rien à retirer : l'écran répondait « Réponse retirée » à une personne qui avait oublié d'écrire.
  if (!text && !before.repliedAt && !before.replyText)
    throw new ReviewError("La réponse est vide : écrivez-la avant de l'enregistrer.");
  if (text) {
    const words = (await reputationPolicyFor(ctx, [before.establishmentId], dbx)).get(
      before.establishmentId,
    )!.forbiddenWords;
    const bad = findForbiddenWords(text, words);
    if (bad.length)
      throw new ReviewError(`La réponse contient un mot interdit : « ${bad[0]} ». Modifiez-la avant de l'enregistrer.`);
  }
  await dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    // Verrou sur la publication automatique de l'avis : une publication en cours chez Google n'est jamais court-circuitée en silence.
    const [pub] = await tx
      .select({ status: schema.reviewPublications.status })
      .from(schema.reviewPublications)
      .where(
        and(
          eq(schema.reviewPublications.reviewId, id),
          eq(schema.reviewPublications.organizationId, ctx.organizationId),
        ),
      )
      .for("update");
    if (pub?.status === "publishing")
      throw new ReviewError(
        "Une réponse automatique est en cours de publication sur Google : rechargez la page dans une minute.",
      );
    const [actuel] = await tx.select({ replyText: V.replyText }).from(V).where(eq(V.id, id)).for("update");
    if (vue && ![vue, versionTexte(text)].includes(versionTexte(actuel?.replyText ?? null)))
      throw new ReviewError(CHANGE_AVANT_SAISIE);
    await tx
      .update(V)
      .set({
        replyText: text || null,
        repliedAt: text ? (before.repliedAt ?? now) : null,
        repliedBy: text ? ctx.userId : null,
        replyOrigin: text ? "manuel" : null,
      })
      .where(eq(V.id, id));
    // Réponse saisie à la main : une publication automatique prévue est annulée (la réponse saisie n'est pas publiée sur Google, K-224).
    if (text)
      await tx
        .update(schema.reviewPublications)
        .set({ status: "cancelled", lastError: "Réponse saisie à la main.", nextAttemptAt: null, updatedAt: now })
        .where(
          and(
            eq(schema.reviewPublications.reviewId, id),
            eq(schema.reviewPublications.organizationId, ctx.organizationId),
            inArray(schema.reviewPublications.status, ["scheduled", "failed", "blocked"]),
          ),
        );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: text ? "review.reply" : "review.reply_removed",
      entityType: "review",
      entityId: id,
      before: { replied: !!before.repliedAt },
      after: { replied: !!text },
    });
  });
}

/** `vue` : empreinte de la note affichée ; celle qu'un collègue vient d'écrire n'est jamais remplacée sans être lue. */
export async function saveNote(ctx: AccessContext, id: string, note: string, dbx: DB = defaultDb, vue = "") {
  assertPermission(ctx, "reviews.manage");
  await load(ctx, id, dbx);
  const text = withinLimit(note, NOTE_MAX, "Note");
  await dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    const [now] = await tx.select({ note: V.internalNote }).from(V).where(eq(V.id, id)).for("update");
    if (vue && ![vue, versionTexte(note)].includes(versionTexte(now?.note ?? null)))
      throw new ReviewError(CHANGE_AVANT_SAISIE);
    await tx
      .update(V)
      .set({ internalNote: text || null })
      .where(eq(V.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.note",
      entityType: "review",
      entityId: id,
    });
  });
}

export async function deleteReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    // Déjà supprimé au même moment : rien de plus à faire, ni au journal.
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) return;
    await tx.delete(V).where(eq(V.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.delete",
      entityType: "review",
      entityId: id,
      before,
    });
  });
}
