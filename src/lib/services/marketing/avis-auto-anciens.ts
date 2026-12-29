import { eq, and, isNull, isNotNull, or, desc, sql, ne, inArray } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { firstNameOf } from "@/lib/reputation/rules";
import { hasLeftoverMarker, repairMarkers, ratingMismatch } from "@/lib/reputation/reply-safety";
import { PUBLISH_HOURS } from "@/lib/google/publishing";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type Tx,
  isConnected,
  orgConnection,
  locationOf,
  establishmentConnection,
} from "@/lib/services/marketing/google-connection";
import { parisInstant } from "@/lib/social/rules";
import { parisDate } from "@/lib/team/clock";
import {
  V,
  P,
  orgIsDemo,
  AutopublishError,
  draftFacts,
  levelsOf,
  settingsRow,
  draftFor,
  heldNegative,
  NEVER_AUTO_REASON,
  isHeld,
  holdReason,
  ALERT_ROLES,
  parisHour,
  reserverAvis,
} from "@/lib/services/marketing/avis-auto-commun";

/* ───────── Répondre à tous les anciens avis (v0.329) ───────── */

/** Réponses publiées par minute au plus pour une demande « anciens avis » : 2 appels Google chacune (relecture + réponse), loin du quota de 300 par minute. */
export const BULK_PER_MINUTE = 40;
/** Avis repris au plus par demande (une nouvelle demande reprend la suite). */
export const BULK_MAX = 5000;

/** Anciens avis Google d'un établissement sans réponse, pas encore prévus ni publiés (une publication annulée ou abandonnée est reprise). */
async function anyGoogleReview(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  const [r] = await dbx
    .select({ id: V.id })
    .from(V)
    .where(and(eq(V.organizationId, organizationId), eq(V.establishmentId, establishmentId), eq(V.source, "google")))
    .limit(1);
  return !!r;
}

/**
 * Anciens avis Google sans réponse que l'envoi groupé laisse à une personne : réponse retenue pour relecture, ou avis confié à
 * quelqu'un. Ils ne sont pas dans l'aperçu : sans ce compte, la page disait « Vous n'avez rien à faire » (C04-432).
 */
async function waitingForPerson(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .leftJoin(P, eq(P.reviewId, V.id))
    .where(
      and(
        eq(V.organizationId, organizationId),
        eq(V.establishmentId, establishmentId),
        eq(V.source, "google"),
        isNull(V.replyText),
        isNull(V.repliedAt),
        isNotNull(V.externalName),
        or(eq(P.status, "blocked"), and(isNotNull(V.assignedBy), or(isNull(P.id), eq(P.status, "cancelled")))),
      ),
    );
  return r?.n ?? 0;
}

async function unansweredOld(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  return (
    dbx
      .select({
        id: V.id,
        rating: V.rating,
        author: V.author,
        text: V.text,
        pubStatus: P.status,
        pubNext: P.nextAttemptAt,
      })
      .from(V)
      .leftJoin(P, eq(P.reviewId, V.id))
      .where(
        and(
          eq(V.organizationId, organizationId),
          eq(V.establishmentId, establishmentId),
          eq(V.source, "google"),
          isNull(V.replyText),
          isNotNull(V.externalName),
          // Avis confié à quelqu'un (pas la transmission automatique) : c'est cette personne qui répond (C04-294).
          isNull(V.assignedBy),
          or(isNull(P.id), eq(P.status, "cancelled"), and(eq(P.status, "failed"), isNull(P.nextAttemptAt))),
        ),
      )
      // Ordre toujours le même (plusieurs avis le même jour) : ce qui part est ce que l'aperçu a montré.
      .orderBy(desc(V.reviewedOn), desc(V.id))
      .limit(BULK_MAX)
  );
}

/** Bouton « Répondre à tous les anciens avis » : combien d'avis il reprendrait, et où en sont les réponses déjà demandées. */
export async function oldReviewsState(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const ready =
    isConnected(await orgConnection(ctx.organizationId, dbx)) &&
    !!locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx));
  const [{ n } = { n: 0 }] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .leftJoin(P, eq(P.reviewId, V.id))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, e.id),
        eq(V.source, "google"),
        isNull(V.replyText),
        isNotNull(V.externalName),
        isNull(V.assignedBy),
        or(isNull(P.id), eq(P.status, "cancelled"), and(eq(P.status, "failed"), isNull(P.nextAttemptAt))),
      ),
    );
  const counts = await dbx
    .select({ status: P.status, n: sql<number>`count(*)::int` })
    .from(P)
    .innerJoin(V, eq(V.id, P.reviewId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        isNotNull(P.requestedBy),
        // Correction d'une réponse déjà en ligne : ce n'est pas un ancien avis sans réponse (C04-430).
        or(eq(P.status, "published"), isNull(V.replyText)),
        // Échec définitif : plus rien n'est « en cours d'envoi », l'avis est déjà compté sans réponse.
        or(ne(P.status, "failed"), isNotNull(P.nextAttemptAt)),
      ),
    )
    .groupBy(P.status);
  const by = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const [last] = await dbx
    .select({ at: sql<Date | null>`max(${P.scheduledFor})` })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        isNotNull(P.requestedBy),
        inArray(P.status, ["scheduled", "failed", "publishing"]),
      ),
    );
  return {
    ready,
    demo: await orgIsDemo(ctx.organizationId, dbx),
    unanswered: n,
    pending: (by.scheduled ?? 0) + (by.publishing ?? 0) + (by.failed ?? 0),
    published: by.published ?? 0,
    blocked: by.blocked ?? 0,
    lastAt: last?.at ? new Date(last.at) : null,
  };
}

/**
 * Jonas (11/12/2026) : « un bouton pour répondre automatiquement aux anciens avis pas répondus d'un seul coup », sans aperçu.
 * Chaque ancien avis Google sans réponse reçoit la réponse des règles de Réputation (modèle, mots-clés, ton, signature),
 * publiée par la même file que la publication automatique : 40 par minute au plus, de 8 h à 22 h, jamais deux fois,
 * jamais par-dessus une réponse déjà présente chez Google, mots interdits revérifiés juste avant. Un mot interdit : bloquée.
 */
export async function replyToOldReviews(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est publié sur Google.");
  if (
    !isConnected(await orgConnection(ctx.organizationId, dbx)) ||
    !locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx))
  ) {
    throw new AutopublishError("Reliez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
  }
  const all = await unansweredOld(ctx.organizationId, e.id, dbx);
  // Seulement les avis examinés par l'aperçu : la confirmation annonce leur nombre, les suivants se relisent ensuite.
  const rows = all.slice(0, OLD_PREVIEW_MAX);
  if (!rows.length) throw new AutopublishError("Aucun ancien avis sans réponse : tout est déjà répondu ou en cours.");
  return dbx.transaction(async (tx) => {
    const policy = (await reputationPolicyFor(ctx, [e.id], tx)).get(e.id)!;
    const facts = await draftFacts(e.id, tx);
    const levels = levelsOf(await settingsRow(ctx.organizationId, e.id, tx));
    const out = { scheduled: 0, blocked: 0, words: new Set<string>(), until: now };
    let slot = 0;
    // Créneaux de 40 par minute, seulement de 8 h à 22 h : l'heure de fin annoncée tient compte de la nuit.
    // Un second appui (300 avis à la fois) se met à la suite de la file : jamais plus de 40 par minute au total.
    const [queued] = await tx
      .select({ at: sql<Date | string | null>`max(${P.nextAttemptAt})` })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          eq(P.establishmentId, e.id),
          eq(P.status, "scheduled"),
          isNotNull(P.requestedBy),
        ),
      );
    const last = queued?.at ? new Date(queued.at) : null;
    let when = inPublishWindow(last && last > now ? new Date(last.getTime() + 60_000) : now);
    const encore = await reserverAvis(
      tx,
      ctx.organizationId,
      rows.map((r) => r.id),
    );
    for (const r of rows) {
      if (!encore.has(r.id)) continue;
      const d = await draftFor(ctx.organizationId, e.id, r, tx, policy, facts);
      if (heldNegative(r.rating, levels)) d.hold.unshift(NEVER_AUTO_REASON);
      const blocked = isHeld(d);
      const values = {
        status: blocked ? "blocked" : "scheduled",
        rating: r.rating,
        text: d.text,
        scheduledFor: blocked ? null : when,
        nextAttemptAt: blocked ? null : when,
        attempts: 0,
        blockedWords: d.blocked.length ? d.blocked : null,
        lastError: blocked ? holdReason(d) : null,
        requestedBy: ctx.userId,
        replaces: null,
        publishedAt: null,
        googleReplyState: null,
        updatedAt: now,
      };
      const [ins] = await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId: e.id, reviewId: r.id, ...values })
        .onConflictDoUpdate({
          target: P.reviewId,
          set: values,
          setWhere: sql`${P.status} = 'cancelled' OR (${P.status} = 'failed' AND ${P.nextAttemptAt} IS NULL)`,
        })
        .returning({ id: P.id });
      if (!ins) continue;
      if (blocked) {
        out.blocked++;
        d.blocked.forEach((w) => out.words.add(w));
        continue;
      }
      out.scheduled++;
      slot++;
      if (when > out.until) out.until = when;
      if (slot % BULK_PER_MINUTE === 0) when = inPublishWindow(new Date(when.getTime() + 60_000));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.bulk_reply",
      entityType: "establishment",
      entityId: e.id,
      after: {
        scheduled: out.scheduled,
        blocked: out.blocked,
        until: out.until.toISOString(),
        perMinute: BULK_PER_MINUTE,
      },
    });
    if (out.blocked) {
      const people = await reviewRecipients(tx, ctx.organizationId, e.id, ALERT_ROLES);
      await notify(
        tx,
        ctx.organizationId,
        // Celui qui vient de le demander lit le même compte à l'écran (C16-313).
        people.map((p) => p.id).filter((id) => id !== ctx.userId),
        {
          kind: "avis_alerte",
          title: `Anciens avis : ${out.blocked} réponse${out.blocked > 1 ? "s" : ""} à relire`,
          body: out.words.size
            ? `Mot interdit (« ${[...out.words].slice(0, 5).join(" », « ")} ») ou avis à relire. Rien n'a été publié pour ces avis.`
            : "Avis sensibles ou réponse à corriger : rien n'a été publié pour ces avis (filtre « À répondre »).",
          href: "/reputation?f=a_repondre",
          establishmentId: e.id,
        },
      );
    }
    return {
      scheduled: out.scheduled,
      blocked: out.blocked,
      until: out.until,
      remaining: all.length - rows.length,
    };
  });
}

/** Avis examinés au plus pour l'aperçu « anciens avis » (au-delà, le décompte est donné sur cet échantillon). */
export const OLD_PREVIEW_MAX = 300;

/**
 * Aperçu avant « Répondre à tous les anciens avis » (v0.611.4, audit Marketing MKX-01 : le bouton publiait sans aperçu).
 * Pour chaque avis : la réponse qui partirait, ou la raison pour laquelle elle attendra une personne.
 */
export async function oldReviewsPreview(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await unansweredOld(ctx.organizationId, e.id, dbx);
  const policy = (await reputationPolicyFor(ctx, [e.id], dbx)).get(e.id)!;
  const facts = await draftFacts(e.id, dbx);
  const levels = levelsOf(await settingsRow(ctx.organizationId, e.id, dbx));
  const items: {
    reviewId: string;
    rating: number;
    author: string | null;
    review: string | null;
    reply: string;
    hold: string | null;
  }[] = [];
  for (const r of rows.slice(0, OLD_PREVIEW_MAX)) {
    const d = await draftFor(ctx.organizationId, e.id, r, dbx, policy, facts);
    if (heldNegative(r.rating, levels)) d.hold.unshift(NEVER_AUTO_REASON);
    items.push({
      reviewId: r.id,
      rating: r.rating,
      author: r.author,
      review: r.text,
      reply: d.text,
      hold: isHeld(d) ? holdReason(d) : null,
    });
  }
  return {
    establishment: { id: e.id, name: e.name },
    total: rows.length,
    waiting: await waitingForPerson(ctx.organizationId, e.id, dbx),
    /** Au moins un avis lu sur Google : sans aucun avis, « tous vos avis ont une réponse » serait faux (C11-092). */
    anyRead: rows.length > 0 || (await anyGoogleReview(ctx.organizationId, e.id, dbx)),
    examined: items.length,
    ready: items.filter((i) => !i.hold).length,
    held: items.filter((i) => i.hold).length,
    items,
  };
}

/**
 * Réponses déjà publiées sur Google avec un marqueur resté tel quel (« Bonjour @[Prénom] », publiées le 11/12/2026 par
 * « Répondre à tous les anciens avis »). Pour chacune : la réponse corrigée (marqueur remplacé par le prénom, ou retiré).
 * Une réponse corrigée qui citerait encore une autre note que celle de l'avis est refaite avec les réponses par note.
 */
export async function brokenPublishedReplies(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: V.id,
      rating: V.rating,
      author: V.author,
      text: V.text,
      replyText: V.replyText,
      repliedAt: V.repliedAt,
      externalName: V.externalName,
      pubStatus: P.status,
      pubDue: P.nextAttemptAt,
      pubError: P.lastError,
    })
    .from(V)
    .leftJoin(P, eq(P.reviewId, V.id))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, e.id),
        eq(V.source, "google"),
        isNotNull(V.externalName),
        // Repérage large en base (crochets ou accolades), contrôle exact ensuite.
        sql`(strpos(${V.replyText}, '[') > 0 OR strpos(${V.replyText}, '{') > 0)`,
      ),
    )
    .orderBy(desc(V.repliedAt))
    // Toutes les réponses (v0.634.8 : la limite à 2 000 faisait apparaître les suivantes « petit à petit »).
    .limit(BROKEN_MAX);
  const policy = (await reputationPolicyFor(ctx, [e.id], dbx)).get(e.id)!;
  const facts = await draftFacts(e.id, dbx);
  const out: {
    reviewId: string;
    rating: number;
    author: string | null;
    before: string;
    after: string | null;
    pending: boolean;
    /** Correction en file : heure prévue de publication. */
    due: Date | null;
    /**
     * Correction déjà tentée et arrêtée (v0.654.1) : refus de Google, avis introuvable, note changée, texte retenu…
     * La raison est affichée ; la réponse n'est plus reproposée par « Tout corriger » (sinon elle revenait à chaque appui).
     */
    stuck: string | null;
  }[] = [];
  for (const r of rows) {
    if (!r.replyText || !hasLeftoverMarker(r.replyText)) continue;
    // Avis supprimé chez Google : la réponse n'est plus en ligne, plus rien à corriger (v0.654.3).
    if (r.pubError === REVIEW_GONE) continue;
    let after = repairMarkers(r.replyText, firstNameOf(r.author));
    if (after && (ratingMismatch(after, r.rating, facts.name).length || after.length < 5)) {
      const d = await draftFor(ctx.organizationId, e.id, r, dbx, policy, facts);
      after = d.blocked.length || d.tooLong || hasLeftoverMarker(d.text) ? null : d.text;
    }
    // Un nouvel essai est déjà prévu après un échec passager : la réponse est toujours « en cours d'envoi ».
    const retrying = r.pubStatus === "failed" && r.pubDue !== null;
    const pending = r.pubStatus === "scheduled" || r.pubStatus === "publishing" || retrying;
    // Un ancien 404 (avant v0.654.3) redevient « à envoyer » : le prochain essai distingue l'avis supprimé (qui sort de la
    // liste) de la fiche introuvable (qui garde sa raison).
    const legacy404 = r.pubStatus === "failed" && r.pubError === LEGACY_NOT_FOUND;
    const stopped = ((r.pubStatus === "failed" && r.pubDue === null) || r.pubStatus === "blocked") && !legacy404;
    out.push({
      reviewId: r.id,
      rating: r.rating,
      author: r.author,
      before: r.replyText,
      after,
      pending,
      due: pending ? r.pubDue : null,
      stuck: stopped ? (r.pubError ?? "Correction refusée.") : null,
    });
  }
  return out;
}

/** Instant de publication dans la plage 8 h – 22 h (Paris) : avant 8 h → 8 h ; à 22 h ou après → le lendemain 8 h. */
export function inPublishWindow(t: Date): Date {
  const h = parisHour(t);
  if (h >= PUBLISH_HOURS.from && h < PUBLISH_HOURS.to) return t;
  const day = parisDate(h < PUBLISH_HOURS.from ? t : new Date(t.getTime() + 12 * 3_600_000));
  return parisInstant(day, `${String(PUBLISH_HOURS.from).padStart(2, "0")}:00`);
}

/** Ancien message d'un 404 (avant v0.654.3) : ne distinguait pas l'avis supprimé de la fiche introuvable. */
const LEGACY_NOT_FOUND = "Établissement introuvable chez Google ou fiche non vérifiée.";

/** Plafond de lecture des réponses à corriger (au-delà, un nouvel appui reprend la suite). */
export const BROKEN_MAX = 50_000;

/** Avancement de la correction (v0.634.8) : à envoyer, en file, à réécrire à la main, et fin prévue de la file. */
export function correctionProgress(list: Awaited<ReturnType<typeof brokenPublishedReplies>>) {
  const queued = list.filter((b) => b.pending);
  const until = queued.reduce<Date | null>((m, b) => (b.due && (!m || b.due > m) ? b.due : m), null);
  return {
    total: list.length,
    toSend: list.filter((b) => b.after && !b.pending && !b.stuck).length,
    queued: queued.length,
    manual: list.filter((b) => !b.pending && (!b.after || b.stuck)).length,
    until,
  };
}

/**
 * « Corriger ces réponses sur Google » : la réponse corrigée remplace la réponse publiée (seule exception à la règle
 * « jamais d'écrasement » : la réponse lue chez Google doit encore contenir le marqueur). Même file que les anciens avis
 * (40 par minute, de 8 h à 22 h), au nom de la personne qui a appuyé. Envoi public : seulement sur son geste.
 */
export async function correctPublishedReplies(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est publié sur Google.");
  if (
    !isConnected(await orgConnection(ctx.organizationId, dbx)) ||
    !locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx))
  )
    throw new AutopublishError("Reliez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
  const all = await brokenPublishedReplies(ctx, e.id, dbx);
  const list = all.filter((b) => b.after && !b.pending && !b.stuck);
  if (!list.length) throw new AutopublishError("Aucune réponse publiée à corriger.");
  // Toutes en un appui (v0.634.8), à la suite de celles déjà en file : jamais plus de 40 par minute au total.
  const last = correctionProgress(all).until;
  // Créneaux de 40 par minute, seulement de 8 h à 22 h : le reste reprend le lendemain à 8 h, au même rythme.
  let minute = inPublishWindow(last && last > now ? new Date(last.getTime() + 60_000) : now);
  return dbx.transaction(async (tx) => {
    let slot = 0;
    let until = minute;
    const encore = await reserverAvis(
      tx,
      ctx.organizationId,
      list.map((b) => b.reviewId),
    );
    for (const b of list) {
      if (!encore.has(b.reviewId)) continue;
      if (slot > 0 && slot % BULK_PER_MINUTE === 0) minute = inPublishWindow(new Date(minute.getTime() + 60_000));
      const when = minute;
      const values = {
        status: "scheduled",
        rating: b.rating,
        text: b.after!,
        scheduledFor: when,
        nextAttemptAt: when,
        attempts: 0,
        blockedWords: null,
        lastError: null,
        requestedBy: ctx.userId,
        publishedAt: null,
        googleReplyState: null,
        updatedAt: now,
      };
      await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId: e.id, reviewId: b.reviewId, ...values })
        .onConflictDoUpdate({
          target: P.reviewId,
          set: values,
          setWhere: sql`${P.status} NOT IN ('scheduled', 'publishing')`,
        });
      slot++;
      if (when > until) until = when;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.reply_correction",
      entityType: "establishment",
      entityId: e.id,
      after: { scheduled: slot, until: until.toISOString() },
    });
    return { scheduled: slot, until };
  });
}
