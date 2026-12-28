/**
 * Actualité déjà sur la fiche Google : corriger son texte (appli MARKETING, tour 140). Une faute vue après la parution
 * obligeait à la retirer puis à la republier. Texte seulement : type, dates, bouton et photo gardent ce qui a été envoyé.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { logged } from "@/lib/fallback";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { getLocalPost, type GoogleFetcher, peutEtreFait, updateLocalPostText } from "@/lib/google/business";
import { isGone } from "@/lib/google/moderation";
import { CHANGE_AVANT_SAISIE, versionTexte } from "@/lib/marketing/version-vue";
import { writeAudit } from "@/lib/services/core/audit";
import { accessToken, noterApresGoogle, safeError } from "@/lib/services/marketing/google-connection";
import { checkContent } from "@/lib/services/marketing/google-posts";
import { GooglePostError, P, getPostRow, orgIsDemo } from "@/lib/services/marketing/google-posts-commun";

/** Vrai si Google a reçu un nouveau texte, faux s'il était déjà celui-là. */
export async function correctOnGoogle(
  ctx: AccessContext,
  id: string,
  text: string,
  /** Empreinte du texte affiché : la correction d'un collègue n'est jamais remplacée sans être lue. */
  vue = "",
  now = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<boolean> {
  assertPermission(ctx, "reviews.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (p.status !== "publie" || !p.googleName)
    throw new GooglePostError("Seule une actualité publiée sur Google peut être corrigée ici.");
  // Mêmes règles qu'avant l'envoi : longueur, mots interdits.
  const { summary } = await checkContent(ctx, p.establishmentId, { ...p, summary: text }, dbx);
  if (summary === p.summary) return false;
  if (vue && vue !== versionTexte(p.summary)) throw new GooglePostError(CHANGE_AVANT_SAISIE);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new GooglePostError("Organisation de démonstration : rien n'est envoyé à Google.");
  const token = await accessToken(ctx.organizationId, dbx, f, now).catch((e) => {
    throw new GooglePostError(safeError(e));
  });
  // Texte réservé avant l'envoi : deux corrections au même moment laissaient ici un texte et un autre sur Google (C21-262).
  const ecrire = (de: string, vers: string) =>
    dbx
      .update(P)
      .set({ summary: vers, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), eq(P.status, "publie"), eq(P.summary, de)))
      .returning({ id: P.id });
  if (!(await ecrire(p.summary, summary)).length) {
    // Double appui : la même correction est déjà en route.
    if ((await getPostRow(ctx, id, dbx)).summary === summary) return false;
    throw new GooglePostError(CHANGE_AVANT_SAISIE);
  }
  let state: string | null;
  try {
    state = await updateLocalPostText(token, p.googleName, summary, f).then(
      (g) => g.state,
      async (e) => {
        // Coupure après l'envoi : Google a peut-être pris le texte. Relu avant de dire « refusé » (C21-266).
        const lu = peutEtreFait(e)
          ? await getLocalPost(token, p.googleName!, f).catch(logged("Google : relecture de l'actualité", null))
          : null;
        if (lu?.summary?.trim() !== summary.trim()) throw e;
        return lu.state;
      },
    );
  } catch (e) {
    await ecrire(summary, p.summary); // Refusée par Google : l'ancien texte, toujours en ligne, revient.
    throw new GooglePostError(
      isGone(e) ? "Cette actualité n'est plus sur Google : reprenez son texte dans une nouvelle." : safeError(e),
    );
  }
  await noterApresGoogle(
    dbx,
    async (tx) => {
      const done = await tx
        .update(P)
        // Google relit le nouveau texte : son avis est suivi comme après une première publication.
        .set({ googleState: state ?? "PROCESSING", updatedAt: now })
        .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), eq(P.status, "publie")))
        .returning({ id: P.id });
      if (!done.length) return; // Retirée au même moment par un collègue : rien à noter.
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "google_post.correct",
        entityType: "google_post",
        entityId: p.id,
        before: { summary: p.summary },
        after: { summary },
      });
    },
    GooglePostError,
  );
  return true;
}
