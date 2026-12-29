/** Avis Google : un avis lu chez Google, écrit une seule fois dans ALTAIR. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { mapReview } from "@/lib/google/business";
import { seriousTopics } from "@/lib/reputation/avis-grave";
import { reviewFingerprint } from "@/lib/reputation/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { type NewGoogleReview, type WithdrawnReply } from "@/lib/services/marketing/avis-auto-programmation";
import { type GoogleSyncResult, type Tx } from "@/lib/services/marketing/google-connection";
import { cancelPending, replyRemoved, reviewRewritten } from "@/lib/services/marketing/google-avis-changements";

const V = schema.reviews;

type AvisLu = NonNullable<ReturnType<typeof mapReview>>;
/** Une lecture en cours : ce qui est compté, et les avis à traiter une fois tous écrits. */
export interface Passe {
  tx: Tx;
  ctx: AccessContext;
  establishmentId: string;
  now: Date;
  result: GoogleSyncResult;
  inserted: { id: string; rating: number; reviewedOn: string; source: string }[];
  fresh: NewGoogleReview[];
  /** Réponses demandées par une personne, retirées parce que le client a changé sa note. */
  withdrawn: WithdrawnReply[];
  /** Avis dont le changement vient d'être dit (C16-299). */
  told: Set<string>;
}
type Reponse = Partial<Pick<typeof V.$inferInsert, "replyText" | "repliedAt" | "repliedBy" | "replyOrigin">>;

export async function enregistrerAvis(passe: Passe, g: AvisLu) {
  const { tx, ctx, establishmentId, result, inserted, fresh } = passe;
  const reply: Reponse = g.reply
    ? { replyText: g.reply.text, repliedAt: g.reply.at, repliedBy: null, replyOrigin: "google" }
    : {};
  const [same] = await tx
    .select()
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, establishmentId),
        eq(V.source, "google"),
        eq(V.externalId, g.externalId),
      ),
    );
  if (same) return avisRelu(passe, g, same, reply);
  // Avis saisi ou importé à la main (même contenu) : rattaché, sans doublon.
  const fp = reviewFingerprint({
    source: "google",
    reviewedOn: g.reviewedOn,
    rating: g.rating,
    author: g.author,
    text: g.text,
  });
  const [manual] = await tx
    .select()
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, establishmentId),
        eq(V.fingerprint, fp),
        isNull(V.externalId),
      ),
    );
  if (manual) {
    await tx
      .update(V)
      .set({
        externalId: g.externalId,
        externalName: g.externalName,
        externalUpdatedAt: g.externalUpdatedAt,
        photos: g.photos,
        ...(g.reply && !manual.replyText ? reply : {}),
      })
      .where(eq(V.id, manual.id));
    result.linked++;
    // Avis récent déjà noté à la main : il a droit à la réponse automatique comme les autres, sauf réponse déjà donnée.
    fresh.push({
      id: manual.id,
      rating: g.rating,
      author: g.author,
      text: g.text,
      createdAt: g.createdAt,
      // Confié à quelqu'un : c'est cette personne qui répond.
      hasReply: !!(g.reply || manual.replyText || manual.assignedBy),
    });
    return;
  }
  // Nouvel avis : empreinte propre à l'identifiant Google (deux avis anonymes identiques le même jour restent distincts).
  const [r] = await tx
    .insert(V)
    .values({
      organizationId: ctx.organizationId,
      establishmentId,
      source: "google",
      reviewedOn: g.reviewedOn,
      rating: g.rating,
      author: g.author,
      text: g.text,
      fingerprint: `google:${g.externalId}`,
      externalId: g.externalId,
      externalName: g.externalName,
      externalUpdatedAt: g.externalUpdatedAt,
      photos: g.photos,
      createdBy: ctx.userId,
      ...reply,
    })
    .onConflictDoNothing()
    .returning({ id: V.id, rating: V.rating, reviewedOn: V.reviewedOn, source: V.source });
  if (!r) return;
  result.added++;
  inserted.push(r);
  fresh.push({
    id: r.id,
    rating: g.rating,
    author: g.author,
    text: g.text,
    createdAt: g.createdAt,
    hasReply: !!g.reply,
  });
}

/** Avis déjà lu : ce que le client ou le restaurant a changé chez Google depuis. */
async function avisRelu(
  { tx, ctx, establishmentId, now, result, fresh, withdrawn, told }: Passe,
  g: AvisLu,
  same: typeof V.$inferSelect,
  reply: Reponse,
) {
  const changed =
    same.rating !== g.rating ||
    same.text !== g.text ||
    same.author !== g.author ||
    same.externalUpdatedAt?.getTime() !== g.externalUpdatedAt.getTime();
  const copyReply = !!g.reply && !same.replyText;
  // Réponse changée directement sur Google depuis celle qu'ALTAIR connaît : la version en ligne fait foi.
  const newerReply =
    !!g.reply &&
    !!same.replyText &&
    (same.replyOrigin === "auto" || same.replyOrigin === "google") &&
    same.replyText !== g.reply.text &&
    (!same.repliedAt || g.reply.at > same.repliedAt);
  // Photo ajoutée, retirée ou remplacée par le client : l'adresse enregistrée suit celle de Google.
  const photoKey = (l: typeof g.photos | null) => JSON.stringify((l ?? []).map((x) => [x.url, x.label, x.video]));
  const newPhotos = photoKey(g.photos) !== photoKey(same.photos);
  if (!g.reply && same.replyText) await replyRemoved(tx, same, now);
  if (!changed && !copyReply && !newerReply && !newPhotos) return;
  await tx
    .update(V)
    .set({
      rating: g.rating,
      text: g.text,
      author: g.author,
      externalUpdatedAt: g.externalUpdatedAt,
      externalName: g.externalName ?? same.externalName,
      photos: g.photos,
      ...(copyReply || newerReply ? reply : {}),
    })
    .where(eq(V.id, same.id));
  // Sujet sensible (hygiène, intoxication…) ajouté par le client dans un avis déjà lu.
  const known = new Set(seriousTopics(same.rating, same.text));
  const topics = seriousTopics(g.rating, g.text).filter((t) => !known.has(t));
  if (
    (same.rating !== g.rating || topics.length) &&
    (await reviewRewritten(tx, ctx.organizationId, establishmentId, same.id, {
      from: same.rating,
      to: g.rating,
      topics,
      answered: !!(same.replyText || g.reply),
      settled: !!g.reply && g.reply.at > g.externalUpdatedAt,
    }))
  )
    told.add(same.id);
  if (copyReply) await cancelPending(tx, same.id, now);
  else if ((same.rating !== g.rating || same.text !== g.text) && !same.replyText) {
    // Avis réécrit, même note : seule la réponse prévue par ALTAIR est refaite (un avis devenu sensible est retenu) ;
    // celle qu'une personne a relue reste.
    // Note modifiée chez Google : la réponse prévue (rédigée pour l'ancienne note) est retirée, puis refaite pour la nouvelle
    // note (modèle, mots interdits, délai du niveau) si ce niveau est activé.
    const gone = await tx
      .delete(schema.reviewPublications)
      .where(
        and(
          eq(schema.reviewPublications.reviewId, same.id),
          eq(schema.reviewPublications.organizationId, ctx.organizationId),
          inArray(schema.reviewPublications.status, ["scheduled", "failed", "blocked"]),
          same.rating === g.rating ? isNull(schema.reviewPublications.requestedBy) : undefined,
        ),
      )
      .returning();
    if (gone.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: same.rating === g.rating ? "review.autopublish_text_changed" : "review.autopublish_rating_changed",
        entityType: "review",
        entityId: same.id,
        before: { rating: gone[0]!.rating, status: gone[0]!.status },
        after: { rating: g.rating },
      });
    for (const p of gone)
      if (p.requestedBy)
        withdrawn.push({ reviewId: same.id, text: p.text, requestedBy: p.requestedBy, from: p.rating, to: g.rating });
    // Nouvelle note : elle a droit à la réponse de son niveau, même si l'ancienne n'en prévoyait aucune (3 ★ passé à 5 ★).
    // Une réponse déjà traitée (annulée par une personne, publiée) garde sa ligne : rien n'est prévu une seconde fois.
    // Avis confié à quelqu'un : c'est cette personne qui répond (C04-294).
    if (gone.length || same.rating !== g.rating)
      fresh.push({
        id: same.id,
        rating: g.rating,
        author: g.author,
        text: g.text,
        createdAt: g.createdAt,
        changedAt: g.externalUpdatedAt,
        hasReply: !!same.assignedBy,
      });
  }
  result.updated++;
}
