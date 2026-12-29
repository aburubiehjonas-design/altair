import { eq, and, isNull, sql } from "drizzle-orm";
import { type AccessContext } from "@/lib/auth/permissions";
import { levelOf } from "@/lib/reputation/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { type Tx, orgConnection, type GoogleOrgConfig } from "@/lib/services/marketing/google-connection";
import {
  orgIsDemo,
  settingsRow,
  levelsOf,
  draftFacts,
  heldNegative,
  ALERT_ROLES,
  LEVEL_KEYS,
  draftFor,
  NEVER_AUTO_REASON,
  isHeld,
  P,
  holdReason,
  tropVieux,
  V,
} from "@/lib/services/marketing/avis-auto-commun";
import { alertBlocked } from "@/lib/services/marketing/avis-auto-publication";
import { inPublishWindow } from "@/lib/services/marketing/avis-auto-anciens";

/* ───────── Programmation (appelée par la synchronisation, dans sa transaction) ───────── */

export interface NewGoogleReview {
  id: string;
  rating: number;
  author: string | null;
  text: string | null;
  createdAt: Date;
  /** Avis déjà lu que le client vient de changer : le jour du changement. */
  changedAt?: Date;
  hasReply: boolean;
}

/** Prévoit (ou bloque) la réponse automatique des avis tout juste synchronisés. Idempotent (une ligne par avis). */
export async function scheduleAutoReplies(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  reviews: NewGoogleReview[],
  now: Date,
  /** Avis qu'une alerte de cette lecture vient déjà de dire, aux mêmes personnes et vers la même page. */
  told: ReadonlySet<string> = new Set(),
) {
  const out = { scheduled: 0, blocked: 0 };
  if (!reviews.length || (await orgIsDemo(ctx.organizationId, tx))) return out;
  const row = await settingsRow(ctx.organizationId, establishmentId, tx);
  if (!row || row.pausedReason || !row.enabledAt) return out;
  const levels = levelsOf(row);
  const conn = await orgConnection(ctx.organizationId, tx);
  const connectedAt = Date.parse(((conn?.publicConfig ?? {}) as GoogleOrgConfig).connectedAt ?? "");
  if (!Number.isFinite(connectedAt)) return out;
  const from = Math.max(row.enabledAt.getTime(), connectedAt);
  const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
  const facts = await draftFacts(establishmentId, tx);
  const toTell: BlockedReply[] = [];
  for (const r of reviews) {
    const lv = levels[levelOf(r.rating)];
    // Seulement les nouveaux avis (jamais l'historique), sans réponse, niveau activé. Avis 1-2 ★ : réponse préparée, à relire.
    const manual = heldNegative(r.rating, levels);
    if ((!lv.enabled && !manual) || r.hasReply || r.createdAt.getTime() < from) continue;
    // Resté non lu longtemps : à une personne de répondre, avec l'aperçu des anciens avis (C07-218).
    if (tropVieux(r.changedAt ?? r.createdAt, now)) continue;
    if (manual && !LEVEL_KEYS.some((k) => levels[k].enabled)) continue;
    const d = await draftFor(ctx.organizationId, establishmentId, r, tx, policy, facts);
    if (manual) d.hold.unshift(NEVER_AUTO_REASON);
    const blocked = isHeld(d);
    const when = new Date(now.getTime() + lv.delayMinutes * 60_000);
    const [ins] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        reviewId: r.id,
        rating: r.rating,
        text: d.text,
        status: blocked ? "blocked" : "scheduled",
        scheduledFor: blocked ? null : when,
        nextAttemptAt: blocked ? null : when,
        blockedWords: d.blocked.length ? d.blocked : null,
        lastError: blocked ? holdReason(d) : null,
      })
      .onConflictDoNothing({ target: P.reviewId })
      .returning({ id: P.id });
    if (!ins) continue;
    if (blocked) {
      out.blocked++;
      if (!told.has(r.id)) toTell.push({ reviewId: r.id, rating: r.rating, words: d.blocked, hold: d.hold });
    } else out.scheduled++;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_schedule",
      entityType: "review",
      entityId: r.id,
      after: {
        status: blocked ? "blocked" : "scheduled",
        scheduledFor: blocked ? null : when.toISOString(),
        blockedWords: d.blocked,
        hold: d.hold,
      },
    });
  }
  await alertHeldReplies(tx, ctx.organizationId, establishmentId, facts.name, toTell);
  return out;
}

interface BlockedReply {
  reviewId: string;
  rating: number;
  words: string[];
  hold: string[];
}

/** Réponses retenues dans une même lecture : au-delà d'une, une seule alerte vers la liste (C16-299), pas une par avis. */
async function alertHeldReplies(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  name: string,
  held: readonly BlockedReply[],
) {
  const [one] = held;
  if (!one) return;
  if (held.length === 1)
    return alertBlocked(tx, organizationId, establishmentId, name, one.reviewId, one.rating, one.words, one.hold);
  const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
  await notify(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      kind: "avis_alerte",
      title: `${held.length} avis à relire : ${name}`,
      body: "Leurs réponses sont préparées mais retenues : rien n'a été publié. Relisez-les, puis publiez-les.",
      href: `/reputation?${new URLSearchParams({ e: establishmentId, f: "a_repondre" })}`,
    },
  );
}

export interface WithdrawnReply {
  reviewId: string;
  text: string;
  requestedBy: string;
  from: number;
  to: number;
}

/**
 * Réponse demandée par une personne puis retirée parce que le client a changé sa note, et qu'aucune réponse automatique ne
 * remplace : son texte est gardé « à relire », et les responsables sont prévenus (il disparaissait sans un mot).
 */
export async function keepWithdrawnReplies(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  replies: WithdrawnReply[],
  now: Date,
) {
  if (!replies.length) return;
  const { name } = await draftFacts(establishmentId, tx);
  for (const r of replies) {
    const why = `le client a changé sa note (${r.from} ★ → ${r.to} ★)`;
    const [kept] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        reviewId: r.reviewId,
        rating: r.to,
        text: r.text,
        status: "blocked",
        lastError: `À relire : ${why}.`,
        requestedBy: r.requestedBy,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: P.reviewId })
      .returning({ id: P.id });
    if (kept) await alertBlocked(tx, ctx.organizationId, establishmentId, name, r.reviewId, r.to, [], [why]);
  }
}

/** Réponses retenues seulement à cause de la langue, reprises par passage. */
const LANGUAGE_HOLDS_PER_RUN = 20;

/**
 * Avant le 25/12/2026, un avis dans une autre langue attendait une relecture. Jonas a demandé qu'il n'attende plus : ces
 * réponses sont réécrites dans la langue du client et programmées, avec le délai habituel. Celles qui ont une autre raison
 * d'attendre (fait grave, mot interdit, note non cochée) gardent cette raison.
 */
export async function releaseLanguageHolds(tx: Tx, ctx: AccessContext, establishmentId: string, now: Date) {
  if (await orgIsDemo(ctx.organizationId, tx)) return 0;
  const row = await settingsRow(ctx.organizationId, establishmentId, tx);
  if (!row || row.pausedReason || !row.enabledAt) return 0;
  const waiting = await tx
    .select({ id: P.id, requestedBy: P.requestedBy, review: V })
    .from(P)
    .innerJoin(V, eq(V.id, P.reviewId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, establishmentId),
        eq(P.status, "blocked"),
        isNull(V.replyText),
        isNull(V.assignedBy),
        sql`${P.lastError} LIKE '%avis en %, réponse en %'`,
      ),
    )
    .limit(LANGUAGE_HOLDS_PER_RUN);
  if (!waiting.length) return 0;
  const levels = levelsOf(row);
  const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
  const facts = await draftFacts(establishmentId, tx);
  let released = 0;
  for (const { id, requestedBy, review } of waiting) {
    const lv = levels[levelOf(review.rating)];
    const d = await draftFor(ctx.organizationId, establishmentId, review, tx, policy, facts);
    if (heldNegative(review.rating, levels)) d.hold.unshift(NEVER_AUTO_REASON);
    else if (!lv.enabled && !requestedBy) d.hold.push("publication toute seule non cochée pour cette note");
    const held = isHeld(d);
    const when = inPublishWindow(new Date(now.getTime() + lv.delayMinutes * 60_000));
    const [done] = await tx
      .update(P)
      .set({
        text: d.text,
        rating: review.rating,
        status: held ? "blocked" : "scheduled",
        scheduledFor: held ? null : when,
        nextAttemptAt: held ? null : when,
        attempts: 0,
        blockedWords: d.blocked.length ? d.blocked : null,
        lastError: held ? holdReason(d) : null,
        updatedAt: now,
      })
      .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId), eq(P.status, "blocked")))
      .returning({ id: P.id });
    if (!done || held) continue;
    released++;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_schedule",
      entityType: "review",
      entityId: review.id,
      after: { status: "scheduled", scheduledFor: when.toISOString(), reason: "langue de l'avis" },
    });
  }
  return released;
}
