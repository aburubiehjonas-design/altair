/**
 * Marketing › Aujourd'hui (v0.634, audit Marketing lot 1, MKX-07) : l'écran d'accueil de l'application MARKETING.
 * Ce qui demande une personne maintenant (avis à relire, réponses publiées à corriger, publications à valider), la note
 * et les vues de la fiche Google, les prochaines publications et l'état des connexions. Lecture seule, un établissement.
 * Chaque chiffre vient d'une donnée lue (avis Google enregistrés, relevé Performance de Google) ; absent = null
 * (« Donnée manquante » à l'écran), jamais 0 inventé.
 */
import { googleNotes } from "@/lib/services/marketing/google-fiche";
import { adsOverview } from "@/lib/services/marketing/ads";
import { and, desc, eq, gt, gte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addDaysIso } from "@/lib/reputation/fiche";
import { leadHref } from "@/lib/commercial/rules";
import { acceptedNotBooked } from "@/lib/services/marketing/commercial";
import { getOnlineSettings, isPublicBookingOpen, openBookingToken } from "@/lib/services/reservations/online-booking";
import { pluriel } from "@/lib/format/pluriel";
import { reservationNoticeHref } from "@/lib/reservations/links";
import { waitingCustomers } from "@/lib/services/reservations/reservations-google";
import { explainReviewTrend } from "@/lib/reputation/trend";
import { bookingAttribution } from "@/lib/services/marketing/attribution";
import type { GoogleEstConfig } from "@/lib/services/marketing/google-connection";
import {
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
} from "@/lib/services/marketing/google-connection";
import { googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { brokenPublishedReplies } from "@/lib/services/marketing/avis-auto-anciens";
import { CLOSED_LABELS, closedStatus } from "@/lib/seo/opening-ld";
import { renewalText } from "@/lib/social/renouvellement";
import { parisDay } from "@/lib/social/rules";
import { accessState, publishReadiness } from "@/lib/services/marketing/google-posts-reglages";
import { googlePostQueue, isStoppedGooglePost, waitingGooglePosts } from "@/lib/services/marketing/google-posts";
import { needsPerson } from "@/lib/services/marketing/reputation-lecture";
import { listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { dateFr } from "@/lib/format/premier-du-mois";
import { closedDays, closingSoon } from "@/lib/services/marketing/post-facts";
import {
  bookingsWhileClosed,
  closedAmong,
  closedElsewhere,
  closedWeekdaysBookable,
} from "@/lib/services/reservations/reservations-fermetures";
import { groupShortfalls } from "@/lib/services/reservations/reservations-groupes";
import { replyHold } from "@/lib/services/marketing/avis-auto-actions";
import { adsRunning, pausedAutomatics, socialAutoStopped, xhsWaiting } from "@/lib/services/marketing/a-reprendre";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { monthlyReportSetting } from "@/lib/services/marketing/monthly-report";
import { unsentCampaigns } from "@/lib/services/marketing/newsletter-renvoi";
import { listPosts, pendingApprovalCount } from "@/lib/services/marketing/social";
import { LATE_APPROVAL_DAYS, failedPosts, failedPostsAlerts } from "@/lib/services/marketing/social-suivi";

const V = schema.reviews;

export interface TodayAlert {
  tone: "danger" | "warning";
  text: string;
  href: string;
  /** Dans l'appli MARKETING, quand `href` est une page gardée pour l'ordinateur et que le téléphone suffit. */
  appHref?: string;
}

/** Publications automatiques Google mises en pause par ALTAIR (tours 67 et 68). */
async function pausedAlerts(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<TodayAlert[]> {
  const { replies, posts } = await pausedAutomatics(ctx, establishmentId, dbx);
  const out: TodayAlert[] = [];
  // Connexion coupée : `googleAlerts` le dit déjà.
  const hold = await replyHold(ctx, dbx);
  if (hold?.kind === "arret")
    out.push({
      tone: "warning",
      text: "Arrêt d'urgence actif : ni réponse aux avis ni actualité ne part sur Google. L'assistance ALTAIR peut le lever.",
      href: "/reputation",
    });
  if (replies)
    out.push({
      tone: "warning",
      text: "Réponses automatiques aux avis en pause : à réactiver.",
      href: "/reputation/reponses",
    });
  if (posts)
    out.push({
      tone: "warning",
      text:
        posts === "arretees"
          ? "Actualités Google : plus rien ne se prépare. Réglages à enregistrer de nouveau."
          : "Actualités Google automatiques en pause : à réactiver.",
      href: "/reputation/actualites/reglages",
    });
  return out;
}

/** Publications automatiques Instagram et Facebook qui ne partent plus comme réglé (tour 102). */
async function socialAutoAlerts(
  ctx: AccessContext,
  establishmentId: string,
  now: Date,
  dbx: DB,
): Promise<TodayAlert[]> {
  const a = await socialAutoStopped(ctx, establishmentId, now, dbx);
  if (!a) return [];
  return [
    {
      tone: "warning",
      text: a.photos
        ? "Instagram / Facebook : aucune photo de ce restaurant, les publications automatiques ne se préparent plus."
        : "Instagram / Facebook : les publications automatiques ne partent plus seules. Réglages à enregistrer de nouveau.",
      href: a.href,
    },
  ];
}

/** Résumé du mois demandé un jour, puis la personne est partie : il s'arrêtait et seule sa page le disait (C04-364). */
async function reportAlerts(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<TodayAlert[]> {
  const report = await monthlyReportSetting(ctx, establishmentId, dbx);
  if (!report.by || report.receives) return [];
  return [
    {
      tone: "warning",
      text: `Résumé du mois par e-mail : ${report.byName ?? "la personne qui le recevait"} n'y a plus accès, personne ne le reçoit.`,
      href: `/marketing-aujourdhui/rapport?e=${establishmentId}`,
    },
  ];
}

/** Xiaohongshu : ce que la personne doit publier, valider ou confirmer elle-même (tours 69 et 71). */
async function xhsAlerts(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB): Promise<TodayAlert[]> {
  const { due, toApprove, held, toConfirm, noPhoto } = await xhsWaiting(ctx, establishmentId, now, dbx);
  const out: TodayAlert[] = [];
  if (due.length)
    out.push({
      tone: "warning",
      text:
        due.length === 1
          ? "Xiaohongshu : une publication attend d'être publiée, son heure est passée."
          : `Xiaohongshu : ${due.length} publications attendent d'être publiées, leur heure est passée.`,
      href: due.length === 1 ? `/xiaohongshu/publier/${due[0]!.id}` : "/xiaohongshu",
    });
  if (toApprove)
    out.push({
      tone: "warning",
      text: `Xiaohongshu : ${toApprove} publication${toApprove > 1 ? "s" : ""} à valider.`,
      href: "/xiaohongshu",
    });
  if (held)
    out.push({
      tone: "warning",
      text:
        held === 1
          ? "Xiaohongshu : une publication non validée, son heure est passée. À modifier ou annuler."
          : `Xiaohongshu : ${held} publications non validées, leur heure est passée. À modifier ou annuler.`,
      href: "/xiaohongshu",
    });
  if (toConfirm.length)
    out.push({
      tone: "warning",
      text:
        toConfirm.length === 1
          ? "Xiaohongshu : une publication programmée a dû paraître, à confirmer."
          : `Xiaohongshu : ${toConfirm.length} publications programmées ont dû paraître, à confirmer.`,
      href: toConfirm.length === 1 ? `/xiaohongshu/publier/${toConfirm[0]!.id}` : "/xiaohongshu",
    });
  if (noPhoto)
    out.push({
      tone: "warning",
      text: `Xiaohongshu : ${noPhoto === "aucune" ? "aucune photo de ce restaurant dans Mes photos, rien ne se prépare" : "toutes vos photos ont servi, plus rien ne se prépare"}. Ajoutez-en.`,
      href: `/instagram/photos?e=${establishmentId}`,
    });
  return out;
}

/**
 * Réservations et groupes que l'accueil du site signalait déjà et que l'appli MARKETING taisait (C04-347) : clients ou groupes
 * attendus un jour de congés, groupe accepté noté nulle part, page de réservation coupée ou ouverte un jour fermé d'habitude.
 */
async function bookingAlerts(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  now: Date,
  dbx: DB,
): Promise<TodayAlert[]> {
  const out: TodayAlert[] = [];
  const online = await getOnlineSettings(ctx, establishmentId, dbx);
  const open = online.enabled && !!online.token && (await isPublicBookingOpen(online.token, dbx));
  if (online.enabled && online.token && !open && hasPermission(ctx, "reservations.settings"))
    out.push({
      tone: "danger",
      text: "Page de réservation coupée : vos clients ne peuvent plus réserver en ligne.",
      href: `/reservations-google?e=${establishmentId}`,
    });
  if (!hasPermission(ctx, "reservations.manage")) return out;
  const { count, firstDay } = await bookingsWhileClosed(ctx, establishmentId, today, dbx, now);
  if (firstDay)
    out.push({
      tone: "danger",
      text: `${pluriel(count, "réservation")} un jour de fermeture, ${count > 1 ? "la première " : ""}le ${frDay(firstDay)} : ${count > 1 ? "prévenez ces clients" : "prévenez le client"}.`,
      href: reservationNoticeHref(establishmentId, firstDay),
    });
  const groupDays = (await listGroupBookings(ctx, establishmentId, today, dbx, now)).items
    .flatMap((i) => (i.state === "annulee" || i.over ? [] : [i.day]))
    .sort();
  const shut = await closedAmong(ctx, establishmentId, today, groupDays, dbx);
  const lost = groupDays.filter((d) => shut.has(d));
  if (lost.length)
    out.push({
      tone: "danger",
      text: `${pluriel(lost.length, "groupe")} du Club un jour de fermeture, ${lost.length > 1 ? "le premier " : ""}le ${frDay(lost[0]!)} : prévenez le Club.`,
      href: `/groupes?e=${establishmentId}`,
    });
  const toBook = hasPermission(ctx, "quotes.view") ? await acceptedNotBooked(ctx, establishmentId, now, dbx) : [];
  if (toBook.length)
    out.push({
      tone: "warning",
      text: `${pluriel(toBook.length, "groupe accepté", "groupes acceptés")} à noter dans les réservations, ${toBook.length > 1 ? "le premier " : ""}le ${frDay(toBook[0]!.eventDate)}.`,
      href: leadHref(establishmentId, toBook[0]!.id),
    });
  const weekdays = open ? await closedWeekdaysBookable(ctx, establishmentId, dbx) : [];
  if (weekdays.length)
    out.push({
      tone: "warning",
      text: `Fermé chaque ${enListe(weekdays.map((d) => WEEKDAYS[d - 1]!))}, mais encore réservable en ligne.`,
      href: `/reservations-google?e=${establishmentId}`,
    });
  return out;
}

const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const enListe = (list: string[]) => new Intl.ListFormat("fr", { type: "conjunction" }).format(list);
const DAY_MONTH = dateFr({ timeZone: "UTC", day: "numeric", month: "long" });
const frDay = (iso: string) => DAY_MONTH.format(new Date(`${iso}T12:00:00Z`));

async function reviewPart(ctx: AccessContext, establishmentId: string, today: string, now: Date, dbx: DB) {
  const scope = and(
    eq(V.organizationId, ctx.organizationId),
    eq(V.establishmentId, establishmentId),
    eq(V.source, "google"),
  );

  const [all] = await dbx
    .select({ n: sql<number>`count(*)::int` })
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
  // Même condition pour le nombre, la liste et la page Avis (« À relire ») : ils ne peuvent pas se contredire.
  const toRead = and(scope, needsPerson(today, now));
  const [toReviewCount] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .where(toRead);
  const toReview = await dbx
    .select({ id: V.id, rating: V.rating, author: V.author, text: V.text, reviewedOn: V.reviewedOn })
    .from(V)
    .where(toRead)
    .orderBy(V.rating, desc(V.reviewedOn))
    .limit(3);
  const broken = await brokenPublishedReplies(ctx, establishmentId, dbx);
  // Avis par mois sur 6 mois (MKX-16) : le dernier relevé de Google dit si la lecture est complète.
  const months = await dbx
    .select({ month: sql<string>`to_char(${V.reviewedOn}, 'YYYY-MM')`, n: sql<number>`count(*)::int` })
    .from(V)
    .where(and(scope, gte(V.reviewedOn, `${addDaysIso(today, -200).slice(0, 7)}-01`)))
    .groupBy(sql`1`);
  return { all, last90, week, toReviewCount, toReview, broken, months };
}

/** Trois publications au plus pour l'écran d'accueil (retards récents, puis prochaines) et ce qui reste, dit à l'écran (C12-302). */
async function nextPosts(ctx: AccessContext, establishmentId: string, today: string, now: Date, dbx: DB) {
  const listed = (
    await listPosts(ctx, [establishmentId], addDaysIso(today, -LATE_APPROVAL_DAYS), addDaysIso(today, 13), dbx)
  )
    // Heure passée comprise : à valider (comptée dans le titre) ou en attente d'un nouvel essai (tour 88).
    .filter((p) => p.status === "a_valider" || p.status === "planifie");
  // Les retards les plus récents d'abord, sans prendre toutes les places : les prochaines publications restent visibles (C04-189).
  const next = listed.filter((p) => p.scheduledAt.getTime() >= now.getTime());
  const late = listed.filter((p) => p.scheduledAt.getTime() < now.getTime());
  const shown = [...late.slice(-Math.max(1, 3 - next.length)), ...next].slice(0, 3);
  const rest = listed.filter((p) => !shown.includes(p));
  // Le lien ouvre la semaine de la première à venir (les retards y sont toujours) : la page du réseau s'ouvre sinon sur la semaine en cours, où elle peut manquer.
  const moreOn = [...new Set(rest.flatMap((p) => p.networks))].toSorted().map((network) => ({
    network,
    day: parisDay(rest.find((p) => p.networks.includes(network) && p.scheduledAt >= now)?.scheduledAt ?? now),
  }));
  return { shown, more: rest.length, moreOn };
}

async function nextGroups(ctx: AccessContext, establishmentId: string, today: string, dbx: DB, now: Date) {
  const g = await listGroupBookings(ctx, establishmentId, today, dbx, now);
  return {
    toValidate: g.stats.toValidate,
    gone: g.items.filter((i) => i.goneSince).map((i) => i.id),
    next: g.items
      .filter((i) => i.state !== "annulee" && !i.over)
      .slice(0, 3)
      .map((i) => ({
        id: i.id,
        day: i.day,
        time: i.time,
        name: i.groupName || i.agency,
        pax: i.pax + i.childPax,
        toValidate: i.toValidate,
      })),
  };
}

/** Relier un compte demande un droit à part : sans lui, l'alerte dit à qui s'adresser (tour 70). */
const toConnect = (ctx: AccessContext, tone: TodayAlert["tone"], text: string, fix = ""): TodayAlert => ({
  tone,
  text: `${text}${hasPermission(ctx, "connect.manage") ? fix : " Prévenez la direction."}`,
  href: "/administration/connexions",
});

/** Clients qui attendent une réponse, groupes à valider, places et jours encore ouverts en ligne. `toValidate` : null sans le droit Réservations. */
async function reservationAlerts(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  toValidate: number | null,
  gone: readonly string[],
  now: Date,
  dbx: DB,
): Promise<TodayAlert[]> {
  const alerts: TodayAlert[] = [];
  const waiting = await waitingCustomers(ctx, establishmentId, today, dbx, now);
  if (waiting.firstDay)
    alerts.push({
      tone: waiting.firstDay === today ? "danger" : "warning",
      text: `${pluriel(waiting.bookings, "réservation")} à confirmer${waiting.firstDay === today ? " dès aujourd'hui" : ""} : ${waiting.bookings > 1 ? "les clients attendent" : "le client attend"} votre réponse.`,
      href: reservationNoticeHref(establishmentId, waiting.firstDay),
    });
  if (waiting.requests.length)
    alerts.push({
      tone: "warning",
      text: `${pluriel(waiting.requests.length, "demande")} de groupe à rappeler.`,
      href:
        waiting.requests.length === 1
          ? leadHref(establishmentId, waiting.requests[0]!.id)
          : `/groupes?e=${establishmentId}`,
    });
  if (toValidate)
    alerts.push({
      tone: "warning",
      text: `${toValidate} groupe${toValidate > 1 ? "s" : ""} à valider sous 48 h.`,
      href: `/groupes?e=${establishmentId}`,
    });
  // Groupe retiré du site du Club sans annulation : peut-être plus personne ce jour-là (C04-381).
  if (gone.length)
    alerts.push({
      tone: "warning",
      text: `${pluriel(gone.length, "groupe")} à venir ${gone.length > 1 ? "ne sont" : "n'est"} plus sur le site du Club : vérifiez avec lui.`,
      href: gone.length === 1 ? `/groupes/${gone[0]}` : `/groupes?e=${establishmentId}`,
    });
  // Page fermée ou coupée : plus rien n'est réservable, le dire contredirait l'alerte « Page de réservation coupée » (C04-352).
  const open = toValidate !== null && !!(await openBookingToken(ctx.organizationId, establishmentId, dbx));
  // Places encore proposées en ligne alors qu'un groupe les occupe (C04-290) : dit ici, la page Réservations les ajuste.
  const taken = open ? (await groupShortfalls(ctx, establishmentId, today, dbx, now)).filter((r) => r.people > 0) : [];
  if (taken.length)
    alerts.push({
      tone: "warning",
      text: `Des places retenues par un groupe sont encore proposées en ligne (${pluriel(taken.length, "service")}).`,
      href: `/reservations-google?e=${establishmentId}`,
    });
  // Congés notés dans HACCP ou jour fermé sur Google, mais page de réservation ouverte (C04-291).
  const shut = open ? (await closedElsewhere(ctx, establishmentId, today, dbx))[0] : null;
  if (shut)
    alerts.push({
      tone: "warning",
      text: `Restaurant fermé ${shut.from === shut.to ? `le ${frDay(shut.from)}` : `du ${frDay(shut.from)} au ${frDay(shut.to)}`}, mais encore réservable en ligne.`,
      href: `/reservations-google?e=${establishmentId}`,
    });
  return alerts;
}

/** Connexion Google coupée ou absente, fiche plus lue, fiche affichée fermée. */
async function googleAlerts(
  ctx: AccessContext,
  establishmentId: string,
  {
    oc,
    ec,
    googleOk,
    openStatus,
  }: {
    oc: Awaited<ReturnType<typeof orgConnection>>;
    ec: Awaited<ReturnType<typeof establishmentConnection>>;
    googleOk: boolean;
    openStatus: Parameters<typeof closedStatus>[0];
  },
  now: Date,
  dbx: DB,
): Promise<TodayAlert[]> {
  const alerts: TodayAlert[] = [];
  // Accès coupé par Google (ou retiré) : une panne à réparer, pas une fiche jamais reliée.
  if (!googleOk && oc?.status === "error" && locationOf(ec))
    alerts.push(
      toConnect(
        ctx,
        "danger",
        "Google : connexion coupée, avis et vues ne se mettent plus à jour.",
        " Reliez à nouveau le compte.",
      ),
    );
  else if (!googleOk)
    alerts.push(toConnect(ctx, "warning", "Fiche Google non reliée : avis et vues ne se mettent pas à jour."));
  // Compte relié, mais cette fiche n'est plus lue (droits retirés, échec depuis un jour) : même règle que la page Avis (tour 69).
  else if ((await googleReadingProblems(ctx, [establishmentId], now, dbx)).length)
    alerts.push(
      toConnect(ctx, "danger", "Google : cette fiche n'est plus lue, avis et vues ne se mettent plus à jour."),
    );
  // Fiche fermée sur Google, parfois sans que le restaurant l'ait demandé : les clients ne viennent plus (tour 81).
  const closed = closedStatus(openStatus);
  // « Fermé temporairement » pendant les congés notés dans ALTAIR : c'est voulu, l'accueil n'en dit rien non plus (C04-353).
  const today = parisDay(now);
  const wanted =
    closed === "temporaire" &&
    (await closedDays(ctx.organizationId, establishmentId, today, today, dbx)).includes(today);
  if (closed && !wanted)
    alerts.push({
      tone: closed === "definitif" ? "danger" : "warning",
      text: `Google affiche « ${CLOSED_LABELS[closed]} » : si ce n'est pas voulu, rouvrez la fiche ici sur ordinateur, ou dans Google Maps au téléphone.`,
      href: "/referencement",
    });
  return alerts;
}

/** Instagram et Facebook : connexion en erreur, absente, incomplète ou bientôt expirée. */
function metaAlerts(ctx: AccessContext, meta: Awaited<ReturnType<typeof getMetaStatus>>): TodayAlert[] {
  const alerts: TodayAlert[] = [];
  if (meta.state === "error")
    alerts.push(toConnect(ctx, "danger", "Instagram / Facebook : connexion en erreur, rien ne se publie."));
  else if (meta.state !== "connected") alerts.push(toConnect(ctx, "warning", "Instagram / Facebook non reliés."));
  // Relié avec une case décochée : tout semble en ordre, mais les publications échouent (tour 75).
  else if (meta.refused)
    alerts.push(
      toConnect(
        ctx,
        "warning",
        `Facebook n'a pas autorisé ALTAIR à\u00a0: ${meta.refused}.`,
        " Reliez de nouveau la page.",
      ),
    );

  // Accès de 90 jours bientôt fini : Instagram peut s'arrêter sans aucune erreur (tour 83).
  if (meta.renewal)
    alerts.push(
      toConnect(
        ctx,
        meta.renewal.expired ? "danger" : "warning",
        `${renewalText(meta.renewal)}.`,
        " Reliez de nouveau la page.",
      ),
    );

  return alerts;
}

/** Délai pour valider : l'heure prévue, ou un jour de plus pour celles retenues à leur heure (`late` sur `total`). */
const newsDeadline = (late: number, total: number) =>
  !late
    ? " avant l'heure prévue"
    : late === total
      ? " sous 24 h : l'heure prévue est passée"
      : `, dont ${late} sous 24 h : l'heure prévue est passée`;

/** Actualités Google à valider, arrêtées ou à corriger. */
async function newsAlerts(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB): Promise<TodayAlert[]> {
  const alerts: TodayAlert[] = [];
  // Actualités Google arrêtées (tour 24) : elles expirent si personne ne les relance ou ne les corrige à temps. Un nouvel
  // essai déjà prévu n'est pas annoncé.
  const news = await googlePostQueue(ctx, [establishmentId], dbx);
  // Actualité à valider : elle expire à son heure si personne ne la valide, et rien ne le rappelait ici (C04-261).
  const newsToApprove = hasPermission(ctx, "reviews.manage") ? news.filter((p) => p.status === "brouillon") : [];
  // Retenue à son heure : « avant l'heure prévue » était déjà impossible, il reste un jour pour la relire (C04-377).
  const held = newsToApprove.filter((p) => p.scheduledFor < now).length;
  if (newsToApprove.length)
    alerts.push({
      tone: "warning",
      text: `${pluriel(newsToApprove.length, "actualité")} Google à valider${newsDeadline(held, newsToApprove.length)}.`,
      href:
        newsToApprove.length === 1
          ? `/reputation/actualites/${newsToApprove[0]!.id}`
          : `/reputation/actualites?e=${establishmentId}`,
    });
  const stuckPosts = news.filter(isStoppedGooglePost);
  if (stuckPosts.length)
    alerts.push({
      tone: "danger",
      text: `${stuckPosts.length} actualité${stuckPosts.length > 1 ? "s" : ""} Google non partie${stuckPosts.length > 1 ? "s" : ""} : corriger ou relancer.`,
      href:
        stuckPosts.length === 1
          ? `/reputation/actualites/${stuckPosts[0]!.id}`
          : `/reputation/actualites?e=${establishmentId}#en-echec`,
    });
  // Heure passée et toujours pas partie : elle expire un jour après, il reste ce temps pour lever ce qui la retient.
  const waiting = await waitingGooglePosts(ctx, establishmentId, now, dbx);
  const ready = waiting.length ? publishReadiness(await accessState(ctx.organizationId, establishmentId, dbx)) : null;
  if (ready && !ready.ready && ready.code !== "demo")
    alerts.push({
      tone: "danger",
      text: `${pluriel(waiting.length, "actualité")} Google en attente d'envoi, abandonnée${waiting.length > 1 ? "s" : ""} 24 h après l'heure prévue. ${ready.text}`,
      href:
        waiting.length === 1
          ? `/reputation/actualites/${waiting[0]!.id}`
          : `/reputation/actualites?e=${establishmentId}#en-attente`,
    });

  return alerts;
}

async function adsAlerts(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  now: Date,
  dbx: DB,
): Promise<TodayAlert[]> {
  const alerts: TodayAlert[] = [];
  // Publicité en lecture (v0.639) : budget prévu dépassé ou presque, accès Meta en erreur ou bientôt expiré.
  const ads = (await adsOverview(ctx, establishmentId, today, dbx, now)).meta;
  if (ads?.level === "depasse")
    alerts.push({
      tone: "danger",
      text: ads.reached ? "Publicité Meta : budget du mois atteint." : "Publicité Meta : budget du mois dépassé.",
      href: `/marketing-aujourdhui/publicite?e=${establishmentId}`,
    });
  else if (ads?.level === "attention")
    alerts.push({
      tone: "warning",
      text: "Publicité Meta : au moins 80 % du budget du mois dépensés.",
      href: `/marketing-aujourdhui/publicite?e=${establishmentId}`,
    });
  // Des annonces payées pendant des congés (C04-295) : dépense lue hier ou aujourd'hui, fermeture d'au moins trois jours.
  const running = !!ads && adsRunning(ads.days, today);
  const away = running ? await closingSoon(ctx.organizationId, establishmentId, today, dbx) : null;
  if (away)
    alerts.push({
      tone: "warning",
      text: `Publicité Meta : des annonces tournent alors que le restaurant ${away.now ? `est fermé jusqu'au ${frDay(away.to)}` : `ferme du ${frDay(away.from)} au ${frDay(away.to)}`}. Mettez-les en pause dans Meta si vous ne voulez pas payer ces jours-là.`,
      href: `/marketing-aujourdhui/publicite?e=${establishmentId}`,
    });
  if (ads?.state === "choisir")
    alerts.push({
      tone: "warning",
      text: "Publicité Meta : compte publicitaire à choisir. En attendant, aucune dépense n'est lue.",
      href: `/marketing-aujourdhui/publicite?e=${establishmentId}`,
    });
  if (ads && (ads.state === "erreur" || ads.tokenSoon))
    alerts.push({
      tone: "warning",
      text:
        ads.state === "erreur"
          ? "Publicité Meta : lecture en erreur."
          : "Publicité Meta : accès à renouveler cette semaine.",
      href: `/marketing-aujourdhui/publicite?e=${establishmentId}`,
    });

  return alerts;
}

/** Tout ce qui demande un geste aujourd'hui, chaque partie selon les droits de la personne. */
async function todayAlerts(
  ctx: AccessContext,
  establishmentId: string,
  {
    today,
    now,
    rv,
    groups,
    meta,
    google,
  }: {
    today: string;
    now: Date;
    rv: Awaited<ReturnType<typeof reviewPart>> | null;
    groups: Awaited<ReturnType<typeof nextGroups>> | null;
    meta: Awaited<ReturnType<typeof getMetaStatus>> | null;
    google: {
      oc: Awaited<ReturnType<typeof orgConnection>>;
      ec: Awaited<ReturnType<typeof establishmentConnection>>;
      googleOk: boolean;
      insights: GoogleEstConfig["insights"] | null;
    };
  },
  dbx: DB,
) {
  const reviewsOk = hasPermission(ctx, "reviews.view");
  const social = hasPermission(ctx, "marketing.view");
  const alerts: TodayAlert[] = [];
  alerts.push(
    ...(await reservationAlerts(ctx, establishmentId, today, groups?.toValidate ?? null, groups?.gone ?? [], now, dbx)),
  );
  if (hasPermission(ctx, "reservations.view"))
    alerts.push(...(await bookingAlerts(ctx, establishmentId, today, now, dbx)));
  // Avis et vues de la fiche : seulement pour qui a accès aux avis (tour 70).
  if (reviewsOk)
    alerts.push(
      ...(await googleAlerts(
        ctx,
        establishmentId,
        { oc: google.oc, ec: google.ec, googleOk: google.googleOk, openStatus: google.insights?.info?.openStatus },
        now,
        dbx,
      )),
    );
  if (rv?.broken.length)
    alerts.push({
      tone: "danger",
      text: `${rv.broken.length} réponse${rv.broken.length > 1 ? "s" : ""} publiée${rv.broken.length > 1 ? "s" : ""} avec « @[Prénom] » à corriger.`,
      href: "/reputation/reponses",
      // L'avis se corrige au téléphone : le premier dont la correction n'est pas déjà en route.
      appHref: `/reputation/${(rv.broken.find((b) => !b.pending) ?? rv.broken[0]!).reviewId}`,
    });
  if (reviewsOk) alerts.push(...(await pausedAlerts(ctx, establishmentId, dbx)));
  if (meta) alerts.push(...metaAlerts(ctx, meta));

  if (social) alerts.push(...failedPostsAlerts(await failedPosts(ctx, establishmentId, now, dbx), establishmentId));
  if (social && hasPermission(ctx, "marketing.manage"))
    alerts.push(
      ...(await unsentCampaigns(ctx, establishmentId, now, dbx)).map((c) => ({
        tone: "danger" as const,
        text: `Newsletter « ${c.title} » : ${pluriel(c.unsent, "e-mail non parti", "e-mails non partis")}, ${c.blocked ? "boîte Gmail à relier" : "à renvoyer"}.`,
        href: `/marketing/${c.id}`,
      })),
    );
  if (hasPermission(ctx, "marketing.manage"))
    alerts.push(
      ...(await socialAutoAlerts(ctx, establishmentId, now, dbx)),
      ...(await xhsAlerts(ctx, establishmentId, now, dbx)),
      ...(await reportAlerts(ctx, establishmentId, dbx)),
    );

  if (reviewsOk) alerts.push(...(await newsAlerts(ctx, establishmentId, now, dbx)));
  if (social) alerts.push(...(await adsAlerts(ctx, establishmentId, today, now, dbx)));
  return alerts;
}

/** Chiffres des avis affichés en haut de la page. */
function reviewFigures(
  rv: Awaited<ReturnType<typeof reviewPart>> | null,
  googleOk: boolean,
  note: Awaited<ReturnType<typeof googleNotes>>[number] | undefined,
) {
  return {
    /** Note de la fiche Google, pas la moyenne des seuls avis déjà lus (C21-290). */
    rating: note ? { average: note.average, count: note.total, read: note.read } : null,
    rating90: rv?.last90?.n ? { average: rv.last90.avg, count: rv.last90.n } : null,
    // Sans fiche Google lue, « 0 avis » serait inventé (C12-301).
    newThisWeek: rv && (googleOk || rv.week?.n) ? (rv.week?.n ?? 0) : null,
    toReviewCount: rv ? (rv.toReviewCount?.n ?? 0) : 0,
    toReview: rv?.toReview ?? [],
    broken: rv?.broken.length ?? 0,
  };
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
  const rv = reviewsOk ? await reviewPart(ctx, est.id, today, now, dbx) : null;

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

  const posts = social ? await nextPosts(ctx, est.id, today, now, dbx) : { shown: [], more: 0, moreOn: [] };
  const toApprove = social ? await pendingApprovalCount(ctx, [est.id], dbx, now) : 0;
  const meta = social ? await getMetaStatus(ctx, est.id, dbx, now) : null;

  // D'où viennent les réservations (v0.636, estimation) : 30 derniers jours, droit Réservations.
  const bookings = await bookingAttribution(ctx, est.id, addDaysIso(today, -29), addDaysIso(today, 1), dbx);

  // Groupes du Club (v0.684.0, Jonas 20/12 : « besoin du module Groupe dans marketing ») : à valider sous 48 h et les
  // trois prochains, droit Réservations.
  const groups = hasPermission(ctx, "reservations.view") ? await nextGroups(ctx, est.id, today, dbx, now) : null;

  const alerts = await todayAlerts(
    ctx,
    est.id,
    { today, now, rv, groups, meta, google: { oc, ec, googleOk, insights } },
    dbx,
  );

  return {
    establishment: { id: est.id, name: est.name },
    reviews: reviewsOk,
    ...reviewFigures(rv, googleOk, reviewsOk ? (await googleNotes(ctx, [est.id], dbx))[0] : undefined),
    trend,
    bookings,
    views,
    viewsTrend: views !== null && viewsPrev ? Math.round(((views - viewsPrev) / viewsPrev) * 100) : null,
    morePosts: posts.more,
    morePostsOn: posts.moreOn,
    posts: posts.shown.map((p) => ({
      id: p.id,
      day: p.day,
      time: p.time,
      status: p.status,
      waiting: p.status === "planifie" && p.scheduledAt.getTime() < now.getTime(),
      networks: p.networks,
      caption: p.caption,
      // Retenue avant son envoi : la raison d'abord (C04-374).
      toCheck: (p.status === "a_valider" ? p.lastError : null) ?? p.warnings[0] ?? null,
    })),
    toApprove,
    social,
    groups,
    // Les pannes (rouge) avant le reste : après plusieurs rappels, elles se lisaient en dernier. L'ordre ne change pas sinon.
    alerts: alerts.toSorted((a, b) => Number(b.tone === "danger") - Number(a.tone === "danger")),
  };
}
