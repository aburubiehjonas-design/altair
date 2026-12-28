/** Avis Google : ce qui a changé depuis la dernière lecture (note, texte, réponse retirée ou revenue, fiche fermée). */
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { ALERT_ROLES } from "@/lib/services/marketing/avis-auto-commun";
import { RECHECK_DAYS, REPLY_NOT_VISIBLE } from "@/lib/google/moderation";
import { levelOf, type Level } from "@/lib/reputation/rules";
import { CLOSED_LABELS, closedStatus } from "@/lib/seo/opening-ld";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { type Tx } from "@/lib/services/marketing/google-connection";

const V = schema.reviews;

/**
 * Fiche passée « fermée » sur Google (tour 81) : Google le décide parfois seul, sur la suggestion d'un internaute, et les
 * clients ne viennent plus. Prévenu une fois, au changement ; l'alerte reste sur Aujourd'hui tant que la fiche est fermée.
 */
export async function notifyListingClosed(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  before: { openStatus: string | null } | null | undefined,
  after: { openStatus: string | null } | null | undefined,
) {
  const closed = closedStatus(after?.openStatus);
  if (!closed || !before || before.openStatus === after!.openStatus) return;
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
  await notify(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      kind: "avis_alerte",
      title: `Google affiche « ${CLOSED_LABELS[closed]} » : ${est?.name ?? "établissement"}`,
      body: "Si c'est voulu, il n'y a rien à faire. Sinon, rouvrez vite la fiche dans Google Maps : les clients vous croient fermé.",
      href: `/marketing-aujourdhui?e=${establishmentId}`,
    },
  );
}

/**
 * Note changée par le client. La règle de l'avis suit la nouvelle note. Tombée à 3 étoiles ou moins : les responsables sont
 * prévenus, car rien ne le montrait, surtout quand la réponse déjà en ligne remercie encore pour l'ancienne note.
 * Même chose si l'avis parle maintenant d'un sujet sensible, à toute note (C16-173, C21-233).
 */
export async function reviewRewritten(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  reviewId: string,
  /** `settled` : réponse écrite sur Google depuis le changement, il n'y a plus rien à revoir. */
  r: { from: number; to: number; topics: string[]; answered: boolean; settled: boolean },
): Promise<boolean> {
  const policy = (await reputationPolicyFor({ organizationId }, [establishmentId], tx)).get(establishmentId)!;
  await tx
    .update(V)
    .set({ ruleAction: policy.levels[Number(levelOf(r.to)) as Level].action })
    .where(and(eq(V.id, reviewId), eq(V.organizationId, organizationId)));
  const lower = r.to < r.from;
  if ((!lower && !r.topics.length) || (r.to > 3 && !r.topics.length) || r.settled) return false;
  const about = r.topics.join(", ");
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
  // Ses anciens compliments peuvent être encore affichés, ou bientôt, par une actualité publiée ou programmée (C21-272).
  const G = schema.googlePosts;
  const [quoted] = await tx
    .select({ id: G.id })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.establishmentId, establishmentId),
        eq(G.source, "avis"),
        eq(G.sourceKey, reviewId),
        inArray(G.status, ["publie", "planifie", "echec"]),
        sql`${G.googleState} IS DISTINCT FROM 'DELETED'`,
      ),
    )
    .limit(1);
  await notify(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      kind: "avis_alerte",
      title: `${lower ? `Avis passé de ${r.from} à ${r.to} ★` : `Avis sensible (${about})`} : ${est?.name ?? "établissement"}`,
      body: [
        r.answered
          ? `Le client a changé ${lower ? "sa note" : "son avis"} après votre réponse : relisez-la, elle peut encore parler de l'ancien avis.`
          : `Le client a changé ${lower ? "sa note" : "son avis"}. À lire et à traiter.`,
        about && `Sujet repéré dans le texte : ${about}.`,
        quoted &&
          "Une de vos actualités Google, publiée ou programmée, cite encore l'ancien avis : corrigez-la ou retirez-la.",
      ]
        .filter(Boolean)
        .join(" "),
      href: `/reputation/${reviewId}`,
      establishmentId,
    },
  );
  return people.length > 0;
}

/** Google peut mettre un moment à montrer une réponse : rien n'est conclu pendant la première heure. */
const REPLY_SETTLE_MS = 3_600_000;

/**
 * Avis relu sans réponse alors qu'ALTAIR en affichait une « sur Google ». Écrite par ALTAIR : elle est dite « Plus sur Google »
 * et reste là pour être publiée de nouveau (les 7 premiers jours, `recheckPublished` s'en charge avec le motif du refus).
 * Écrite directement sur Google puis retirée là-bas : l'avis redevient « à répondre », le texte reste au journal.
 */
export async function replyRemoved(tx: Tx, review: typeof V.$inferSelect, now: Date) {
  if (review.replyOrigin !== "auto" && review.replyOrigin !== "google") return;
  if (!review.repliedAt || now.getTime() - review.repliedAt.getTime() < REPLY_SETTLE_MS) return;
  const R = schema.reviewPublications;
  const [marked] = await tx
    .update(R)
    .set({ googleReplyState: "DELETED", lastError: REPLY_NOT_VISIBLE, updatedAt: now })
    .where(
      and(
        eq(R.reviewId, review.id),
        eq(R.organizationId, review.organizationId),
        eq(R.status, "published"),
        sql`${R.googleReplyState} IS DISTINCT FROM 'DELETED'`,
        or(
          eq(R.googleReplyState, "APPROVED"),
          lt(R.publishedAt, new Date(now.getTime() - RECHECK_DAYS * 24 * REPLY_SETTLE_MS)),
        ),
      ),
    )
    .returning({ id: R.id });
  const written = review.replyOrigin === "google";
  if (written)
    await tx
      .update(V)
      .set({ replyText: null, repliedAt: null, repliedBy: null, replyOrigin: null })
      .where(and(eq(V.id, review.id), eq(V.organizationId, review.organizationId)));
  if (marked || written)
    await writeAudit(tx, {
      organizationId: review.organizationId,
      userId: null,
      action: "review.reply_gone",
      entityType: "review",
      entityId: review.id,
      before: { reply: review.replyText, origin: review.replyOrigin },
    });
}

/** Réponse de nouveau visible chez Google : l'avertissement « Plus sur Google » est retiré. */
export async function repliesBack(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  externalIds: string[],
  now: Date,
) {
  if (!externalIds.length) return;
  const R = schema.reviewPublications;
  await tx
    .update(R)
    .set({ googleReplyState: "APPROVED", lastError: null, updatedAt: now })
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.status, "published"),
        eq(R.googleReplyState, "DELETED"),
        inArray(
          R.reviewId,
          tx
            .select({ id: V.id })
            .from(V)
            .where(
              and(
                eq(V.organizationId, organizationId),
                eq(V.establishmentId, establishmentId),
                eq(V.source, "google"),
                inArray(V.externalId, externalIds),
              ),
            ),
        ),
      ),
    );
}

export async function cancelPending(tx: Tx, reviewId: string, now: Date) {
  await tx
    .update(schema.reviewPublications)
    .set({ status: "cancelled", lastError: "Réponse déjà présente sur Google.", nextAttemptAt: null, updatedAt: now })
    .where(
      and(
        eq(schema.reviewPublications.reviewId, reviewId),
        inArray(schema.reviewPublications.status, ["scheduled", "failed", "blocked"]),
      ),
    );
}
