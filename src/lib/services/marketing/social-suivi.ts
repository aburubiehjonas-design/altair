/**
 * Publications Instagram et Facebook en échec depuis une semaine (appli MARKETING, tour 17). Avant, un échec n'était visible
 * que dans le calendrier du jour prévu : après la notification, rien ne le rappelait sur « Aujourd'hui ».
 */
import { and, asc, desc, eq, gte, isNotNull, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { pluriel } from "@/lib/format/pluriel";
import { parisDay, parisTime } from "@/lib/social/rules";

const P = schema.socialPosts;
/** Au-delà, un échec n'est plus d'actualité : il reste dans le calendrier. */
const FAILED_DAYS = 7;
/** Publications à valider dont l'heure est passée : cherchées jusqu'à 60 jours en arrière. */
export const LATE_APPROVAL_DAYS = 60;

/** À valider, et pas oubliée depuis 60 jours : le même nombre sur l'accueil, « Aujourd'hui », la page et le message (C04-393). */
export const stillToApprove = (now: Date) =>
  and(eq(P.status, "a_valider"), gte(P.scheduledAt, new Date(now.getTime() - LATE_APPROVAL_DAYS * 86_400_000)));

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

/**
 * Publications en échec, par page où les corriger. La page Instagram ne montre pas celles qui visaient seulement Facebook : avec
 * des échecs des deux côtés, une seule ligne menait à une partie d'entre elles (C04-277).
 */
export function failedByPage(failed: readonly Pick<FailedPost, "id" | "networks">[], establishmentId: string) {
  const onInstagram = failed.filter((p) => p.networks.includes("instagram")),
    onFacebook = failed.filter((p) => !p.networks.includes("instagram"));
  const both = onInstagram.length > 0 && onFacebook.length > 0;
  return [
    { page: "/instagram", network: "Instagram", posts: onInstagram },
    { page: "/facebook", network: "Facebook", posts: onFacebook },
  ]
    .filter((g) => g.posts.length > 0)
    .map(({ page, network, posts }) => ({
      count: posts.length,
      ids: posts.map((p) => p.id),
      network: both ? network : null,
      href: posts.length === 1 ? `/reseaux-sociaux/${posts[0]!.id}` : `${page}?e=${establishmentId}#en-echec`,
    }));
}

/** Les mêmes, en alertes d'« Aujourd'hui ». */
export const failedPostsAlerts = (failed: readonly Pick<FailedPost, "id" | "networks">[], establishmentId: string) =>
  failedByPage(failed, establishmentId).map((g) => ({
    tone: "danger" as const,
    text: `${pluriel(g.count, "publication")}${g.network ? ` ${g.network}` : ""} en échec : corriger ou relancer.`,
    href: g.href,
  }));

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
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), stillToApprove(now)))
    .orderBy(asc(P.scheduledAt))
    .limit(100);
}
