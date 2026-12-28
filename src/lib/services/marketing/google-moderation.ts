/**
 * Relecture des publications récentes chez Google (K-227, K-231) : une réponse ou une actualité refusée après coup par les
 * règles de contenu n'est jamais laissée « Publiée ». Appelée par le planificateur, après lecture du jeton de l'organisation.
 * Lectures seulement chez Google ; état, motif et alerte dans ALTAIR, avec audit.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { getLocalPost, getReview, type GoogleFetcher } from "@/lib/google/business";
import {
  POST_GONE,
  RECHECK_DAYS,
  RECHECK_FAST_MINUTES,
  RECHECK_MAX,
  RECHECK_SLOW_HOURS,
  REJECTED_POST,
  REPLY_GONE,
  REVIEW_GONE,
  isGone,
  isPostDeleted,
  isRejected,
  isReviewDeleted,
  rejectedReplyMessage,
  replyStateOf,
} from "@/lib/google/moderation";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
} from "@/lib/services/marketing/google-connection";
import { reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { sansFichiers } from "@/lib/db/sans-fichiers";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const R = schema.reviewPublications,
  G = schema.googlePosts,
  V = schema.reviews;
const HOUR = 3_600_000;

/**
 * Un refus donné dès l'envoi (« publiée » avec l'état REJECTED) est relu comme les autres, puis traité ici.
 * À relire : publiée depuis moins de 7 jours et pas relue depuis 10 minutes (première heure) ou 6 heures (ensuite).
 */
const due = (t: typeof R | typeof G, now: Date, since: SQL = sql`${t.publishedAt}`) =>
  and(
    sql`${since} > ${new Date(now.getTime() - RECHECK_DAYS * 24 * HOUR)}`,
    or(
      and(
        sql`${since} > ${new Date(now.getTime() - HOUR)}`,
        sql`${t.updatedAt} <= ${new Date(now.getTime() - RECHECK_FAST_MINUTES * 60_000)}`,
      ),
      sql`${t.updatedAt} <= ${new Date(now.getTime() - RECHECK_SLOW_HOURS * HOUR)}`,
    ),
  );

/**
 * Actualité dont le texte a été corrigé en ligne : Google la relit, les 7 jours repartent de là (C16-327). Une actualité de
 * deux semaines corrigée puis refusée disparaissait de la fiche, et ALTAIR la disait toujours en ligne.
 */
const lastSent = sql`greatest(${G.publishedAt}, (select max(a.created_at) from ${schema.auditLog} a
  where a.organization_id = ${G.organizationId} and a.entity_type = 'google_post' and a.entity_id = ${G.id}::text
    and a.action = 'google_post.correct'))`;

export interface ModerationResult {
  checked: number;
  rejected: number;
  gone: number;
}

/** Relit chez Google les réponses et actualités récentes d'une organisation dont l'état final n'est pas encore connu. */
export async function recheckPublished(
  organizationId: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<ModerationResult> {
  const out: ModerationResult = { checked: 0, rejected: 0, gone: 0 };
  const replies = await dbx
    .select({ p: R, name: V.externalName, replyText: V.replyText })
    .from(R)
    .innerJoin(V, eq(V.id, R.reviewId))
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.status, "published"),
        isNotNull(V.externalName),
        or(isNull(R.googleReplyState), notInArray(R.googleReplyState, ["APPROVED", "DELETED"])),
        due(R, now),
      ),
    )
    .orderBy(asc(R.updatedAt))
    .limit(RECHECK_MAX);
  const posts = await dbx
    .select(sansFichiers(G))
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.status, "publie"),
        isNotNull(G.googleName),
        or(isNull(G.googleState), ne(G.googleState, "DELETED")),
        // Vue en ligne : relue une fois par jour, Google peut encore la refuser ou elle peut être retirée à la main (tour 103).
        or(
          sql`${G.googleState} IS DISTINCT FROM 'LIVE'`,
          sql`${G.updatedAt} <= ${new Date(now.getTime() - 24 * HOUR)}`,
        ),
        due(G, now, lastSent),
      ),
    )
    .orderBy(asc(G.updatedAt))
    .limit(RECHECK_MAX);
  if (!replies.length && !posts.length) return out;
  if (!isConnected(await orgConnection(organizationId, dbx))) return out;
  const token = await accessToken(organizationId, dbx, f, now);
  /**
   * Une fiche changée depuis la publication n'est plus lisible avec ce choix : rien à relire. Elle repasse en fin de file,
   * sinon ces anciennes publications prendraient toutes les places (RECHECK_MAX) et les nouvelles ne seraient jamais relues.
   */
  const locations = new Map<string, string | null>();
  const sameListing = async (establishmentId: string, name: string) => {
    if (!locations.has(establishmentId))
      locations.set(establishmentId, locationOf(await establishmentConnection(organizationId, establishmentId, dbx)));
    const loc = locations.get(establishmentId);
    return !!loc && name.startsWith(`${loc}/`);
  };
  // Dans la transaction du refus (C16-220) : il n'est lu qu'une fois, une coupure entre les deux perdait l'alerte.
  const tell = async (tx: Tx, establishmentId: string, title: string, body: string, href: string) => {
    const people = await reviewRecipients(tx, organizationId, establishmentId, ["owner", "admin", "director"]);
    await notify(
      tx,
      organizationId,
      people.map((p) => p.id),
      { kind: "avis_alerte", title, body, href, establishmentId },
    );
  };

  for (const { p, name, replyText } of replies) {
    if (!(await sameListing(p.establishmentId, name!))) {
      await dbx
        .update(R)
        .set({ updatedAt: now })
        .where(and(eq(R.id, p.id), eq(R.status, "published")));
      continue;
    }
    out.checked++;
    try {
      const st = replyStateOf(await getReview(token, name!, f));
      // Réponse absente juste après l'envoi : Google peut mettre un moment à la montrer, on attend une heure avant de conclure.
      const gone = !st && p.googleReplyState !== "REJECTED" && now.getTime() - p.publishedAt!.getTime() > HOUR;
      // Refus donné dès l'envoi puis réponse absente à la relecture : c'est toujours un refus, pas un retrait.
      const rejected = isRejected(st) || (!st && p.googleReplyState === "REJECTED");
      const message = rejected ? rejectedReplyMessage(st?.violation) : gone ? REPLY_GONE : null;
      const state = rejected ? "REJECTED" : gone ? "DELETED" : (st?.state ?? p.googleReplyState);
      await dbx.transaction(async (tx) => {
        const [done] = await tx
          .update(R)
          .set({
            googleReplyState: state,
            updatedAt: now,
            // Refusée : la réponse redevient modifiable, l'avis redevient « à répondre » (le texte reste dans la publication).
            ...(rejected ? { status: "blocked", nextAttemptAt: null, attempts: 0, blockedWords: null } : {}),
            ...(message ? { lastError: message } : {}),
          })
          .where(and(eq(R.id, p.id), eq(R.status, "published")))
          .returning({ id: R.id });
        if (!done || !message) return;
        // Seulement la réponse envoyée par ALTAIR : une réponse saisie depuis par une personne n'est jamais effacée.
        if (rejected && replyText === p.text)
          await tx
            .update(V)
            .set({ replyText: null, repliedAt: null, repliedBy: null, replyOrigin: null })
            .where(and(eq(V.id, p.reviewId), eq(V.organizationId, organizationId), eq(V.replyText, p.text)));
        await writeAudit(tx, {
          organizationId,
          userId: null,
          action: rejected ? "review.reply_rejected" : "review.reply_gone",
          entityType: "review",
          entityId: p.reviewId,
          after: { state, reply: p.text, violation: typeof st?.violation === "string" ? st.violation : null },
        });
        if (rejected)
          await tell(
            tx,
            p.establishmentId,
            "Réponse refusée par Google",
            `Avis ${p.rating} ★ : ${message}`,
            `/reputation/${p.reviewId}`,
          );
      });
      if (rejected) out.rejected++;
      else if (gone) out.gone++;
    } catch (e) {
      // Une fiche devenue illisible répond aussi 404 : la réponse n'est dite retirée que si la fiche, elle, répond.
      const gone = isGone(e) && (await isReviewDeleted(token, name!, now, f));
      await dbx
        .update(R)
        .set({ updatedAt: now, ...(gone ? { googleReplyState: "DELETED", lastError: REVIEW_GONE } : {}) })
        .where(and(eq(R.id, p.id), eq(R.status, "published")));
      if (gone) out.gone++;
      else console.error("[google] relecture d'une réponse", p.id, safeError(e));
    }
  }

  for (const p of posts) {
    if (!(await sameListing(p.establishmentId, p.googleName!))) {
      await dbx
        .update(G)
        .set({ updatedAt: now })
        .where(and(eq(G.id, p.id), eq(G.status, "publie")));
      continue;
    }
    out.checked++;
    let state: string | null = p.googleState,
      searchUrl = p.searchUrl;
    try {
      const g = await getLocalPost(token, p.googleName!, f);
      state = g.state ?? state;
      searchUrl = g.searchUrl ?? searchUrl;
    } catch (e) {
      if (isGone(e) && (await isPostDeleted(token, p.googleName!, f))) state = "DELETED";
      else console.error("[actualités Google] relecture", p.id, safeError(e));
    }
    const rejected = state === "REJECTED",
      gone = state === "DELETED";
    await dbx.transaction(async (tx) => {
      const [done] = await tx
        .update(G)
        .set({
          googleState: state,
          searchUrl,
          updatedAt: now,
          ...(rejected ? { status: "echec", nextAttemptAt: null, lastError: REJECTED_POST } : {}),
          ...(gone ? { lastError: POST_GONE } : {}),
        })
        .where(and(eq(G.id, p.id), inArray(G.status, ["publie"])))
        .returning({ id: G.id });
      if (done && (rejected || gone))
        await writeAudit(tx, {
          organizationId,
          userId: null,
          action: rejected ? "google_post.rejected" : "google_post.gone",
          entityType: "google_post",
          entityId: p.id,
          after: { state, googleName: p.googleName },
        });
      if (done && rejected)
        await tell(
          tx,
          p.establishmentId,
          "Actualité refusée par Google",
          REJECTED_POST,
          `/reputation/actualites/${p.id}`,
        );
    });
    if (rejected) out.rejected++;
    else if (gone) out.gone++;
  }
  return out;
}
