import { and, count, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { CANCELLED_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { AutopublishError, P, V, reserverAvis } from "@/lib/services/marketing/avis-auto-commun";

/** Envoi groupé : les anciens avis sans réponse, ou les réponses en ligne à corriger. */
export type EnvoiGroupe = "anciens" | "corrections";

/**
 * Réponses d'un envoi groupé encore en file. Une réponse écrite, relue ou avancée à la main attend dans la même file (la nuit,
 * jusqu'à 8 h) : c'est le journal de l'avis qui la distingue, et l'arrêt d'un envoi groupé ne la touche jamais.
 */
const enFile = (organizationId: string, establishmentId: string, quoi: EnvoiGroupe) =>
  and(
    eq(P.organizationId, organizationId),
    eq(P.establishmentId, establishmentId),
    isNotNull(P.requestedBy),
    or(eq(P.status, "scheduled"), and(eq(P.status, "failed"), isNotNull(P.nextAttemptAt))),
    quoi === "anciens" ? isNull(V.replyText) : isNotNull(V.replyText),
    sql`coalesce((
      SELECT j.action FROM audit_log j
      WHERE j.organization_id = ${organizationId} AND j.entity_type = 'review' AND j.entity_id = ${V.id}::text
        AND j.action IN ('review.reply_publish', 'review.autopublish_edit', 'review.autopublish_now', 'review.autopublish_cancel', 'review.reply_withdrawn', 'review.autopublish')
      ORDER BY j.created_at DESC LIMIT 1
    ), '') NOT IN ('review.reply_publish', 'review.autopublish_edit', 'review.autopublish_now')`,
  );

/** Combien de réponses « Arrêter l'envoi » retiendrait. */
export async function bulkQueued(
  ctx: AccessContext,
  establishmentId: string,
  quoi: EnvoiGroupe,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ n: count() })
    .from(P)
    .innerJoin(V, eq(V.id, P.reviewId))
    .where(enFile(ctx.organizationId, e.id, quoi));
  return r?.n ?? 0;
}

/**
 * « Arrêter l'envoi » d'un envoi groupé (C04-429) : des centaines de réponses attendaient jusqu'au lendemain 8 h, et une erreur
 * vue juste après l'appui ne se rattrapait qu'avis par avis. Les réponses déjà en ligne ne bougent pas ; les autres
 * redeviennent « sans réponse » (ou « à corriger ») et repartent au prochain appui, avec les textes du moment.
 */
export async function stopBulkReplies(
  ctx: AccessContext,
  establishmentId: string,
  quoi: EnvoiGroupe,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const file = () =>
      tx
        .select({ id: P.id, reviewId: P.reviewId })
        .from(P)
        .innerJoin(V, eq(V.id, P.reviewId))
        .where(enFile(ctx.organizationId, e.id, quoi));
    await reserverAvis(
      tx,
      ctx.organizationId,
      (await file()).map((r) => r.reviewId),
    );
    // Relue une fois réservée : une réponse partie ou réécrite entre-temps n'est plus dans la file.
    const ids = (await file()).map((r) => r.id);
    if (!ids.length) throw new AutopublishError("Plus rien à arrêter : toutes les réponses sont déjà parties.");
    const done = await tx
      .update(P)
      .set({
        status: "cancelled",
        nextAttemptAt: null,
        lastError: CANCELLED_BY_PERSON,
        replaces: null,
        updatedAt: now,
      })
      .where(and(inArray(P.id, ids), inArray(P.status, ["scheduled", "failed"])))
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.bulk_stop",
      entityType: "establishment",
      entityId: e.id,
      after: { count: done.length },
    });
    return { stopped: done.length };
  });
}
