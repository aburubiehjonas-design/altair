/**
 * Publication automatique des réponses aux avis Google (v0.132, ADR-141).
 *
 * - Par établissement et par note (1 à 5 ★), désactivée par défaut ; activer un niveau exige `reviews.manage`, Google connecté
 *   avec un établissement Google choisi, une organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT ».
 * - Seuls les avis NOUVEAUX (créés chez Google après l'activation et après la connexion) sont concernés : jamais l'historique.
 * - Réponse = moteur de modèles v0.90 (action, modèle, ton, langue, signature). Un mot interdit (ou plus de 4096 octets) :
 *   jamais publié, brouillon bloqué et alerte. Mots interdits revérifiés juste avant la publication avec les réglages du moment.
 * - Délai par note avant publication (une personne peut modifier, annuler ou publier au prochain passage).
 * - Jamais deux publications (une ligne par avis, réservation atomique), jamais d'écrasement : relecture de l'avis chez Google
 *   juste avant `updateReply` (qui remplace une réponse existante).
 * - Arrêt d'urgence des automatisations, organisation de démonstration : rien n'est publié. 5 essais au plus.
 * - Audit de chaque essai de publication (au nom de la personne qui a activé la publication automatique).
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  type AccessContext,
  type Role,
} from "@/lib/auth/permissions";
import {
  GoogleError,
  REPLY_MAX_BYTES,
  getReview as googleGetReview,
  starRating,
  updateReply,
  type GoogleFetcher,
} from "@/lib/google/business";
import {
  buildReplyDraft,
  signatureFor,
  findForbiddenWords,
  firstNameOf,
  levelOf,
  type EffectivePolicy,
  type Level,
  type LevelKey,
} from "@/lib/reputation/rules";
import type { AutopublishLevels } from "@/lib/db/schema";
import {
  checkAutoReply,
  hasLeftoverMarker,
  leftoverMarkers,
  ratingMismatch,
  repairMarkers,
  draftLanguage,
} from "@/lib/reputation/reply-safety";
import {
  AUTOPUBLISH_CONFIRMATION,
  MAX_ATTEMPTS,
  PUBLISH_HOURS,
  RETRY_DELAYS_MIN,
  parisHourOf,
} from "@/lib/google/publishing";
import { isRejected, replyStateOf, splitTranslation } from "@/lib/google/moderation";
import { writeAudit } from "@/lib/services/core/audit";
import { replyKeywords } from "@/lib/services/marketing/reply-keywords";
import { notify } from "@/lib/services/core/feedback";
import { loadAccessContext } from "@/lib/services/core/access";
import { automationState } from "@/lib/services/steering/automations";
import { reputationPolicyFor, reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
  type GoogleOrgConfig,
  type Tx,
} from "@/lib/services/marketing/google-connection";
import { DomainError } from "@/lib/errors";
import { CHANGE_AVANT_ENVOI, CHANGE_AVANT_SAISIE, versionTexte } from "@/lib/marketing/version-vue";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { REVIEW_GONE, isReviewDeleted } from "@/lib/google/moderation";
import { parisInstant } from "@/lib/social/rules";
import { parisDate } from "@/lib/team/clock";

export class AutopublishError extends DomainError {}
const A = schema.reviewAutopublish,
  P = schema.reviewPublications,
  V = schema.reviews;
export { REVIEW_GONE };
export { AUTOPUBLISH_CONFIRMATION, MAX_ATTEMPTS, RETRY_DELAYS_MIN, PUBLISH_HOURS };
export const LEVEL_KEYS: LevelKey[] = ["5", "4", "3", "2", "1"];
/**
 * Avis 1 et 2 ★ : relus par une personne tant que le porteur n'a pas coché « Publier toute seule » pour cette note
 * (v0.611.4, audit Marketing MKX-02 ; option ouverte en v0.698.0 à la demande de Jonas du 20/12/2026). Sans la case, ALTAIR
 * prépare la réponse, prévient, et une personne la valide d'un geste (« J'ai relu : publier »). Avec la case, les mêmes
 * garde-fous que pour les autres notes s'appliquent (sujet sensible, autre langue, marqueur, mot interdit : retenue).
 */
export const NEVER_AUTO_LEVELS: LevelKey[] = ["2", "1"];
export const NEVER_AUTO_REASON = "avis 1 ou 2 ★, relu par une personne (publication toute seule non cochée)";
/** Avis 1-2 ★ retenu pour relecture : sa note n'a pas la publication automatique activée. */
export const heldNegative = (rating: number, levels: AutopublishLevels) =>
  NEVER_AUTO_LEVELS.includes(levelOf(rating)) && !levels[levelOf(rating)].enabled;
/** Délais par défaut (minutes) : le temps pour une personne de relire, plus long pour les avis négatifs. */
export const DEFAULT_DELAYS: Record<LevelKey, number> = { "5": 60, "4": 120, "3": 720, "2": 1440, "1": 2880 };
/**
 * Délai de la publication automatique réglée depuis « Réponses aux avis » : 1 heure après la lecture de l'avis chez Google
 * (relevé chaque minute), le temps de relire, modifier ou annuler (v0.569, demande du porteur du 18/12/2026). Les réglages
 * enregistrés avant avec un délai plus court passent à 1 h par la migration « reponses_avis_une_heure ».
 */
export const AUTO_REPLY_DELAY_MINUTES = 60;
/** Délai maximal : 7 jours (en minutes). */
export const MAX_DELAY_MINUTES = 10_080;
export const defaultLevels = (): AutopublishLevels =>
  Object.fromEntries(
    LEVEL_KEYS.map((k) => [k, { enabled: false, delayMinutes: DEFAULT_DELAYS[k] }]),
  ) as AutopublishLevels;
export const ALERT_ROLES: Role[] = ["owner", "admin", "director"];
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const parisHour = parisHourOf;

const levelSchema = z.object({
  enabled: z.boolean(),
  delayMinutes: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine(
      (v) => Number.isInteger(v) && v >= 0 && v <= MAX_DELAY_MINUTES,
      "Délai invalide (0 à 10 080 minutes, soit 7 jours).",
    ),
});
const levelsSchema = z.object({
  "1": levelSchema,
  "2": levelSchema,
  "3": levelSchema,
  "4": levelSchema,
  "5": levelSchema,
});

async function orgIsDemo(organizationId: string, dbx: DB | Tx) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

/** Réglage enregistré (ou défaut : tout désactivé). */
async function settingsRow(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  const [r] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.establishmentId, establishmentId), eq(A.organizationId, organizationId)));
  return r ?? null;
}
/** Réglages enregistrés, délais en minutes (un réglage d'avant la v0.303 gardait `delayHours` : converti en minutes). */
const levelsOf = (r: { levels: AutopublishLevels } | null): AutopublishLevels => {
  const out = defaultLevels();
  for (const k of LEVEL_KEYS) {
    const v = (
      r?.levels as
        Record<string, { enabled?: boolean; delayMinutes?: number; delayHours?: number } | undefined> | undefined
    )?.[k];
    if (!v) continue;
    out[k] = {
      enabled: v.enabled === true,
      delayMinutes:
        typeof v.delayMinutes === "number"
          ? v.delayMinutes
          : typeof v.delayHours === "number"
            ? v.delayHours * 60
            : DEFAULT_DELAYS[k],
    };
  }
  return out;
};

/** Nom, signature et mots-clés d'un établissement, lus une seule fois quand plusieurs avis sont préparés d'affilée. */
interface DraftFacts {
  name: string;
  signature: string | null;
  keywords: Map<Level, Promise<string[]>>;
}
async function draftFacts(establishmentId: string, dbx: DB | Tx): Promise<DraftFacts> {
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const [s] = await dbx
    .select({ signature: schema.reputationSettings.signature })
    .from(schema.reputationSettings)
    .where(eq(schema.reputationSettings.establishmentId, establishmentId));
  return { name: est?.name ?? "notre établissement", signature: s?.signature || null, keywords: new Map() };
}

/** Réponse que la publication automatique enverrait pour un avis (règles effectives du moment). */
async function draftFor(
  organizationId: string,
  establishmentId: string,
  review: { rating: number; author: string | null; text: string | null },
  dbx: DB | Tx,
  pol: EffectivePolicy,
  facts: DraftFacts,
) {
  const { name } = facts;
  const lv = Number(levelOf(review.rating)) as Level;
  const level = pol.levels[lv];
  if (!facts.keywords.has(lv))
    facts.keywords.set(lv, replyKeywords(organizationId, establishmentId, level.keywords, pol.forbiddenWords, dbx));
  // Le client reçoit une réponse dans sa langue ; le modèle du restaurant sert quand l'avis est écrit dans la sienne.
  const { original, translation } = splitTranslation(review.text);
  const { language, template } = draftLanguage(original, level.template, pol.language);
  const d = buildReplyDraft(review, {
    establishment: name,
    signature: signatureFor(facts.signature, name, language),
    action: level.action,
    template,
    keywords: await facts.keywords.get(lv)!,
    tone: pol.tone,
    language,
    forbiddenWords: pol.forbiddenWords,
  });
  const check = checkAutoReply({ ...review, text: original, translation }, d.text);
  return {
    text: d.text,
    blocked: d.blocked,
    hold: check.hold,
    tooLong: bytes(d.text) > REPLY_MAX_BYTES,
    establishmentName: name,
  };
}

/** Raison affichée d'une réponse retenue (mot interdit, trop longue, ou à relire). */
const holdReason = (d: { blocked: string[]; tooLong: boolean; hold: string[] }) =>
  d.tooLong
    ? `Réponse de plus de ${REPLY_MAX_BYTES} octets.`
    : d.blocked.length
      ? "Mot interdit dans la réponse."
      : `À relire : ${d.hold.join(" ; ")}.`;
const isHeld = (d: { blocked: string[]; tooLong: boolean; hold: string[] }) =>
  d.blocked.length > 0 || d.tooLong || d.hold.length > 0;

/** Réglages et état (Google connecté, établissement choisi, arrêt d'urgence, démonstration), avec un aperçu par note. */
export async function getAutopublish(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const row = await settingsRow(ctx.organizationId, establishmentId, dbx);
  const org = await orgConnection(ctx.organizationId, dbx);
  const est = await establishmentConnection(ctx.organizationId, establishmentId, dbx);
  const policy = (await reputationPolicyFor(ctx, [establishmentId], dbx)).get(establishmentId)!;
  const facts = await draftFacts(establishmentId, dbx);
  const previews = {} as Record<LevelKey, { text: string; blocked: string[]; hold: string[]; tooLong: boolean }>;
  for (const k of LEVEL_KEYS) {
    const d = await draftFor(
      ctx.organizationId,
      establishmentId,
      { rating: Number(k), author: null, text: null },
      dbx,
      policy,
      facts,
    );
    previews[k] = { text: d.text, blocked: d.blocked, hold: d.hold, tooLong: d.tooLong };
  }
  return {
    levels: levelsOf(row),
    enabledAt: row?.enabledAt ?? null,
    enabledBy: row?.enabledBy ?? null,
    pausedReason: row?.pausedReason ?? null,
    googleConnected: isConnected(org),
    location: locationOf(est),
    locationTitle: ((est?.publicConfig ?? {}) as { title?: string }).title ?? null,
    emergencyStop: (await automationState(ctx.organizationId, dbx)).paused,
    isDemo: await orgIsDemo(ctx.organizationId, dbx),
    previews,
  };
}

/** Enregistre les réglages. Activer un niveau : texte de confirmation, Google connecté et établissement Google choisi, aucun mot interdit. */
export async function saveAutopublish(
  ctx: AccessContext,
  establishmentId: string,
  input: {
    levels: unknown;
    confirmation?: string | null;
    /** Notes dont la case a été touchée : les autres gardent le réglage du moment, changé peut-être par une autre personne. */
    touched?: readonly LevelKey[];
  },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const parsed = levelsSchema.safeParse(input.levels);
  if (!parsed.success) throw new AutopublishError(parsed.error.issues[0]?.message ?? "Réglages invalides.");
  const asked = parsed.data as AutopublishLevels;
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `reponses-auto:${establishmentId}`);
    const before = await settingsRow(ctx.organizationId, establishmentId, tx);
    const old = levelsOf(before);
    const touched = input.touched;
    // En pause : seules les notes cochées reprennent, jamais celles d'avant la pause sans un geste. Aucune : la pause reste.
    if (touched && !touched.length && before?.pausedReason) return { enabled: [], newlyEnabled: [], cancelled: 0 };
    const levels = touched
      ? (Object.fromEntries(
          LEVEL_KEYS.map((k) => [
            k,
            touched.includes(k)
              ? asked[k]
              : { enabled: old[k].enabled && !before?.pausedReason, delayMinutes: asked[k].delayMinutes },
          ]),
        ) as AutopublishLevels)
      : asked;
    const enabled = LEVEL_KEYS.filter((k) => levels[k].enabled);
    const newly = enabled.filter((k) => !old[k].enabled || !!before?.pausedReason);
    if (newly.length) {
      if ((input.confirmation ?? "").trim().toUpperCase() !== AUTOPUBLISH_CONFIRMATION)
        throw new AutopublishError(
          `Pour activer la publication automatique, tapez exactement « ${AUTOPUBLISH_CONFIRMATION} ».`,
        );
      if (await orgIsDemo(ctx.organizationId, tx))
        throw new AutopublishError("Organisation de démonstration : aucune publication sur Google.");
      if (!isConnected(await orgConnection(ctx.organizationId, tx)))
        throw new AutopublishError("Reliez d'abord le compte Google (Réglages › Connexions).");
      if (!locationOf(await establishmentConnection(ctx.organizationId, establishmentId, tx)))
        throw new AutopublishError("Choisissez d'abord l'établissement Google correspondant (Marketing › Google).");
    }
    const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
    const facts = await draftFacts(establishmentId, tx);
    for (const k of enabled) {
      const d = await draftFor(
        ctx.organizationId,
        establishmentId,
        { rating: Number(k), author: null, text: null },
        tx,
        policy,
        facts,
      );
      if (d.blocked.length)
        throw new AutopublishError(
          `La réponse ${k} ★ contient un mot interdit (« ${d.blocked[0]} ») : corrigez le modèle avant d'activer ce niveau.`,
        );
      if (d.hold.length)
        throw new AutopublishError(`La réponse ${k} ★ ne peut pas partir seule : ${d.hold[0]}. Corrigez le modèle.`);
      if (d.tooLong)
        throw new AutopublishError(`La réponse ${k} ★ dépasse ${REPLY_MAX_BYTES} octets : raccourcissez le modèle.`);
    }
    const values = {
      levels,
      updatedBy: ctx.userId,
      updatedAt: now,
      ...(newly.length
        ? { enabledBy: ctx.userId, enabledAt: now, confirmation: AUTOPUBLISH_CONFIRMATION, pausedReason: null }
        : {}),
    };
    await tx
      .insert(A)
      .values({ establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: A.establishmentId,
        set: values,
        setWhere: eq(A.organizationId, ctx.organizationId),
      });
    // Niveau désactivé : les publications encore prévues pour cette note sont annulées.
    const off = LEVEL_KEYS.filter((k) => !levels[k].enabled).map(Number);
    let cancelled = 0;
    if (off.length) {
      const c = await tx
        .update(P)
        .set({
          status: "cancelled",
          lastError: "Publication automatique désactivée pour cette note.",
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            inArray(P.status, ["scheduled", "failed"]),
            isNull(P.requestedBy),
            sql`${P.reviewId} IN (SELECT id FROM reviews WHERE rating IN (${sql.join(
              off.map((n) => sql`${n}`),
              sql`, `,
            )}))`,
          ),
        )
        .returning({ id: P.id });
      cancelled = c.length;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_settings",
      entityType: "establishment",
      entityId: establishmentId,
      before: { levels: old, pausedReason: before?.pausedReason ?? null },
      after: { levels, confirmed: newly.length > 0, cancelled },
    });
    return { enabled: enabled.map(Number), newlyEnabled: newly.map(Number), cancelled };
  });
}

/* ───────── Programmation (appelée par la synchronisation, dans sa transaction) ───────── */

export interface NewGoogleReview {
  id: string;
  rating: number;
  author: string | null;
  text: string | null;
  createdAt: Date;
  hasReply: boolean;
}

/** Prévoit (ou bloque) la réponse automatique des avis tout juste synchronisés. Idempotent (une ligne par avis). */
export async function scheduleAutoReplies(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  reviews: NewGoogleReview[],
  now: Date,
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
  for (const r of reviews) {
    const lv = levels[levelOf(r.rating)];
    // Seulement les nouveaux avis (jamais l'historique), sans réponse, niveau activé. Avis 1-2 ★ : réponse préparée, à relire.
    const manual = heldNegative(r.rating, levels);
    if ((!lv.enabled && !manual) || r.hasReply || r.createdAt.getTime() < from) continue;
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
      await alertBlocked(
        tx,
        ctx.organizationId,
        establishmentId,
        d.establishmentName,
        r.id,
        r.rating,
        d.blocked,
        d.hold,
      );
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
  return out;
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

/* ───────── Répondre à tous les anciens avis (v0.329) ───────── */

/** Réponses publiées par minute au plus pour une demande « anciens avis » : 2 appels Google chacune (relecture + réponse), loin du quota de 300 par minute. */
export const BULK_PER_MINUTE = 40;
/** Avis repris au plus par demande (une nouvelle demande reprend la suite). */
export const BULK_MAX = 5000;

/** Anciens avis Google d'un établissement sans réponse, pas encore prévus ni publiés (une publication annulée ou abandonnée est reprise). */
async function unansweredOld(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  return (
    dbx
      .select({
        id: V.id,
        rating: V.rating,
        author: V.author,
        text: V.text,
        pubStatus: P.status,
        pubNext: P.nextAttemptAt,
      })
      .from(V)
      .leftJoin(P, eq(P.reviewId, V.id))
      .where(
        and(
          eq(V.organizationId, organizationId),
          eq(V.establishmentId, establishmentId),
          eq(V.source, "google"),
          isNull(V.replyText),
          isNotNull(V.externalName),
          or(isNull(P.id), eq(P.status, "cancelled"), and(eq(P.status, "failed"), isNull(P.nextAttemptAt))),
        ),
      )
      // Ordre toujours le même (plusieurs avis le même jour) : ce qui part est ce que l'aperçu a montré.
      .orderBy(desc(V.reviewedOn), desc(V.id))
      .limit(BULK_MAX)
  );
}

/** Bouton « Répondre à tous les anciens avis » : combien d'avis il reprendrait, et où en sont les réponses déjà demandées. */
export async function oldReviewsState(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const ready =
    isConnected(await orgConnection(ctx.organizationId, dbx)) &&
    !!locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx));
  const [{ n } = { n: 0 }] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(V)
    .leftJoin(P, eq(P.reviewId, V.id))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, e.id),
        eq(V.source, "google"),
        isNull(V.replyText),
        isNotNull(V.externalName),
        or(isNull(P.id), eq(P.status, "cancelled"), and(eq(P.status, "failed"), isNull(P.nextAttemptAt))),
      ),
    );
  const counts = await dbx
    .select({ status: P.status, n: sql<number>`count(*)::int` })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        isNotNull(P.requestedBy),
        // Échec définitif : plus rien n'est « en cours d'envoi », l'avis est déjà compté sans réponse.
        or(ne(P.status, "failed"), isNotNull(P.nextAttemptAt)),
      ),
    )
    .groupBy(P.status);
  const by = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const [last] = await dbx
    .select({ at: sql<Date | null>`max(${P.scheduledFor})` })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        isNotNull(P.requestedBy),
        inArray(P.status, ["scheduled", "failed", "publishing"]),
      ),
    );
  return {
    ready,
    demo: await orgIsDemo(ctx.organizationId, dbx),
    unanswered: n,
    pending: (by.scheduled ?? 0) + (by.publishing ?? 0) + (by.failed ?? 0),
    published: by.published ?? 0,
    blocked: by.blocked ?? 0,
    lastAt: last?.at ? new Date(last.at) : null,
  };
}

/**
 * Jonas (11/12/2026) : « un bouton pour répondre automatiquement aux anciens avis pas répondus d'un seul coup », sans aperçu.
 * Chaque ancien avis Google sans réponse reçoit la réponse des règles de Réputation (modèle, mots-clés, ton, signature),
 * publiée par la même file que la publication automatique : 40 par minute au plus, de 8 h à 22 h, jamais deux fois,
 * jamais par-dessus une réponse déjà présente chez Google, mots interdits revérifiés juste avant. Un mot interdit : bloquée.
 */
export async function replyToOldReviews(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est publié sur Google.");
  if (
    !isConnected(await orgConnection(ctx.organizationId, dbx)) ||
    !locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx))
  ) {
    throw new AutopublishError("Reliez d'abord la fiche Google de cet établissement (Marketing › Google › Connexion).");
  }
  const all = await unansweredOld(ctx.organizationId, e.id, dbx);
  // Seulement les avis examinés par l'aperçu : la confirmation annonce leur nombre, les suivants se relisent ensuite.
  const rows = all.slice(0, OLD_PREVIEW_MAX);
  if (!rows.length) throw new AutopublishError("Aucun ancien avis sans réponse : tout est déjà répondu ou en cours.");
  return dbx.transaction(async (tx) => {
    const policy = (await reputationPolicyFor(ctx, [e.id], tx)).get(e.id)!;
    const facts = await draftFacts(e.id, tx);
    const levels = levelsOf(await settingsRow(ctx.organizationId, e.id, tx));
    const out = { scheduled: 0, blocked: 0, words: new Set<string>(), until: now };
    let slot = 0;
    // Créneaux de 40 par minute, seulement de 8 h à 22 h : l'heure de fin annoncée tient compte de la nuit.
    let when = inPublishWindow(now);
    for (const r of rows) {
      const d = await draftFor(ctx.organizationId, e.id, r, tx, policy, facts);
      if (heldNegative(r.rating, levels)) d.hold.unshift(NEVER_AUTO_REASON);
      const blocked = isHeld(d);
      const values = {
        status: blocked ? "blocked" : "scheduled",
        rating: r.rating,
        text: d.text,
        scheduledFor: blocked ? null : when,
        nextAttemptAt: blocked ? null : when,
        attempts: 0,
        blockedWords: d.blocked.length ? d.blocked : null,
        lastError: blocked ? holdReason(d) : null,
        requestedBy: ctx.userId,
        replaces: null,
        publishedAt: null,
        googleReplyState: null,
        updatedAt: now,
      };
      const [ins] = await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId: e.id, reviewId: r.id, ...values })
        .onConflictDoUpdate({
          target: P.reviewId,
          set: values,
          setWhere: sql`${P.status} = 'cancelled' OR (${P.status} = 'failed' AND ${P.nextAttemptAt} IS NULL)`,
        })
        .returning({ id: P.id });
      if (!ins) continue;
      if (blocked) {
        out.blocked++;
        d.blocked.forEach((w) => out.words.add(w));
        continue;
      }
      out.scheduled++;
      slot++;
      if (when > out.until) out.until = when;
      if (slot % BULK_PER_MINUTE === 0) when = inPublishWindow(new Date(when.getTime() + 60_000));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.bulk_reply",
      entityType: "establishment",
      entityId: e.id,
      after: {
        scheduled: out.scheduled,
        blocked: out.blocked,
        until: out.until.toISOString(),
        perMinute: BULK_PER_MINUTE,
      },
    });
    if (out.blocked) {
      const people = await reviewRecipients(tx, ctx.organizationId, e.id, ALERT_ROLES);
      await notify(
        tx,
        ctx.organizationId,
        people.map((p) => p.id),
        {
          kind: "avis_alerte",
          title: `Anciens avis : ${out.blocked} réponse${out.blocked > 1 ? "s" : ""} à relire`,
          body: out.words.size
            ? `Mot interdit (« ${[...out.words].slice(0, 5).join(" », « ")} ») ou avis à relire. Rien n'a été publié pour ces avis.`
            : "Avis sensibles ou réponse à corriger : rien n'a été publié pour ces avis (filtre « À répondre »).",
          href: "/reputation?f=a_repondre",
          establishmentId: e.id,
        },
      );
    }
    return {
      scheduled: out.scheduled,
      blocked: out.blocked,
      until: out.until,
      remaining: all.length - rows.length,
    };
  });
}

/** Avis examinés au plus pour l'aperçu « anciens avis » (au-delà, le décompte est donné sur cet échantillon). */
export const OLD_PREVIEW_MAX = 300;

/**
 * Aperçu avant « Répondre à tous les anciens avis » (v0.611.4, audit Marketing MKX-01 : le bouton publiait sans aperçu).
 * Pour chaque avis : la réponse qui partirait, ou la raison pour laquelle elle attendra une personne.
 */
export async function oldReviewsPreview(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await unansweredOld(ctx.organizationId, e.id, dbx);
  const policy = (await reputationPolicyFor(ctx, [e.id], dbx)).get(e.id)!;
  const facts = await draftFacts(e.id, dbx);
  const levels = levelsOf(await settingsRow(ctx.organizationId, e.id, dbx));
  const items: {
    reviewId: string;
    rating: number;
    author: string | null;
    review: string | null;
    reply: string;
    hold: string | null;
  }[] = [];
  for (const r of rows.slice(0, OLD_PREVIEW_MAX)) {
    const d = await draftFor(ctx.organizationId, e.id, r, dbx, policy, facts);
    if (heldNegative(r.rating, levels)) d.hold.unshift(NEVER_AUTO_REASON);
    items.push({
      reviewId: r.id,
      rating: r.rating,
      author: r.author,
      review: r.text,
      reply: d.text,
      hold: isHeld(d) ? holdReason(d) : null,
    });
  }
  return {
    establishment: { id: e.id, name: e.name },
    total: rows.length,
    examined: items.length,
    ready: items.filter((i) => !i.hold).length,
    held: items.filter((i) => i.hold).length,
    items,
  };
}

/**
 * Réponses déjà publiées sur Google avec un marqueur resté tel quel (« Bonjour @[Prénom] », publiées le 11/12/2026 par
 * « Répondre à tous les anciens avis »). Pour chacune : la réponse corrigée (marqueur remplacé par le prénom, ou retiré).
 * Une réponse corrigée qui citerait encore une autre note que celle de l'avis est refaite avec les réponses par note.
 */
export async function brokenPublishedReplies(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: V.id,
      rating: V.rating,
      author: V.author,
      text: V.text,
      replyText: V.replyText,
      repliedAt: V.repliedAt,
      externalName: V.externalName,
      pubStatus: P.status,
      pubDue: P.nextAttemptAt,
      pubError: P.lastError,
    })
    .from(V)
    .leftJoin(P, eq(P.reviewId, V.id))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, e.id),
        eq(V.source, "google"),
        isNotNull(V.externalName),
        // Repérage large en base (crochets ou accolades), contrôle exact ensuite.
        sql`(strpos(${V.replyText}, '[') > 0 OR strpos(${V.replyText}, '{') > 0)`,
      ),
    )
    .orderBy(desc(V.repliedAt))
    // Toutes les réponses (v0.634.8 : la limite à 2 000 faisait apparaître les suivantes « petit à petit »).
    .limit(BROKEN_MAX);
  const policy = (await reputationPolicyFor(ctx, [e.id], dbx)).get(e.id)!;
  const facts = await draftFacts(e.id, dbx);
  const out: {
    reviewId: string;
    rating: number;
    author: string | null;
    before: string;
    after: string | null;
    pending: boolean;
    /** Correction en file : heure prévue de publication. */
    due: Date | null;
    /**
     * Correction déjà tentée et arrêtée (v0.654.1) : refus de Google, avis introuvable, note changée, texte retenu…
     * La raison est affichée ; la réponse n'est plus reproposée par « Tout corriger » (sinon elle revenait à chaque appui).
     */
    stuck: string | null;
  }[] = [];
  for (const r of rows) {
    if (!r.replyText || !hasLeftoverMarker(r.replyText)) continue;
    // Avis supprimé chez Google : la réponse n'est plus en ligne, plus rien à corriger (v0.654.3).
    if (r.pubError === REVIEW_GONE) continue;
    let after = repairMarkers(r.replyText, firstNameOf(r.author));
    if (after && (ratingMismatch(after, r.rating).length || after.length < 5)) {
      const d = await draftFor(ctx.organizationId, e.id, r, dbx, policy, facts);
      after = d.blocked.length || d.tooLong || hasLeftoverMarker(d.text) ? null : d.text;
    }
    // Un nouvel essai est déjà prévu après un échec passager : la réponse est toujours « en cours d'envoi ».
    const retrying = r.pubStatus === "failed" && r.pubDue !== null;
    const pending = r.pubStatus === "scheduled" || r.pubStatus === "publishing" || retrying;
    // Un ancien 404 (avant v0.654.3) redevient « à envoyer » : le prochain essai distingue l'avis supprimé (qui sort de la
    // liste) de la fiche introuvable (qui garde sa raison).
    const legacy404 = r.pubStatus === "failed" && r.pubError === LEGACY_NOT_FOUND;
    const stopped = ((r.pubStatus === "failed" && r.pubDue === null) || r.pubStatus === "blocked") && !legacy404;
    out.push({
      reviewId: r.id,
      rating: r.rating,
      author: r.author,
      before: r.replyText,
      after,
      pending,
      due: pending ? r.pubDue : null,
      stuck: stopped ? (r.pubError ?? "Correction refusée.") : null,
    });
  }
  return out;
}

/** Instant de publication dans la plage 8 h – 22 h (Paris) : avant 8 h → 8 h ; à 22 h ou après → le lendemain 8 h. */
export function inPublishWindow(t: Date): Date {
  const h = parisHour(t);
  if (h >= PUBLISH_HOURS.from && h < PUBLISH_HOURS.to) return t;
  const day = parisDate(h < PUBLISH_HOURS.from ? t : new Date(t.getTime() + 12 * 3_600_000));
  return parisInstant(day, `${String(PUBLISH_HOURS.from).padStart(2, "0")}:00`);
}

/** Ancien message d'un 404 (avant v0.654.3) : ne distinguait pas l'avis supprimé de la fiche introuvable. */
const LEGACY_NOT_FOUND = "Établissement introuvable chez Google ou fiche non vérifiée.";

/** Plafond de lecture des réponses à corriger (au-delà, un nouvel appui reprend la suite). */
export const BROKEN_MAX = 50_000;

/** Avancement de la correction (v0.634.8) : à envoyer, en file, à réécrire à la main, et fin prévue de la file. */
export function correctionProgress(list: Awaited<ReturnType<typeof brokenPublishedReplies>>) {
  const queued = list.filter((b) => b.pending);
  const until = queued.reduce<Date | null>((m, b) => (b.due && (!m || b.due > m) ? b.due : m), null);
  return {
    total: list.length,
    toSend: list.filter((b) => b.after && !b.pending && !b.stuck).length,
    queued: queued.length,
    manual: list.filter((b) => !b.pending && (!b.after || b.stuck)).length,
    until,
  };
}

/**
 * « Corriger ces réponses sur Google » : la réponse corrigée remplace la réponse publiée (seule exception à la règle
 * « jamais d'écrasement » : la réponse lue chez Google doit encore contenir le marqueur). Même file que les anciens avis
 * (40 par minute, de 8 h à 22 h), au nom de la personne qui a appuyé. Envoi public : seulement sur son geste.
 */
export async function correctPublishedReplies(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new AutopublishError("Organisation de démonstration : rien n'est publié sur Google.");
  if (
    !isConnected(await orgConnection(ctx.organizationId, dbx)) ||
    !locationOf(await establishmentConnection(ctx.organizationId, e.id, dbx))
  )
    throw new AutopublishError("Reliez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
  const all = await brokenPublishedReplies(ctx, e.id, dbx);
  const list = all.filter((b) => b.after && !b.pending && !b.stuck);
  if (!list.length) throw new AutopublishError("Aucune réponse publiée à corriger.");
  // Toutes en un appui (v0.634.8), à la suite de celles déjà en file : jamais plus de 40 par minute au total.
  const last = correctionProgress(all).until;
  // Créneaux de 40 par minute, seulement de 8 h à 22 h : le reste reprend le lendemain à 8 h, au même rythme.
  let minute = inPublishWindow(last && last > now ? new Date(last.getTime() + 60_000) : now);
  return dbx.transaction(async (tx) => {
    let slot = 0;
    let until = minute;
    for (const b of list) {
      if (slot > 0 && slot % BULK_PER_MINUTE === 0) minute = inPublishWindow(new Date(minute.getTime() + 60_000));
      const when = minute;
      const values = {
        status: "scheduled",
        rating: b.rating,
        text: b.after!,
        scheduledFor: when,
        nextAttemptAt: when,
        attempts: 0,
        blockedWords: null,
        lastError: null,
        requestedBy: ctx.userId,
        publishedAt: null,
        googleReplyState: null,
        updatedAt: now,
      };
      await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId: e.id, reviewId: b.reviewId, ...values })
        .onConflictDoUpdate({
          target: P.reviewId,
          set: values,
          setWhere: sql`${P.status} NOT IN ('scheduled', 'publishing')`,
        });
      slot++;
      if (when > until) until = when;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.reply_correction",
      entityType: "establishment",
      entityId: e.id,
      after: { scheduled: list.length, until: until.toISOString() },
    });
    return { scheduled: list.length, until };
  });
}

async function alertBlocked(
  tx: Tx | DB,
  organizationId: string,
  establishmentId: string,
  estName: string,
  reviewId: string,
  rating: number,
  words: string[],
  hold: string[] = [],
) {
  const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
  await notify(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      kind: "avis_alerte",
      title: words.length ? `Réponse automatique bloquée : ${estName}` : `Avis à relire : ${estName}`,
      body: words.length
        ? `Avis ${rating} ★ : mot interdit (« ${words.join(" », « ")} »). Rien n'a été publié ; brouillon à corriger.`
        : hold.length
          ? `Avis ${rating} ★ : ${hold.join(" ; ")}. Rien n'a été publié ; relisez la réponse puis publiez-la.`
          : `Avis ${rating} ★ : réponse trop longue. Rien n'a été publié.`,
      href: `/reputation/${reviewId}`,
    },
  );
}

/* ───────── Publication (planificateur) ───────── */

type Pub = typeof P.$inferSelect;
/** Réponses au plus par organisation et par passe d'une minute (2 appels Google chacune, quota de 300 par minute). */
const PASS_MAX = 100;
/** Accès refusé par Google sur la fiche : les réponses attendent, nouvel essai dans une heure. */
const NO_ACCESS_RETRY_MINUTES = 60;
export interface PublishResult {
  published: number;
  failed: number;
  skipped: number;
  blocked: number;
  paused: boolean;
  outsideHours: boolean;
  demo: boolean;
}

/** Contexte de la personne qui a activé la publication, si elle peut encore gérer les avis de cet établissement. */
async function enablerContext(row: typeof A.$inferSelect, dbx: DB): Promise<AccessContext | null> {
  if (!row.enabledBy) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, row.enabledBy));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(row.enabledBy, row.organizationId, dbx);
  if (!ctx || !hasPermission(ctx, "reviews.manage") || !canAccessEstablishment(ctx, row.establishmentId)) return null;
  return ctx;
}

/** Droits de la personne qui a demandé « Répondre à tous les anciens avis » (compte actif, gère toujours les avis). */
async function requesterContext(userId: string, organizationId: string, dbx: DB): Promise<AccessContext | null> {
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  return ctx && hasPermission(ctx, "reviews.manage") ? ctx : null;
}

/**
 * Publie les réponses dues d'une organisation (8 h – 22 h, heure de Paris). Rien en démonstration ni pendant l'arrêt d'urgence.
 * Réservation atomique de chaque publication (jamais deux PUT pour un même avis, même avec deux passes en parallèle).
 */
export async function publishDueReplies(
  organizationId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<PublishResult> {
  const res: PublishResult = {
    published: 0,
    failed: 0,
    skipped: 0,
    blocked: 0,
    paused: false,
    outsideHours: false,
    demo: false,
  };
  if (await orgIsDemo(organizationId, dbx)) {
    res.demo = true;
    return res;
  }
  if ((await automationState(organizationId, dbx)).paused) {
    res.paused = true;
    return res;
  }
  const h = parisHour(now);
  if (h < PUBLISH_HOURS.from || h >= PUBLISH_HOURS.to) {
    res.outsideHours = true;
    return res;
  }
  // Publication interrompue (processus arrêté pendant l'appel) : nouvel essai, la relecture chez Google évite le doublon (K-225).
  await dbx
    .update(P)
    .set({
      status: "failed",
      lastError: "Publication interrompue : vérification chez Google au prochain essai.",
      nextAttemptAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.status, "publishing"),
        lt(P.updatedAt, new Date(now.getTime() - 30 * 60_000)),
        lt(P.attempts, MAX_ATTEMPTS),
      ),
    );
  // Interrompue au dernier essai : elle restait « en cours » pour toujours, sans possibilité de la reprendre.
  await dbx
    .update(P)
    .set({
      status: "failed",
      lastError:
        "Publication interrompue au dernier essai : vérifiez l'avis sur Google, puis publiez de nouveau si besoin.",
      nextAttemptAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.status, "publishing"),
        lt(P.updatedAt, new Date(now.getTime() - 30 * 60_000)),
        gte(P.attempts, MAX_ATTEMPTS),
      ),
    );
  const isDue = and(
    eq(P.organizationId, organizationId),
    inArray(P.status, ["scheduled", "failed"]),
    lte(P.nextAttemptAt, now),
    lt(P.attempts, MAX_ATTEMPTS),
  );
  const waiting = await dbx.selectDistinct({ id: P.establishmentId }).from(P).where(isDue);
  if (!waiting.length || !isConnected(await orgConnection(organizationId, dbx))) return res;
  /**
   * Seulement les établissements qui peuvent publier, chacun avec sa part de la passe : des réponses en attente d'une fiche
   * déliée ou d'une publication automatique en pause prenaient toutes les places, et celles des autres ne partaient jamais.
   */
  const open: { id: string; row: typeof A.$inferSelect | null }[] = [];
  for (const { id } of waiting) {
    if (!locationOf(await establishmentConnection(organizationId, id, dbx))) continue;
    const row = await settingsRow(organizationId, id, dbx);
    open.push({ id, row: row && !row.pausedReason ? row : null });
  }
  const share = Math.max(10, Math.floor(PASS_MAX / Math.max(1, open.length)));
  let token: string | null = null;
  const requesters = new Map<string, AccessContext | null>();
  for (const { id: establishmentId, row } of open) {
    const pubs = await dbx
      .select()
      .from(P)
      .where(and(isDue, eq(P.establishmentId, establishmentId), row ? undefined : isNotNull(P.requestedBy)))
      .orderBy(P.nextAttemptAt)
      .limit(share);
    // Publication automatique des nouveaux avis : réglage de l'établissement et droits de la personne qui l'a activée.
    const auto = pubs.filter((p) => !p.requestedBy);
    const bulk = pubs.filter((p) => p.requestedBy);
    let autoCtx: AccessContext | null = null,
      levels: AutopublishLevels | null = null;
    if (auto.length && row) {
      autoCtx = await enablerContext(row, dbx);
      if (!autoCtx)
        await pauseFor(
          dbx,
          row,
          "La personne qui a activé la publication automatique n'a plus les droits sur les avis de cet établissement : réactivez-la.",
        );
      else levels = levelsOf(row);
    }
    const work: { p: Pub; ctx: AccessContext; levels: AutopublishLevels | null }[] = [];
    if (autoCtx && levels) for (const p of auto) work.push({ p, ctx: autoCtx, levels });
    // « Répondre à tous les anciens avis » (v0.329) : publié avec les droits de la personne qui a appuyé, relus à chaque passe.
    for (const p of bulk) {
      const uid = p.requestedBy!;
      if (!requesters.has(uid)) requesters.set(uid, await requesterContext(uid, organizationId, dbx));
      const ctx = requesters.get(uid);
      if (ctx && canAccessEstablishment(ctx, establishmentId)) work.push({ p, ctx, levels: null });
      else
        await dbx
          .update(P)
          .set({
            status: "cancelled",
            lastError: "La personne qui a demandé ces réponses n'a plus les droits sur les avis : rien n'a été publié.",
            nextAttemptAt: null,
            updatedAt: now,
          })
          .where(and(eq(P.id, p.id), inArray(P.status, ["scheduled", "failed"])));
    }
    if (!work.length) continue;
    if (!token) {
      try {
        token = await accessToken(organizationId, dbx, f, now);
      } catch (e) {
        console.error("[google] jeton", safeError(e));
        return res;
      }
    }
    for (const w of work) {
      const r = await publishOne(w.p, w.ctx, w.levels, token, now, dbx, f);
      if (r === "stop") {
        res.paused = true;
        return res;
      }
      // Google limite le débit, refuse l'accès ou ne répond plus : insister ferait échouer toutes les réponses suivantes.
      if (r === "google_down") {
        res.failed++;
        return res;
      }
      if (r === "no_access") {
        res.failed++;
        break;
      }
      if (r) res[r]++;
    }
  }
  return res;
}

async function pauseFor(dbx: DB, row: typeof A.$inferSelect, reason: string) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(A)
      .set({ pausedReason: reason, updatedAt: new Date() })
      .where(eq(A.establishmentId, row.establishmentId));
    const people = await reviewRecipients(tx, row.organizationId, row.establishmentId, ["owner", "admin"]);
    await notify(
      tx,
      row.organizationId,
      people.map((p) => p.id),
      {
        kind: "avis_alerte",
        title: "Publication automatique des avis en pause",
        body: reason,
        href: "/reputation/reponses",
        establishmentId: row.establishmentId,
      },
    );
    await writeAudit(tx, {
      organizationId: row.organizationId,
      userId: null,
      action: "review.autopublish_paused",
      entityType: "establishment",
      entityId: row.establishmentId,
      after: { reason },
    });
  });
}

/** Modification non envoyée : la réponse en ligne n'est plus celle que la personne avait relue. */
export const REPLY_CHANGED =
  "La réponse a changé sur Google entre-temps : votre modification n'a pas été envoyée. Relisez la version en ligne.";

/**
 * Un essai de publication. Renvoie le compteur à incrémenter, null (rien fait), "stop" (arrêt d'urgence), "google_down"
 * (panne commune à tout le compte : la passe s'arrête) ou "no_access" (accès refusé : cet établissement attend).
 */
async function publishOne(
  p: Pub,
  ctx: AccessContext,
  levels: AutopublishLevels | null,
  token: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<"published" | "failed" | "skipped" | "blocked" | "stop" | "google_down" | "no_access" | null> {
  // Réservation atomique, arrêt d'urgence relu dans la même transaction.
  const claimed = await dbx.transaction(async (tx) => {
    const [st] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, p.organizationId));
    if (st?.paused) return "stop" as const;
    const [c] = await tx
      .update(P)
      .set({ status: "publishing", attempts: sql`${P.attempts} + 1`, updatedAt: now })
      .where(
        and(
          eq(P.id, p.id),
          inArray(P.status, ["scheduled", "failed"]),
          lte(P.nextAttemptAt, now),
          lt(P.attempts, MAX_ATTEMPTS),
          // Corrigée depuis la lecture du début de passe (C12-055) : l'ancien texte ne part pas, la nouvelle version attend
          // la passe suivante (une minute), avec les droits de la personne qui l'a corrigée.
          sql`date_trunc('milliseconds', ${P.updatedAt}) = ${p.updatedAt}`,
        ),
      )
      .returning();
    return c ?? null;
  });
  if (claimed === "stop") return "stop";
  if (!claimed) return null;
  const attempts = claimed.attempts;
  const finish = async (
    status: "published" | "failed" | "skipped" | "blocked" | "cancelled" | "scheduled",
    extra: Partial<Pub> = {},
    review: Partial<typeof V.$inferSelect> | null = null,
    replacing: string | null = null,
  ) =>
    dbx.transaction(async (tx) => {
      const [done] = await tx
        .update(P)
        .set({
          status,
          updatedAt: new Date(),
          ...(["published", "skipped", "cancelled"].includes(status) ? { replaces: null } : {}),
          ...extra,
        })
        // Annulée pendant l'appel (fiche Google changée, C12-055) : elle le reste, sauf si elle est vraiment en ligne.
        .where(and(eq(P.id, p.id), status === "published" ? undefined : eq(P.status, "publishing")))
        .returning({ id: P.id });
      if (!done) return false;
      // Jamais d'écrasement d'une réponse déjà enregistrée dans ALTAIR (saisie à la main pendant la publication, par exemple).
      if (review)
        await tx
          .update(V)
          .set(review)
          .where(
            and(
              eq(V.id, p.reviewId),
              eq(V.organizationId, p.organizationId),
              replacing === null ? isNull(V.replyText) : eq(V.replyText, replacing),
            ),
          );
      await writeAudit(tx, {
        organizationId: p.organizationId,
        userId: ctx.userId,
        action: "review.autopublish",
        entityType: "review",
        entityId: p.reviewId,
        after: { status, attempts, error: extra.lastError ?? null, blockedWords: extra.blockedWords ?? null },
      });
      return true;
    });
  const [review] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, p.reviewId), eq(V.organizationId, p.organizationId)));
  if (!review) return null;
  // Avis 1-2 ★ dont la note n'a pas « Publier toute seule » (ou prévu avant la v0.611.4) : retenu, à relire.
  if (levels && heldNegative(review.rating, levels)) {
    await finish("blocked", { lastError: `À relire : ${NEVER_AUTO_REASON}.`, nextAttemptAt: null });
    return "blocked";
  }
  // Réponse demandée à la main (anciens avis) : publiée quel que soit le réglage de la publication automatique.
  if (levels && !levels[levelOf(review.rating)].enabled) {
    await finish("cancelled", {
      lastError: "Publication automatique désactivée pour cette note.",
      nextAttemptAt: null,
    });
    return "skipped";
  }
  // Correction d'une réponse publiée avec un marqueur (« @[Prénom] ») : demandée par une personne, elle remplace l'ancienne.
  const marked = !!p.requestedBy && hasLeftoverMarker(review.replyText);
  // Réponse en ligne modifiée par une personne : elle remplace celle qu'elle avait sous les yeux, jamais une autre.
  const editing = !!p.requestedBy && !!p.replaces;
  const correcting = marked || (editing && review.replyText === p.replaces);
  if (review.replyText && !correcting) {
    await finish("skipped", {
      lastError: editing ? REPLY_CHANGED : "Réponse déjà enregistrée dans ALTAIR.",
      nextAttemptAt: null,
    });
    return "skipped";
  }
  // Réponse rédigée pour une autre note (avis modifié) : jamais publiée telle quelle (la synchronisation la refait pour la nouvelle note).
  if (review.rating !== p.rating) {
    await finish("cancelled", {
      lastError: `Note de l'avis modifiée (${p.rating} ★ → ${review.rating} ★) : réponse non publiée.`,
      nextAttemptAt: null,
    });
    return "skipped";
  }
  // Mots interdits revérifiés avec les réglages du moment.
  const words = (await reputationPolicyFor(ctx, [p.establishmentId], dbx)).get(p.establishmentId)!.forbiddenWords;
  const bad = findForbiddenWords(p.text, words);
  // v0.611.4 : un marqueur resté tel quel (« @[Prénom] ») n'est jamais publié, même dans un texte modifié à la main.
  const markers = leftoverMarkers(p.text);
  if (bad.length || markers.length || bytes(p.text) > REPLY_MAX_BYTES) {
    const bloquee = await finish("blocked", {
      blockedWords: bad.length ? bad : null,
      lastError: bad.length
        ? "Mot interdit dans la réponse."
        : markers.length
          ? `À relire : marqueur non remplacé (${markers.slice(0, 2).join(", ")}).`
          : `Réponse de plus de ${REPLY_MAX_BYTES} octets.`,
      nextAttemptAt: null,
    });
    // Annulée entre-temps par quelqu'un : plus rien à relire, donc pas de sonnerie.
    if (!bloquee) return "skipped";
    const [est] = await dbx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, p.establishmentId));
    await alertBlocked(
      dbx,
      p.organizationId,
      p.establishmentId,
      est?.name ?? "établissement",
      p.reviewId,
      review.rating,
      bad,
      markers.length ? [`marqueur non remplacé (${markers[0]})`] : [],
    );
    return "blocked";
  }
  if (!review.externalName) {
    await finish("failed", {
      lastError: "Avis sans identifiant Google : publication impossible.",
      nextAttemptAt: null,
    });
    return "failed";
  }
  try {
    // Jamais d'écrasement : updateReply remplace une réponse existante, on relit donc l'avis chez Google.
    let g: Record<string, unknown>;
    try {
      g = await googleGetReview(token, review.externalName, f);
    } catch (e) {
      if (!(e instanceof GoogleError) || e.status !== 404) throw e;
      // 404 sur l'avis : la fiche répond-elle ? Oui → l'avis a été supprimé chez Google, rien à publier ni à corriger.
      if (!(await isReviewDeleted(token, review.externalName, now, f))) {
        throw new GoogleError(
          "Fiche Google introuvable ou non vérifiée : vérifiez la connexion dans Réglages › Connexions.",
          404,
        );
      }
      await finish("skipped", { lastError: REVIEW_GONE, nextAttemptAt: null });
      return "skipped";
    }
    const existing = (g.reviewReply ?? null) as { comment?: unknown; updateTime?: unknown } | null;
    if (
      existing &&
      typeof existing.comment === "string" &&
      existing.comment.trim() &&
      // Réponse refusée par Google (invisible) : la nouvelle la remplace.
      !isRejected(replyStateOf(g)) &&
      !(marked && hasLeftoverMarker(existing.comment)) &&
      !(editing && sameReply(existing.comment, p.replaces!))
    ) {
      // Notre réponse est déjà arrivée chez Google (essai interrompu juste après l'envoi) : c'est une réussite, pas un conflit.
      if (sameReply(existing.comment, p.text)) {
        await finish(
          "published",
          { publishedAt: now, googleReplyState: replyStateOf(g)?.state ?? null, lastError: null, nextAttemptAt: null },
          { replyText: p.text, repliedAt: now, repliedBy: ctx.userId, replyOrigin: "auto" },
          correcting ? review.replyText : null,
        );
        return "published";
      }
      const at = new Date(typeof existing.updateTime === "string" ? existing.updateTime : now.toISOString());
      await finish(
        "skipped",
        {
          lastError: editing ? REPLY_CHANGED : "Réponse déjà présente sur Google.",
          nextAttemptAt: null,
        },
        {
          replyText: existing.comment.trim().slice(0, 5000),
          repliedAt: Number.isNaN(at.getTime()) ? now : at,
          repliedBy: null,
          replyOrigin: "google",
        },
        correcting ? review.replyText : null,
      );
      return "skipped";
    }
    // Note changée chez Google depuis la dernière synchronisation (ou illisible) : rien n'est publié ; nouvel essai plus tard,
    // la synchronisation aura entre-temps refait la réponse pour la nouvelle note.
    const googleStars = starRating(g.starRating);
    if (googleStars !== p.rating) {
      const final = attempts >= MAX_ATTEMPTS;
      await finish("failed", {
        lastError: googleStars
          ? `Note modifiée sur Google (${p.rating} ★ → ${googleStars} ★) : réponse non publiée.`
          : "Note de l'avis illisible chez Google : réponse non publiée.",
        nextAttemptAt: final ? null : new Date(now.getTime() + 30 * 60_000),
      });
      return "skipped";
    }
    // Arrêt d'urgence déclenché pendant la passe : on remet la publication en attente, sans compter l'essai.
    if ((await automationState(p.organizationId, dbx)).paused) {
      await finish("scheduled", { attempts: attempts - 1 });
      return "stop";
    }
    // Réponse enregistrée dans ALTAIR pendant la relecture chez Google : la publication automatique s'efface devant elle.
    const [now2] = await dbx
      .select({ replyText: V.replyText })
      .from(V)
      .where(and(eq(V.id, p.reviewId), eq(V.organizationId, p.organizationId)));
    if (!now2 || (now2.replyText && !(correcting && now2.replyText === review.replyText))) {
      await finish("skipped", { lastError: "Réponse déjà enregistrée dans ALTAIR.", nextAttemptAt: null });
      return "skipped";
    }
    const r = await updateReply(token, review.externalName, p.text, f);
    await finish(
      "published",
      { publishedAt: now, googleReplyState: r.state, lastError: null, nextAttemptAt: null },
      { replyText: p.text, repliedAt: now, repliedBy: ctx.userId, replyOrigin: "auto" },
      correcting ? review.replyText : null,
    );
    return "published";
  } catch (e) {
    if (e instanceof GoogleError && e.code === "no_access") {
      await deferAll(p, attempts, safeError(e), now, dbx);
      return "no_access";
    }
    const retry = e instanceof GoogleError ? e.retryable : true;
    const final = !retry || attempts >= MAX_ATTEMPTS;
    const next = final ? null : new Date(now.getTime() + (RETRY_DELAYS_MIN[attempts - 1] ?? 720) * 60_000);
    const kept = await finish("failed", { lastError: safeError(e), nextAttemptAt: next });
    if (final && kept) {
      const people = await reviewRecipients(dbx, p.organizationId, p.establishmentId, ALERT_ROLES);
      await notify(
        dbx,
        p.organizationId,
        people.map((x) => x.id),
        {
          kind: "avis_alerte",
          title: "Échec de publication d'une réponse sur Google",
          establishmentId: p.establishmentId,
          body: safeError(e),
          href: `/reputation/${p.reviewId}`,
        },
      );
    }
    const down = e instanceof GoogleError && e.retryable && (e.status === null || e.status < 500);
    return down ? "google_down" : "failed";
  }
}

/**
 * Accès refusé par Google (droits de la fiche ou API fermée) : ce n'est la faute d'aucune réponse. Aucune n'est abandonnée ;
 * toutes celles de l'établissement attendent une heure, et une seule alerte part (avant : un échec définitif et une alerte par
 * réponse, soit des centaines pour « Répondre à tous les anciens avis »).
 */
async function deferAll(p: Pub, attempts: number, message: string, now: Date, dbx: DB) {
  const next = new Date(now.getTime() + NO_ACCESS_RETRY_MINUTES * 60_000);
  await dbx.transaction(async (tx) => {
    // Déjà en attente pour la même raison : l'alerte est partie, une réponse ajoutée entre-temps n'en envoie pas une autre.
    const [told] = await tx
      .select({ id: P.id })
      .from(P)
      .where(
        and(
          eq(P.organizationId, p.organizationId),
          eq(P.establishmentId, p.establishmentId),
          inArray(P.status, ["scheduled", "failed", "publishing"]),
          isNotNull(P.nextAttemptAt),
          eq(P.lastError, message),
        ),
      )
      .limit(1);
    await tx
      .update(P)
      .set({ status: "failed", attempts: attempts - 1, lastError: message, nextAttemptAt: next, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing")));
    const others = await tx
      .update(P)
      .set({ lastError: message, nextAttemptAt: next, updatedAt: now })
      .where(
        and(
          eq(P.organizationId, p.organizationId),
          eq(P.establishmentId, p.establishmentId),
          inArray(P.status, ["scheduled", "failed"]),
          lte(P.nextAttemptAt, now),
        ),
      )
      .returning({ id: P.id });
    if (told) return;
    const people = await reviewRecipients(tx, p.organizationId, p.establishmentId, ALERT_ROLES);
    await notify(
      tx,
      p.organizationId,
      people.map((x) => x.id),
      {
        kind: "avis_alerte",
        title: "Réponses aux avis en attente : accès refusé par Google",
        establishmentId: p.establishmentId,
        body: `${message} Rien n'est perdu : ALTAIR réessaie toutes les heures.`,
        href: "/reputation",
      },
    );
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "review.autopublish_waiting",
      entityType: "establishment",
      entityId: p.establishmentId,
      after: { waiting: others.length + 1, error: message },
    });
  });
}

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
/** Même réponse, aux espaces de bord et aux retours à la ligne près. */
const sameReply = (a: string, b: string) => {
  const n = (t: string) => t.replace(/\r\n?/g, "\n").trim();
  return n(a) === n(b);
};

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
        lastError: "Annulée par une personne.",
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
