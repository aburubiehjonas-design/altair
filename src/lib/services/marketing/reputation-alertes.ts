import { eq, and, inArray, isNull, sql, gt, lte, desc } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { reviewAlertsEnabled, REPLY_DELAY_DAYS } from "@/lib/reputation/rules";
import { V, minusDays } from "@/lib/services/marketing/reputation-commun";
import { deletedOnGoogle } from "@/lib/services/marketing/reputation-lecture";
import { assigneesGone } from "@/lib/services/marketing/reputation-attribution";

/** Avis négatifs (1-2 étoiles) sans réponse depuis plus de 2 jours, pour les alertes (avec le responsable s'il a été transmis). */
export async function lateNegativeReviews(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  if (!establishmentIds.length) return [];
  const limit = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
  const U = alias(schema.users, "assignee");
  const rows = await dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      rating: V.rating,
      source: V.source,
      author: V.author,
      reviewedOn: V.reviewedOn,
      assignedTo: V.assignedTo,
      repliedAt: V.repliedAt,
      assigneeName: U.displayName,
    })
    .from(V)
    .leftJoin(U, eq(U.id, V.assignedTo))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        inArray(V.establishmentId, establishmentIds),
        isNull(V.repliedAt),
        sql`${V.rating} <= 2`,
        sql`${V.reviewedOn} <= ${limit}`,
        sql`NOT ${deletedOnGoogle}`,
      ),
    )
    .orderBy(V.reviewedOn);
  const gone = rows.some((r) => r.assignedTo) ? await assigneesGone(ctx, rows, dbx) : new Set<string>();
  return rows.map((r) => ({ ...r, assigneeGone: gone.has(r.id) }));
}

/**
 * Avis à alerte immédiate (règle « alerte ») sans réponse et pas encore « en retard » (moins de 2 jours) : signalés dès le jour
 * même ; ensuite, lateNegativeReviews prend le relais (aucun doublon).
 */
export async function immediateReviewAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  if (!establishmentIds.length || !reviewAlertsEnabled()) return [];
  return dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      rating: V.rating,
      source: V.source,
      author: V.author,
      reviewedOn: V.reviewedOn,
    })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        inArray(V.establishmentId, establishmentIds),
        isNull(V.repliedAt),
        eq(V.ruleAction, "alerte"),
        gt(V.reviewedOn, minusDays(today, REPLY_DELAY_DAYS)),
        lte(V.reviewedOn, today),
      ),
    )
    .orderBy(desc(V.reviewedOn));
}
