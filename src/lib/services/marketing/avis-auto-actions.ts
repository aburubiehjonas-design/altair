import { CANCELLED_BY_PERSON, REMOVED_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { logged } from "@/lib/fallback";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import {
  REPLY_MAX_BYTES,
  deleteReply,
  peutEtreFait,
  getReview as googleGetReview,
  mapReview,
  type GoogleFetcher,
} from "@/lib/google/business";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { leftoverMarkers } from "@/lib/reputation/reply-safety";
import { writeAudit } from "@/lib/services/core/audit";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import { automationState } from "@/lib/services/steering/automation-state";
import {
  accessToken,
  isConnected,
  orgConnection,
  locationOf,
  noterApresGoogle,
  establishmentConnection,
} from "@/lib/services/marketing/google-connection";
import { CHANGE_AVANT_ENVOI, CHANGE_AVANT_SAISIE, versionTexte } from "@/lib/marketing/version-vue";
import {
  AutopublishError,
  P,
  bytes,
  V,
  orgIsDemo,
  sameReply,
  type Pub,
  reserverAvis,
} from "@/lib/services/marketing/avis-auto-commun";

/* ───────── Actions d'une personne sur une publication ───────── */

async function loadPublication(ctx: AccessContext, reviewId: string, dbx: DB) {
  assertPermission(ctx, "reviews.manage");
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) throw new AutopublishError("Avis introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.reviewId, reviewId), eq(P.organizationId, ctx.organizationId)));
  if (!p) throw new AutopublishError("Aucune publication automatique pour cet avis.");
  await requireEstablishment(ctx, p.establishmentId, dbx);
  return p;
}
const EDITABLE = ["scheduled", "blocked", "failed"];
/** La réponse est partie entre l'affichage et l'appui : dire « modifiée » ou « annulée » serait faux. */
export const ALREADY_LEFT = "Cette réponse est en train de partir ou déjà partie : rechargez la page.";

/** Réponse écrite par une personne : taille, mots interdits et marqueurs vérifiés avant de la prévoir. */
async function checkReplyText(ctx: AccessContext, establishmentId: string, text: string, dbx: DB) {
  const t = text.replace(/\r\n?/g, "\n").trim();
  if (t.length < 5) throw new AutopublishError("Réponse trop courte.");
  if (bytes(t) > REPLY_MAX_BYTES)
    // Google compte en octets (un accent en vaut deux) : la personne lit ce qu'il faut enlever (appli MARKETING, tour 34).
    throw new AutopublishError(
      `Réponse trop longue pour Google : enlevez environ ${(bytes(t) - REPLY_MAX_BYTES).toLocaleString("fr-FR")} caractères. Rien n'est enregistré.`,
    );
  const bad = findForbiddenWords(
    t,
    (await reputationPolicyFor(ctx, [establishmentId], dbx)).get(establishmentId)!.forbiddenWords,
  );
  if (bad.length) throw new AutopublishError(`La réponse contient un mot interdit : « ${bad[0]} ».`);
  const markers = leftoverMarkers(t);
  if (markers.length)
    throw new AutopublishError(`« ${markers[0]} » ne sera pas remplacé : écrivez le prénom du client ou retirez-le.`);
  return t;
}

/** Modifier la réponse prévue (ou bloquée) : mots interdits et taille revérifiés ; une réponse bloquée corrigée redevient prévue. */
export async function editScheduledReply(
  ctx: AccessContext,
  reviewId: string,
  text: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Empreinte de la réponse affichée : celle qu'un collègue vient d'écrire n'est jamais remplacée sans être lue. */
  vue = "",
) {
  const p = await loadPublication(ctx, reviewId, dbx);
  if (!EDITABLE.includes(p.status)) throw new AutopublishError("Cette réponse n'est plus modifiable.");
  if (vue && ![vue, versionTexte(text)].includes(versionTexte(p.text))) throw new AutopublishError(CHANGE_AVANT_SAISIE);
  const t = await checkReplyText(ctx, p.establishmentId, text, dbx);
  const when = p.scheduledFor && p.scheduledFor > now ? p.scheduledFor : now;
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({
        text: t,
        status: "scheduled",
        scheduledFor: when,
        nextAttemptAt: when,
        blockedWords: null,
        lastError: null,
        attempts: 0,
        // Relue par une personne : publiée avec ses droits, quel que soit le réglage « Automatique » de la note.
        requestedBy: ctx.userId,
        updatedAt: now,
      })
      .where(and(eq(P.id, p.id), inArray(P.status, EDITABLE), vue ? eq(P.text, p.text) : undefined))
      .returning({ id: P.id });
    if (!done) {
      const reste = await loadPublication(ctx, reviewId, tx as unknown as DB);
      throw new AutopublishError(EDITABLE.includes(reste.status) ? CHANGE_AVANT_SAISIE : ALREADY_LEFT);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_edit",
      entityType: "review",
      entityId: reviewId,
      before: { status: p.status },
      after: { status: "scheduled" },
    });
  });
}

/** Une personne peut-elle publier sa réponse sur Google depuis la page de l'avis ? (fiche reliée, avis lu chez Google) */
export async function canPublishReply(
  ctx: AccessContext,
  review: Pick<typeof V.$inferSelect, "source" | "externalName" | "establishmentId">,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  if (review.source !== "google" || !review.externalName) return false;
  if (await orgIsDemo(ctx.organizationId, dbx)) return false;
  return (
    isConnected(await orgConnection(ctx.organizationId, dbx)) &&
    !!locationOf(await establishmentConnection(ctx.organizationId, review.establishmentId, dbx))
  );
}

/**
 * Ce qui retient toutes les réponses de l'organisation, dit avec les mots à afficher ; null si elles partent. L'écran promettait
 * « sur Google dans la minute » pendant l'arrêt d'urgence ou une connexion coupée, et la réponse attendait sans explication.
 */
export async function replyHold(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ kind: "arret" | "coupee"; text: string } | null> {
  assertPermission(ctx, "reviews.view");
  if (await orgIsDemo(ctx.organizationId, dbx)) return null;
  if ((await automationState(ctx.organizationId, dbx)).paused)
    return {
      kind: "arret",
      text: "Arrêt d'urgence des automatisations actif : aucune réponse ne part sur Google tant qu'il dure. L'assistance ALTAIR peut le lever.",
    };
  const org = await orgConnection(ctx.organizationId, dbx);
  // Jamais relié : rien n'attend, et la page le propose déjà.
  if (org?.status === "error")
    return {
      kind: "coupee",
      text: "Connexion Google coupée : les réponses prévues attendent et partiront quand le compte sera relié de nouveau.",
    };
  return null;
}

/**
 * « Publier sur Google » (K-224) : la réponse relue par une personne part au prochain passage, avec ses droits et les mêmes
 * contrôles que les autres (mots interdits, taille, arrêt d'urgence, 8 h – 22 h). Une réponse déjà en ligne n'est remplacée que si
 * `replaces` est exactement celle que la personne avait sous les yeux, et si c'est encore elle chez Google au moment de l'envoi.
 */
export async function publishReply(
  ctx: AccessContext,
  reviewId: string,
  text: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  replaces: string | null = null,
) {
  assertPermission(ctx, "reviews.manage");
  const introuvable = () => new AutopublishError("Avis introuvable.", { code: "introuvable" });
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) throw introuvable();
  const [r] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, reviewId), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw introuvable();
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est publié sur Google.");
  if (!(await canPublishReply(ctx, r, dbx)))
    throw new AutopublishError("Reliez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
  // Le formulaire montre la réponse à remplacer : si elle a changé depuis, la personne la relit d'abord.
  if (!sameReply(r.replyText ?? "", replaces ?? ""))
    throw new AutopublishError(
      r.replyText
        ? "Cet avis a déjà une réponse : rechargez la page pour la relire avant de la modifier."
        : "La réponse en ligne a changé : rechargez la page.",
    );
  const t = await checkReplyText(ctx, r.establishmentId, text, dbx);
  if (r.replyText && sameReply(r.replyText, t)) {
    // Retirée directement chez Google : la même réponse peut être publiée de nouveau.
    const [last] = await dbx
      .select({ state: P.googleReplyState })
      .from(P)
      .where(and(eq(P.reviewId, reviewId), eq(P.organizationId, ctx.organizationId)));
    if (r.replyOrigin !== "manuel" && last?.state !== "DELETED")
      throw new AutopublishError("Cette réponse est déjà en ligne.");
  }
  // Une réponse prévue entre-temps (collègue, réponse automatique) attend peut-être 8 h : elle n'est jamais remplacée sans
  // être lue. La page la montre alors dans « Réponse prévue », modifiable. Le même texte renvoyé après une coupure passe.
  const dejaPrevue = async (tx: DB) => {
    const [prevue] = await tx
      .select({ status: P.status, text: P.text, replaces: P.replaces })
      .from(P)
      .where(and(eq(P.reviewId, reviewId), eq(P.organizationId, ctx.organizationId)))
      .for("update");
    return (
      !!prevue && EDITABLE.includes(prevue.status) && (!r.replyText || !!prevue.replaces) && !sameReply(prevue.text, t)
    );
  };
  const values = {
    status: "scheduled",
    rating: r.rating,
    text: t,
    scheduledFor: now,
    nextAttemptAt: now,
    attempts: 0,
    blockedWords: null,
    lastError: null,
    requestedBy: ctx.userId,
    replaces: r.replyText,
    publishedAt: null,
    googleReplyState: null,
    updatedAt: now,
  };
  await dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [reviewId])).size) throw introuvable();
    if (await dejaPrevue(tx as unknown as DB))
      throw new AutopublishError("Une réponse est déjà prévue pour cet avis : rechargez la page pour la relire.");
    const [done] = await tx
      .insert(P)
      .values({ organizationId: ctx.organizationId, establishmentId: r.establishmentId, reviewId, ...values })
      .onConflictDoUpdate({ target: P.reviewId, set: values, setWhere: sql`${P.status} <> 'publishing'` })
      .returning({ id: P.id });
    if (!done)
      throw new AutopublishError("Une réponse est en cours de publication : rechargez la page dans une minute.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.reply_publish",
      entityType: "review",
      entityId: reviewId,
      ...(r.replyText ? { before: { reply: r.replyText } } : {}),
      after: { status: "scheduled", replaces: !!r.replyText },
    });
  });
}

export async function cancelScheduledReply(
  ctx: AccessContext,
  reviewId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const p = await loadPublication(ctx, reviewId, dbx);
  if (!EDITABLE.includes(p.status)) throw new AutopublishError("Cette publication ne peut plus être annulée.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({
        status: "cancelled",
        nextAttemptAt: null,
        lastError: CANCELLED_BY_PERSON,
        replaces: null,
        updatedAt: now,
      })
      .where(and(eq(P.id, p.id), inArray(P.status, EDITABLE)))
      .returning({ id: P.id });
    if (!done) throw new AutopublishError(ALREADY_LEFT);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_cancel",
      entityType: "review",
      entityId: reviewId,
      before: { status: p.status },
    });
  });
}

/**
 * Retire de Google une réponse en ligne (appli MARKETING, tour 134) : elle se remplaçait mais ne se retirait que chez Google.
 * Relue chez Google juste avant : seule la réponse que la personne avait sous les yeux part. L'avis redevient « à répondre »,
 * son texte reste proposé, et la ligne gardée empêche une réponse automatique de repartir derrière la personne.
 */
export async function removePublishedReply(
  ctx: AccessContext,
  reviewId: string,
  /** Réponse affichée au moment du geste. */
  shown: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  assertPermission(ctx, "reviews.manage");
  const introuvable = () => new AutopublishError("Avis introuvable.", { code: "introuvable" });
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) throw introuvable();
  const [r] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, reviewId), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw introuvable();
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est modifié sur Google.");
  const listing = locationOf(await establishmentConnection(ctx.organizationId, r.establishmentId, dbx));
  if (!(await canPublishReply(ctx, r, dbx)) || !r.externalName!.startsWith(`${listing}/`))
    throw new AutopublishError("Reliez d'abord la fiche Google de cet avis (Réglages › Connexions).");
  if (!r.replyText || r.replyOrigin === "manuel")
    throw new AutopublishError("Aucune réponse en ligne à retirer : rechargez la page.");
  const text = r.replyText;
  const changed = "La réponse a changé entre-temps : rien n'est retiré. Rechargez la page et relisez-la.";
  if (!sameReply(text, shown)) throw new AutopublishError(changed);
  const [waiting] = await dbx
    .select({ status: P.status })
    .from(P)
    .where(and(eq(P.reviewId, reviewId), eq(P.organizationId, ctx.organizationId)));
  if (waiting?.status === "publishing") throw new AutopublishError(ALREADY_LEFT);
  if (waiting && EDITABLE.includes(waiting.status))
    throw new AutopublishError("Une modification de cette réponse est prévue : annulez-la d'abord, puis retirez-la.");
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const online = mapReview(await googleGetReview(token, r.externalName!, f))?.reply;
  if (online && !sameReply(online.text, text)) throw new AutopublishError(changed);
  // Refusée ou déjà retirée chez Google : rien n'y est visible, le retrait reste sans danger.
  await deleteReply(token, r.externalName!, f).catch(async (e) => {
    // Coupure après l'envoi : la réponse est peut-être déjà retirée (C21-266).
    const brut = peutEtreFait(e)
      ? await googleGetReview(token, r.externalName!, f).catch(logged("Google : relecture de la réponse", null))
      : null;
    const lu = brut && mapReview(brut);
    if (!lu || lu.reply) throw e;
  });
  const values = {
    status: "cancelled",
    rating: r.rating,
    text,
    scheduledFor: null,
    nextAttemptAt: null,
    lastError: REMOVED_BY_PERSON,
    blockedWords: null,
    replaces: null,
    googleReplyState: "DELETED",
    updatedAt: now,
  };
  await noterApresGoogle(dbx, async (tx) => {
    // Avis supprimé pendant l'appel à Google : la réponse y est retirée, il ne reste rien à mettre à jour ici.
    if ((await reserverAvis(tx, ctx.organizationId, [reviewId])).size) {
      await tx
        .update(V)
        .set({ replyText: null, repliedAt: null, repliedBy: null, replyOrigin: null })
        .where(and(eq(V.id, r.id), eq(V.organizationId, ctx.organizationId), eq(V.replyText, text)));
      // Une modification demandée par un collègue pendant l'appel reste prévue.
      await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId: r.establishmentId, reviewId, ...values })
        .onConflictDoUpdate({
          target: P.reviewId,
          set: values,
          setWhere: sql`${P.status} NOT IN ('scheduled', 'publishing', 'blocked', 'failed')`,
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.reply_withdrawn",
      entityType: "review",
      entityId: reviewId,
      before: { reply: text, origin: r.replyOrigin },
    });
  });
}

/** Publier au prochain passage du planificateur (mêmes contrôles qu'une publication automatique). */
export async function publishNow(
  ctx: AccessContext,
  reviewId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Empreinte de la réponse affichée : un texte réécrit par un collègue ne part pas sans être relu. */
  vue = "",
) {
  const p = await loadPublication(ctx, reviewId, dbx);
  if (p.status !== "scheduled") throw new AutopublishError("Seule une réponse prévue peut être avancée.");
  if (vue && vue !== versionTexte(p.text)) throw new AutopublishError(CHANGE_AVANT_ENVOI);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({ nextAttemptAt: now, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "scheduled"), vue ? eq(P.text, p.text) : undefined))
      .returning({ id: P.id });
    if (!done) {
      const reste = await loadPublication(ctx, reviewId, tx as unknown as DB);
      throw new AutopublishError(reste.status === "scheduled" ? CHANGE_AVANT_ENVOI : ALREADY_LEFT);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_now",
      entityType: "review",
      entityId: reviewId,
    });
  });
}

/** Publications des avis donnés (badges de la liste et de la fiche). */
export async function publicationsFor(ctx: AccessContext, reviewIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  if (!reviewIds.length) return new Map<string, Pub>();
  const rows = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.reviewId, reviewIds)));
  return new Map(rows.filter((r) => canAccessEstablishment(ctx, r.establishmentId)).map((r) => [r.reviewId, r]));
}
