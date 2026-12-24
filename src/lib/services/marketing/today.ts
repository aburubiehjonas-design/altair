/**
 * Marketing › Aujourd'hui (v0.634, audit Marketing lot 1, MKX-07) : l'écran d'accueil de l'application MARKETING.
 * Ce qui demande une personne maintenant (avis à relire, réponses publiées à corriger, publications à valider), la note
 * et les vues de la fiche Google, les prochaines publications et l'état des connexions. Lecture seule, un établissement.
 * Chaque chiffre vient d'une donnée lue (avis Google enregistrés, relevé Performance de Google) ; absent = null
 * (« Donnée manquante » à l'écran), jamais 0 inventé.
 */
import { adsOverview } from "@/lib/services/marketing/ads";
import { and, desc, eq, gt, gte, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addDaysIso } from "@/lib/reputation/fiche";
import { explainReviewTrend } from "@/lib/reputation/trend";
import { bookingAttribution } from "@/lib/services/marketing/attribution";
import type { GoogleEstConfig } from "@/lib/services/marketing/google-connection";
import {
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
} from "@/lib/services/marketing/google-connection";
import { brokenPublishedReplies } from "@/lib/services/marketing/review-autopublish";
import { listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { getMetaStatus, listPosts, pendingApprovalCount } from "@/lib/services/marketing/social";
import { LATE_APPROVAL_DAYS, failedPosts, failedPostsAlert } from "@/lib/services/marketing/social-suivi";

const V = schema.reviews,
  P = schema.reviewPublications;

export interface TodayAlert {
  tone: "danger" | "warning";
  text: string;
  href: string;
  /** Dans l'appli MARKETING, quand `href` est une page gardée pour l'ordinateur et que le téléphone suffit. */
  appHref?: string;
}

export async function marketingToday(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  // Avis (droit Avis) et réseaux sociaux (droit Marketing) : chaque partie selon ses droits, au moins l'un des deux.
  const reviewsOk = hasPermission(ctx, "reviews.view");
  const social = hasPermission(ctx, "marketing.view");
  if (!social) assertPermission(ctx, "reviews.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const reviewPart = async () => {
    const scope = and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id), eq(V.source, "google"));

    const [all] = await dbx
      .select({ n: sql<number>`count(*)::int`, avg: sql<string | null>`round(avg(${V.rating})::numeric, 1)::text` })
      .from(V)
      .where(scope);
    const [last90] = await dbx
      .select({ n: sql<number>`count(*)::int`, avg: sql<string | null>`round(avg(${V.rating})::numeric, 1)::text` })
      .from(V)
      // 90 jours avec aujourd'hui (comme la page Avis), pas 91 (tour 6 Marketing).
      .where(and(scope, gt(V.reviewedOn, addDaysIso(today, -90))));
    const [week] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(V)
      .where(and(scope, gte(V.reviewedOn, addDaysIso(today, -6))));
    // À relire : réponses retenues (1-2 ★, sensibles, autre langue, mot interdit), puis avis 1-2 ★ récents sans réponse ni réponse prévue.
    const [held] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), eq(P.status, "blocked")));
    const [lowOpen] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(V)
      .leftJoin(P, eq(P.reviewId, V.id))
      .where(
        and(
          scope,
          lte(V.rating, 2),
          isNull(V.replyText),
          gte(V.reviewedOn, addDaysIso(today, -30)),
          sql`(${P.id} IS NULL OR ${P.status} IN ('cancelled', 'skipped'))`,
        ),
      );
    const toReview = await dbx
      .select({ id: V.id, rating: V.rating, author: V.author, text: V.text, reviewedOn: V.reviewedOn })
      .from(V)
      .leftJoin(P, eq(P.reviewId, V.id))
      .where(
        and(
          scope,
          isNull(V.replyText),
          sql`(${P.status} = 'blocked' OR (${V.rating} <= 2 AND ${V.reviewedOn} >= ${addDaysIso(today, -30)} AND (${P.id} IS NULL OR ${P.status} IN ('cancelled', 'skipped'))))`,
        ),
      )
      .orderBy(V.rating, desc(V.reviewedOn))
      .limit(3);
    const broken = await brokenPublishedReplies(ctx, est.id, dbx);
    // Avis par mois sur 6 mois (MKX-16) : le dernier relevé de Google dit si la lecture est complète.
    const months = await dbx
      .select({ month: sql<string>`to_char(${V.reviewedOn}, 'YYYY-MM')`, n: sql<number>`count(*)::int` })
      .from(V)
      .where(and(scope, gte(V.reviewedOn, `${addDaysIso(today, -200).slice(0, 7)}-01`)))
      .groupBy(sql`1`);
    return { all, last90, week, held, lowOpen, toReview, broken, months };
  };
  const rv = reviewsOk ? await reviewPart() : null;

  // Fiche Google : vues des 28 derniers jours (relevé Performance), état de la connexion.
  const [oc, ec] = await Promise.all([
    orgConnection(ctx.organizationId, dbx),
    establishmentConnection(ctx.organizationId, est.id, dbx),
  ]);
  const googleOk = isConnected(oc) && !!locationOf(ec);
  const insights = googleOk ? (((ec?.publicConfig ?? {}) as GoogleEstConfig).insights ?? null) : null;
  const views = insights ? insights.last28.views : null;
  const ecfg = (ec?.publicConfig ?? {}) as GoogleEstConfig;
  const trend = rv
    ? explainReviewTrend(today, rv.months, {
        googleTotal: googleOk && typeof ecfg.rating?.total === "number" ? ecfg.rating.total : null,
        inAltair: rv.all?.n ?? 0,
        backfillDone: ecfg.backfillDone === true,
      })
    : null;
  const viewsPrev = insights ? insights.prev28.views : null;

  // Réseaux sociaux (droit Marketing) : prochaines publications, à valider, connexion Meta.
  const posts = social
    ? (await listPosts(ctx, [est.id], addDaysIso(today, -LATE_APPROVAL_DAYS), addDaysIso(today, 13), dbx))
        // À valider dont l'heure est passée : comptée dans le titre, donc montrée aussi.
        .filter(
          (p) => p.status === "a_valider" || (p.status === "planifie" && p.scheduledAt.getTime() >= now.getTime()),
        )
        .slice(0, 3)
    : [];
  const toApprove = social ? await pendingApprovalCount(ctx, [est.id], dbx) : 0;
  const meta = social ? await getMetaStatus(ctx, est.id, dbx, now) : null;

  // D'où viennent les réservations (v0.636, estimation) : 30 derniers jours, droit Réservations.
  const bookings = await bookingAttribution(ctx, est.id, addDaysIso(today, -29), addDaysIso(today, 1), dbx);

  // Groupes du Club (v0.684.0, Jonas 20/12 : « besoin du module Groupe dans marketing ») : à valider sous 48 h et les
  // trois prochains, droit Réservations.
  const g = hasPermission(ctx, "reservations.view") ? await listGroupBookings(ctx, est.id, today, dbx) : null;
  const groups = g
    ? {
        toValidate: g.stats.toValidate,
        next: g.items
          .filter((i) => i.state !== "annulee")
          .slice(0, 3)
          .map((i) => ({
            id: i.id,
            day: i.day,
            time: i.time,
            name: i.groupName || i.agency,
            pax: i.pax + i.childPax,
            toValidate: i.toValidate,
          })),
      }
    : null;

  const alerts: TodayAlert[] = [];
  if (groups?.toValidate)
    alerts.push({
      tone: "warning",
      text: `${groups.toValidate} groupe${groups.toValidate > 1 ? "s" : ""} à valider sous 48 h.`,
      href: `/groupes?e=${est.id}`,
    });
  if (!googleOk)
    alerts.push({
      tone: "warning",
      text: "Fiche Google non reliée : avis et vues ne se mettent pas à jour.",
      href: "/administration/connexions",
    });
  if (rv?.broken.length)
    alerts.push({
      tone: "danger",
      text: `${rv.broken.length} réponse${rv.broken.length > 1 ? "s" : ""} publiée${rv.broken.length > 1 ? "s" : ""} avec « @[Prénom] » à corriger.`,
      href: "/reputation/reponses",
      // L'avis se corrige au téléphone : le premier dont la correction n'est pas déjà en route.
      appHref: `/reputation/${(rv.broken.find((b) => !b.pending) ?? rv.broken[0]!).reviewId}`,
    });
  if (meta && meta.state === "error")
    alerts.push({
      tone: "danger",
      text: "Instagram / Facebook : connexion en erreur, rien ne se publie.",
      href: "/administration/connexions",
    });
  else if (meta && meta.state !== "connected")
    alerts.push({ tone: "warning", text: "Instagram / Facebook non reliés.", href: "/administration/connexions" });

  const failedAlert = social ? failedPostsAlert(await failedPosts(ctx, est.id, now, dbx), est.id) : null;
  if (failedAlert) alerts.push(failedAlert);

  // Publicité en lecture (v0.639) : budget prévu dépassé ou presque, accès Meta en erreur ou bientôt expiré.
  const ads = social ? (await adsOverview(ctx, est.id, today, dbx, now)).meta : null;
  if (ads?.level === "depasse")
    alerts.push({
      tone: "danger",
      text: "Publicité Meta : budget du mois dépassé.",
      href: `/marketing-aujourdhui/publicite?e=${est.id}`,
    });
  else if (ads?.level === "attention")
    alerts.push({
      tone: "warning",
      text: "Publicité Meta : 80 % du budget du mois dépensés.",
      href: `/marketing-aujourdhui/publicite?e=${est.id}`,
    });
  if (ads && (ads.state === "erreur" || ads.tokenSoon))
    alerts.push({
      tone: "warning",
      text:
        ads.state === "erreur"
          ? "Publicité Meta : lecture en erreur."
          : "Publicité Meta : accès à renouveler cette semaine.",
      href: `/marketing-aujourdhui/publicite?e=${est.id}`,
    });

  return {
    establishment: { id: est.id, name: est.name },
    reviews: reviewsOk,
    rating: rv?.all?.n ? { average: rv.all.avg, count: rv.all.n } : null,
    rating90: rv?.last90?.n ? { average: rv.last90.avg, count: rv.last90.n } : null,
    newThisWeek: rv ? (rv.week?.n ?? 0) : null,
    toReviewCount: rv ? (rv.held?.n ?? 0) + (rv.lowOpen?.n ?? 0) : 0,
    toReview: rv?.toReview ?? [],
    broken: rv?.broken.length ?? 0,
    trend,
    bookings,
    views,
    viewsTrend: views !== null && viewsPrev ? Math.round(((views - viewsPrev) / viewsPrev) * 100) : null,
    posts: posts.map((p) => ({
      id: p.id,
      day: p.day,
      time: p.time,
      status: p.status,
      networks: p.networks,
      caption: p.caption,
    })),
    toApprove,
    social,
    groups,
    alerts,
  };
}
