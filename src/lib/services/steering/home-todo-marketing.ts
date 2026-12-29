/** Accueil « À faire » : marketing (avis sans réponse, publications et groupes en attente). */
import { db } from "@/lib/db/pool";
import { plural, type TodoTask } from "@/lib/home/todo";
import { fromMarketingWaiting } from "@/lib/home/todo-waiting";
import { fromMarketingStopped } from "@/lib/home/todo-marketing";
import { adsWhileClosed, pausedAutomatics, socialAutoStopped, xhsWaiting } from "@/lib/services/marketing/a-reprendre";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { monthlyReportSetting } from "@/lib/services/marketing/monthly-report";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { closedStatus } from "@/lib/seo/opening-ld";
import { unansweredReviews } from "@/lib/services/marketing/reputation-lecture";
import { googlePostQueue, isStoppedGooglePost } from "@/lib/services/marketing/google-posts";
import { brokenPublishedReplies } from "@/lib/services/marketing/avis-auto-anciens";
import { unsentCampaigns } from "@/lib/services/marketing/newsletter-renvoi";
import { failedByPage, failedPosts, postsToApprove } from "@/lib/services/marketing/social-suivi";
import { listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { acceptedNotBooked } from "@/lib/services/marketing/commercial";
import { leadHref } from "@/lib/commercial/rules";
import { listXhsPosts } from "@/lib/services/marketing/xiaohongshu-publications";
import { waitingCustomers } from "@/lib/services/reservations/reservations-google";
import {
  bookingsWhileClosed,
  closedAmong,
  closedElsewhere,
  closedWeekdaysBookable,
} from "@/lib/services/reservations/reservations-fermetures";
import { getOnlineSettings, isPublicBookingOpen } from "@/lib/services/reservations/online-booking";
import { groupShortfalls } from "@/lib/services/reservations/reservations-groupes";
import { reservationNoticeHref } from "@/lib/reservations/links";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Avis clients sans réponse, et ceux dont la réponse est à refaire. */
export function avisSansReponse({ ctx, packs, now, only, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("marketing") && can("reviews.manage")) {
    jobs.push(
      safe("marketing", "avis", async () => {
        const { count, low, alone, again } = await unansweredReviews(
          ctx,
          // Accueil d'un seul restaurant : ses avis, pas ceux de tout le compte (C08-186).
          only?.length === 1 ? only[0]! : "all",
          undefined,
          now,
        );
        const tasks: TodoTask[] = [];
        // Déjà répondu, mais la réponse a disparu de Google, l'avis est tombé à 1 ou 2 étoiles ou la correction est retenue (C04-390).
        if (again)
          tasks.push({
            key: "marketing-avis-repondus",
            module: "marketing" as const,
            level: "semaine" as const,
            title: again > 1 ? `${again} avis déjà répondus à revoir` : "Avis déjà répondu à revoir",
            detail: "réponse disparue de Google ou retenue, ou note baissée depuis",
            date: null,
            amount: null,
            minutes: Math.min(2 * again, 30),
            href: "/reputation?f=a_relire#avis",
            action: "Revoir",
          });
        if (count)
          tasks.push({
            key: "marketing-avis",
            module: "marketing" as const,
            level: "temps" as const,
            title: count > 1 ? `${count} avis sans réponse` : "Avis sans réponse",
            detail: [
              low
                ? `dont ${plural(low, "avis à 1 ou 2 étoiles", "avis à 1 ou 2 étoiles")}`
                : "réponses prêtes à relire",
              // La page les montre tous : sans ces mots, les deux nombres se contrediraient (C04-391).
              alone && plural(alone, "autre réponse partira seule", "autres réponses partiront seules"),
            ]
              .filter(Boolean)
              .join(" · "),
            date: null,
            amount: null,
            minutes: Math.min(2 * count, 30),
            href: "/reputation?f=a_repondre#avis",
            action: "Répondre",
          });
        return tasks;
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
          const [failed, toApprove, broken, club, xhs, news, wait, unsent, closed, toBook] = await Promise.all([
            publish ? failedPosts(ctx, e.id, now) : [],
            publish ? postsToApprove(ctx, e.id, now) : [],
            reply ? brokenPublishedReplies(ctx, e.id) : [],
            groups ? listGroupBookings(ctx, e.id, today, undefined, now) : null,
            publish ? listXhsPosts(ctx, e.id, now) : null,
            reply ? googlePostQueue(ctx, [e.id]) : [],
            answer ? waitingCustomers(ctx, e.id, today, undefined, now) : null,
            publish ? unsentCampaigns(ctx, e.id, now) : [],
            answer && can("reservations.manage") ? bookingsWhileClosed(ctx, e.id, today, undefined, now) : null,
            groups && can("quotes.view") ? acceptedNotBooked(ctx, e.id, now) : [],
          ]);
          const groupDays = (club?.items ?? []).filter((g) => g.state !== "annulee" && !g.over).map((g) => g.day);
          const shut = groupDays.length ? await closedAmong(ctx, e.id, today, groupDays) : null;
          const lost = groupDays.filter((d) => shut?.has(d));
          const gone = (club?.items ?? []).filter((g) => g.goneSince);
          return fromMarketingWaiting(
            {
              failed: failedByPage(failed, e.id),
              unsent,
              toApprove,
              broken: broken.length,
              stuckNews: news.filter(isStoppedGooglePost),
              newsToApprove: news
                .filter((p) => p.status === "brouillon")
                .map((p) => ({ id: p.id, late: p.scheduledFor < now })),
              waiting: wait && { ...wait, href: reservationNoticeHref(e.id, wait.firstDay ?? today) },
              whileClosed: closed && { ...closed, href: reservationNoticeHref(e.id, closed.firstDay ?? today) },
              toBook: {
                count: toBook.length,
                firstDay: toBook[0]?.eventDate ?? null,
                href: toBook[0] ? leadHref(e.id, toBook[0].id) : `/groupes?e=${e.id}`,
              },
              groupsClosed: { count: lost.length, firstDay: lost[0] ?? null, href: `/groupes?e=${e.id}` },
              groupsGone: {
                count: gone.length,
                firstDay: gone[0]?.day ?? null,
                href: gone.length === 1 ? `/groupes/${gone[0]!.id}` : `/groupes?e=${e.id}`,
              },
              groups: club?.stats.toValidate ?? 0,
              xhs: xhs?.waiting.filter((p) => p.status === "a_valider" && p.scheduledAt >= now).length ?? 0,
            },
            { id: e.id, name: where(e.name) },
          );
        }),
      );
}

/**
 * Marketing arrêté ou ouvert à tort (C08-255, C08-256) : réservable pendant les congés, places d'un groupe revendues,
 * automatismes en pause, annonces payées restaurant fermé, accès Meta qui se termine, publications Xiaohongshu oubliées.
 */
export function marketingArrete({ ctx, packs, now, today, ests, where, can, jobs, safe }: LectureAccueil): void {
  const publish = can("marketing.view") && can("marketing.manage"),
    reply = can("reviews.view") && can("reviews.manage"),
    book = can("reservations.view") && can("reservations.manage"),
    reopen = can("reservations.view") && can("reservations.settings"),
    relink = can("marketing.view") && can("connect.manage");
  if (!packs.includes("marketing") || !(publish || reply || book || reopen || relink)) return;
  for (const e of ests)
    jobs.push(
      safe("marketing", "arrete", async () => {
        // Page fermée ou coupée : aucun client ne réserve, il n'y a pas de jour à fermer.
        const online = book || reopen ? await getOnlineSettings(ctx, e.id) : null;
        const open = !!online?.enabled && !!online.token && (await isPublicBookingOpen(online.token));
        const [bookable, weekdays, shortfalls, paused, auto, xhs, ads, listing, meta, report] = await Promise.all([
          book && open ? closedElsewhere(ctx, e.id, today) : [],
          book && open ? closedWeekdaysBookable(ctx, e.id) : [],
          book && open ? groupShortfalls(ctx, e.id, today, undefined, now) : [],
          reply ? pausedAutomatics(ctx, e.id) : null,
          publish ? socialAutoStopped(ctx, e.id, now) : null,
          publish ? xhsWaiting(ctx, e.id, now) : null,
          publish ? adsWhileClosed(ctx, e.id, today, now) : null,
          publish && reply ? googleListingInfo(ctx.organizationId, e.id) : null,
          relink ? getMetaStatus(ctx, e.id, undefined, now) : null,
          publish ? monthlyReportSetting(ctx, e.id) : null,
        ]);
        const said = closedStatus(listing?.openStatus);
        // « Fermé temporairement » pendant les congés notés dans ALTAIR : c'est voulu.
        const wanted =
          said === "temporaire" && (await closedDays(ctx.organizationId, e.id, today, today, db)).length > 0;
        return fromMarketingStopped(
          {
            pageCut: reopen && !!online?.enabled && !!online.token && !open,
            bookable,
            weekdays,
            groupServices: shortfalls.filter((r) => r.people > 0),
            replies: paused?.replies ?? false,
            posts: paused?.posts ?? null,
            google: wanted ? null : said,
            ads,
            renewal: meta?.renewal ?? null,
            refused: meta?.refused ?? null,
            auto,
            reportLost: !!report?.by && !report.receives,
            xhs,
          },
          today,
          { id: e.id, name: where(e.name) },
        );
      }),
    );
}
