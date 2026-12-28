/**
 * Publication Facebook déjà en ligne : corriger son texte ou la retirer (appli MARKETING, tour 136). Une faute vue après la
 * parution obligeait à passer par Facebook. Photos et carrousels publiés par ALTAIR seulement : Facebook ne laisse une
 * application modifier que ses propres publications. Instagram ne permet ni l'un ni l'autre à une application pour le texte :
 * l'écran renvoie à l'application Instagram.
 */
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { CHANGE_AVANT_SAISIE, versionTexte } from "@/lib/marketing/version-vue";
import { facebookTexte, modifiableSurFacebook } from "@/lib/social/en-ligne";
import { deleteFacebookPost, updateFacebookPost, type MetaFetcher } from "@/lib/social/meta";
import { captionProblems } from "@/lib/social/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { SocialError, getPostRow } from "@/lib/services/marketing/social-commun";
import { metaMessage, requireConnection } from "@/lib/services/marketing/social-connexion";

const P = schema.socialPosts;

/** Publication visible sur la page Facebook reliée aujourd'hui, avec l'accès de cette page. */
async function enLigne(ctx: AccessContext, id: string, dbx: DB) {
  assertPermission(ctx, "marketing.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (!modifiableSurFacebook(p))
    throw new SocialError("Cette publication ne se modifie pas d'ici : rechargez la page, ou passez par Facebook.");
  const conn = await requireConnection(ctx, p.establishmentId, dbx);
  const postId = p.external.facebook!.id;
  if (!postId.startsWith(`${conn.pageId}_`))
    throw new SocialError("Cette publication est sur une autre page Facebook que celle reliée : passez par Facebook.");
  return { p, conn, postId };
}

export async function correctFacebookPost(
  ctx: AccessContext,
  id: string,
  text: string,
  /** Empreinte du texte affiché : la correction d'un collègue n'est jamais remplacée sans être lue. */
  vue = "",
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  const { p, conn, postId } = await enLigne(ctx, id, dbx);
  const message = text.replace(/\r\n?/g, "\n").trim();
  if (!message) throw new SocialError("Le texte est vide : retirez plutôt la publication.");
  const problems = captionProblems(message, ["facebook"], p.kind === "carrousel" ? "carrousel" : "post");
  if (problems.length) throw new SocialError(problems.join(" "));
  const avant = facebookTexte(p);
  if (message === avant.trim()) return false;
  if (vue && vue !== versionTexte(avant)) throw new SocialError(CHANGE_AVANT_SAISIE);
  try {
    await updateFacebookPost(conn, postId, message, fetcher);
  } catch (e) {
    throw metaMessage(e);
  }
  await dbx.transaction(async (tx) => {
    // La légende reste celle d'Instagram quand la publication est aussi là-bas : seul le texte de Facebook a changé.
    await tx
      .update(P)
      .set({ external: sql`jsonb_set(${P.external}, '{facebook,texte}', to_jsonb(${message}::text), true)` })
      .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), sql`${P.external} ? 'facebook'`));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.facebook_correct",
      entityType: "social_post",
      entityId: p.id,
      before: { text: avant },
      after: { text: message },
    });
  });
  return true;
}

export async function removeFacebookPost(
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  const { p, conn, postId } = await enLigne(ctx, id, dbx);
  try {
    await deleteFacebookPost(conn, postId, fetcher);
  } catch (e) {
    throw metaMessage(e);
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(P)
      .set({
        external: sql`jsonb_set(${P.external}, '{facebook}', (${P.external}->'facebook') || jsonb_build_object('retiree', ${now.toISOString()}::text, 'parAltair', true))`,
      })
      .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), sql`${P.external} ? 'facebook'`));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.facebook_remove",
      entityType: "social_post",
      entityId: p.id,
      before: { text: facebookTexte(p), postId },
    });
  });
}
