/**
 * Réseaux sociaux : publication planifiée sur Instagram et Facebook à partir des visuels du Studio.
 * - Calendrier des publications (programmées à la main ou générées automatiquement), validation, annulation, nouvel essai.
 * - Publications automatiques : `social-auto.ts`.
 * - Publication par l'API Graph de Meta, seulement si la connexion de l'établissement est vérifiée. Sans accès Meta
 *   (cas actuel), rien n'est publié : la publication reste « planifiée, en attente d'accès » pendant 24 h, puis passe en
 *   échec : elle ne part jamais avec des jours de retard.
 * - Statistiques lues chez Meta (Figures ; « Donnée manquante » tant que rien n'est lu).
 * Droits : `marketing.view` (voir), `marketing.manage` (programmer, valider, régler), `connect.manage` (connexion Meta).
 * Aucune publication pour une organisation de démonstration ou suspendue.
 */
import { stillToApprove } from "@/lib/services/marketing/social-suivi";
import { PUBLICATION_TROP_LOIN, publicationTropLoin } from "@/lib/format/date-lointaine";
import { type PgUpdateSetSource } from "drizzle-orm/pg-core";
import { and, eq, sql, inArray, gte, isNull, ne, or, lt, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { formatOf, isTemplate, missingFields } from "@/lib/studio/rules";
import { parseContent } from "@/lib/studio/content-schema";
import {
  isHHMM,
  parisInstant,
  type SocialNetwork,
  isNetwork,
  type PostKind,
  captionProblems,
  isRenderFormat,
  isPostableFormat,
  isPostKind,
  mediaCountProblem,
  EDITABLE_STATUSES,
  type SocialStatus,
  addDaysIso,
  parisDay,
  parisTime,
  statFigures,
  SOCIAL_SOURCES,
} from "@/lib/social/rules";
import { encoreVisible } from "@/lib/services/marketing/deja-annonce";
import { versionPublication, CHANGE_AVANT_SAISIE, CHANGE_AVANT_ENVOI } from "@/lib/marketing/version-vue";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { CLOSED_THAT_DAY, postWarningsUnchecked } from "@/lib/services/marketing/social-insights";
import { reasonToReread, VALIDATE_AGAIN } from "@/lib/services/marketing/post-facts";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { raisonLisible } from "@/lib/errors";
import { readyVideo, tenirVideo } from "@/lib/services/marketing/social-video";
import {
  getPostRow,
  V,
  SocialError,
  type Tx,
  P,
  isUuid,
  newToken,
  M,
  PHOTO_MIMES,
  SANS_DOUTE,
  SENDING,
  doute,
  postCols,
} from "@/lib/services/marketing/social-commun";
import { renderPendingImages } from "@/lib/services/marketing/social-images";

export async function getPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const r = await getPostRow(ctx, id, dbx);
  const visual = r.visualId
    ? ((
        await dbx
          .select({ id: V.id, title: V.title, template: V.template, format: V.format })
          .from(V)
          .where(and(eq(V.id, r.visualId), eq(V.organizationId, ctx.organizationId)))
      )[0] ?? null)
    : null;
  const V2 = schema.socialVideos;
  const [video] =
    r.kind === "reel" && r.videoId
      ? await dbx
          .select({
            fileName: V2.fileName,
            seconds: V2.seconds,
            size: V2.size,
            status: V2.status,
            token: V2.publicToken,
          })
          .from(V2)
          .where(and(eq(V2.id, r.videoId), eq(V2.organizationId, ctx.organizationId)))
      : [];
  return { ...r, visual, video: video ?? null };
}

/** « 2026-12-01T11:30 » (heure de Paris, champ datetime-local) → instant. */
export function parseLocalDateTime(v: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(v.trim());
  if (!m || !isHHMM(m[2])) throw new SocialError("Date et heure de publication invalides.");
  return parisInstant(m[1]!, m[2]!);
}

const networksOf = (a: unknown): SocialNetwork[] => {
  const n = [...new Set(Array.isArray(a) ? a : [])].filter(isNetwork);
  if (!n.length) throw new SocialError("Choisissez au moins un réseau.");
  return n;
};
function checkCaption(caption: string, networks: SocialNetwork[], kind: PostKind = "post") {
  const p = captionProblems(caption, networks, kind);
  if (p.length) throw new SocialError(p.join(" "));
  return caption.trim();
}

export type ScheduleInput = {
  visualId: string;
  networks: string[];
  caption: string;
  scheduledAt: string;
  kind?: string;
};

/**
 * Double clic, deux onglets (tour 6 Marketing) ou nouvel essai après une réponse perdue par le réseau (appli MARKETING,
 * tour 28) : la même publication, enregistrée depuis moins de 10 minutes, partirait deux fois sur Instagram ou Facebook.
 * Verrou par établissement puis refus, même si la première est déjà en ligne. Sans texte (story), ce sont la photo, la vidéo
 * ou le visuel qui sont comparés.
 */
async function refuseTwinPost(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  post: {
    kind: PostKind;
    caption: string;
    networks: string[];
    mediaIds?: string[];
    videoId?: string;
    visualId?: string;
  },
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`social_post:${establishmentId}`}))`);
  const recent = await tx
    .select({
      networks: P.networks,
      status: P.status,
      kind: P.kind,
      mediaIds: P.mediaIds,
      videoId: P.videoId,
      visualId: P.visualId,
    })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, establishmentId),
        eq(P.caption, post.caption),
        inArray(P.status, ["planifie", "a_valider", "publie", "partiel"]),
        // Retirée à l'instant (mauvaise photo) : la refaire avec le même texte n'est pas un doublon (C04-385).
        encoreVisible,
        gte(P.createdAt, sql`now() - interval '10 minutes'`),
      ),
    );
  const twin = recent.find(
    (r) =>
      [...r.networks].sort().join() === [...post.networks].sort().join() &&
      (post.caption.trim() !== "" ||
        (r.kind === post.kind &&
          (r.mediaIds ?? []).join() === (post.mediaIds ?? []).join() &&
          r.videoId === (post.videoId ?? null) &&
          r.visualId === (post.visualId ?? null))),
  );
  if (twin)
    throw new SocialError(
      `Cette publication est déjà ${twin.status === "publie" || twin.status === "partiel" ? "partie" : "prévue"} (enregistrée à l'instant) : rien n'est ajouté.`,
    );
}

/** Programme la publication d'un visuel du Studio (planifiée directement : la personne qui programme valide). */
export async function schedulePost(
  ctx: AccessContext,
  input: ScheduleInput,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(input.visualId)) throw new SocialError("Visuel introuvable.", { code: "introuvable" });
  const [v] = await dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      template: V.template,
      format: V.format,
      content: V.content,
      hasPhoto: sql<boolean>`${V.photo} IS NOT NULL`,
    })
    .from(V)
    .where(and(eq(V.id, input.visualId), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new SocialError("Visuel introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const kind: PostKind = input.kind === "story" ? "story" : "post";
  if (kind === "story" ? !isRenderFormat(v.format) : !isPostableFormat(v.format))
    throw new SocialError(
      `Le format « ${formatOf(v.format).label} » ne se publie pas dans le fil : choisissez le format carré, portrait ou Facebook dans le Studio.`,
    );
  if (!isTemplate(v.template)) throw new SocialError("Modèle invalide.");
  const missing = missingFields(parseContent(v.template, v.content), v.hasPhoto);
  if (missing.length) throw new SocialError(`Visuel incomplet : ${missing.join(", ")}.`);
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, kind);
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  if (publicationTropLoin(at, now)) throw new SocialError(PUBLICATION_TROP_LOIN);
  const id = await dbx.transaction(async (tx) => {
    await refuseTwinPost(tx, ctx, v.establishmentId, { kind, caption, networks, visualId: v.id });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        visualId: v.id,
        source: "manuel",
        kind,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        imageFormat: v.format,
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { visualId: v.id, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
  // Image dessinée tout de suite par le serveur quand c'est possible (sinon par le navigateur à l'ouverture du calendrier).
  await renderPendingImages(dbx, { postId: id }).catch((e) => console.error("[réseaux sociaux] dessin", e));
  return id;
}

export type PhotoPostInput = {
  establishmentId: string;
  mediaIds: string[];
  kind: string;
  networks: string[];
  caption: string;
  scheduledAt: string;
};

/** Programme une publication à partir de photos de la photothèque : photo, carrousel (2 à 10) ou story. */
export async function schedulePhotoPost(
  ctx: AccessContext,
  input: PhotoPostInput,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!isPostKind(input.kind) || input.kind === "reel") throw new SocialError("Type de publication invalide.");
  const kind = input.kind;
  const ids = [...new Set(input.mediaIds)].filter(isUuid);
  const pb = ids.length ? mediaCountProblem(kind, ids.length) : "Choisissez au moins une photo.";
  if (pb) throw new SocialError(pb);
  const found = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        inArray(M.id, ids),
        isNull(M.archivedAt),
        inArray(M.mime, PHOTO_MIMES),
        ne(M.source, "produit"),
        or(isNull(M.establishmentId), eq(M.establishmentId, e.id)),
      ),
    );
  if (found.length !== ids.length)
    throw new SocialError("Photo introuvable dans la photothèque de l'établissement.", { code: "introuvable" });
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, kind);
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  if (publicationTropLoin(at, now)) throw new SocialError(PUBLICATION_TROP_LOIN);
  return dbx.transaction(async (tx) => {
    await refuseTwinPost(tx, ctx, e.id, { kind, caption, networks, mediaIds: ids });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        source: "manuel",
        kind,
        mediaIds: ids,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { kind, mediaIds: ids, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
}

/**
 * Publication d'une campagne de groupe (v0.638) : une photo partagée de la photothèque, « à valider » par
 * l'établissement (qui peut modifier le texte avant), jamais publiée sans cette validation.
 */
export async function draftCampaignSocialPost(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    mediaId: string;
    networks: string[];
    caption: string;
    scheduledAt: Date;
    campaignId: string;
  },
  dbx: DB | Tx = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx as DB);
  const [m] = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.id, input.mediaId),
        isNull(M.archivedAt),
        inArray(M.mime, PHOTO_MIMES),
        ne(M.source, "produit"),
        or(isNull(M.establishmentId), eq(M.establishmentId, input.establishmentId)),
      ),
    );
  if (!m) throw new SocialError("Photo introuvable dans la photothèque de l'établissement.");
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, "post");
  const r = await dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        source: "campagne",
        sourceKey: input.campaignId,
        kind: "post",
        mediaIds: [m.id],
        networks,
        caption,
        scheduledAt: input.scheduledAt,
        status: "a_valider",
        publicToken: newToken(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_campaign_draft",
      entityType: "social_post",
      entityId: r!.id,
      after: { establishmentId: input.establishmentId, campaignId: input.campaignId, networks },
    });
    return r;
  });
  return r!.id;
}

/** Programme une vidéo (reel Instagram et/ou vidéo Facebook, v0.637) envoyée et vérifiée (`social-video.ts`). */
export async function scheduleVideoPost(
  ctx: AccessContext,
  input: { establishmentId: string; videoId: string; networks: string[]; caption: string; scheduledAt: string },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  let video;
  try {
    video = await readyVideo(ctx, input.videoId, e.id, dbx);
  } catch (err) {
    throw new SocialError(raisonLisible(err, "Vidéo introuvable."));
  }
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, "reel");
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  if (publicationTropLoin(at, now)) throw new SocialError(PUBLICATION_TROP_LOIN);
  return dbx.transaction(async (tx) => {
    if (!(await tenirVideo(tx, ctx.organizationId, video.id)))
      throw new SocialError("La vidéo a été effacée : envoyez-la de nouveau.");
    await refuseTwinPost(tx, ctx, e.id, { kind: "reel", caption, networks, videoId: video.id });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        source: "manuel",
        kind: "reel",
        videoId: video.id,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { kind: "reel", videoId: video.id, seconds: video.seconds, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
}

/** Modifie la légende, les réseaux ou la date d'une publication non publiée. */
export async function updatePost(
  ctx: AccessContext,
  id: string,
  input: { networks: string[]; caption: string; scheduledAt: string },
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string,
) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!EDITABLE_STATUSES.includes(before.status as SocialStatus))
    throw new SocialError("Cette publication n'est plus modifiable.");
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, isPostKind(before.kind) ? before.kind : "post");
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() !== before.scheduledAt.getTime() && at.getTime() < now.getTime() - 60_000)
    throw new SocialError("La date de publication est passée.");
  if (at.getTime() !== before.scheduledAt.getTime() && publicationTropLoin(at, now))
    throw new SocialError(PUBLICATION_TROP_LOIN);
  if (vue && vue !== versionPublication(before)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    if (versionPublication({ ...before, networks, caption, scheduledAt: at }) === versionPublication(before)) return;
    throw new SocialError(CHANGE_AVANT_SAISIE);
  }
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({
        networks,
        caption,
        scheduledAt: at,
        status: before.status === "echec" ? "planifie" : before.status,
        attempts: 0,
        ...(before.status === "echec" ? { external: SANS_DOUTE } : {}),
        lastError: null,
        // Corrigée par une personne : elle l'a relue, les réglages automatiques ne la reprennent plus.
        ...(before.status === "planifie"
          ? { approvedBy: sql`coalesce(${P.approvedBy}, ${ctx.userId})`, approvedAt: new Date() }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.status, before.status),
          eq(P.organizationId, ctx.organizationId),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done) throw new SocialError(vue ? CHANGE_AVANT_SAISIE : "Cette publication n'est plus modifiable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_update",
      entityType: "social_post",
      entityId: before.id,
      before: { networks: before.networks, scheduledAt: before.scheduledAt.toISOString(), captionChanged: false },
      after: { networks, scheduledAt: at.toISOString(), captionChanged: caption !== before.caption },
    });
  });
}

/** Rien n'a bougé depuis la lecture `lu` (à la milliseconde : la précision des dates JavaScript). */
export const inchangee = (lu: Date) => sql`date_trunc('milliseconds', ${P.updatedAt}) = ${lu}`;

async function setStatus(
  ctx: AccessContext,
  id: string,
  from: SocialStatus[],
  to: SocialStatus,
  action: string,
  extra: PgUpdateSetSource<typeof P>,
  dbx: DB,
  vue?: string,
) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!from.includes(before.status as SocialStatus)) throw new SocialError(dejaFait("publication", before.status));
  if (vue && vue !== versionPublication(before)) throw new SocialError(CHANGE_AVANT_ENVOI);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({ status: to, updatedAt: new Date(), ...extra })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.organizationId, ctx.organizationId),
          eq(P.status, before.status),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done.length) throw new SocialError("La publication vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "social_post",
      entityId: before.id,
      before: { status: before.status },
      after: { status: to },
    });
  });
}

/**
 * Valide une publication générée automatiquement (mode « à valider »). Retenue pour un mot interdit, elle partait telle quelle
 * d'un simple « Valider » ; comme pour une actualité Google, le texte est à corriger d'abord (C04-362).
 */
export async function approvePost(ctx: AccessContext, id: string, dbx: DB = defaultDb, vue?: string) {
  assertPermission(ctx, "marketing.manage");
  const p = await getPostRow(ctx, id, dbx);
  const words = (await reputationPolicyFor(ctx, [p.establishmentId], dbx)).get(p.establishmentId)?.forbiddenWords ?? [];
  const bad = p.status === "a_valider" ? findForbiddenWords(p.caption, words) : [];
  if (bad.length)
    throw new SocialError(`Le texte contient un mot interdit : « ${bad[0]} ». Modifiez-le, puis validez.`);
  const why =
    p.status === "a_valider"
      ? await reasonToReread(
          {
            ...p,
            organizationId: ctx.organizationId,
            approvedBy: null,
            source: p.source === "fermeture" ? "horaires" : p.source,
            text: p.caption,
            scheduledFor: p.scheduledAt,
          },
          new Date(),
          dbx,
        )
      : null;
  if (why && !(vue && vue !== versionPublication(p))) {
    await dbx
      .update(P)
      .set({ lastError: why })
      .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId), eq(P.status, "a_valider")));
    throw new SocialError(`${why} ${VALIDATE_AGAIN}`);
  }
  await setStatus(
    ctx,
    id,
    ["a_valider"],
    "planifie",
    "social.post_approve",
    // La raison qui la retenait est levée par cet accord (C04-374).
    { approvedBy: ctx.userId, approvedAt: new Date(), lastError: null },
    dbx,
    vue,
  );
}

/**
 * Annule une publication pas encore parue. Déjà en ligne sur un réseau (nouvel essai en attente sur l'autre) : seul ce qui
 * reste est abandonné, la publication garde « Publiée en partie » car elle est bien visible.
 */
export async function cancelPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const p = await getPostRow(ctx, id, dbx);
  const online = p.networks.filter((n) => p.external[n]);
  // En train de partir, ou réponse de Meta perdue : « Publication annulée » laissait croire que rien n'était paru (C04-422).
  const peutEtre = p.networks.filter((n) => !p.external[n] && (p.external[doute(n)] || p.external[SENDING]?.id === n));
  await setStatus(
    ctx,
    id,
    ["a_valider", "planifie", "echec"],
    online.length ? "partiel" : "annule",
    "social.post_cancel",
    {},
    dbx,
  );
  return { online, peutEtre };
}
/** Nouvel essai après un échec, même partiel : un réseau déjà publié n'est jamais republié (compteur remis à zéro). */
export const retryPost = (ctx: AccessContext, id: string, dbx: DB = defaultDb) =>
  setStatus(
    ctx,
    id,
    ["echec", "partiel"],
    "planifie",
    "social.post_retry",
    { attempts: 0, lastError: null, external: SANS_DOUTE },
    dbx,
  );

/** Calendrier : publications des établissements choisis entre deux jours (heure de Paris, bornes incluses). */
export async function listPosts(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({ ...postCols, establishmentName: schema.establishments.name, visualTitle: V.title })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .leftJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.scheduledAt, parisInstant(from, "00:00")),
        lt(P.scheduledAt, parisInstant(addDaysIso(to, 1), "00:00")),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(500);
  const out = rows.map((r) => ({ ...r, day: parisDay(r.scheduledAt), time: parisTime(r.scheduledAt) }));
  // Anti-répétition (v0.164) : trop de publications le même jour, même sujet trop rapproché.
  const warnings = await postWarningsUnchecked(
    ctx.organizationId,
    out.filter((r) => r.status !== "annule" && r.status !== "publie"),
    dbx,
  );
  return out.map((r) => ({ ...r, warnings: warnings.get(r.id) ?? [] }));
}

/** Points à relire d'une publication à venir : répétition, date déjà passée dans le texte. Le jour fermé a sa propre alerte sur la page. */
export async function postWarnings(
  ctx: AccessContext,
  p: { id: string; establishmentId: string; scheduledAt: Date },
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, p.establishmentId, dbx);
  const w = await postWarningsUnchecked(ctx.organizationId, [{ ...p, day: parisDay(p.scheduledAt) }], dbx);
  return (w.get(p.id) ?? []).filter((x) => x !== CLOSED_THAT_DAY);
}

/** Nombre de publications à valider (pastille du menu). */
export async function pendingApprovalCount(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<number> {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return 0;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(P)
    .where(
      and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, establishmentIds), stillToApprove(now)),
    );
  return r?.n ?? 0;
}

/* ──────────────── Statistiques ──────────────── */

export async function socialStats(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  network: SocialNetwork | "all",
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  // Parue sur un seul des deux réseaux : l'autre n'a aucun chiffre à donner, rien ne « manque » de son côté (C04-195).
  const rows = (await listPosts(ctx, establishmentIds, from, to, dbx))
    .filter((r) => r.publishedAt)
    .map((r) => (r.status === "publie" ? r : { ...r, networks: r.networks.filter((n) => r.external[n]) }))
    .filter((r) => (network === "all" ? r.networks.length > 0 : r.networks.includes(network)));
  return { figures: statFigures(rows, { from, to }, network, now), posts: rows };
}

/** Libellé lisible de l'origine. */
export const sourceText = (s: string) => (SOCIAL_SOURCES as Record<string, string>)[s] ?? s;
