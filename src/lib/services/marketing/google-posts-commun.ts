import { randomBytes } from "node:crypto";
import { eq, and, gte, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { PUBLISH_HOURS } from "@/lib/google/publishing";
import { slotsFor } from "@/lib/google-posts/rules";
import { addDaysIso, frLongDay, isHHMM, parisDay, parisInstant } from "@/lib/social/rules";
import { trackedBookingLink } from "@/lib/services/reservations/booking-channels";
import { notify } from "@/lib/services/core/feedback";
import { reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class GooglePostError extends DomainError {}
export const S = schema.googlePostSettings,
  P = schema.googlePosts,
  V = schema.studioVisuals,
  M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const newToken = () => randomBytes(24).toString("base64url");
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Message affiché tant que Google ne permet pas de publier (aucun essai consommé). */
export const AWAITING_GOOGLE =
  "En attente d'accès Google : rien n'est publié tant que l'accès aux API Business Profile n'est pas accordé, le compte Google relié et la fiche choisie.";
/** Réglages enregistrés par une personne partie ou sans droit sur les avis : ses droits servent à la préparation. */
export const PREPARER_GONE =
  "La personne qui a enregistré ces réglages n'a plus accès aux avis de cet établissement : enregistrez-les de nouveau pour que la préparation reprenne.";
/** Jour du rythme resté vide : aucune source cochée n'avait de donnée (rien n'est inventé). */
export const nothingToTell = (day: string, today: string) =>
  `Rien de préparé pour ${frLongDay(day, today)} : les sources cochées n'ont rien donné pour ce jour.`;
export const NOTHING_HELP = "Ajoutez une photo, cochez une autre source ou écrivez l'actualité vous-même.";
/** Annulations par les réglages (le créneau peut alors être préparé de nouveau). */
export const SETTINGS_RHYTHM_CHANGED =
  "Rythme des actualités modifié : créneau qui ne correspond plus, annulée sans être publiée.";
/** Au-delà de ce retard sur son créneau, une actualité n'est plus publiée (contenu périmé). */
export const MAX_LATE_HOURS = 24;
export const AWAITING_API =
  "En attente d'accès Google : l'accès aux API Business Profile n'est pas encore accordé par Google (quota 0). Nouvel essai dans 6 heures.";

/** Annulées par un changement de rythme : ni leur source ni leur jour ne sont « pris ». */
export const liveSlot = sql`NOT (${P.status} = 'annule' AND ${P.lastError} IS NOT DISTINCT FROM ${SETTINGS_RHYTHM_CHANGED})`;

/**
 * Une seule actualité par établissement et par jour (Paris) : un brouillon déplacé, une actualité saisie à la main ou une
 * actualité écartée par une personne occupent leur jour, qui n'est pas rempli de nouveau.
 */
export async function dayTaken(establishmentId: string, slot: Date, dbx: DB): Promise<boolean> {
  const day = parisDay(slot);
  const [taken] = await dbx
    .select({ id: P.id })
    .from(P)
    .where(
      and(
        eq(P.establishmentId, establishmentId),
        liveSlot,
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
  return !!taken;
}

/**
 * Créneaux à préparer par la passe de ce moment. Une passe par jour : un créneau est préparé à la dernière passe qui précède
 * « créneau − lead_hours », donc au moins lead_hours avant lui (prochaine passe : demain 6 h, Paris).
 */
export function slotsToPrepare(
  st: Pick<typeof S.$inferSelect, "scheduleMode" | "weekdays" | "perWeek" | "postTime" | "leadHours">,
  now: Date,
): Date[] {
  const today = parisDay(now);
  const nextRun = parisInstant(addDaysIso(today, 1), "06:00").getTime();
  return slotsFor(
    {
      scheduleMode: st.scheduleMode as "weekdays" | "per_week",
      weekdays: st.weekdays,
      perWeek: st.perWeek,
      postTime: st.postTime,
    },
    today,
    10,
  ).filter((t) => t.getTime() > now.getTime() && t.getTime() - st.leadHours * 3_600_000 <= nextRun);
}

/* ──────────────── Réglages ──────────────── */

export const hhmm = z
  .string()
  .trim()
  .refine(isHHMM, "Heure incomplète : écrivez-la comme 14:30.")
  // Hors de cette plage, l'actualité du jour attendrait le lendemain et expirerait sans jamais partir.
  .refine(
    (v) => !isHHMM(v) || (Number(v.slice(0, 2)) >= PUBLISH_HOURS.from && Number(v.slice(0, 2)) < PUBLISH_HOURS.to),
    "Les actualités partent entre 8 h et 22 h : choisissez une heure dans cette plage.",
  );
export const bool = z
  .union([z.boolean(), z.literal("on"), z.literal("")])
  .optional()
  .transform((v) => v === true || v === "on");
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

export async function orgIsDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}
export async function settingsRow(organizationId: string, establishmentId: string, dbx: DB) {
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
export async function bookingUrl(organizationId: string, establishmentId: string, dbx: DB) {
  return trackedBookingLink(organizationId, establishmentId, "actualites", appUrlFromEnv(), dbx);
}

/**
 * Bouton « Réserver » enregistré avant un nouveau lien de réservation : l'ancien jeton ne mène plus nulle part, alors que
 * l'actualité reste des mois sur Google. Le jeton du moment le remplace ; tout autre lien est rendu tel quel, y compris
 * celui d'un autre établissement de l'organisation.
 */
export async function liveBookingLink(url: string | null, organizationId: string, establishmentId: string, dbx: DB) {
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

/* ──────────────── Actualités ──────────────── */

export const postCols = {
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
  photoMediaId: P.photoMediaId,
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
export type PostRow = Awaited<ReturnType<typeof getPostRow>>;

export async function getPostRow(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new GooglePostError("Actualité introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select(postCols)
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new GooglePostError("Actualité introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function forbiddenFor(ctx: Pick<AccessContext, "organizationId">, establishmentId: string, dbx: DB) {
  return (await reputationPolicyFor(ctx, [establishmentId], dbx)).get(establishmentId)!.forbiddenWords;
}

/* ──────────────── Préparation automatique (planificateur, sans contexte utilisateur) ──────────────── */

export type Settings = typeof S.$inferSelect;

export async function alert(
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
