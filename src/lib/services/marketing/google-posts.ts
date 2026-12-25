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
import { chacun } from "@/lib/ops/chacun";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { randomBytes } from "node:crypto";
import { focusKeyword } from "@/lib/seo/keyword-plan";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open } from "@/lib/auth/secret-box";
import { toDecimal } from "@/lib/finance";
import { AiProviderError, suggestGooglePost } from "@/lib/ai/provider";
import {
  GoogleError,
  createLocalPost,
  deleteLocalPost,
  listLocalPosts,
  type GoogleFetcher,
  type LocalPostAction,
  type LocalPostInput,
  type LocalPostTopic,
} from "@/lib/google/business";
import {
  AUTOPUBLISH_CONFIRMATION,
  MAX_ATTEMPTS,
  PUBLISH_HOURS,
  inPublishHours,
  parisHourOf,
  retryAt,
} from "@/lib/google/publishing";
import { isGone } from "@/lib/google/moderation";
import {
  closuresToAnnounce,
  isDay,
  CTA_LABELS,
  EDITABLE,
  factLines,
  parseAiSuggestion,
  photoSubject,
  isCta,
  isGenericSearch,
  isHttpsUrl,
  isShowableReview,
  isTopic,
  pickSource,
  postProblems,
  seasonalMoments,
  slotsFor,
  templateDraft,
  anonymizeReviewExcerpt,
  type EstablishmentInfo,
  type GooglePostSource,
  type GooglePostStatus,
  type PostDraft,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { addDaysIso, isHHMM, parisDay, parisInstant, parisTime } from "@/lib/social/rules";
import { formatOf, formatPrice, isTemplate, parseContent } from "@/lib/studio/rules";
import { renderVisualPng } from "@/lib/social/render";
import { CHANGE_AVANT_ENVOI, CHANGE_AVANT_SAISIE, versionActualite } from "@/lib/marketing/version-vue";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { writeAudit } from "@/lib/services/core/audit";
import { openBookingToken } from "@/lib/services/reservations/online-booking";
import { choiceOf } from "@/lib/services/reservations/booking-channels";
import { resolveTarget } from "@/lib/reservations/channels";
import { notify } from "@/lib/services/core/feedback";
import { loadAccessContext } from "@/lib/services/core/access";
import { automationState } from "@/lib/services/steering/automations";
import { aiConnection, aiMonthSpend, type AiBudgetConfig } from "@/lib/services/steering/ai-budget";
import { membersWithAccess, reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { loadBrand } from "@/lib/services/marketing/social";
import {
  accessToken,
  establishmentConnection,
  googleConfigured,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { loadImageSafe } from "@/lib/images/safe-image";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";
import { fusionner } from "@/lib/web/saisie-fusion";

export class GooglePostError extends DomainError {}
export { AUTOPUBLISH_CONFIRMATION };
const S = schema.googlePostSettings,
  P = schema.googlePosts,
  V = schema.studioVisuals,
  M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const newToken = () => randomBytes(24).toString("base64url");
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Message affiché tant que Google ne permet pas de publier (aucun essai consommé). */
export const AWAITING_GOOGLE =
  "En attente d'accès Google : rien n'est publié tant que l'accès aux API Business Profile n'est pas accordé, le compte Google relié et la fiche choisie.";
/** Réglages enregistrés par une personne partie ou sans droit sur les avis : ses droits servent à la préparation. */
export const PREPARER_GONE =
  "La personne qui a enregistré ces réglages n'a plus accès aux avis de cet établissement : enregistrez-les de nouveau pour que la préparation reprenne.";
/** Annulations par les réglages (le créneau peut alors être préparé de nouveau). */
export const SETTINGS_RHYTHM_CHANGED =
  "Rythme des actualités modifié : créneau qui ne correspond plus, annulée sans être publiée.";
/** Au-delà de ce retard sur son créneau, une actualité n'est plus publiée (contenu périmé). */
export const MAX_LATE_HOURS = 24;
export const AWAITING_API =
  "En attente d'accès Google : l'accès aux API Business Profile n'est pas encore accordé par Google (quota 0). Nouvel essai dans 6 heures.";

/* ──────────────── Réglages ──────────────── */

const hhmm = z
  .string()
  .trim()
  .refine(isHHMM, "Heure incomplète : écrivez-la comme 14:30.")
  // Hors de cette plage, l'actualité du jour attendrait le lendemain et expirerait sans jamais partir.
  .refine(
    (v) => !isHHMM(v) || (Number(v.slice(0, 2)) >= PUBLISH_HOURS.from && Number(v.slice(0, 2)) < PUBLISH_HOURS.to),
    "Les actualités partent entre 8 h et 22 h : choisissez une heure dans cette plage.",
  );
const bool = z
  .union([z.boolean(), z.literal("on"), z.literal("")])
  .optional()
  .transform((v) => v === true || v === "on");
export const settingsSchema = z
  .object({
    enabled: bool,
    scheduleMode: z.enum(["weekdays", "per_week"], { message: "Rythme invalide." }),
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).transform((a) => [...new Set(a)].sort()),
    perWeek: z.coerce.number().int().min(1, "Entre 1 et 7 par semaine.").max(7, "Entre 1 et 7 par semaine."),
    postTime: hhmm,
    leadHours: z.coerce
      .number()
      .int()
      .min(12, "Préparation : entre 12 et 168 heures avant.")
      .max(168, "Préparation : entre 12 et 168 heures avant."),
    srcMenu: bool,
    srcEvents: bool,
    srcHours: bool,
    srcBestSellers: bool,
    srcSeasonal: bool,
    srcReviews: bool,
    srcPhotos: bool,
    reviewMinRating: z.coerce.number().int().min(4, "Note minimale : 4 ou 5.").max(5, "Note minimale : 4 ou 5."),
    defaultCtaType: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isCta(v), "Bouton d'action invalide."),
    defaultCtaUrl: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => v || null),
    language: z.enum(["fr", "en"]).default("fr"),
  })
  .superRefine((v, c) => {
    if (v.scheduleMode === "weekdays" && !v.weekdays.length)
      c.addIssue({ code: "custom", message: "Choisissez au moins un jour." });
    if (v.defaultCtaType && v.defaultCtaType !== "CALL" && !isHttpsUrl(v.defaultCtaUrl))
      c.addIssue({ code: "custom", message: "Adresse du bouton invalide (https://… obligatoire)." });
    if (v.defaultCtaType === "CALL" && v.defaultCtaUrl)
      c.addIssue({ code: "custom", message: "Le bouton « Appeler » n'a pas d'adresse." });
  });
export type GooglePostSettingsInput = z.input<typeof settingsSchema>;
export const DEFAULT_SETTINGS = {
  enabled: false,
  scheduleMode: "per_week" as "weekdays" | "per_week",
  weekdays: [2, 5],
  perWeek: 2,
  postTime: "10:00",
  leadHours: 48,
  // Menu du jour et événements venaient des visuels du Studio, masqué depuis le 17/12 (audit Marketing MK-05).
  srcMenu: false,
  srcEvents: false,
  srcHours: true,
  srcBestSellers: true,
  srcSeasonal: true,
  srcReviews: true,
  srcPhotos: true,
  reviewMinRating: 5,
  defaultCtaType: null as string | null,
  defaultCtaUrl: null as string | null,
  language: "fr" as "fr" | "en",
};

async function orgIsDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}
async function settingsRow(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, organizationId)));
  return r ?? null;
}
const appUrlFromEnv = (env: NodeJS.ProcessEnv = process.env) =>
  env.APP_URL
    ? env.APP_URL.replace(/\/$/, "")
    : env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)
      ? `https://${env.ALTAIR_DOMAIN}`
      : null;

/**
 * Lien « Réserver » proposé par défaut aux actualités, ou null. Depuis v0.636 (audit Marketing lot 3) c'est le lien suivi
 * « Actualités Google » : il mène au canal choisi pour la fiche Google (page ALTAIR, TheFork…) et ses clics sont comptés.
 */
async function bookingUrl(organizationId: string, establishmentId: string, dbx: DB) {
  const set = schema.reservationSettings,
    bc = schema.bookingChannels;
  const origin = appUrlFromEnv();
  const [b] = await dbx
    .select({ token: set.onlineToken, ch: bc })
    .from(set)
    .leftJoin(bc, eq(bc.establishmentId, set.establishmentId))
    .where(and(eq(set.organizationId, organizationId), eq(set.establishmentId, establishmentId)));
  if (!b?.token || !origin) return null;
  // Le lien mène quelque part : page ALTAIR qui prend vraiment des réservations, ou plateforme choisie (C21-131).
  const open = !!(await openBookingToken(organizationId, establishmentId, dbx));
  return resolveTarget(choiceOf(b.ch ?? undefined, open), "actualites")
    ? `${origin}/reserver/${b.token}/bouton/actualites`
    : null;
}

/**
 * Bouton « Réserver » enregistré avant un nouveau lien de réservation : l'ancien jeton ne mène plus nulle part, alors que
 * l'actualité reste des mois sur Google. Le jeton du moment le remplace ; tout autre lien est rendu tel quel, y compris
 * celui d'un autre établissement de l'organisation.
 */
async function liveBookingLink(url: string | null, organizationId: string, establishmentId: string, dbx: DB) {
  const origin = appUrlFromEnv();
  const path = origin && url?.startsWith(`${origin}/reserver/`) ? url.slice(`${origin}/reserver/`.length) : null;
  if (!path) return url;
  const set = schema.reservationSettings;
  const links = await dbx
    .select({ establishmentId: set.establishmentId, token: set.onlineToken })
    .from(set)
    .where(eq(set.organizationId, organizationId));
  const used = path.split(/[/?#]/)[0]!;
  const token = links.find((l) => l.establishmentId === establishmentId)?.token;
  if (!token || links.some((l) => l.token === used)) return url;
  return `${origin}/reserver/${token}${path.slice(used.length)}`;
}

export interface GoogleAccessState {
  googleConfigured: boolean;
  googleConnected: boolean;
  location: string | null;
  locationTitle: string | null;
  apiError: string | null;
  emergencyStop: boolean;
  isDemo: boolean;
  aiReady: boolean;
}

/** État de la publication pour un établissement (bandeau honnête des pages). */
export async function accessState(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<GoogleAccessState> {
  const org = await orgConnection(organizationId, dbx);
  const est = await establishmentConnection(organizationId, establishmentId, dbx);
  const ai = await aiConnection(organizationId, dbx);
  return {
    googleConfigured: googleConfigured(),
    googleConnected: isConnected(org),
    location: locationOf(est),
    locationTitle:
      est && est.status !== "disabled" ? (((est.publicConfig ?? {}) as GoogleEstConfig).title ?? null) : null,
    apiError: org?.status === "error" ? org.lastError : null,
    emergencyStop: (await automationState(organizationId, dbx)).paused,
    isDemo: await orgIsDemo(organizationId, dbx),
    aiReady: !!ai?.secretEnc && ai.status === "connected",
  };
}

/** Bandeau : peut-on publier, et sinon pourquoi (texte, lien). */
/** Restaurants qui ne peuvent pas publier, réunis par message : 12 restaurants montraient 12 fois la même alerte (C04-201). */
export function groupBlocked<T extends { name: string; r: { ready: boolean; text: string } }>(
  states: readonly T[],
): { first: T; who: string | null }[] {
  const byText = new Map<string, T[]>();
  for (const x of states) if (!x.r.ready) byText.set(x.r.text, [...(byText.get(x.r.text) ?? []), x]);
  return [...byText.values()].map((xs) => ({
    first: xs[0]!,
    who:
      states.length < 2
        ? null
        : xs.length === states.length
          ? "Tous les restaurants"
          : xs.map((x) => x.name).join(", "),
  }));
}

export function publishReadiness(s: GoogleAccessState): {
  ready: boolean;
  code: string;
  text: string;
  href: string | null;
} {
  if (s.isDemo)
    return { ready: false, code: "demo", text: "Démonstration : rien n'est publié sur Google.", href: null };
  if (s.emergencyStop)
    return {
      ready: false,
      code: "stop",
      text: "Arrêt d'urgence des automatisations actif : rien n'est publié tant qu'il dure.",
      href: null,
    };
  if (!s.googleConfigured)
    return {
      ready: false,
      code: "api",
      text: "Prêt, en attente de l'accès API Google : les actualités se préparent et se valident, mais rien n'est publié tant que Google n'a pas ouvert l'accès.",
      href: "/administration/connexions",
    };
  // Relié puis refusé par Google : la vraie raison, pas « compte non relié ».
  if (s.apiError) return { ready: false, code: "error", text: s.apiError, href: "/administration/connexions" };
  if (!s.googleConnected)
    return {
      ready: false,
      code: "account",
      text: "Compte Google non relié : reliez-le avec « Se connecter avec Google ».",
      href: "/administration/connexions",
    };
  if (!s.location)
    return {
      ready: false,
      code: "location",
      text: "Fiche Google non choisie pour cet établissement.",
      href: "/administration/connexions",
    };
  return {
    ready: true,
    code: "ready",
    text: "Google relié : les actualités validées partent à leur heure.",
    href: null,
  };
}

export async function getGooglePostSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await settingsRow(ctx.organizationId, establishmentId, dbx);
  const state = await accessState(ctx.organizationId, establishmentId, dbx);
  const booking = await bookingUrl(ctx.organizationId, establishmentId, dbx);
  const values = r
    ? {
        enabled: r.enabled,
        scheduleMode: r.scheduleMode as "weekdays" | "per_week",
        weekdays: r.weekdays,
        perWeek: r.perWeek,
        postTime: r.postTime,
        leadHours: r.leadHours,
        srcMenu: r.srcMenu,
        srcEvents: r.srcEvents,
        srcHours: r.srcHours,
        srcBestSellers: r.srcBestSellers,
        srcSeasonal: r.srcSeasonal,
        srcReviews: r.srcReviews,
        srcPhotos: r.srcPhotos,
        reviewMinRating: r.reviewMinRating,
        defaultCtaType: r.defaultCtaType,
        defaultCtaUrl: await liveBookingLink(r.defaultCtaUrl, ctx.organizationId, establishmentId, dbx),
        language: r.language as "fr" | "en",
      }
    : { ...DEFAULT_SETTINGS, defaultCtaType: booking ? "BOOK" : null, defaultCtaUrl: booking };
  return {
    configured: !!r,
    ...values,
    /** Préparation active mais sans effet : la personne qui a enregistré les réglages n'a plus les droits. */
    preparationStopped: !!r?.enabled && !(await activeCtx(r.updatedBy, ctx.organizationId, establishmentId, dbx)),
    autopublish: !!r?.autopublish,
    enabledAt: r?.enabledAt ?? null,
    pausedReason: r?.pausedReason ?? null,
    lastGeneratedAt: r?.lastGeneratedAt ?? null,
    bookingUrl: booking,
    state,
    readiness: publishReadiness(state),
  };
}

export async function saveGooglePostSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: GooglePostSettingsInput,
  now = new Date(),
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps par une autre personne. */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)))
      .for("update");
    const parsed = settingsSchema.safeParse(
      before ? fusionner(input, before as Partial<typeof input>, untouched) : input,
    );
    if (!parsed.success) throw new GooglePostError(parsed.error.issues[0]?.message ?? "Réglages invalides.");
    const v = parsed.data;
    const weekdays = v.weekdays.length ? v.weekdays : DEFAULT_SETTINGS.weekdays;
    // Réglages changés : la préparation repasse dès la prochaine passe (lastGeneratedAt remis à zéro).
    const values = { ...v, weekdays, updatedBy: ctx.userId, updatedAt: now, lastGeneratedAt: null };
    // Lien de réservation renouvelé : l'écran montre déjà le nouveau, ce n'est pas un changement de la personne.
    const beforeUrl = await liveBookingLink(before?.defaultCtaUrl ?? null, ctx.organizationId, establishmentId, tx);
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: values,
        setWhere: eq(S.organizationId, ctx.organizationId),
      });
    // Actualités préparées par ALTAIR et jamais validées par une personne : elles suivent les réglages du moment.
    const unvalidated = and(
      eq(P.organizationId, ctx.organizationId),
      eq(P.establishmentId, establishmentId),
      ne(P.source, "manuel"),
      isNull(P.approvedBy),
      inArray(P.status, ["brouillon", "bloque", "planifie", "echec"]),
    );
    const pending = before
      ? await tx.select({ id: P.id, scheduledFor: P.scheduledFor, status: P.status }).from(P).where(unvalidated)
      : [];
    const cancel: string[] = [],
      toDraft: string[] = [];
    if (pending.length) {
      const rhythmChanged =
        before!.scheduleMode !== v.scheduleMode ||
        before!.postTime !== v.postTime ||
        before!.perWeek !== v.perWeek ||
        before!.weekdays.join(",") !== weekdays.join(",");
      const wanted = new Set(
        slotsFor(
          { scheduleMode: v.scheduleMode, weekdays, perWeek: v.perWeek, postTime: v.postTime },
          addDaysIso(parisDay(now), -2),
          21,
        ).map((d) => d.getTime()),
      );
      const contentChanged =
        before!.srcMenu !== v.srcMenu ||
        before!.srcEvents !== v.srcEvents ||
        before!.srcHours !== v.srcHours ||
        before!.srcBestSellers !== v.srcBestSellers ||
        before!.srcSeasonal !== v.srcSeasonal ||
        before!.srcReviews !== v.srcReviews ||
        before!.srcPhotos !== v.srcPhotos ||
        before!.reviewMinRating !== v.reviewMinRating ||
        before!.defaultCtaType !== v.defaultCtaType ||
        (before!.defaultCtaUrl !== v.defaultCtaUrl && beforeUrl !== v.defaultCtaUrl) ||
        before!.language !== v.language;
      for (const p of pending) {
        // Rythme changé : un créneau qui n'en fait plus partie est annulé (le nouveau rythme est préparé à la prochaine passe).
        if (rhythmChanged && !wanted.has(p.scheduledFor.getTime())) cancel.push(p.id);
        // Préparation coupée, ou sources, bouton ou langue changés : plus rien ne part sans la validation d'une personne.
        else if ((!v.enabled || contentChanged) && (p.status === "planifie" || p.status === "echec"))
          toDraft.push(p.id);
      }
      // La source est libérée (sourceKey vidé, index unique) : le même fait peut servir au créneau du nouveau rythme.
      if (cancel.length)
        await tx
          .update(P)
          .set({
            status: "annule",
            sourceKey: null,
            nextAttemptAt: null,
            lastError: SETTINGS_RHYTHM_CHANGED,
            updatedAt: now,
          })
          .where(and(unvalidated, inArray(P.id, cancel)));
      if (toDraft.length)
        await tx
          .update(P)
          .set({
            status: "brouillon",
            nextAttemptAt: null,
            lastError: v.enabled
              ? "Réglages des actualités modifiés : à valider."
              : "Préparation automatique désactivée : à valider.",
            updatedAt: now,
          })
          .where(and(unvalidated, inArray(P.id, toDraft)));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.settings_save",
      entityType: "establishment",
      entityId: establishmentId,
      before: before
        ? {
            enabled: before.enabled,
            scheduleMode: before.scheduleMode,
            weekdays: before.weekdays,
            perWeek: before.perWeek,
            postTime: before.postTime,
          }
        : null,
      after: { ...v, weekdays, cancelled: cancel.length, backToDraft: toDraft.length },
    });
    return { cancelled: cancel.length, backToDraft: toDraft.length };
  });
}

/**
 * Publication automatique (désactivée par défaut). Activer : texte « PUBLIER AUTOMATIQUEMENT », organisation réelle, Google relié et
 * fiche choisie, réglages enregistrés. Désactiver : les actualités planifiées sans validation d'une personne redeviennent des brouillons.
 */
export async function setGooglePostAutopublish(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  confirmation: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)))
      .for("update");
    let reverted = 0;
    if (on) {
      if ((confirmation ?? "").trim().toUpperCase() !== AUTOPUBLISH_CONFIRMATION)
        throw new GooglePostError(
          `Pour activer la publication automatique, tapez exactement « ${AUTOPUBLISH_CONFIRMATION} ».`,
        );
      if (await orgIsDemo(ctx.organizationId, tx))
        throw new GooglePostError("Organisation de démonstration : aucune publication sur Google.");
      if (!isConnected(await orgConnection(ctx.organizationId, tx)))
        throw new GooglePostError("Reliez d'abord le compte Google (Réglages › Connexions).");
      if (!locationOf(await establishmentConnection(ctx.organizationId, establishmentId, tx)))
        throw new GooglePostError("Choisissez d'abord la fiche Google de cet établissement (Marketing › Google).");
      if (!row) throw new GooglePostError("Enregistrez d'abord le rythme et les sources des actualités.");
      await tx
        .update(S)
        .set({
          autopublish: true,
          enabledBy: ctx.userId,
          enabledAt: now,
          confirmation: AUTOPUBLISH_CONFIRMATION,
          pausedReason: null,
          updatedAt: now,
        })
        .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
    } else {
      if (row)
        await tx
          .update(S)
          .set({
            autopublish: false,
            enabledBy: null,
            enabledAt: null,
            confirmation: null,
            pausedReason: null,
            updatedAt: now,
          })
          .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
      const r = await tx
        .update(P)
        .set({
          status: "brouillon",
          nextAttemptAt: null,
          lastError: "Publication automatique désactivée : à valider.",
          updatedAt: now,
        })
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            inArray(P.status, ["planifie", "echec"]),
            isNull(P.approvedBy),
          ),
        )
        .returning({ id: P.id });
      reverted = r.length;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: on ? "google_post.autopublish_on" : "google_post.autopublish_off",
      entityType: "establishment",
      entityId: establishmentId,
      before: { autopublish: !!row?.autopublish },
      after: { autopublish: on, reverted },
    });
    return { autopublish: on, reverted };
  });
}

/* ──────────────── Actualités ──────────────── */

const postCols = {
  id: P.id,
  organizationId: P.organizationId,
  establishmentId: P.establishmentId,
  source: P.source,
  sourceKey: P.sourceKey,
  generator: P.generator,
  rationale: P.rationale,
  facts: P.facts,
  topicType: P.topicType,
  summary: P.summary,
  ctaType: P.ctaType,
  ctaUrl: P.ctaUrl,
  eventTitle: P.eventTitle,
  eventStartDate: P.eventStartDate,
  eventStartTime: P.eventStartTime,
  eventEndDate: P.eventEndDate,
  eventEndTime: P.eventEndTime,
  offerCoupon: P.offerCoupon,
  offerUrl: P.offerUrl,
  offerTerms: P.offerTerms,
  visualId: P.visualId,
  hasImage: sql<boolean>`${P.image} IS NOT NULL`,
  publicToken: P.publicToken,
  scheduledFor: P.scheduledFor,
  status: P.status,
  attempts: P.attempts,
  nextAttemptAt: P.nextAttemptAt,
  lastError: P.lastError,
  blockedWords: P.blockedWords,
  approvedBy: P.approvedBy,
  approvedAt: P.approvedAt,
  googleName: P.googleName,
  googleState: P.googleState,
  searchUrl: P.searchUrl,
  publishedAt: P.publishedAt,
  aiCostUsd: P.aiCostUsd,
  createdBy: P.createdBy,
  createdAt: P.createdAt,
  updatedAt: P.updatedAt,
};
type PostRow = Awaited<ReturnType<typeof getPostRow>>;

async function getPostRow(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new GooglePostError("Actualité introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select(postCols)
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new GooglePostError("Actualité introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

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

/** File : actualités à valider, en échec ou bloquées (toutes dates). */
export async function googlePostQueue(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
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
        inArray(P.status, ["brouillon", "echec", "bloque"]),
      ),
    )
    .orderBy(asc(P.scheduledFor))
    .limit(100);
  return rows.map((r) => ({ ...r, day: parisDay(r.scheduledFor), time: parisTime(r.scheduledFor) }));
}

/* Saisie : contenu d'une actualité (formulaire). */
const opt = (max: number, trop?: string) =>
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
  ctaUrl: opt(2000),
  eventTitle: opt(200),
  eventStartDate: opt(10),
  eventStartTime: opt(5),
  eventEndDate: opt(10),
  eventEndTime: opt(5),
  offerCoupon: opt(100),
  offerUrl: opt(2000),
  offerTerms: opt(2000, "Conditions trop longues : 2 000 caractères au plus. Rien n'est enregistré."),
});
export type GooglePostContent = z.input<typeof contentSchema>;

/** « 2026-12-01T10:00 » (heure de Paris) → instant. */
export function parseLocalDateTime(v: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec((v ?? "").trim());
  if (!m || !isDay(m[1]) || !isHHMM(m[2])) throw new GooglePostError("Date et heure de publication invalides.");
  return parisInstant(m[1]!, m[2]!);
}

/** Un événement ou une offre déjà terminés le jour de la publication expireraient sans jamais partir : refusés tout de suite. */
function notAfterEvent(c: { topicType: string; eventEndDate: string | null }, at: Date) {
  if (outdatedFacts({ ...c, facts: null }, parisDay(at)))
    throw new GooglePostError(
      `${c.topicType === "OFFER" ? "L'offre sera terminée" : "L'événement sera terminé"} avant la publication : corrigez une des deux dates.`,
    );
}

async function forbiddenFor(ctx: Pick<AccessContext, "organizationId">, establishmentId: string, dbx: DB) {
  return (await reputationPolicyFor(ctx, [establishmentId], dbx)).get(establishmentId)!.forbiddenWords;
}

/** Contenu validé (règles et mots interdits) ; les champs d'événement ou d'offre ne sont gardés que pour ces types. */
async function checkContent(ctx: AccessContext, establishmentId: string, input: GooglePostContent, dbx: DB) {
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
  input: GooglePostContent & { scheduledFor: string },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const content = await checkContent(ctx, establishmentId, input, dbx);
  const at = parseLocalDateTime(input.scheduledFor);
  if (at.getTime() < now.getTime() - 60_000) throw new GooglePostError("La date de publication est passée.");
  notAfterEvent(content, at);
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
        publicToken: newToken(),
        scheduledFor: at,
        status: "planifie",
        nextAttemptAt: at,
        approvedBy: ctx.userId,
        approvedAt: now,
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.create",
      entityType: "google_post",
      entityId: r!.id,
      after: { establishmentId, topicType: content.topicType, scheduledFor: at.toISOString() },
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
  input: GooglePostContent & { scheduledFor: string },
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
  if (at.getTime() !== before.scheduledFor.getTime() && at.getTime() < now.getTime() - 60_000)
    throw new GooglePostError("La date de publication est passée.");
  if (vue && vue !== versionActualite(before)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    if (versionActualite({ ...content, scheduledFor: at }) === versionActualite(before)) return;
    throw new GooglePostError(CHANGE_AVANT_SAISIE);
  }
  notAfterEvent(content, at);
  // Suggestion déplacée après le jour dont elle parle (fermeture, fête) : avec un nouveau texte, elle n'a plus ce jour pour
  // limite ; avec le même texte, elle expirerait en silence.
  const past = outdatedFacts({ facts: before.facts, eventEndDate: null, topicType: "STANDARD" }, parisDay(at));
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
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({
        ...content,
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
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.update",
      entityType: "google_post",
      entityId: before.id,
      before: { status: before.status, scheduledFor: before.scheduledFor.toISOString() },
      after: { status, scheduledFor: at.toISOString(), summaryChanged: content.summary !== before.summary },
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
}

async function recheck(ctx: AccessContext, p: PostRow, dbx: DB, now = new Date()) {
  if (now.getTime() - p.scheduledFor.getTime() > MAX_LATE_HOURS * 3_600_000 || outdatedFacts(p, parisDay(now)))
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
export const cancelGooglePost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  transition(
    ctx,
    id,
    [...EDITABLE],
    "annule",
    "google_post.cancel",
    () => ({ nextAttemptAt: null, lastError: "Annulée par une personne.", updatedAt: now }),
    dbx,
  );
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
    (p) => ({ nextAttemptAt: now, ...(p.approvedBy ? {} : { approvedBy: ctx.userId, approvedAt: now }) }),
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
    // Déjà supprimée directement sur Google (404) : elle est bien retirée.
    await deleteLocalPost(token, p.googleName, f).catch((e) => {
      if (!isGone(e)) throw e;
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
  await dbx.transaction(async (tx) => {
    await tx
      .update(P)
      .set({ status: "retire", updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.remove",
      entityType: "google_post",
      entityId: p.id,
      before: { status: "publie", googleName: p.googleName },
      after: { status: "retire" },
    });
  });
}

/** Nouvelle proposition (IA, sinon modèle) pour un brouillon préparé par ALTAIR. */
export async function regenerateSuggestion(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (!["brouillon", "bloque"].includes(p.status)) throw new GooglePostError("Seul un brouillon peut être régénéré.");
  const facts = p.facts as PostFacts | null;
  if (!facts || p.source === "manuel")
    throw new GooglePostError("Actualité saisie à la main : aucun fait à partir duquel proposer un autre texte.");
  const info = await estInfo(ctx.organizationId, p.establishmentId, now, dbx);
  const st = await settingsRow(ctx.organizationId, p.establishmentId, dbx);
  const words = await forbiddenFor(ctx, p.establishmentId, dbx);
  const d = await suggest(
    ctx.organizationId,
    facts,
    { ...info, publishDay: parisDay(p.scheduledFor) },
    st,
    words,
    [p.summary],
    now,
    dbx,
  );
  const bad = findForbiddenWords(d.summary, words);
  await dbx.transaction(async (tx) => {
    const [change] = await tx
      .update(P)
      .set({
        summary: d.summary,
        rationale: d.rationale,
        generator: d.generator,
        status: bad.length ? "bloque" : "brouillon",
        blockedWords: bad.length ? bad : null,
        lastError: bad.length ? "Mot interdit dans le texte proposé." : null,
        aiCostUsd: d.cost
          ? toDecimal(p.aiCostUsd ?? "0")
              .add(d.cost)
              .toFixed(6)
          : p.aiCostUsd,
        updatedAt: now,
      })
      .where(
        and(
          eq(P.id, p.id),
          eq(P.organizationId, ctx.organizationId),
          inArray(P.status, ["brouillon", "bloque"]),
          eq(P.summary, p.summary),
        ),
      )
      .returning({ id: P.id });
    // Validée, publiée ou réécrite pendant la préparation du nouveau texte (C12-018) : ce qui a été relu ne bouge pas.
    if (!change)
      throw new GooglePostError(
        "Cette actualité a changé entre-temps : rechargez la page avant de demander un autre texte.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.regenerate",
      entityType: "google_post",
      entityId: p.id,
      after: { generator: d.generator, blocked: bad },
    });
  });
  return { generator: d.generator, blocked: bad };
}

async function renderImage(
  organizationId: string,
  establishmentId: string,
  v: { template: string; format: string; content: unknown; photo: Buffer | null },
  dbx: DB,
) {
  if (!isTemplate(v.template)) return null;
  const brand = await loadBrand(organizationId, establishmentId, dbx);
  const [b] = brand.hasLogo
    ? await dbx
        .select({ logo: schema.studioBrands.logo })
        .from(schema.studioBrands)
        .where(eq(schema.studioBrands.establishmentId, establishmentId))
    : [];
  try {
    return await renderVisualPng({
      template: v.template,
      format: formatOf(v.format).code,
      content: v.content,
      brand,
      photo: v.photo ?? null,
      logo: b?.logo ?? null,
    });
  } catch (e) {
    console.error("[actualités Google] dessin", e);
    return null;
  }
}

export async function readGooglePostImage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await getPostRow(ctx, id, dbx);
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
  if (!p?.data || !p.mime) throw new GooglePostError("Image introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

/** Image lue par Google au moment de la publication (adresse non devinable) : seulement planifiée, en cours de publication ou publiée. */
export async function readPublicGooglePostImage(token: string, dbx: DB = defaultDb) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.publicToken, token), inArray(P.status, ["planifie", "publishing", "publie"]), isNotNull(P.image)));
  return p?.data && p.mime ? { data: p.data, mime: p.mime } : null;
}

/* ──────────────── Préparation automatique (planificateur, sans contexte utilisateur) ──────────────── */

type Settings = typeof S.$inferSelect;

async function estInfo(
  organizationId: string,
  establishmentId: string,
  now: Date,
  dbx: DB,
): Promise<EstablishmentInfo> {
  const E = schema.establishments;
  const [e] = await dbx
    .select({ name: E.name, city: E.city, postalCode: E.postalCode, style: E.restaurantStyle })
    .from(E)
    .where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)));
  // Recherches Google qui ont fait apparaître la fiche (relevées par la synchronisation des avis) : mots-clés locaux réels, jamais inventés.
  const ec = await establishmentConnection(organizationId, establishmentId, dbx).catch(logged("google-posts", null));
  const kws = ((ec?.publicConfig ?? {}) as GoogleEstConfig).insights?.keywords ?? [];
  const found = [...kws].sort((a, b) => (b.count ?? b.below ?? 0) - (a.count ?? a.below ?? 0)).map((k) => k.keyword);
  // Mot-clé choisi par le restaurant (v0.677, page Mots-clés) : un par actualité, à tour de rôle, avant les recherches réelles.
  const SP = schema.seoProfiles;
  const [prof] = await dbx
    .select({ keywords: SP.keywords })
    .from(SP)
    .where(and(eq(SP.organizationId, organizationId), eq(SP.establishmentId, establishmentId)));
  const focus = focusKeyword(prof?.keywords ?? [], found, Math.floor(now.getTime() / 86_400_000));
  // Le mot-clé choisi par le restaurant passe toujours ; une recherche relevée, seulement sans nom propre.
  const shown = found.filter((k) => k !== focus && isGenericSearch(k, e?.city));
  const keywords = focus ? [focus, ...shown] : shown;
  return {
    name: e?.name ?? "notre établissement",
    city: e?.city ?? null,
    postalCode: e?.postalCode ?? null,
    style: e?.style ?? null,
    keywords,
    today: parisDay(now),
  };
}

/** Contexte d'une personne encore active, avec les droits sur les avis de l'établissement. */
async function activeCtx(
  userId: string | null,
  organizationId: string,
  establishmentId: string,
  dbx: DB,
): Promise<AccessContext | null> {
  if (!userId) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  if (!ctx || !hasPermission(ctx, "reviews.manage") || !canAccessEstablishment(ctx, establishmentId)) return null;
  return ctx;
}

/** Faits disponibles pour un créneau (sources activées seulement). Une donnée absente : la source est ignorée. */
async function gatherFacts(
  ctx: AccessContext,
  st: Settings,
  slotDay: string,
  now: Date,
  dbx: DB,
  /** Faits déjà utilisés ou écartés (« source|clé ») : la source passe au suivant au lieu de s'arrêter. */
  used: ReadonlySet<string>,
): Promise<PostFacts[]> {
  const out: PostFacts[] = [];
  const org = st.organizationId,
    est = st.establishmentId;
  const today = parisDay(now);
  if (st.srcMenu || st.srcEvents) {
    const visuals = await dbx
      .select({ id: V.id, template: V.template, content: V.content, updatedAt: V.updatedAt })
      .from(V)
      .where(
        and(
          eq(V.organizationId, org),
          eq(V.establishmentId, est),
          inArray(V.template, ["menu_du_jour", "evenement"]),
          gte(V.updatedAt, new Date(now.getTime() - 14 * 86_400_000)),
        ),
      )
      .orderBy(desc(V.updatedAt))
      .limit(20);
    for (const v of visuals) {
      try {
        const c = parseContent(v.template as "menu_du_jour", v.content);
        const vday = parisDay(v.updatedAt);
        if (
          c.template === "menu_du_jour" &&
          st.srcMenu &&
          (slotDay === vday || slotDay === addDaysIso(vday, 1)) &&
          now.getTime() - v.updatedAt.getTime() <= 2 * 86_400_000
        ) {
          const dishes = c.data.items.map((i) => i.name).filter((x): x is string => !!x);
          const offers = c.data.offers
            .filter((o) => o.label)
            .map((o) => `${o.label}${o.price ? ` (${formatPrice(o.price)})` : ""}`);
          if (dishes.length)
            out.push({ source: "menu_du_jour", key: `${v.id}:${vday}`, day: slotDay, dishes, offers, visualId: v.id });
        }
        if (c.template === "evenement" && st.srcEvents && c.data.title)
          out.push({
            source: "evenement",
            key: v.id,
            title: c.data.title,
            when: c.data.when,
            description: c.data.description,
            visualId: v.id,
          });
      } catch {
        /* visuel incomplet : ignoré */
      }
    }
  }
  if (st.srcHours) {
    const X = schema.reservationExceptions;
    const RS = schema.reservationServices;
    // Seulement les fermetures : un simple changement de couverts n'est pas un changement d'horaires. La raison saisie reste
    // interne. Lecture large (60 jours de chaque côté) pour retrouver une fermeture de plusieurs jours en entier.
    const rows = await dbx
      .select({ id: X.id, day: X.day, serviceId: X.serviceId, service: RS.name })
      .from(X)
      .leftJoin(RS, and(eq(RS.id, X.serviceId), eq(RS.organizationId, org)))
      .where(
        and(
          eq(X.organizationId, org),
          eq(X.establishmentId, est),
          eq(X.closed, true),
          gte(X.day, addDaysIso(slotDay, -60)),
          lte(X.day, addDaysIso(slotDay, 60)),
        ),
      )
      .orderBy(asc(X.day));
    const told = new Set([...used].filter((k) => k.startsWith("horaires|")).map((k) => k.slice("horaires|".length)));
    for (const c of closuresToAnnounce(rows, told))
      if (c.to >= slotDay && c.from <= addDaysIso(slotDay, 14))
        out.push({
          source: "horaires",
          key: c.ids[0]!,
          day: c.from,
          until: c.to === c.from ? null : c.to,
          closed: !c.serviceId,
          service: c.service,
        });
  }
  if (st.srcBestSellers && hasPermission(ctx, "recipes.view") && hasPermission(ctx, "sales.view")) {
    try {
      const me = await menuEngineering(ctx, [est], { from: addDaysIso(today, -28), to: addDaysIso(today, -1) }, dbx);
      const items = me.groups
        .flatMap((g) => g.items)
        .sort((a, b) => b.quantity.cmp(a.quantity))
        .slice(0, 3)
        .map((i) => i.label);
      const monday = addDaysIso(slotDay, -((new Date(`${slotDay}T12:00:00Z`).getUTCDay() + 6) % 7));
      if (items.length >= 2) out.push({ source: "meilleures_ventes", key: `semaine-${monday}`, items });
    } catch {
      /* ventes ou fiches indisponibles : source ignorée */
    }
  }
  if (st.srcSeasonal) for (const m of seasonalMoments(slotDay)) out.push({ source: "saison", key: m.code, moment: m });
  if (st.srcReviews) {
    const RV = schema.reviews;
    const rows = await dbx
      .select({ id: RV.id, rating: RV.rating, author: RV.author, text: RV.text })
      .from(RV)
      .where(
        and(
          eq(RV.organizationId, org),
          eq(RV.establishmentId, est),
          gte(RV.rating, st.reviewMinRating),
          isNotNull(RV.text),
          // Date de l'avis, pas de son import : une fiche tout juste reliée apporte des avis de plusieurs années.
          gte(RV.reviewedOn, addDaysIso(today, -30)),
          sql`char_length(trim(${RV.text})) >= 20`,
        ),
      )
      .orderBy(desc(RV.rating), desc(RV.reviewedOn), desc(RV.createdAt))
      .limit(100);
    let kept = 0;
    for (const r of rows) {
      if (used.has(`avis|${r.id}`)) continue;
      if (kept >= 5) break;
      if (!isShowableReview({ rating: r.rating, text: r.text! })) continue;
      const excerpt = anonymizeReviewExcerpt(r.text!, r.author);
      if (excerpt.length >= 20) {
        out.push({ source: "avis", key: r.id, rating: r.rating, excerpt });
        kept++;
      }
    }
  }
  if (st.srcPhotos) {
    // Une photo jamais encore publiée sur Google : son vrai titre devient le sujet ; sans vrai titre (nom de fichier), texte général.
    for (const ph of await photoQueue(org, est, dbx, { unusedOnly: true, limit: 200 })) {
      // Proposition écartée par une personne : la photo suivante est proposée.
      if (used.has(`photo|${ph.id}`)) continue;
      // Photo illisible ou trop petite pour Google : ignorée.
      if (await photoImage(org, ph.id, dbx)) {
        out.push({ source: "photo", key: ph.id, title: photoSubject(ph.title), mediaId: ph.id });
        break;
      }
    }
  }
  return out;
}

/* ──────────────── Photos de la photothèque (v0.280) ──────────────── */

const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];
/** Taille maximale envoyée à Google (5 Mo) ; au-delà, ou plus large que 2 000 px, la photo est réduite en JPEG. */
const PHOTO_MAX_BYTES = 5 * 1024 * 1024,
  PHOTO_MAX_SIDE = 2000;

/**
 * Photos de l'établissement (et photos communes à l'organisation), sans les photos de produits du catalogue d'achats :
 * d'abord celles jamais publiées sur Google pour cet établissement (les plus anciennes déposées d'abord), puis celles dont la
 * dernière actualité est la plus ancienne. Une actualité écartée ou expirée n'a rien publié : sa photo reste libre. Jamais deux fois la même photo avant que toutes aient servi.
 */
async function photoQueue(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  o: { unusedOnly: boolean; limit: number },
) {
  const lastUse = sql<Date | null>`(SELECT max(gp.scheduled_for) FROM google_posts gp WHERE gp.photo_media_id = ${M.id} AND gp.establishment_id = ${establishmentId} AND gp.status NOT IN ('annule', 'expire'))`;
  return dbx
    .select({ id: M.id, title: M.title, tags: M.tags, createdAt: M.createdAt })
    .from(M)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
        o.unusedOnly ? sql`${lastUse} IS NULL` : undefined,
      ),
    )
    .orderBy(sql`${lastUse} ASC NULLS FIRST`, asc(M.createdAt), asc(M.id))
    .limit(o.limit);
}

/**
 * Page « Mes photos » : photos utilisables pour les actualités de l'établissement, dans l'ordre où ALTAIR les prendra,
 * avec la date de leur dernière actualité Google et le sujet tiré du titre (null : nom de fichier, la photo sert d'image seulement).
 */
export async function googlePhotoLibrary(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const order = await photoQueue(ctx.organizationId, establishmentId, dbx, {
    unusedOnly: false,
    limit: PHOTO_LIBRARY_MAX,
  });
  const ids = order.map((p) => p.id);
  const uses = ids.length
    ? await dbx
        .select({
          id: P.photoMediaId,
          n: sql<number>`count(*)::int`,
          last: sql<Date>`max(${P.scheduledFor})`,
          published: sql<number>`count(*) FILTER (WHERE ${P.status} = 'publie')::int`,
        })
        .from(P)
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            inArray(P.photoMediaId, ids),
            notInArray(P.status, ["annule", "expire"]),
          ),
        )
        .groupBy(P.photoMediaId)
    : [];
  const byId = new Map(uses.map((u) => [u.id, u]));
  // Les trois prochaines photos réellement utilisables (une photo trop petite ou illisible est signalée et sautée).
  const rejected = new Set<string>(),
    next: string[] = [];
  for (const p of order) {
    if (next.length >= 3 || rejected.size >= 10) break;
    if (await photoUsable(ctx.organizationId, p.id, dbx)) next.push(p.id);
    else rejected.add(p.id);
  }
  const photos = order.map((p) => {
    const u = byId.get(p.id);
    const rank = next.indexOf(p.id);
    return {
      id: p.id,
      title: p.title,
      tags: p.tags,
      url: `/media/${p.id}`,
      subject: photoSubject(p.title),
      createdAt: p.createdAt,
      rank: rank < 0 ? null : rank + 1,
      unusable: rejected.has(p.id),
      posts: u?.n ?? 0,
      published: u?.published ?? 0,
      lastPostAt: u?.last ? new Date(u.last) : null,
    };
  });
  return { photos, unused: photos.filter((p) => !p.posts).length };
}

/** L'image d'une photo ne change jamais : la réponse est gardée, au lieu de décoder trois photos à chaque ouverture. */
const usable = new Map<string, boolean>();
async function photoUsable(organizationId: string, mediaId: string, dbx: DB) {
  const known = usable.get(mediaId);
  if (known !== undefined) return known;
  const ok = !!(await photoImage(organizationId, mediaId, dbx));
  if (usable.size >= 5000) usable.clear();
  usable.set(mediaId, ok);
  return ok;
}

/** Photo prête pour Google : JPEG ou PNG de 5 Mo au plus ; WebP et grandes photos convertis en JPEG. null si illisible. */
export async function photoImage(
  organizationId: string,
  mediaId: string,
  dbx: DB,
): Promise<{ data: Buffer; mime: string } | null> {
  const [m] = await dbx
    .select({ data: M.data, mime: M.mime })
    .from(M)
    .where(and(eq(M.id, mediaId), eq(M.organizationId, organizationId)));
  if (!m) return null;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const img = await loadImageSafe(m.data);
    if (img.width < 250 || img.height < 250) return null; // Google refuse les images de moins de 250 px
    if (
      (m.mime === "image/jpeg" || m.mime === "image/png") &&
      m.data.length <= PHOTO_MAX_BYTES &&
      Math.max(img.width, img.height) <= PHOTO_MAX_SIDE
    )
      return { data: m.data, mime: m.mime };
    const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.width, img.height));
    const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return { data: Buffer.from(await c.encode("jpeg", 88)), mime: "image/jpeg" };
  } catch {
    return null;
  }
}

interface Suggestion {
  summary: string;
  rationale: string;
  generator: "ia" | "modele";
  cost: string | null;
}

/** Texte proposé : IA si une clé est active et le plafond mensuel non atteint, sinon (ou en cas d'erreur ou de sortie invalide) modèle. */
async function suggest(
  organizationId: string,
  facts: PostFacts,
  info: EstablishmentInfo,
  st: Settings | null,
  forbidden: string[],
  recent: string[],
  now: Date,
  dbx: DB,
): Promise<Suggestion> {
  const tpl = templateDraft(facts, info);
  const fallback = (why: string, cost: string | null = null): Suggestion => ({
    summary: tpl.summary,
    rationale: `${tpl.rationale} ${why}`.trim(),
    generator: "modele",
    cost,
  });
  const c = await aiConnection(organizationId, dbx);
  if (!c?.secretEnc || c.status !== "connected" || !encryptionAvailable())
    return fallback("(Modèle ALTAIR : aucune clé d'IA active.)");
  const capUsd = toDecimal(((c.publicConfig ?? {}) as Partial<AiBudgetConfig>).monthlyCapUsd ?? "20");
  if (toDecimal(await aiMonthSpend(organizationId, now, dbx)).gte(capUsd))
    return fallback("(Modèle ALTAIR : plafond mensuel de l'IA atteint.)");
  const ctaType = st?.defaultCtaType as LocalPostAction | null | undefined;
  try {
    const r = await suggestGooglePost(open(c.secretEnc), {
      establishment: info.name,
      city: info.city,
      source: facts.source,
      facts: factLines(facts, info),
      language: st?.language ?? "fr",
      ctaLabel: ctaType ? CTA_LABELS[ctaType] : null,
      forbiddenWords: forbidden,
      recentSummaries: recent,
    });
    const p = parseAiSuggestion(r.suggestion);
    if (!p || postProblems({ topicType: tpl.topicType, summary: p.summary }).length)
      return fallback("(Modèle ALTAIR : proposition de l'IA inutilisable.)", r.costUsd);
    return { summary: p.summary, rationale: p.rationale, generator: "ia", cost: r.costUsd };
  } catch (e) {
    if (!(e instanceof AiProviderError)) console.error("[actualités Google] IA", e);
    return fallback("(Modèle ALTAIR : service d'IA indisponible.)");
  }
}

/** Faits datés d'une actualité dont le jour est passé (menu du jour, fermeture, moment de l'année, fin d'événement). */
export function outdatedFacts(
  p: { facts: unknown; eventEndDate: string | null; topicType: string },
  today: string,
): boolean {
  const f = p.facts as PostFacts | null;
  if (f?.source === "menu_du_jour" || f?.source === "horaires") {
    if (((f.source === "horaires" && f.until) || f.day) < today) return true;
  }
  if (f?.source === "saison" && f.moment?.day && f.moment.day < today) return true;
  return (p.topicType === "EVENT" || p.topicType === "OFFER") && !!p.eventEndDate && p.eventEndDate < today;
}

/**
 * Jamais de publication périmée. Brouillons dont le créneau est passé sans validation : « expirée ». Une actualité rendue à
 * une personne avec une raison (mot interdit à l'envoi, validation à refaire) garde MAX_LATE_HOURS pour être corrigée : elle
 * expirait au passage suivant, juste après l'alerte qui demandait de la corriger (C04-081). Planifiées ou en
 * échec (y compris en attente d'accès Google) dont le créneau est dépassé de plus de MAX_LATE_HOURS, ou dont le jour des faits est
 * passé : « expirée » aussi, avec une alerte (rien n'est publié en retard le jour où l'accès revient).
 */
export async function expireGoogleDrafts(
  now = new Date(),
  dbx: DB = defaultDb,
  suite?: ReturnType<typeof chacun>,
): Promise<number> {
  const today = parisDay(now);
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      status: P.status,
      lastError: P.lastError,
      scheduledFor: P.scheduledFor,
      facts: P.facts,
      eventEndDate: P.eventEndDate,
      topicType: P.topicType,
    })
    .from(P)
    .where(and(inArray(P.status, ["planifie", "echec", "brouillon", "bloque"]), lt(P.scheduledFor, now)));
  const byEst = new Map<
    string,
    { id: string; organizationId: string; from: string; motif: string; reason: string }[]
  >();
  for (const p of rows) {
    const tooLate = now.getTime() - p.scheduledFor.getTime() > MAX_LATE_HOURS * 3_600_000;
    const unread = p.status === "brouillon" && p.lastError === null;
    if (!unread && !tooLate && !outdatedFacts(p, today)) continue;
    const list = byEst.get(p.establishmentId) ?? [];
    list.push({
      id: p.id,
      organizationId: p.organizationId,
      from: p.status,
      motif: unread ? "unvalidated" : tooLate ? "late" : "outdated",
      reason: unread
        ? "Créneau passé sans validation."
        : tooLate
          ? `Non publiée dans les ${MAX_LATE_HOURS} h suivant son créneau : expirée pour ne pas publier un contenu périmé.`
          : "Le jour de cette actualité est passé : expirée pour ne pas publier un contenu périmé.",
    });
    byEst.set(p.establishmentId, list);
  }
  // Un établissement à la fois, avec son journal et son alerte (C12-048) : si l'un des trois échoue, rien n'est écrit et la
  // passe suivante recommence ; les autres établissements continuent.
  const passe = suite ?? chacun("actualités Google en retard");
  let expired = 0;
  for (const [establishmentId, list] of byEst)
    await passe.essayer(`établissement ${establishmentId}`, async () => {
      const done = await dbx.transaction(async (tx) => {
        const { organizationId } = list[0]!;
        let n = 0,
          toTell = 0;
        for (const p of list) {
          const [u] = await tx
            .update(P)
            .set({ status: "expire", nextAttemptAt: null, lastError: p.reason, updatedAt: now })
            .where(
              and(
                eq(P.id, p.id),
                eq(P.status, p.from),
                lt(P.scheduledFor, now),
                p.motif === "unvalidated" ? isNull(P.lastError) : undefined,
              ),
            )
            .returning({ id: P.id });
          if (!u) continue;
          n++;
          await writeAudit(tx, {
            organizationId,
            userId: null,
            action: "google_post.expire",
            entityType: "google_post",
            entityId: p.id,
            after: { status: "expire", from: p.from, reason: p.motif },
          });
          // Rendue à une personne, déjà prévenue : Google n'y est pour rien, pas de seconde alerte.
          if (p.from !== "brouillon" && p.from !== "bloque") toTell++;
        }
        if (toTell)
          await alert(
            tx,
            organizationId,
            establishmentId,
            `${toTell} actualité${toTell > 1 ? "s" : ""} Google non publiée${toTell > 1 ? "s" : ""} à temps`,
            "Google n'a pas pu les recevoir à leur heure (accès en attente ou erreur) : elles ont expiré pour ne pas publier un contenu périmé.",
            "/reputation/actualites",
          );
        return n;
      });
      expired += done;
    });
  if (!suite) passe.conclure();
  return expired;
}

/**
 * Une passe de préparation : une fois par jour et par établissement (6 h – 22 h, Paris), pour chaque créneau à moins de
 * `lead_hours` encore libre, choisit une source (rotation) et prépare le texte (IA ou modèle). Organisations de démonstration ou
 * suspendues exclues ; arrêt d'urgence : rien. Les droits de la personne qui a enregistré les réglages sont relus.
 */
export async function generateGooglePostDrafts(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const h = parisHourOf(now);
  if (h < 6 || h >= 22) return 0;
  const O = schema.organizations;
  const list = await dbx
    .select({ s: S })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(and(eq(S.enabled, true), eq(O.isDemo, false), isNull(O.suspendedAt), isNotNull(S.updatedBy)));
  const today = parisDay(now);
  let created = 0;
  for (const { s: st } of list) {
    if (st.lastGeneratedAt && parisDay(st.lastGeneratedAt) === today) continue;
    if ((await automationState(st.organizationId, dbx)).paused) continue;
    const before = created;
    let toApprove = 0;
    try {
      const ctx = await activeCtx(st.updatedBy, st.organizationId, st.establishmentId, dbx);
      if (!ctx) {
        await dbx.update(S).set({ lastGeneratedAt: now }).where(eq(S.establishmentId, st.establishmentId));
        // Prévenir une fois par enregistrement des réglages : la préparation s'arrêtait sans un mot (C04-082).
        const L = schema.auditLog;
        const [told] = await dbx
          .select({ id: L.id })
          .from(L)
          .where(
            and(
              eq(L.organizationId, st.organizationId),
              eq(L.action, "google_post.generate_skipped"),
              eq(L.entityId, st.establishmentId),
              gte(L.createdAt, st.updatedAt),
            ),
          )
          .limit(1);
        if (!told)
          await alert(
            dbx,
            st.organizationId,
            st.establishmentId,
            "Actualités Google : plus rien ne se prépare",
            PREPARER_GONE,
            "/reputation/actualites/reglages",
          );
        await writeAudit(dbx, {
          organizationId: st.organizationId,
          userId: null,
          action: "google_post.generate_skipped",
          entityType: "establishment",
          entityId: st.establishmentId,
          after: { reason: "rights" },
        });
        continue;
      }
      const autopublish =
        st.autopublish &&
        !st.pausedReason &&
        !!(await activeCtx(st.enabledBy, st.organizationId, st.establishmentId, dbx));
      // Une passe par jour : un créneau est préparé à la dernière passe qui précède « créneau − lead_hours », donc au moins
      // lead_hours avant lui (prochaine passe : demain 6 h, Paris).
      const nextRun = parisInstant(addDaysIso(today, 1), "06:00").getTime();
      const slots = slotsFor(
        {
          scheduleMode: st.scheduleMode as "weekdays" | "per_week",
          weekdays: st.weekdays,
          perWeek: st.perWeek,
          postTime: st.postTime,
        },
        today,
        10,
      ).filter((t) => t.getTime() > now.getTime() && t.getTime() - st.leadHours * 3_600_000 <= nextRun);
      if (slots.length) {
        const info = await estInfo(st.organizationId, st.establishmentId, now, dbx);
        const words = await forbiddenFor(ctx, st.establishmentId, dbx);
        const defaultCtaUrl = await liveBookingLink(st.defaultCtaUrl, st.organizationId, st.establishmentId, dbx);
        // Annulées par un changement de rythme : ni leur source ni leur jour ne sont « pris ».
        const live = sql`NOT (${P.status} = 'annule' AND ${P.lastError} IS NOT DISTINCT FROM ${SETTINGS_RHYTHM_CHANGED})`;
        const used = new Set(
          (
            await dbx
              .select({ source: P.source, key: P.sourceKey })
              .from(P)
              .where(and(eq(P.establishmentId, st.establishmentId), isNotNull(P.sourceKey), live))
          ).map((r) => `${r.source}|${r.key}`),
        );
        for (const slot of slots) {
          // Une seule actualité par établissement et par jour (Paris) : un brouillon déplacé, une actualité saisie à la main ou une
          // actualité écartée par une personne occupent leur jour, qui n'est pas rempli de nouveau.
          const day = parisDay(slot);
          const [taken] = await dbx
            .select({ id: P.id })
            .from(P)
            .where(
              and(
                eq(P.establishmentId, st.establishmentId),
                live,
                sql`NOT (${P.status} = 'annule' AND ${P.source} = 'manuel')`,
                or(
                  and(
                    gte(P.scheduledFor, parisInstant(day, "00:00")),
                    lt(P.scheduledFor, parisInstant(addDaysIso(day, 1), "00:00")),
                  ),
                  eq(P.scheduledFor, slot),
                ),
              ),
            )
            .limit(1);
          if (taken) continue;
          const candidates = (await gatherFacts(ctx, st, parisDay(slot), now, dbx, used)).filter(
            (f) => !used.has(`${f.source}|${f.key}`),
          );
          const recent = await dbx
            .select({ source: P.source, summary: P.summary })
            .from(P)
            .where(and(eq(P.establishmentId, st.establishmentId), ne(P.status, "annule")))
            .orderBy(desc(P.scheduledFor))
            .limit(5);
          const facts = pickSource(
            candidates,
            recent.map((r) => r.source),
          );
          if (!facts) continue; // aucune donnée réelle pour ce créneau : rien n'est inventé
          used.add(`${facts.source}|${facts.key}`);
          const d = await suggest(
            st.organizationId,
            facts,
            { ...info, publishDay: day },
            st,
            words,
            recent.map((r) => r.summary),
            now,
            dbx,
          );
          const bad = findForbiddenWords(d.summary, words);
          const status: GooglePostStatus = bad.length ? "bloque" : autopublish ? "planifie" : "brouillon";
          const ctaType = (
            st.defaultCtaType && (st.defaultCtaType === "CALL" || isHttpsUrl(defaultCtaUrl)) ? st.defaultCtaType : null
          ) as LocalPostAction | null;
          const visualId = facts.source === "menu_du_jour" || facts.source === "evenement" ? facts.visualId : null;
          let image: Buffer | null = null,
            imageMime: string | null = null,
            photoMediaId: string | null = null;
          if (visualId) {
            const [v] = await dbx
              .select({ template: V.template, format: V.format, content: V.content, photo: V.photo })
              .from(V)
              .where(eq(V.id, visualId));
            image = v ? await renderImage(st.organizationId, st.establishmentId, v, dbx) : null;
            if (image) imageMime = "image/png";
          }
          // Sans visuel du Studio : une photo de la photothèque (celle de l'actualité « photo », sinon la prochaine de la rotation).
          if (!image && st.srcPhotos) {
            const queue =
              facts.source === "photo"
                ? [{ id: facts.mediaId }]
                : await photoQueue(st.organizationId, st.establishmentId, dbx, { unusedOnly: false, limit: 60 });
            for (const ph of queue) {
              // Trop petite ou illisible : passée. Elles restent en tête de file, d'où la lecture au-delà des cinq premières.
              if (!(await photoUsable(st.organizationId, ph.id, dbx))) continue;
              const got = await photoImage(st.organizationId, ph.id, dbx);
              if (got) {
                image = got.data;
                imageMime = got.mime;
                photoMediaId = ph.id;
                break;
              }
            }
          }
          const id = await dbx.transaction(async (tx) => {
            const [p] = await tx
              .insert(P)
              .values({
                organizationId: st.organizationId,
                establishmentId: st.establishmentId,
                source: facts.source as GooglePostSource,
                sourceKey: facts.key,
                generator: d.generator,
                rationale: d.rationale,
                facts: facts as unknown as Record<string, unknown>,
                topicType: "STANDARD" as LocalPostTopic,
                summary: d.summary,
                ctaType,
                ctaUrl: ctaType && ctaType !== "CALL" ? defaultCtaUrl : null,
                visualId,
                photoMediaId,
                image,
                imageMime,
                publicToken: newToken(),
                scheduledFor: slot,
                status,
                nextAttemptAt: status === "planifie" ? slot : null,
                blockedWords: bad.length ? bad : null,
                lastError: bad.length
                  ? "Mot interdit dans le texte proposé : rien ne sera publié tant qu'il n'est pas corrigé."
                  : null,
                aiCostUsd: d.cost,
              })
              .onConflictDoNothing()
              .returning({ id: P.id });
            if (!p) return null;
            if (photoMediaId)
              await tx
                .update(M)
                .set({ usedCount: sql`${M.usedCount} + 1`, lastUsedAt: now })
                .where(and(eq(M.id, photoMediaId), eq(M.organizationId, st.organizationId)));
            await writeAudit(tx, {
              organizationId: st.organizationId,
              userId: null,
              action: "google_post.generate",
              entityType: "google_post",
              entityId: p.id,
              after: {
                source: facts.source,
                sourceKey: facts.key,
                generator: d.generator,
                status,
                scheduledFor: slot.toISOString(),
                blockedWords: bad,
                photoMediaId,
              },
            });
            return p.id;
          });
          if (!id) continue;
          created++;
          if (status !== "planifie") toApprove++;
          if (bad.length)
            await alert(
              dbx,
              st.organizationId,
              st.establishmentId,
              "Actualité Google bloquée",
              `Mot interdit (« ${bad.join(" », « ")} ») dans le texte proposé : rien ne sera publié tant qu'il n'est pas corrigé.`,
              `/reputation/actualites/${id}`,
            );
        }
      }
      await dbx.update(S).set({ lastGeneratedAt: now }).where(eq(S.establishmentId, st.establishmentId));
    } catch (e) {
      console.error("[actualités Google] préparation", st.establishmentId, e);
    }
    if (toApprove > 0 && created > before) {
      try {
        const to = (await membersWithAccess(dbx, st.organizationId, st.establishmentId))
          .filter((m) => m.access && hasPermission(m.subject, "reviews.manage"))
          .map((m) => m.id);
        await notify(dbx, st.organizationId, to, {
          kind: "google_post_a_valider",
          establishmentId: st.establishmentId,
          title: `${toApprove} actualité${toApprove > 1 ? "s" : ""} Google à valider`,
          body: `${toApprove > 1 ? "Préparées" : "Préparée"} par ALTAIR : relisez, modifiez si besoin, puis validez ou écartez.`,
          href: "/reputation/actualites",
        });
      } catch (e) {
        console.error("[actualités Google] notification", e);
      }
    }
  }
  return created;
}

async function alert(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  title: string,
  body: string,
  href: string,
) {
  const people = await reviewRecipients(dbx, organizationId, establishmentId, ["owner", "admin", "director"]);
  await notify(
    dbx,
    organizationId,
    people.map((p) => p.id),
    { kind: "avis_alerte", title, body, href, establishmentId },
  );
}

/* ──────────────── Publication (planificateur) ──────────────── */

type DuePost = typeof P.$inferSelect;
/** Envois à Google par passe ; les suivantes partent à la passe d'après. */
const SENDS_PER_PASS = 200;
export interface GooglePostPublishResult {
  published: number;
  failed: number;
  waiting: number;
  blocked: number;
  reconciled: number;
  paused: number;
  outsideHours: boolean;
}

const inputOf = (p: DuePost, imageUrl: string | null, language: string): LocalPostInput => ({
  topicType: p.topicType as LocalPostTopic,
  summary: p.summary,
  languageCode: language,
  cta: p.ctaType ? { type: p.ctaType as LocalPostAction, url: p.ctaUrl } : null,
  event:
    p.eventTitle && p.eventStartDate && p.eventEndDate
      ? {
          title: p.eventTitle,
          startDate: p.eventStartDate,
          startTime: p.eventStartTime,
          endDate: p.eventEndDate,
          endTime: p.eventEndTime,
        }
      : null,
  offer:
    p.topicType === "OFFER"
      ? { couponCode: p.offerCoupon, redeemOnlineUrl: p.offerUrl, termsConditions: p.offerTerms }
      : null,
  imageUrl,
});

/**
 * Publie les actualités dues (8 h – 22 h, Paris), organisation par organisation. Rien pour une organisation de démonstration ou
 * suspendue ; arrêt d'urgence relu avant chaque envoi. Sans accès Google : « en attente d'accès », aucun essai consommé.
 */
export async function publishDueGooglePosts(
  now = new Date(),
  appUrl: string | null,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<GooglePostPublishResult> {
  const res: GooglePostPublishResult = {
    published: 0,
    failed: 0,
    waiting: 0,
    blocked: 0,
    reconciled: 0,
    paused: 0,
    outsideHours: false,
  };
  if (!inPublishHours(now)) {
    res.outsideHours = true;
    return res;
  }
  const O = schema.organizations;
  const stale = new Date(now.getTime() - 30 * 60_000);
  // Sans l'image ni limite ici : une actualité en attente d'accès ne retient jamais les suivantes (C12-041). L'actualité
  // complète est relue une par une, juste avant son envoi.
  const rows = await dbx
    .select({
      p: {
        id: P.id,
        organizationId: P.organizationId,
        establishmentId: P.establishmentId,
        status: P.status,
        lastError: P.lastError,
      },
    })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(
      and(
        eq(O.isDemo, false),
        isNull(O.suspendedAt),
        sql`((${P.status} IN ('planifie', 'echec') AND ${P.nextAttemptAt} <= ${now} AND ${P.attempts} < ${MAX_ATTEMPTS})
      OR (${P.status} = 'publishing' AND ${P.updatedAt} < ${stale}))`,
      ),
    )
    .orderBy(asc(P.nextAttemptAt));
  type Due = (typeof rows)[number]["p"];
  let sends = 0;
  const byOrg = new Map<string, Due[]>();
  for (const { p } of rows) byOrg.set(p.organizationId, [...(byOrg.get(p.organizationId) ?? []), p]);
  for (const [organizationId, posts] of byOrg) {
    if ((await automationState(organizationId, dbx)).paused) {
      res.paused++;
      continue;
    }
    const connected = googleConfigured() && isConnected(await orgConnection(organizationId, dbx));
    let token: string | null = null,
      tokenError: string | null = null;
    const byEst = new Map<string, Due[]>();
    for (const p of posts) byEst.set(p.establishmentId, [...(byEst.get(p.establishmentId) ?? []), p]);
    for (const [establishmentId, list] of byEst) {
      const loc = locationOf(await establishmentConnection(organizationId, establishmentId, dbx));
      const wait = async (p: Due, msg: string) => {
        if (p.status === "publishing") return;
        if (p.lastError !== msg)
          await dbx
            .update(P)
            .set({ lastError: msg, updatedAt: now })
            .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])));
        res.waiting++;
      };
      if (!connected || !loc) {
        for (const p of list) await wait(p, AWAITING_GOOGLE);
        continue;
      }
      if (!token && !tokenError) {
        try {
          token = await accessToken(organizationId, dbx, f, now);
        } catch (e) {
          tokenError = safeError(e);
        }
      }
      if (!token) {
        for (const p of list) await wait(p, `En attente d'accès Google : ${tokenError ?? "jeton indisponible"}`);
        continue;
      }
      const st = await settingsRow(organizationId, establishmentId, dbx);
      for (const { id, status: was } of list) {
        if (sends >= SENDS_PER_PASS) return res;
        const [p] = await dbx.select().from(P).where(eq(P.id, id));
        // Annulée ou reprise par une personne depuis le début de la passe.
        if (!p || p.status !== was) continue;
        sends++;
        let r: Awaited<ReturnType<typeof publishOne>> | "reconciled";
        try {
          r =
            p.status === "publishing"
              ? await reconcile(p, token, loc, now, dbx, f)
              : await publishOne(p, st, token, loc, appUrl, now, dbx, f);
        } catch (e) {
          // Une actualité en erreur ne retient jamais celles des autres établissements ; déjà partie, `reconcile` la retrouvera.
          console.error("[actualités Google] publication", p.id, safeError(e));
          res.failed++;
          continue;
        }
        if (r === "stop") {
          res.paused++;
          break;
        }
        if (r) res[r]++;
      }
    }
  }
  return res;
}

/** Publication interrompue (processus arrêté pendant l'envoi) : retrouvée chez Google (même texte, créée après la réservation) ou nouvel essai. Jamais de doublon. */
async function reconcile(
  p: DuePost,
  token: string,
  loc: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<"reconciled" | "failed" | null> {
  let found;
  try {
    const list = await listLocalPosts(token, loc, f);
    const since = p.updatedAt.getTime() - 5 * 60_000;
    found =
      list.find(
        (x) => x.name && x.summary?.trim() === p.summary.trim() && (!x.createTime || x.createTime.getTime() >= since),
      ) ?? null;
  } catch (e) {
    console.error("[actualités Google] rapprochement", p.id, safeError(e));
    return null; // relu à la passe suivante, jamais renvoyé sans vérification
  }
  const final = p.attempts >= MAX_ATTEMPTS;
  await dbx.transaction(async (tx) => {
    const set = found
      ? {
          status: "publie",
          googleName: found.name,
          googleState: found.state,
          searchUrl: found.searchUrl,
          publishedAt: found.createTime ?? now,
          lastError: null,
          nextAttemptAt: null,
        }
      : {
          status: "echec",
          lastError: `Publication interrompue et introuvable chez Google${final ? "." : " : nouvel essai."}`,
          // Premier essai repris tout de suite ; ensuite, délai croissant comme les autres échecs.
          nextAttemptAt: final ? null : p.attempts <= 1 ? now : retryAt(now, p.attempts),
        };
    await tx
      .update(P)
      .set({ ...set, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing")));
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "google_post.reconcile",
      entityType: "google_post",
      entityId: p.id,
      after: { found: !!found, googleName: found?.name ?? null },
    });
  });
  if (!found && final)
    await alert(
      dbx,
      p.organizationId,
      p.establishmentId,
      "Échec de publication d'une actualité Google",
      "Google n'a pas répondu et l'actualité n'est pas en ligne.",
      `/reputation/actualites/${p.id}`,
    );
  return found ? "reconciled" : "failed";
}

async function pauseAutopublish(dbx: DB, st: Settings, reason: string, now: Date) {
  await dbx.transaction(async (tx) => {
    await tx.update(S).set({ pausedReason: reason, updatedAt: now }).where(eq(S.establishmentId, st.establishmentId));
    await tx
      .update(P)
      .set({ status: "brouillon", nextAttemptAt: null, lastError: reason, updatedAt: now })
      .where(
        and(eq(P.establishmentId, st.establishmentId), inArray(P.status, ["planifie", "echec"]), isNull(P.approvedBy)),
      );
    await writeAudit(tx, {
      organizationId: st.organizationId,
      userId: null,
      action: "google_post.autopublish_paused",
      entityType: "establishment",
      entityId: st.establishmentId,
      after: { reason },
    });
  });
  await alert(
    dbx,
    st.organizationId,
    st.establishmentId,
    "Publication automatique des actualités Google en pause",
    reason,
    "/reputation/actualites/reglages",
  );
}

/** Un essai de publication. Renvoie le compteur à incrémenter, null (rien fait) ou "stop" (arrêt d'urgence). */
async function publishOne(
  p: DuePost,
  st: Settings | null,
  token: string,
  loc: string,
  appUrl: string | null,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<"published" | "failed" | "waiting" | "blocked" | "stop" | null> {
  // Qui publie : la personne qui a validé, sinon celle qui a activé la publication automatique (droits relus).
  let actor: AccessContext | null;
  if (p.approvedBy) {
    actor = await activeCtx(p.approvedBy, p.organizationId, p.establishmentId, dbx);
    if (!actor) {
      await dbx.transaction(async (tx) => {
        const r = await tx
          .update(P)
          .set({
            status: "brouillon",
            approvedBy: null,
            approvedAt: null,
            nextAttemptAt: null,
            lastError:
              "La personne qui a validé n'a plus les droits sur les avis de cet établissement : à valider de nouveau.",
            updatedAt: now,
          })
          .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])))
          .returning({ id: P.id });
        if (r.length) {
          await writeAudit(tx, {
            organizationId: p.organizationId,
            userId: null,
            action: "google_post.unapproved",
            entityType: "google_post",
            entityId: p.id,
            after: { reason: "rights" },
          });
          await alert(
            tx,
            p.organizationId,
            p.establishmentId,
            "Actualité Google à valider de nouveau",
            `La personne qui l'avait validée n'a plus accès aux avis de cet établissement : rien n'est parti. Validez-la dans les ${MAX_LATE_HOURS} heures, sinon elle expire.`,
            `/reputation/actualites/${p.id}`,
          );
        }
      });
      return null;
    }
  } else if (st?.enabled && st.autopublish && !st.pausedReason) {
    // Publication sans validation seulement tant que la préparation automatique ET la publication automatique sont actives.
    actor = await activeCtx(st.enabledBy, p.organizationId, p.establishmentId, dbx);
    if (!actor) {
      await pauseAutopublish(
        dbx,
        st,
        "La personne qui a activé la publication automatique des actualités n'a plus les droits sur les avis de cet établissement : réactivez-la.",
        now,
      );
      return null;
    }
  } else {
    await dbx
      .update(P)
      .set({
        status: "brouillon",
        nextAttemptAt: null,
        lastError: "Publication automatique désactivée : à valider.",
        updatedAt: now,
      })
      .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])));
    return null;
  }
  // Réservation atomique, arrêt d'urgence relu dans la même transaction.
  const claimed = await dbx.transaction(async (tx) => {
    const [as] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, p.organizationId));
    if (as?.paused) return "stop" as const;
    const [c] = await tx
      .update(P)
      .set({ status: "publishing", attempts: sql`${P.attempts} + 1`, updatedAt: now })
      .where(
        and(
          eq(P.id, p.id),
          inArray(P.status, ["planifie", "echec"]),
          lte(P.nextAttemptAt, now),
          lt(P.attempts, MAX_ATTEMPTS),
        ),
      )
      .returning();
    return c ?? null;
  });
  if (claimed === "stop") return "stop";
  if (!claimed) return null;
  const attempts = claimed.attempts;
  /**
   * Fin de l'essai, seulement si l'actualité est toujours « en cours de publication » : annulée entre-temps (fiche changée, compte
   * déconnecté), elle le reste et n'est jamais relancée. Exception : une actualité réellement créée chez Google est enregistrée
   * « publiée » (avec son nom Google) pour pouvoir être retirée. Renvoie false si l'actualité avait été annulée.
   */
  const finish = async (status: GooglePostStatus, extra: Partial<typeof P.$inferInsert>) =>
    dbx.transaction(async (tx) => {
      const from: GooglePostStatus[] = status === "publie" ? ["publishing", "annule"] : ["publishing"];
      const done = await tx
        .update(P)
        .set({ status, updatedAt: new Date(), ...extra })
        .where(and(eq(P.id, p.id), inArray(P.status, from)))
        .returning({ id: P.id });
      await writeAudit(tx, {
        organizationId: p.organizationId,
        userId: actor!.userId,
        action: "google_post.publish",
        entityType: "google_post",
        entityId: p.id,
        after: done.length
          ? {
              status,
              attempts,
              error: extra.lastError ?? null,
              googleName: extra.googleName ?? null,
              blockedWords: extra.blockedWords ?? null,
            }
          : { status: "annule", attempts, cancelledDuringSend: true, error: extra.lastError ?? null },
      });
      return done.length > 0;
    });
  // Mots interdits et règles revérifiés avec les réglages du moment.
  const bad = findForbiddenWords(
    [claimed.summary, claimed.eventTitle, claimed.offerTerms].filter(Boolean).join("\n"),
    await forbiddenFor(actor, p.establishmentId, dbx),
  );
  const problems = postProblems(claimed);
  if (bad.length || problems.length) {
    if (
      !(await finish("bloque", {
        attempts: attempts - 1,
        blockedWords: bad.length ? bad : null,
        lastError: bad.length ? "Mot interdit dans l'actualité : rien n'a été publié." : problems.join(" "),
        nextAttemptAt: null,
      }))
    )
      return null;
    await alert(
      dbx,
      p.organizationId,
      p.establishmentId,
      "Actualité Google bloquée",
      bad.length ? `Mot interdit (« ${bad.join(" », « ")} ») : rien n'a été publié.` : problems.join(" "),
      `/reputation/actualites/${p.id}`,
    );
    return "blocked";
  }
  const imageUrl = appUrl && claimed.image ? `${appUrl}/api/google-posts/image/${claimed.publicToken}` : null;
  const ctaUrl = await liveBookingLink(claimed.ctaUrl, p.organizationId, p.establishmentId, dbx);
  let sent: Awaited<ReturnType<typeof createLocalPost>>;
  try {
    sent = await createLocalPost(
      token,
      loc,
      inputOf({ ...claimed, ctaUrl }, imageUrl, claimed.generator === "modele" ? "fr" : (st?.language ?? "fr")),
      f,
    );
  } catch (e) {
    if (e instanceof GoogleError && e.code === "no_access" && e.detail === "quota") {
      // Accès API non accordé (quota 0) : en attente, sans consommer d'essai (borné par MAX_LATE_HOURS, voir expireGoogleDrafts).
      if (
        !(await finish("planifie", {
          attempts: attempts - 1,
          lastError: AWAITING_API,
          nextAttemptAt: new Date(now.getTime() + 6 * 3_600_000),
        }))
      )
        return null;
      return "waiting";
    }
    // Pas de réponse de Google (délai dépassé, coupure, panne) : l'actualité est peut-être créée. Elle reste « en cours »
    // et `reconcile` la cherche chez Google avant tout nouvel essai, pour ne jamais la publier deux fois.
    if (e instanceof GoogleError && e.retryable && (e.status === null || [500, 502, 504].includes(e.status))) {
      await dbx
        .update(P)
        .set({
          lastError: "Google n'a pas répondu : ALTAIR vérifie si l'actualité est en ligne avant de réessayer.",
          updatedAt: now,
        })
        .where(and(eq(P.id, p.id), eq(P.status, "publishing")));
      return "waiting";
    }
    // Droits insuffisants sur la fiche (403) ou autre erreur définitive : échec, alerte, jamais d'attente sans fin.
    const retry = e instanceof GoogleError ? e.retryable : true;
    const final = !retry || attempts >= MAX_ATTEMPTS;
    if (!(await finish("echec", { lastError: safeError(e), nextAttemptAt: final ? null : retryAt(now, attempts) })))
      return null;
    if (final)
      await alert(
        dbx,
        p.organizationId,
        p.establishmentId,
        "Échec de publication d'une actualité Google",
        safeError(e),
        `/reputation/actualites/${p.id}`,
      );
    return "failed";
  }
  // Hors du `try` : en ligne chez Google, une panne d'enregistrement ici ne doit jamais programmer un second envoi.
  // L'actualité reste « en cours » et `reconcile` la retrouve.
  await finish("publie", {
    ctaUrl,
    googleName: sent.name,
    googleState: sent.state,
    searchUrl: sent.searchUrl,
    publishedAt: now,
    lastError: null,
    nextAttemptAt: null,
  });
  return "published";
}

/** Passe complète du planificateur : brouillons expirés, préparation, publication. */
export async function runGooglePosts(
  now = new Date(),
  appUrl: string | null = null,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  // Son échec est signalé à la fin : il n'empêche ni la préparation ni la publication des autres restaurants (C12-048).
  const retard = chacun("actualités Google en retard");
  const expired = await expireGoogleDrafts(now, dbx, retard);
  const generated = await generateGooglePostDrafts(now, dbx);
  const pub = await publishDueGooglePosts(now, appUrl, dbx, f);
  retard.conclure();
  return { expired, generated, ...pub };
}
