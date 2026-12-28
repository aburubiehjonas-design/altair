/**
 * Marketing arrêté ou en attente d'un geste, que plus aucune notification ne redit : lu par « Aujourd'hui » du module et par
 * « À faire » de l'accueil (C08-256), pour que les deux disent la même chose.
 */
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance/money";
import { addDaysIso } from "@/lib/reputation/fiche";
import { adsOverview } from "@/lib/services/marketing/ads";
import { closingSoon } from "@/lib/services/marketing/post-facts";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getSocialAuto } from "@/lib/services/marketing/social-auto";
import { xhsPhotosManquantes } from "@/lib/services/marketing/xiaohongshu";
import { activeCtx } from "@/lib/services/marketing/google-posts-brouillons";

export interface PausedAutomatics {
  /** Réponses automatiques aux avis en pause. */
  replies: boolean;
  /** Actualités Google : publication en pause, ou plus rien de préparé. */
  posts: "pause" | "arretees" | null;
}

/**
 * Publications automatiques Google mises en pause par ALTAIR (tour 67), souvent parce que la personne qui les avait activées
 * est partie : une seule notification le disait, puis les avis restaient sans réponse sans aucun rappel.
 */
export async function pausedAutomatics(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<PausedAutomatics> {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const A = schema.reviewAutopublish,
    S = schema.googlePostSettings;
  const [[replies], [posts]] = await Promise.all([
    dbx
      .select({ levels: A.levels })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          eq(A.establishmentId, establishmentId),
          isNotNull(A.pausedReason),
        ),
      ),
    dbx
      .select({ updatedBy: S.updatedBy, autopublish: S.autopublish, pausedReason: S.pausedReason })
      .from(S)
      .where(
        and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, establishmentId), eq(S.enabled, true)),
      ),
  ]);
  // Compte parti ou supprimé : plus aucune actualité n'est préparée, même à valider (tour 68).
  const stopped = posts && !(await activeCtx(posts.updatedBy, ctx.organizationId, establishmentId, dbx));
  return {
    // Tout décoché depuis : la personne répond elle-même, il n'y a rien à reprendre.
    replies: !!replies && Object.values(replies.levels).some((l) => l.enabled),
    posts: stopped ? "arretees" : posts?.autopublish && posts.pausedReason ? "pause" : null,
  };
}

export interface SocialAutoStopped {
  /** Réglées pour partir seules, mais leur auteur n'a plus accès : chacune attend un accord. */
  approval: boolean;
  /** Aucune photo : rien ne se prépare. */
  photos: boolean;
  href: string;
}

/**
 * Publications automatiques Instagram et Facebook (tour 102) : même règle que les actualités Google, dont l'arrêt était dit
 * alors que le leur ne l'était nulle part. Null si tout part comme réglé, ou si rien n'est automatique.
 */
export async function socialAutoStopped(
  ctx: AccessContext,
  establishmentId: string,
  now: Date,
  dbx: DB = defaultDb,
): Promise<SocialAutoStopped | null> {
  assertPermission(ctx, "marketing.view");
  const a = await getSocialAuto(ctx, establishmentId, now, dbx);
  // Tout mis en pause exprès : rien n'est arrêté par surprise (CA04-14).
  if (!a.enabled || a.paused || (a.hasPhoto && !a.approvalForced)) return null;
  const network = a.networks.includes("instagram") ? "instagram" : "facebook";
  return {
    approval: a.approvalForced,
    photos: !a.hasPhoto,
    href: `/${network}/${a.hasPhoto ? "automatique" : "photos"}?e=${establishmentId}`,
  };
}

/**
 * Xiaohongshu (tour 69) : la personne publie elle-même. Un seul rappel partait à l'heure prévue ; manqué, la publication
 * restait prête sans que rien ne le redise. De même (tour 71) pour celle restée à valider ou retenue après son heure, et
 * pour celle programmée sur le site officiel : tant que personne ne confirme sa parution, ses chiffres ne peuvent pas être notés.
 */
export async function xhsWaiting(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const X = schema.xiaohongshuPosts,
    F = schema.xiaohongshuProfiles;
  const rows = await dbx
    .select({ id: X.id, status: X.status, at: X.scheduledAt })
    .from(X)
    // Compte délié : rien à publier tant qu'il n'est pas relié de nouveau.
    .innerJoin(
      F,
      and(eq(F.organizationId, X.organizationId), eq(F.establishmentId, X.establishmentId), isNotNull(F.accountKey)),
    )
    .where(
      and(
        eq(X.organizationId, ctx.organizationId),
        eq(X.establishmentId, establishmentId),
        inArray(X.status, ["prete", "a_valider", "programmee"]),
      ),
    )
    .orderBy(asc(X.scheduledAt));
  return {
    due: rows.filter((r) => r.status === "prete" && r.at <= now),
    toApprove: rows.filter((r) => r.status === "a_valider" && r.at >= now).length,
    held: rows.filter((r) => r.status === "a_valider" && r.at < now).length,
    toConfirm: rows.filter((r) => r.status === "programmee" && r.at <= now),
    noPhoto: await xhsPhotosManquantes(ctx, establishmentId, dbx),
  };
}

/** Annonces Meta qui tournent encore : une dépense lue hier ou aujourd'hui. */
export const adsRunning = (days: readonly { day: string; spend: string }[], today: string) =>
  days.some((d) => d.day >= addDaysIso(today, -1) && !Money.of(d.spend).isZero());

/** Annonces payées pendant des congés d'au moins trois jours (C04-295) : la fermeture concernée, sinon null. */
export async function adsWhileClosed(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const away = await closingSoon(ctx.organizationId, establishmentId, today, dbx);
  if (!away) return null;
  return adsRunning((await adsOverview(ctx, establishmentId, today, dbx, now)).meta.days, today) ? away : null;
}
