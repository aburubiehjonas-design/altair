/**
 * « Remettre » une publication Instagram ou Facebook annulée par erreur (appli MARKETING, tour 65). Une publication écartée
 * d'un geste ne se rattrapait pas : il fallait tout refaire, et une proposition d'ALTAIR n'est jamais préparée deux fois.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { SocialError, getPostRow } from "@/lib/services/marketing/social-commun";
import { tenirVideo } from "@/lib/services/marketing/social-video";
import { parisDay, parisTime } from "@/lib/social/rules";

const P = schema.socialPosts;
const M = schema.mediaAssets;
const V = schema.socialVideos;
const RESTORE_MS = 48 * 3_600_000;

/** Annulées par une personne depuis moins de deux jours, si leur heure n'est pas passée depuis plus d'un jour. */
export async function cancelledPosts(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({ id: P.id, networks: P.networks, caption: P.caption, scheduledAt: P.scheduledAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, est.id),
        eq(P.status, "annule"),
        gte(P.updatedAt, new Date(now.getTime() - RESTORE_MS)),
        gte(P.scheduledAt, new Date(now.getTime() - 86_400_000)),
        // Annulée par ALTAIR (rythme automatique changé) : son origine est vidée et déjà libre pour un autre créneau.
        or(isNotNull(P.sourceKey), eq(P.source, "manuel")),
      ),
    )
    .orderBy(desc(P.updatedAt))
    .limit(10);
  return rows.map((p) => ({ ...p, day: parisDay(p.scheduledAt), time: parisTime(p.scheduledAt) }));
}
export type CancelledPost = Awaited<ReturnType<typeof cancelledPosts>>[number];

/**
 * « Remettre » sur la page de la publication, juste après l'annulation (C04-434). Annulée par ALTAIR (rythme automatique
 * changé), son origine est vidée et déjà reprise par un autre créneau : elle paraîtrait deux fois.
 */
export const remettable = (p: { status: string; source: string; sourceKey: string | null }) =>
  p.status === "annule" && (p.sourceKey !== null || p.source === "manuel");

/** Elle revient toujours « à valider » : rien ne part sur Instagram ni Facebook sans un nouvel accord. */
export async function restorePost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (p.status !== "annule") throw new SocialError(dejaFait("publication", p.status));
  if (!remettable(p)) throw new SocialError("ALTAIR a repris ce sujet pour un autre jour : elle ne se remet plus.");
  if (p.mediaIds.length) {
    const photos = await dbx
      .select({ id: M.id })
      .from(M)
      .where(and(eq(M.organizationId, ctx.organizationId), inArray(M.id, p.mediaIds), isNull(M.archivedAt)));
    if (photos.length !== new Set(p.mediaIds).size)
      throw new SocialError("Une photo n'est plus dans Mes photos : programmez une nouvelle publication.");
  }
  if (p.videoId) {
    const [v] = await dbx
      .select({ status: V.status })
      .from(V)
      .where(and(eq(V.id, p.videoId), eq(V.organizationId, ctx.organizationId)));
    if (v?.status !== "pret") throw new SocialError("La vidéo a été effacée : envoyez-la de nouveau.");
  }
  await dbx.transaction(async (tx) => {
    if (p.videoId && !(await tenirVideo(tx, ctx.organizationId, p.videoId)))
      throw new SocialError("La vidéo a été effacée : envoyez-la de nouveau.");
    const done = await tx
      .update(P)
      .set({
        status: "a_valider",
        approvedBy: null,
        approvedAt: null,
        attempts: 0,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), eq(P.status, "annule")))
      .returning({ id: P.id });
    if (!done.length) throw new SocialError("La publication vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_restore",
      entityType: "social_post",
      entityId: p.id,
      before: { status: "annule" },
      after: { status: "a_valider" },
    });
  });
}
