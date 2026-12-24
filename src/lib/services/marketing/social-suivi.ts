/**
 * Publications Instagram et Facebook en échec depuis une semaine (appli MARKETING, tour 17). Avant, un échec n'était visible
 * que dans le calendrier du jour prévu : après la notification, rien ne le rappelait sur « Aujourd'hui ».
 */
import { and, asc, desc, eq, gte, isNotNull, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { parisDay, parisTime } from "@/lib/social/rules";

const P = schema.socialPosts;
/** Au-delà, un échec n'est plus d'actualité : il reste dans le calendrier. */
const FAILED_DAYS = 7;
/** Publications à valider dont l'heure est passée : cherchées jusqu'à 60 jours en arrière. */
export const LATE_APPROVAL_DAYS = 60;

export async function failedPosts(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: P.id,
      status: P.status,
      networks: P.networks,
      caption: P.caption,
      scheduledAt: P.scheduledAt,
      lastError: P.lastError,
    })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, est.id),
        gte(P.scheduledAt, new Date(now.getTime() - FAILED_DAYS * 86_400_000)),
        // « Publiée en partie » sans erreur : la personne a déjà renoncé au réseau qui manque.
        or(eq(P.status, "echec"), and(eq(P.status, "partiel"), isNotNull(P.lastError))),
      ),
    )
    .orderBy(desc(P.scheduledAt))
    .limit(30);
  return rows.map((p) => ({ ...p, day: parisDay(p.scheduledAt), time: parisTime(p.scheduledAt) }));
}

export type FailedPost = Awaited<ReturnType<typeof failedPosts>>[number];

/** Alerte d'« Aujourd'hui » : une seule publication s'ouvre directement, plusieurs ouvrent la page du réseau. */
export function failedPostsAlert(failed: readonly Pick<FailedPost, "id" | "networks">[], establishmentId: string) {
  if (!failed.length) return null;
  const n = failed.length;
  const page = failed.some((p) => p.networks.includes("instagram")) ? "/instagram" : "/facebook";
  return {
    tone: "danger" as const,
    text: `${n} publication${n > 1 ? "s" : ""} en échec : corriger ou relancer.`,
    href: n === 1 ? `/reseaux-sociaux/${failed[0]!.id}` : `${page}?e=${establishmentId}#en-echec`,
  };
}

/** Publications d'un restaurant qui attendent un accord, la plus proche d'abord ; celles oubliées depuis 60 jours sont laissées. */
export async function postsToApprove(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: P.id })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, est.id),
        eq(P.status, "a_valider"),
        gte(P.scheduledAt, new Date(now.getTime() - LATE_APPROVAL_DAYS * 86_400_000)),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(100);
}
