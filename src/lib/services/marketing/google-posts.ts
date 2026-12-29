/**
 * Actualités Google (v0.133, ADR-144) : publications sur la fiche Google Business Profile de chaque établissement.
 *
 * - Rythme par établissement : jours précis de la semaine ou N par semaine (répartis par ALTAIR), à l'heure choisie (Paris).
 * - Brouillons préparés par ALTAIR quelques heures avant chaque créneau, à partir de faits réels (menu du jour et événements du
 *   Studio, fermetures du calendrier des réservations, plats les plus vendus, moments de l'année, beaux avis anonymisés) :
 *   texte proposé par l'IA (clé Anthropic de l'organisation, plafond mensuel commun) ou, à défaut, par modèle. Rien n'est inventé :
 *   une source sans donnée est ignorée ; un créneau sans aucune source reste vide.
 * - Validation par une personne (`reviews.manage`), ou publication automatique : DÉSACTIVÉE par défaut, activable seulement avec
 *   Google relié, fiche choisie, organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT ».
 * - Publication 8 h – 22 h (Paris), arrêt d'urgence des automatisations respecté, jamais en démonstration, mots interdits revérifiés
 *   juste avant l'envoi, 5 essais au plus (15 min, 1 h, 4 h, 12 h), jamais de doublon (réservation atomique, rapprochement d'une
 *   publication interrompue chez Google).
 * - Accès Google non accordé à ce jour (K-221, K-230) : tant que l'application Google n'est pas configurée ou le compte relié,
 *   rien n'est envoyé ; l'actualité reste « planifiée, en attente d'accès » sans consommer d'essai.
 * Droits : `reviews.view` (voir), `reviews.manage` (régler, rédiger, valider, publier). Chaque écriture est auditée.
 */
import { jourTropLoin, PUBLICATION_TROP_LOIN, publicationTropLoin } from "@/lib/format/date-lointaine";
import { eq, and, inArray, isNotNull, isNull, gte, lt, lte, asc, desc, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type GoogleFetcher, deleteLocalPost, peutEtreFait } from "@/lib/google/business";
import { isGone, isPostDeleted } from "@/lib/google/moderation";
import { inPublishHours, OUT_OF_HOURS } from "@/lib/google/publishing";
import {
  isTopic,
  isDay,
  type PostDraft,
  postProblems,
  EDITABLE,
  ECARTEE,
  canRestore,
  type GooglePostStatus,
} from "@/lib/google-posts/rules";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { parisDay, parisTime, parisInstant, addDaysIso, isHHMM } from "@/lib/social/rules";
import { versionActualite, CHANGE_AVANT_SAISIE, CHANGE_AVANT_ENVOI } from "@/lib/marketing/version-vue";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { accessToken, noterApresGoogle, safeError } from "@/lib/services/marketing/google-connection";
import {
  getPostRow,
  V,
  postCols,
  P,
  M,
  GooglePostError,
  forbiddenFor,
  newToken,
  type Tx,
  type PostRow,
  MAX_LATE_HOURS,
  orgIsDemo,
} from "@/lib/services/marketing/google-posts-commun";
import { chosenPhoto } from "@/lib/services/marketing/google-posts-visuels";
import { outdatedFacts } from "@/lib/services/marketing/google-posts-brouillons";
import { reasonToReread, VALIDATE_AGAIN } from "@/lib/services/marketing/post-facts";

export async function getGooglePost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await getPostRow(ctx, id, dbx);
  const [e] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const visual = r.visualId
    ? ((
        await dbx
          .select({ id: V.id, title: V.title })
          .from(V)
          .where(and(eq(V.id, r.visualId), eq(V.organizationId, ctx.organizationId)))
      )[0] ?? null)
    : null;
  return {
    ...r,
    establishmentName: e?.name ?? "",
    visual,
    day: parisDay(r.scheduledFor),
    time: parisTime(r.scheduledFor),
  };
}

/** Calendrier : actualités des établissements choisis entre deux jours (heure de Paris, bornes incluses). */
export async function listGooglePosts(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({ ...postCols, establishmentName: schema.establishments.name })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.scheduledFor, parisInstant(from, "00:00")),
        lt(P.scheduledFor, parisInstant(addDaysIso(to, 1), "00:00")),
      ),
    )
    .orderBy(asc(P.scheduledFor))
    .limit(500);
  return rows.map((r) => ({ ...r, day: parisDay(r.scheduledFor), time: parisTime(r.scheduledFor) }));
}

/** Arrêtée : bloquée, ou en échec sans nouvel essai prévu. Même règle sur « Aujourd'hui » et sur la page Actualités. */
export const isStoppedGooglePost = (p: { status: string; nextAttemptAt: Date | null }) =>
  p.status === "bloque" || (p.status === "echec" && !p.nextAttemptAt);

/** Deux passages du planificateur : avant, l'actualité est seulement sur le point de partir. */
const WAITING_AFTER_MS = 30 * 60_000;

/** Actualités lues au plus dans chaque partie de la file. */
export const QUEUE_MAX = 100;

/**
 * File : actualités à valider, en échec ou bloquées (toutes dates), et planifiées dont l'heure est passée (celles d'hier, en attente
 * de Google, n'étaient plus dans le calendrier) ; QUEUE_MAX au plus dans chaque partie. Lues à part : dans un
 * groupe de nombreux restaurants, les échecs ne prennent pas la place des actualités à valider. Les échecs récents d'abord.
 */
export async function googlePostQueue(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reviews.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const read = (side: SQL | undefined, order: SQL) =>
    dbx
      .select({ ...postCols, establishmentName: schema.establishments.name })
      .from(P)
      .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
      .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, establishmentIds), side))
      .orderBy(order)
      .limit(QUEUE_MAX);
  const parts = await Promise.all([
    read(eq(P.status, "brouillon"), asc(P.scheduledFor)),
    read(and(eq(P.status, "echec"), isNotNull(P.nextAttemptAt)), asc(P.scheduledFor)),
    read(or(eq(P.status, "bloque"), and(eq(P.status, "echec"), isNull(P.nextAttemptAt))), desc(P.scheduledFor)),
    read(
      and(eq(P.status, "planifie"), lte(P.nextAttemptAt, new Date(now.getTime() - WAITING_AFTER_MS))),
      asc(P.scheduledFor),
    ),
  ]);
  return parts.flat().map((r) => ({ ...r, day: parisDay(r.scheduledFor), time: parisTime(r.scheduledFor) }));
}

/**
 * Actualités dont l'heure est passée et qui attendent (compte à relier, fiche à choisir, arrêt d'urgence) : elles expirent un jour
 * après, et rien ne le disait avant l'alerte « non publiée à temps » (tour 176 de l'appli MARKETING). La nuit, rien n'attend.
 */
export async function waitingGooglePosts(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ id: string }[]> {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const since = new Date(now.getTime() - WAITING_AFTER_MS);
  if (!inPublishHours(now) || !inPublishHours(since)) return [];
  return dbx
    .select({ id: P.id })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        inArray(P.status, ["planifie", "echec"]),
        lte(P.nextAttemptAt, since),
      ),
    )
    .orderBy(asc(P.scheduledFor))
    .limit(QUEUE_MAX);
}

/** Actualités listées de chaque côté du calendrier. */
export const OUTSIDE_MAX = 200;

/**
 * Hors du calendrier de la page (tour 111 de l'appli MARKETING) : prévues après `to`, et publiées avant `from`. Sans elles, une
 * actualité programmée dans trois semaines ou une offre encore en ligne depuis deux mois n'était visible nulle part. Et
 * `dropped` : non publiées ou retirées, que l'alerte « non publiée à temps » annonce et dont le texte se reprend.
 */
export async function googlePostsOutside(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  if (!establishmentIds.length) return { later: [], older: [], dropped: [] };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const read = (side: SQL | undefined, order: SQL) =>
    dbx
      .select({ ...postCols, establishmentName: schema.establishments.name })
      .from(P)
      .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
      .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, establishmentIds), side))
      .orderBy(order)
      .limit(OUTSIDE_MAX);
  const today = parisDay(now);
  const [later, older, dropped] = await Promise.all([
    read(
      and(eq(P.status, "planifie"), gte(P.scheduledFor, parisInstant(addDaysIso(to, 1), "00:00"))),
      asc(P.scheduledFor),
    ),
    read(and(eq(P.status, "publie"), lt(P.scheduledFor, parisInstant(from, "00:00"))), desc(P.scheduledFor)),
    // Expirées, annulées ou retirées depuis 30 jours, sauf celles que le calendrier montre déjà (tour 114).
    read(
      and(
        inArray(P.status, ["expire", "annule", "retire"]),
        gte(P.updatedAt, new Date(now.getTime() - 30 * 86_400_000)),
        or(
          lt(P.scheduledFor, parisInstant(today, "00:00")),
          gte(P.scheduledFor, parisInstant(addDaysIso(to, 1), "00:00")),
        ),
      ),
      desc(P.updatedAt),
    ),
  ]);
  const dated = (rows: typeof later) =>
    rows.map((r) => ({ ...r, day: parisDay(r.scheduledFor), time: parisTime(r.scheduledFor) }));
  return { later: dated(later), older: dated(older), dropped: dated(dropped) };
}

/* Saisie : contenu d'une actualité (formulaire). */
const opt = (max: number, trop: string) =>
  z
    .string()
    .trim()
    .max(max, trop)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const contentSchema = z.object({
  topicType: z.string().refine(isTopic, "Type d'actualité invalide."),
  summary: z.string().transform((s) => s.replace(/\r\n/g, "\n").trim()),
  ctaType: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null),
  ctaUrl: opt(2000, "Lien du bouton trop long : 2 000 caractères au plus."),
  eventTitle: opt(200, "Titre trop long : 200 caractères au plus."),
  eventStartDate: opt(10, "Date de début invalide."),
  eventStartTime: opt(5, "Heure de début invalide."),
  eventEndDate: opt(10, "Date de fin invalide."),
  eventEndTime: opt(5, "Heure de fin invalide."),
  offerCoupon: opt(100, "Code promo trop long : 100 caractères au plus."),
  offerUrl: opt(2000, "Lien de l'offre trop long : 2 000 caractères au plus."),
  offerTerms: opt(2000, "Conditions trop longues : 2 000 caractères au plus. Rien n'est enregistré."),
});
export type GooglePostContent = z.input<typeof contentSchema>;

/** « 2026-12-01T10:00 » (heure de Paris) → instant. */
export function parseLocalDateTime(v: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec((v ?? "").trim());
  if (!m || !isDay(m[1]) || !isHHMM(m[2])) throw new GooglePostError("Date et heure de publication invalides.");
  return parisInstant(m[1]!, m[2]!);
}

/**
 * Heure où rien ne part : le réglage du rythme la refusait, pas une actualité écrite à la main. « Ce soir », prévue à 22 h 30,
 * paraissait le lendemain matin, ou expirait sans jamais partir (C04-378).
 */
function inHours(at: Date) {
  if (!inPublishHours(at)) throw new GooglePostError(OUT_OF_HOURS);
}

/** Un événement ou une offre déjà terminés le jour de la publication expireraient sans jamais partir : refusés tout de suite. */
function notAfterEvent(c: { topicType: string; eventEndDate: string | null; eventEndTime?: string | null }, at: Date) {
  if (c.eventEndDate && jourTropLoin(c.eventEndDate, at))
    throw new GooglePostError("La fin est dans plus de deux ans : vérifiez l'année.");
  if (outdatedFacts({ ...c, facts: null }, at))
    throw new GooglePostError(
      `${c.topicType === "OFFER" ? "L'offre sera terminée" : "L'événement sera terminé"} avant la publication : corrigez une des deux dates.`,
    );
}

/** Contenu validé (règles et mots interdits) ; les champs d'événement ou d'offre ne sont gardés que pour ces types. */
export async function checkContent(ctx: AccessContext, establishmentId: string, input: GooglePostContent, dbx: DB) {
  const parsed = contentSchema.safeParse(input);
  if (!parsed.success) throw new GooglePostError(parsed.error.issues[0]?.message ?? "Actualité invalide.");
  const c = parsed.data;
  const withEvent = c.topicType === "EVENT" || c.topicType === "OFFER";
  const v: PostDraft = {
    ...c,
    ctaUrl: c.ctaType === "CALL" ? null : c.ctaUrl,
    ...(withEvent
      ? {}
      : { eventTitle: null, eventStartDate: null, eventStartTime: null, eventEndDate: null, eventEndTime: null }),
    ...(c.topicType === "OFFER" ? {} : { offerCoupon: null, offerUrl: null, offerTerms: null }),
  };
  const problems = postProblems(v);
  if (problems.length) throw new GooglePostError(problems.join(" "));
  const bad = findForbiddenWords(
    [v.summary, v.eventTitle, v.offerTerms].filter(Boolean).join("\n"),
    await forbiddenFor(ctx, establishmentId, dbx),
  );
  if (bad.length) throw new GooglePostError(`L'actualité contient un mot interdit : « ${bad[0]} ».`);
  return {
    topicType: v.topicType,
    summary: v.summary,
    ctaType: v.ctaType ?? null,
    ctaUrl: v.ctaUrl ?? null,
    eventTitle: v.eventTitle ?? null,
    eventStartDate: v.eventStartDate ?? null,
    eventStartTime: v.eventStartTime ?? null,
    eventEndDate: v.eventEndDate ?? null,
    eventEndTime: v.eventEndTime ?? null,
    offerCoupon: v.offerCoupon ?? null,
    offerUrl: v.offerUrl ?? null,
    offerTerms: v.offerTerms ?? null,
  };
}

/** Actualité saisie à la main : planifiée directement (la personne qui la saisit la valide). */
export async function createGooglePost(
  ctx: AccessContext,
  establishmentId: string,
  /** `photoId` : photo de la photothèque, envoyée avec le texte. */
  input: GooglePostContent & { scheduledFor: string; photoId?: string },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const content = await checkContent(ctx, establishmentId, input, dbx);
  const at = parseLocalDateTime(input.scheduledFor);
  if (at.getTime() < now.getTime() - 60_000) throw new GooglePostError("La date de publication est passée.");
  inHours(at);
  if (publicationTropLoin(at, now)) throw new GooglePostError(PUBLICATION_TROP_LOIN);
  notAfterEvent(content, at);
  const photo = input.photoId ? await chosenPhoto(ctx.organizationId, establishmentId, input.photoId, dbx) : null;
  return dbx.transaction(async (tx) => {
    // Double clic ou deux onglets (tour 6 Marketing) : la même actualité enregistrée deux fois partirait deux fois sur
    // Google. Verrou par établissement, puis refus d'un texte identique enregistré depuis moins de 10 minutes, même déjà
    // en ligne : la réponse a pu se perdre dans le réseau (appli MARKETING, tour 28).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`google_post:${establishmentId}`}))`);
    const [twin] = await tx
      .select({ status: P.status })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          eq(P.establishmentId, establishmentId),
          eq(P.summary, content.summary),
          inArray(P.status, ["planifie", "publishing", "publie"]),
          gte(P.createdAt, new Date(now.getTime() - 10 * 60_000)),
        ),
      )
      .limit(1);
    if (twin)
      throw new GooglePostError(
        `Cette actualité est déjà ${twin.status === "planifie" ? "prévue" : "partie"} (enregistrée à l'instant) : rien n'est ajouté.`,
      );
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        source: "manuel",
        generator: "humain",
        ...content,
        ...photo,
        publicToken: newToken(),
        scheduledFor: at,
        status: "planifie",
        nextAttemptAt: at,
        approvedBy: ctx.userId,
        approvedAt: now,
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    if (photo)
      await tx
        .update(M)
        .set({ usedCount: sql`${M.usedCount} + 1`, lastUsedAt: now })
        .where(and(eq(M.id, photo.photoMediaId), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.create",
      entityType: "google_post",
      entityId: r!.id,
      after: {
        establishmentId,
        topicType: content.topicType,
        scheduledFor: at.toISOString(),
        photoMediaId: photo?.photoMediaId ?? null,
      },
    });
    return r!.id;
  });
}

/**
 * Actualité d'une campagne de groupe (v0.638) : créée en brouillon, l'établissement la relit, l'adapte et la valide
 * (ou la refuse) comme tout brouillon ; rien ne part sans cette validation.
 */
export async function draftCampaignGooglePost(
  ctx: AccessContext,
  establishmentId: string,
  input: { summary: string; scheduledAt: Date; campaignId: string },
  dbx: DB | Tx = defaultDb,
): Promise<string> {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx as DB);
  const content = await checkContent(
    ctx,
    establishmentId,
    { topicType: "STANDARD", summary: input.summary },
    dbx as DB,
  );
  const r = await dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        source: "campagne",
        sourceKey: input.campaignId,
        generator: "humain",
        ...content,
        publicToken: newToken(),
        scheduledFor: input.scheduledAt,
        status: "brouillon",
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.campaign_draft",
      entityType: "google_post",
      entityId: r!.id,
      after: { establishmentId, campaignId: input.campaignId, scheduledFor: input.scheduledAt.toISOString() },
    });
    return r;
  });
  return r!.id;
}

/** Modifier une actualité non publiée. Échec : repart planifiée (compteur remis à zéro) ; bloquée corrigée : brouillon, ou planifiée si déjà validée. */
export async function updateGooglePost(
  ctx: AccessContext,
  id: string,
  /** `photoId` : photo choisie, vide pour l'enlever, absente pour ne pas y toucher. */
  input: GooglePostContent & { scheduledFor: string; photoId?: string },
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string,
) {
  assertPermission(ctx, "reviews.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!EDITABLE.includes(before.status as GooglePostStatus))
    throw new GooglePostError("Cette actualité n'est plus modifiable.");
  const content = await checkContent(ctx, before.establishmentId, input, dbx);
  const at = parseLocalDateTime(input.scheduledFor);
  if (at.getTime() !== before.scheduledFor.getTime() && publicationTropLoin(at, now))
    throw new GooglePostError(PUBLICATION_TROP_LOIN);
  if (at.getTime() !== before.scheduledFor.getTime() && at.getTime() < now.getTime() - 60_000)
    throw new GooglePostError("La date de publication est passée.");
  if (at.getTime() !== before.scheduledFor.getTime()) inHours(at);
  const photoMediaId = input.photoId === undefined ? before.photoMediaId : input.photoId || null;
  if (vue && vue !== versionActualite(before)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    if (versionActualite({ ...content, photoMediaId, scheduledFor: at }) === versionActualite(before)) return;
    throw new GooglePostError(CHANGE_AVANT_SAISIE);
  }
  notAfterEvent(content, at);
  // Suggestion déplacée après le jour dont elle parle (fermeture, fête) : avec un nouveau texte, elle n'a plus ce jour pour
  // limite ; avec le même texte, elle expirerait en silence.
  const past = outdatedFacts({ facts: before.facts, eventEndDate: null, topicType: "STANDARD" }, at);
  if (past && content.summary === before.summary)
    throw new GooglePostError("À cette date, le jour annoncé dans le texte sera passé : modifiez aussi le texte.");
  const status: GooglePostStatus =
    before.status === "echec"
      ? "planifie"
      : before.status === "bloque"
        ? before.approvedBy
          ? "planifie"
          : "brouillon"
        : (before.status as GooglePostStatus);
  // Une image dessinée par ALTAIR (sans photo de la photothèque) reste tant qu'aucune photo ne la remplace.
  const photo =
    photoMediaId === before.photoMediaId
      ? null
      : photoMediaId
        ? { ...(await chosenPhoto(ctx.organizationId, before.establishmentId, photoMediaId, dbx)), visualId: null }
        : { photoMediaId: null, image: null, imageMime: null };
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({
        ...content,
        ...photo,
        ...(past ? { facts: null } : {}),
        scheduledFor: at,
        status,
        attempts: status === "planifie" && before.status !== "planifie" ? 0 : before.attempts,
        nextAttemptAt: status === "planifie" ? at : null,
        lastError: null,
        blockedWords: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.organizationId, ctx.organizationId),
          eq(P.status, before.status),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done.length) throw new GooglePostError("L'actualité vient de changer : rechargez la page.");
    if (photo?.photoMediaId)
      await tx
        .update(M)
        .set({ usedCount: sql`${M.usedCount} + 1`, lastUsedAt: now })
        .where(and(eq(M.id, photo.photoMediaId), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.update",
      entityType: "google_post",
      entityId: before.id,
      before: { status: before.status, scheduledFor: before.scheduledFor.toISOString() },
      after: {
        status,
        scheduledFor: at.toISOString(),
        summaryChanged: content.summary !== before.summary,
        ...(photo ? { photoMediaId } : {}),
      },
    });
  });
}

/** Rien n'a bougé depuis la lecture `lu` (à la milliseconde : la précision des dates JavaScript). */
const inchangee = (lu: Date) => sql`date_trunc('milliseconds', ${P.updatedAt}) = ${lu}`;

async function transition(
  ctx: AccessContext,
  id: string,
  from: GooglePostStatus[],
  to: GooglePostStatus,
  action: string,
  extra: (p: PostRow) => Partial<typeof P.$inferInsert>,
  dbx: DB,
  check?: (p: PostRow) => Promise<void>,
  vue?: string,
) {
  assertPermission(ctx, "reviews.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!from.includes(before.status as GooglePostStatus))
    throw new GooglePostError(dejaFait("actualité", before.status));
  if (vue && vue !== versionActualite(before)) throw new GooglePostError(CHANGE_AVANT_ENVOI);
  if (check) await check(before);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({ status: to, updatedAt: new Date(), ...extra(before) })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.organizationId, ctx.organizationId),
          eq(P.status, before.status),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done.length) throw new GooglePostError("L'actualité vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "google_post",
      entityId: before.id,
      before: { status: before.status },
      after: { status: to },
    });
  });
  return before;
}

async function recheck(ctx: AccessContext, p: PostRow, dbx: DB, now = new Date()) {
  if (now.getTime() - p.scheduledFor.getTime() > MAX_LATE_HOURS * 3_600_000 || outdatedFacts(p, now))
    throw new GooglePostError(
      "Le créneau de cette actualité est dépassé et son contenu risque d'être périmé : modifiez la date (et le texte) avant de la publier.",
    );
  const problems = postProblems(p);
  if (problems.length) throw new GooglePostError(problems.join(" "));
  const bad = findForbiddenWords(
    [p.summary, p.eventTitle, p.offerTerms].filter(Boolean).join("\n"),
    await forbiddenFor(ctx, p.establishmentId, dbx),
  );
  if (bad.length) throw new GooglePostError(`L'actualité contient un mot interdit : « ${bad[0]} ».`);
  const why = await reasonToReread(
    { ...p, mediaIds: p.photoMediaId ? [p.photoMediaId] : [], text: p.summary },
    now,
    dbx,
  );
  if (!why) return;
  await dbx
    .update(P)
    .set({ lastError: why })
    .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), eq(P.status, p.status)));
  throw new GooglePostError(`${why} ${VALIDATE_AGAIN}`);
}

/** Valider un brouillon : il part à son créneau (ou au prochain passage si le créneau est passé). */
export const approveGooglePost = (
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string,
) =>
  transition(
    ctx,
    id,
    ["brouillon"],
    "planifie",
    "google_post.approve",
    (p) => ({
      approvedBy: ctx.userId,
      approvedAt: now,
      attempts: 0,
      lastError: null,
      nextAttemptAt: p.scheduledFor > now ? p.scheduledFor : now,
    }),
    dbx,
    (p) => recheck(ctx, p, dbx, now),
    vue,
  );
/**
 * « Remettre » une actualité écartée par erreur (C04-402), comme sur Instagram, Facebook et Xiaohongshu : une proposition
 * d'ALTAIR n'est jamais préparée deux fois. Elle revient toujours à valider.
 */
export const restoreGooglePost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  transition(
    ctx,
    id,
    ["annule"],
    "brouillon",
    "google_post.restore",
    () => ({ approvedBy: null, approvedAt: null, attempts: 0, lastError: null, nextAttemptAt: null, updatedAt: now }),
    dbx,
    async (p) => {
      if (!canRestore(p, now))
        throw new GooglePostError("Cette actualité ne se remet plus : touchez « Reprendre ce texte ».");
    },
  );
export const cancelGooglePost = async (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) => {
  const p = await transition(
    ctx,
    id,
    [...EDITABLE],
    "annule",
    "google_post.cancel",
    () => ({ nextAttemptAt: null, lastError: ECARTEE, updatedAt: now }),
    dbx,
  );
  // Google a pu la créer tout en répondant « indisponible » (C21-265) : « rien ne sera publié » serait faux (C04-422).
  return { peutEtre: p.status === "echec" && !!p.nextAttemptAt };
};
/** Nouvel essai après un échec (compteur remis à zéro). */
export const retryGooglePost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  transition(
    ctx,
    id,
    ["echec"],
    "planifie",
    "google_post.retry",
    () => ({ attempts: 0, lastError: null, nextAttemptAt: now }),
    dbx,
    (p) => recheck(ctx, p, dbx, now),
  );
/** Publier au prochain passage du planificateur (mêmes contrôles) ; un brouillon est validé au passage. */
export const publishGooglePostNow = (
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string,
) =>
  transition(
    ctx,
    id,
    ["brouillon", "planifie"],
    "planifie",
    "google_post.publish_now",
    // La raison qui la retenait est levée : la liste la disait encore « en attente d'accès » (C04-376).
    (p) => ({
      nextAttemptAt: now,
      lastError: null,
      ...(p.approvedBy ? {} : { approvedBy: ctx.userId, approvedAt: now }),
    }),
    dbx,
    (p) => recheck(ctx, p, dbx, now),
    vue,
  );

/** Retirer de Google une actualité publiée (DELETE). Rien en démonstration. */
export async function removeFromGoogle(
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  assertPermission(ctx, "reviews.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (p.status !== "publie" || !p.googleName)
    throw new GooglePostError("Seule une actualité publiée sur Google peut être retirée.");
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new GooglePostError("Organisation de démonstration : rien n'est envoyé à Google.");
  try {
    const token = await accessToken(ctx.organizationId, dbx, f, now);
    // Déjà supprimée directement sur Google (404) : elle est bien retirée. Coupure après l'envoi : peut-être aussi, la fiche
    // le confirme (C21-266).
    await deleteLocalPost(token, p.googleName, f).catch(async (e) => {
      if (!isGone(e) && !(peutEtreFait(e) && (await isPostDeleted(token, p.googleName!, f)))) throw e;
    });
  } catch (e) {
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.remove",
      entityType: "google_post",
      entityId: p.id,
      after: { error: safeError(e) },
    });
    throw new GooglePostError(safeError(e));
  }
  await noterApresGoogle(
    dbx,
    async (tx) => {
      const done = await tx
        .update(P)
        .set({ status: "retire", updatedAt: now })
        .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId), eq(P.status, "publie")))
        .returning({ id: P.id });
      if (!done.length) return; // Retirée au même moment par un double appui : une seule trace au journal.
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "google_post.remove",
        entityType: "google_post",
        entityId: p.id,
        before: { status: "publie", googleName: p.googleName },
        after: { status: "retire" },
      });
    },
    GooglePostError,
  );
}
