/** Accueil « À faire » : marketing (avis sans réponse, publications et groupes en attente). */
import { plural } from "@/lib/home/todo";
import { fromMarketingWaiting } from "@/lib/home/todo-waiting";
import { unansweredReviews } from "@/lib/services/marketing/reputation";
import { googlePostQueue, isStoppedGooglePost } from "@/lib/services/marketing/google-posts";
import { brokenPublishedReplies } from "@/lib/services/marketing/avis-auto-anciens";
import { unsentCampaigns } from "@/lib/services/marketing/newsletter-renvoi";
import { failedByPage, failedPosts, postsToApprove } from "@/lib/services/marketing/social-suivi";
import { listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { listXhsPosts } from "@/lib/services/marketing/xiaohongshu";
import { waitingCustomers } from "@/lib/services/reservations/reservations-google";
import { bookingsWhileClosed, closedAmong } from "@/lib/services/reservations/reservations-fermetures";
import { reservationNoticeHref } from "@/lib/reservations/links";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Avis clients sans réponse. */
export function avisSansReponse({ ctx, packs, only, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("marketing") && can("reviews.manage")) {
    jobs.push(
      safe("marketing", "avis", async () => {
        const { count, low } = await unansweredReviews(
          ctx,
          // Accueil d'un seul restaurant : ses avis, pas ceux de tout le compte (C08-186).
          only?.length === 1 ? only[0]! : "all",
        );
        if (!count) return [];
        return [
          {
            key: "marketing-avis",
            module: "marketing" as const,
            level: "temps" as const,
            title: count > 1 ? `${count} avis sans réponse` : "Avis sans réponse",
            detail: low
              ? `dont ${plural(low, "avis à 1 ou 2 étoiles", "avis à 1 ou 2 étoiles")}`
              : "réponses prêtes à relire",
            date: null,
            amount: null,
            minutes: Math.min(2 * count, 30),
            href: "/reputation?f=a_repondre#avis",
            action: "Répondre",
          },
        ];
      }),
    );
  }
}

/** Publications en échec ou à valider, réponses perdues, groupes. */
export function marketingEnAttente({ ctx, packs, now, today, ests, where, can, jobs, safe }: LectureAccueil): void {
  // Marketing : la cloche et la page « Aujourd'hui » du module le disaient, l'accueil non.
  const publish = can("marketing.view") && can("marketing.manage"),
    reply = can("reviews.view") && can("reviews.manage"),
    answer = can("reservations.view") && (can("reservations.manage") || can("quotes.manage")),
    groups = can("reservations.view") && can("reservations.manage");
  if (packs.includes("marketing") && (publish || reply || groups || answer))
    for (const e of ests)
      jobs.push(
        safe("marketing", "en-attente", async () => {
          const [failed, toApprove, broken, club, xhs, news, wait, unsent, closed] = await Promise.all([
            publish ? failedPosts(ctx, e.id, now) : [],
            publish ? postsToApprove(ctx, e.id, now) : [],
            reply ? brokenPublishedReplies(ctx, e.id) : [],
            groups ? listGroupBookings(ctx, e.id, today) : null,
            publish ? listXhsPosts(ctx, e.id, now) : null,
            reply ? googlePostQueue(ctx, [e.id]) : [],
            answer ? waitingCustomers(ctx, e.id, today) : null,
            publish ? unsentCampaigns(ctx, e.id, now) : [],
            answer && can("reservations.manage") ? bookingsWhileClosed(ctx, e.id, today) : null,
          ]);
          const groupDays = (club?.items ?? []).filter((g) => g.state !== "annulee").map((g) => g.day);
          const shut = groupDays.length ? await closedAmong(ctx, e.id, today, groupDays) : null;
          const lost = groupDays.filter((d) => shut?.has(d));
          return fromMarketingWaiting(
            {
              failed: failedByPage(failed, e.id),
              unsent,
              toApprove,
              broken: broken.length,
              stuckNews: news.filter(isStoppedGooglePost),
              newsToApprove: news.filter((p) => p.status === "brouillon"),
              waiting: wait && { ...wait, href: reservationNoticeHref(e.id, wait.firstDay ?? today) },
              whileClosed: closed && { ...closed, href: reservationNoticeHref(e.id, closed.firstDay ?? today) },
              groupsClosed: { count: lost.length, firstDay: lost[0] ?? null, href: `/groupes?e=${e.id}` },
              groups: club?.stats.toValidate ?? 0,
              xhs: xhs?.waiting.filter((p) => p.status === "a_valider" && p.scheduledAt >= now).length ?? 0,
            },
            { id: e.id, name: where(e.name) },
          );
        }),
      );
}
