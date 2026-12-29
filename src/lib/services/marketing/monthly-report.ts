/**
 * Rapport marketing du mois (v0.635, audit Marketing lot 2, MKX-14) : avis, fiche Google, Instagram / Facebook et clients
 * d'un établissement sur un mois, à l'écran (Marketing › Aujourd'hui › Rapport du mois) et, si une personne le demande,
 * par e-mail le 1er du mois à partir de 8 h (Paris) pour le mois écoulé.
 * Droits : lecture `marketing.view` ou `reviews.view` (chaque partie selon son droit) ; activer l'envoi : `marketing.manage`.
 * L'e-mail part seulement à la personne qui l'a demandé, avec ses droits relus au moment de l'envoi, un mois une seule fois.
 * Organisation de démonstration : jamais d'envoi. Chaque changement et chaque envoi sont audités.
 */
import { chacun } from "@/lib/ops/chacun";
import { DomainError } from "@/lib/errors";
import { parisTime } from "@/lib/social/rules";
import { todayParis } from "@/lib/web/scope";
import { and, eq, gte, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { insightsEnd } from "@/lib/google/insights";
import { addDaysIso } from "@/lib/reputation/fiche";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { textForMember } from "@/lib/services/core/company-mail";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import {
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { readingComplete } from "@/lib/reputation/trend";
import { themeStats } from "@/lib/reputation/rules";
import { clientDici } from "@/lib/services/reservations/customers-commun";
import { STAMP_LABEL } from "@/lib/services/reservations/visits";
import { seriousTopics } from "@/lib/reputation/avis-grave";
import { expectedGroups } from "@/lib/services/reservations/reservations-groupes";
import { bookingAttribution } from "@/lib/services/marketing/attribution";
import {
  MONTH_RE,
  monthBounds,
  previousMonth,
  reportMailText,
  type MonthlyReport,
} from "@/lib/marketing/monthly-report";

export class MonthlyReportError extends DomainError {}

const V = schema.reviews,
  SP = schema.socialPosts,
  GP = schema.googlePosts,
  XP = schema.xiaohongshuPosts,
  C = schema.customers,
  L = schema.leads,
  RS = schema.reputationSettings;

/** Ce que chaque partie du rapport lit : le restaurant, le mois et ce que Google a déjà donné. */
type Lecture = {
  ctx: AccessContext;
  est: Awaited<ReturnType<typeof requireEstablishment>>;
  from: string;
  to: string;
  prev: { from: string; to: string };
  dbx: DB;
  googleOk: boolean;
  cfg: GoogleEstConfig;
  /** Moment enregistré qui tombe dans le mois, à l'heure de Paris. */
  publishedIn: (at: AnyPgColumn) => SQL;
};

/** Avis du mois, thèmes et sujets sensibles. */
async function avisDuMois({
  ctx,
  est,
  from,
  to,
  prev,
  dbx,
  googleOk,
  cfg,
}: Lecture): Promise<MonthlyReport["reviews"]> {
  if (!hasPermission(ctx, "reviews.view")) return null;
  const scope = and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id));
  const [m] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      avg: sql<string | null>`round(avg(${V.rating})::numeric, 1)::text`,
      replied: sql<number>`count(*) FILTER (WHERE ${V.replyText} IS NOT NULL)::int`,
      low: sql<number>`count(*) FILTER (WHERE ${V.rating} <= 2)::int`,
    })
    .from(V)
    .where(and(scope, gte(V.reviewedOn, from), lt(V.reviewedOn, to)));
  const [p] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .where(and(scope, gte(V.reviewedOn, prev.from), lt(V.reviewedOn, prev.to)));
  const [g] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .where(and(scope, eq(V.source, "google"), isNotNull(V.externalId)));
  // Thèmes et sujets sensibles du mois (v0.698) : repérés par mots-clés dans le texte, indicatifs.
  const texts = await dbx
    .select({ rating: V.rating, text: V.text })
    .from(V)
    .where(and(scope, gte(V.reviewedOn, from), lt(V.reviewedOn, to), isNotNull(V.text)));
  const ts = themeStats(texts);
  return {
    themes: [...ts.themes]
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((t) => ({ label: t.label, positive: t.positive, negative: t.negative })),
    sensitive: texts.filter((x) => seriousTopics(x.rating, x.text).length > 0).length,
    count: m?.n ?? 0,
    previous: p?.n ?? 0,
    average: m?.avg ?? null,
    replied: m?.replied ?? 0,
    low: m?.low ?? 0,
    complete: googleOk
      ? readingComplete({
          googleTotal: typeof cfg.rating?.total === "number" ? cfg.rating.total : null,
          inAltair: g?.n ?? 0,
          backfillDone: cfg.backfillDone === true,
        })
      : null,
  };
}

/** Actualités parues sur la fiche : le rapport du mois n'en disait rien (C04-257). */
async function actualitesGoogle({ ctx, est, dbx, publishedIn }: Lecture): Promise<number | null> {
  if (!hasPermission(ctx, "reviews.view")) return null;
  const [g] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(GP)
    .where(
      and(
        eq(GP.organizationId, ctx.organizationId),
        eq(GP.establishmentId, est.id),
        inArray(GP.status, ["publie", "retire"]),
        publishedIn(GP.publishedAt),
      ),
    );
  return g?.n ?? 0;
}

/** Campagnes envoyées et désinscriptions. */
async function lettresDuMois({ ctx, est, dbx, publishedIn }: Lecture): Promise<MonthlyReport["newsletter"]> {
  if (!hasPermission(ctx, "marketing.view")) return null;
  const MC = schema.marketingCampaigns,
    CR = schema.campaignRecipients;
  const sent = and(
    eq(MC.organizationId, ctx.organizationId),
    eq(MC.establishmentId, est.id),
    eq(MC.status, "envoyee"),
    publishedIn(MC.sentAt),
  );
  const [c] = await dbx
    .select({ n: sql<number>`count(*)::int`, to: sql<number>`coalesce(sum(${MC.recipientsCount}), 0)::int` })
    .from(MC)
    .where(sent);
  const [u] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(CR)
    .innerJoin(MC, eq(MC.id, CR.campaignId))
    .where(and(sent, isNotNull(CR.unsubscribedAt)));
  return { campaigns: c?.n ?? 0, recipients: c?.to ?? 0, unsubscribed: u?.n ?? 0 };
}

/** Publications des réseaux sociaux. */
async function reseauxDuMois({ ctx, est, from, to, dbx, publishedIn }: Lecture): Promise<MonthlyReport["social"]> {
  if (!hasPermission(ctx, "marketing.view")) return null;
  const inMonth = sql`(coalesce(${SP.publishedAt}, ${SP.scheduledAt}) AT TIME ZONE 'Europe/Paris')::date`;
  const [s] = await dbx
    .select({
      published: sql<number>`count(*) FILTER (WHERE ${SP.status} IN ('publie', 'partiel'))::int`,
      partial: sql<number>`count(*) FILTER (WHERE ${SP.status} = 'partiel')::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${SP.status} = 'echec')::int`,
    })
    .from(SP)
    .where(
      and(
        eq(SP.organizationId, ctx.organizationId),
        eq(SP.establishmentId, est.id),
        sql`${inMonth} >= ${from}::date AND ${inMonth} < ${to}::date`,
      ),
    );
  const [x] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(XP)
    .where(
      and(
        eq(XP.organizationId, ctx.organizationId),
        eq(XP.establishmentId, est.id),
        eq(XP.status, "publiee"),
        publishedIn(XP.publishedAt),
      ),
    );
  return {
    published: s?.published ?? 0,
    failed: s?.failed ?? 0,
    partial: s?.partial ?? 0,
    xiaohongshu: x?.n ?? 0,
  };
}

/** Clients ajoutés au fichier. */
async function clientsDuMois({ ctx, from, to, dbx }: Lecture): Promise<MonthlyReport["customers"]> {
  if (!hasPermission(ctx, "customers.view")) return null;
  const day = sql`(${C.createdAt} AT TIME ZONE 'Europe/Paris')::date`;
  const [c] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      mail: sql<number>`count(*) FILTER (WHERE ${C.consentEmail} AND ${C.email} IS NOT NULL)::int`,
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        isNull(C.anonymizedAt),
        // Accès limité à un restaurant : ses clients seulement, comme dans sa liste (C04-344).
        clientDici(ctx),
        sql`${day} >= ${from}::date AND ${day} < ${to}::date`,
      ),
    );
  const [e] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  return {
    created: c?.n ?? 0,
    emailConsent: c?.mail ?? 0,
    restaurants: ctx.establishmentIds?.length ?? e?.n ?? 1,
  };
}

/** Carte de fidélité : cartes, tampons et récompenses. */
async function fideliteDuMois({ ctx, est, dbx, publishedIn }: Lecture): Promise<MonthlyReport["loyalty"]> {
  if (!hasPermission(ctx, "customers.view")) return null;
  const LE = schema.loyaltyEvents,
    LC = schema.loyaltyCards;
  const [e] = await dbx
    .select({
      stamps: sql<number>`count(*) FILTER (WHERE ${LE.kind} = 'ajustement' AND ${LE.label} = ${STAMP_LABEL})::int`,
      rewards: sql<number>`count(*) FILTER (WHERE ${LE.kind} = 'recompense')::int`,
    })
    .from(LE)
    .where(and(eq(LE.organizationId, ctx.organizationId), eq(LE.establishmentId, est.id), publishedIn(LE.createdAt)));
  const cards = await dbx.$count(
    LC,
    and(eq(LC.organizationId, ctx.organizationId), eq(LC.establishmentId, est.id), publishedIn(LC.createdAt)),
  );
  return { cards, stamps: e?.stamps ?? 0, rewards: e?.rewards ?? 0 };
}

/** Publicité Meta : dépense par monnaie. */
async function publiciteDuMois({ ctx, est, from, to, dbx }: Lecture): Promise<MonthlyReport["ads"]> {
  if (!hasPermission(ctx, "marketing.view")) return null;
  const AD = schema.adSpendDays;
  const rows = await dbx
    .select({
      currency: AD.currency,
      amount: sql<string>`sum(${AD.spend})::text`,
      clicks: sql<number>`sum(${AD.clicks})::int`,
    })
    .from(AD)
    .where(
      and(
        eq(AD.organizationId, ctx.organizationId),
        eq(AD.establishmentId, est.id),
        eq(AD.platform, "meta"),
        gte(AD.day, from),
        lt(AD.day, to),
      ),
    )
    .groupBy(AD.currency)
    .orderBy(AD.currency);
  if (rows.length)
    return {
      spend: rows.map(({ amount, currency }) => ({ amount, currency })),
      clicks: rows.reduce((n, x) => n + x.clicks, 0),
    };
  return null;
}

/** Groupes attendus et demandes de devis. */
async function groupesDuMois({ ctx, est, from, to, dbx, publishedIn }: Lecture): Promise<MonthlyReport["groups"]> {
  if (!hasPermission(ctx, "reservations.view")) return null;
  const club = await expectedGroups(ctx, [est.id], from, addDaysIso(to, -1), dbx);
  let requests: { received: number; accepted: number } | null = null;
  if (hasPermission(ctx, "quotes.view")) {
    const [q] = await dbx
      .select({
        received: sql<number>`count(*)::int`,
        accepted: sql<number>`count(*) FILTER (WHERE ${L.stage} = 'gagne')::int`,
      })
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), eq(L.establishmentId, est.id), publishedIn(L.createdAt)));
    requests = q ?? null;
  }
  return { club: club.length, people: club.reduce((n, g) => n + g.people, 0), requests };
}

/** Chiffres de la fiche Google. Le 1er du mois, les derniers jours ne sont pas encore comptés : le rapport le dit. */
function ficheDuMois({ to, googleOk, cfg }: Lecture, month: string) {
  const perf = googleOk ? (cfg.insights?.months ?? []).find((x) => x.month === month) : undefined;
  if (!perf) return null;
  const counted = cfg.insights ? insightsEnd(cfg.insights) : null;
  return {
    until: counted && addDaysIso(counted, 1) < to ? counted : null,
    views: perf.views,
    calls: perf.calls,
    directions: perf.directions,
    website: perf.website,
    bookings: perf.bookings,
  };
}

export async function marketingMonthlyReport(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<MonthlyReport> {
  if (!hasPermission(ctx, "marketing.view")) assertPermission(ctx, "reviews.view");
  if (!MONTH_RE.test(month)) throw new MonthlyReportError("Mois invalide (AAAA-MM).");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const { from, to } = monthBounds(month);
  const prev = monthBounds(previousMonth(month));

  const [oc, ec] = await Promise.all([
    orgConnection(ctx.organizationId, dbx),
    establishmentConnection(ctx.organizationId, est.id, dbx),
  ]);
  const googleOk = isConnected(oc) && !!locationOf(ec);
  const googleLost = !googleOk && oc?.status === "error" && !!locationOf(ec);
  const cfg = (ec?.publicConfig ?? {}) as GoogleEstConfig;

  const publishedIn = (at: AnyPgColumn) =>
    sql`(${at} AT TIME ZONE 'Europe/Paris')::date >= ${from}::date AND (${at} AT TIME ZONE 'Europe/Paris')::date < ${to}::date`;
  const l: Lecture = { ctx, est, from, to, prev, dbx, googleOk, cfg, publishedIn };
  // L'une après l'autre : `dbx` peut être une transaction, qui ne sert qu'une lecture à la fois.
  const reviews = await avisDuMois(l);
  const fiche = ficheDuMois(l, month);
  const googlePosts = await actualitesGoogle(l);
  const newsletter = await lettresDuMois(l);
  const social = await reseauxDuMois(l);
  const customers = await clientsDuMois(l);
  const loyalty = await fideliteDuMois(l);
  const ads = await publiciteDuMois(l);
  const groups = await groupesDuMois(l);

  const att = await bookingAttribution(ctx, est.id, from, to, dbx);
  return {
    establishment: est.name,
    month,
    ongoing: month === todayParis(now).slice(0, 7),
    bookings: att ? { bySource: att.bySource, total: att.total, clicks: att.clicks } : null,
    groups,
    loyalty,
    ads,
    reviews,
    fiche,
    googleLost,
    ficheMissing: googleOk && !fiche,
    ficheTooOld: googleOk && !fiche && !!cfg.insights?.months[0] && month < cfg.insights.months[0].month,
    googlePosts,
    social,
    newsletter,
    customers,
  };
}

/** Heures d'envoi, à Paris : jamais la nuit, rattrapage compris (C16-175). */
const SEND_FROM = "08:00",
  SEND_UNTIL = "20:00";

/**
 * Envoi du rapport du mois à la personne connectée (true) ou arrêt (false). Rend si un e-mail peut partir, et le mois
 * écoulé quand son rapport part dès maintenant (rattrapage du planificateur) : l'écran l'annonce au lieu de surprendre.
 */
export async function setMonthlyReport(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ mailReady: boolean; sendsNow: string | null; wait: "ce matin" | "demain matin" | null }> {
  assertPermission(ctx, "marketing.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [before] = await dbx
    .select({ by: RS.monthlyReportBy, last: RS.monthlyReportLast })
    .from(RS)
    .where(and(eq(RS.organizationId, ctx.organizationId), eq(RS.establishmentId, est.id)));
  const by = on ? ctx.userId : null;
  // Page restée ouverte : le résumé est passé à un collègue depuis, l'arrêter ici l'en privait sans rien lui dire.
  const colleague = !on && !!before?.by && before.by !== ctx.userId;
  // Personne partie ou sans le droit : elle ne le recevait déjà plus.
  const previous =
    on && before?.by && before.by !== by && (await reportReceiver(before.by, ctx.organizationId, est.id, dbx))
      ? before.by
      : null;
  if (!colleague)
    await dbx.transaction(async (tx) => {
      await tx
        .insert(RS)
        .values({
          establishmentId: est.id,
          organizationId: ctx.organizationId,
          monthlyReportBy: by,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: RS.establishmentId,
          set: { monthlyReportBy: by, updatedBy: ctx.userId, updatedAt: new Date() },
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "marketing.monthly_report_setting",
        entityType: "establishment",
        entityId: est.id,
        before: { monthlyReportBy: before?.by ?? null },
        after: { monthlyReportBy: by },
      });
      // Un seul lecteur par restaurant : l'ancien ne recevait plus rien, sans savoir pourquoi (C16-316).
      const href = `/marketing-aujourdhui/rapport?e=${est.id}`,
        kind = "rapport_repris";
      if (by) await settleNotifications(tx, ctx.organizationId, { kinds: [kind], href, userIds: [by] });
      if (by && previous)
        await dispatchNotification(tx, ctx.organizationId, [previous], {
          category: "publications",
          kind,
          title: "Le résumé marketing du mois part maintenant à un collègue",
          body: "Une seule personne le reçoit par restaurant. Vous pouvez le lire ou le reprendre sur cette page.",
          href,
          email: false,
          bellOnly: [previous],
        });
    });
  const today = todayParis(now),
    month = previousMonth(today.slice(0, 7));
  const hhmm = parisTime(now);
  const wait = hhmm < SEND_FROM ? "ce matin" : hhmm >= SEND_UNTIL ? "demain matin" : null;
  // Le 1er avant 8 h, ou la veille au soir : le prochain envoi est celui du 1er, comme tous les mois.
  const first = (wait === "demain matin" ? addDaysIso(today, 1) : today).slice(8, 10) === "01" && wait !== null;
  return {
    mailReady: !!(await activeMailConfig(ctx.organizationId, dbx)),
    wait,
    sendsNow: on && !first && (!before?.last || before.last < month) ? month : null,
  };
}

/** La personne qui reçoit le résumé, avec ses droits du jour, ou null si elle ne doit plus le recevoir. */
async function reportReceiver(userId: string, organizationId: string, establishmentId: string, dbx: DB) {
  const [user] = await dbx
    .select({ email: schema.users.email, disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  // Compte bloqué : il ne peut plus se connecter, mais recevait encore les chiffres chaque mois (C04-363).
  if (!user?.email || user.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  return ctx && hasPermission(ctx, "marketing.view") && canAccessEstablishment(ctx, establishmentId)
    ? { ctx, email: user.email }
    : null;
}

export async function monthlyReportSetting(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "marketing.view")) assertPermission(ctx, "reviews.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ by: RS.monthlyReportBy, last: RS.monthlyReportLast, name: schema.users.displayName })
    .from(RS)
    .leftJoin(schema.users, eq(schema.users.id, RS.monthlyReportBy))
    .where(and(eq(RS.organizationId, ctx.organizationId), eq(RS.establishmentId, est.id)));
  // Personne partie, sans le droit ou sans ce restaurant depuis : l'envoi la saute chaque mois, la page doit le dire (C04-193).
  const receiver = r?.by ? await reportReceiver(r.by, ctx.organizationId, est.id, dbx) : null;
  return {
    by: r?.by ?? null,
    byName: r?.name ?? null,
    last: r?.last ?? null,
    mine: !!r?.by && r.by === ctx.userId,
    receives: !!receiver,
  };
}

/**
 * Planificateur : le 1er du mois à partir de 8 h (Paris), et les jours suivants en rattrapage, rapport du mois écoulé pour
 * chaque établissement qui l'a demandé. Un mois n'est envoyé qu'une fois (`monthly_report_last` réservé avant l'envoi).
 */
export async function runMonthlyMarketingReports(
  today: string,
  hhmm: string,
  appUrl: string | null,
  dbx: DB = defaultDb,
): Promise<{ sent: number; skipped: number }> {
  // Le rattrapage non plus ne part pas la nuit (C16-175) : l'e-mail fait sonner le téléphone.
  if (hhmm < SEND_FROM || hhmm >= SEND_UNTIL) return { sent: 0, skipped: 0 };
  const month = previousMonth(today.slice(0, 7));
  const due = await dbx
    .select({
      establishmentId: RS.establishmentId,
      organizationId: RS.organizationId,
      by: RS.monthlyReportBy,
      isDemo: schema.organizations.isDemo,
    })
    .from(RS)
    .innerJoin(schema.organizations, eq(schema.organizations.id, RS.organizationId))
    .where(
      and(
        moduleOuvert(RS.organizationId, "marketing"),
        isNotNull(RS.monthlyReportBy),
        sql`(${RS.monthlyReportLast} IS NULL OR ${RS.monthlyReportLast} < ${month})`,
      ),
    );
  let sent = 0,
    skipped = 0;
  const suite = chacun("rapport marketing du mois");
  for (const d of due) {
    const claim = async (tx: DB) =>
      tx
        .update(RS)
        .set({ monthlyReportLast: month })
        .where(
          and(
            eq(RS.establishmentId, d.establishmentId),
            sql`(${RS.monthlyReportLast} IS NULL OR ${RS.monthlyReportLast} < ${month})`,
          ),
        )
        .returning({ id: RS.establishmentId });
    if (d.isDemo) {
      await claim(dbx);
      skipped++;
      continue;
    }
    const receiver = await reportReceiver(d.by!, d.organizationId, d.establishmentId, dbx);
    const cfg = await activeMailConfig(d.organizationId, dbx);
    // Personne partie, droit retiré ou restaurant qui n'est plus le sien : rien à envoyer, et ce n'est pas une panne à
    // signaler à chaque passage du planificateur.
    if (!receiver || !cfg) {
      skipped++;
      continue;
    }
    const { ctx, email } = receiver;
    try {
      const report = await marketingMonthlyReport(ctx, d.establishmentId, month, dbx);
      const link = appUrl
        ? `${appUrl}/marketing-aujourdhui/rapport?${new URLSearchParams({ e: d.establishmentId, mois: month })}`
        : null;
      const mail = reportMailText(report, link, cfg.senderName);
      // Mois réservé et e-mail mis en file ensemble (C12-027) : une coupure entre les deux perdait le rapport du mois.
      const ok = await dbx.transaction(async (tx) => {
        const claimed = await claim(tx);
        if (!claimed.length) return null;
        const text = await textForMember(tx, d.organizationId, { to: email, text: mail.text, appUrl });
        const ok = await enqueueMail(
          tx,
          d.organizationId,
          { kind: "rapport_marketing", to: email, ...mail, text },
          cfg,
        );
        await writeAudit(tx, {
          organizationId: d.organizationId,
          userId: null,
          action: "marketing.monthly_report_sent",
          entityType: "establishment",
          entityId: d.establishmentId,
          after: { month, to: d.by, queued: ok },
        });
        return ok;
      });
      if (ok === null) continue;
      if (ok) sent++;
      else skipped++;
    } catch (e) {
      suite.rater(`établissement ${d.establishmentId}`, e);
      skipped++;
    }
  }
  suite.conclure();
  return { sent, skipped };
}
