import { apologyInstead } from "@/lib/reputation/avis-grave";
import { eq, and, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type Role } from "@/lib/auth/permissions";
import { REPLY_MAX_BYTES } from "@/lib/google/business";
import {
  type LevelKey,
  levelOf,
  type Level,
  type EffectivePolicy,
  buildReplyDraft,
  signatureFor,
} from "@/lib/reputation/rules";
import { type AutopublishLevels } from "@/lib/db/schema";
import { draftLanguage, checkAutoReply } from "@/lib/reputation/reply-safety";
import { parisHourOf } from "@/lib/google/publishing";
import { splitTranslation } from "@/lib/google/moderation";
import { replyKeywords } from "@/lib/services/marketing/reply-keywords";
import { type Tx } from "@/lib/services/marketing/google-connection";
import { DomainError } from "@/lib/errors";

export class AutopublishError extends DomainError {}
export const A = schema.reviewAutopublish,
  P = schema.reviewPublications,
  V = schema.reviews;
/**
 * Réserve des avis jusqu'à la fin de la transaction, réponse prévue d'abord puis avis, comme l'envoi à Google : deux gestes au
 * même moment dans l'ordre inverse se bloquaient l'un l'autre, et l'un finissait en « Erreur technique » (C21-263). Rend les
 * avis encore là : supprimé entre-temps par un collègue, un avis n'y est plus (C21-264).
 */
export async function reserverAvis(tx: Tx, organizationId: string, reviewIds: readonly string[]): Promise<Set<string>> {
  if (!reviewIds.length) return new Set();
  const ids = [...reviewIds];
  await tx
    .select({ id: P.id })
    .from(P)
    .where(and(inArray(P.reviewId, ids), eq(P.organizationId, organizationId)))
    .orderBy(P.reviewId)
    .for("update");
  const la = await tx
    .select({ id: V.id })
    .from(V)
    .where(and(inArray(V.id, ids), eq(V.organizationId, organizationId)))
    .orderBy(V.id)
    .for("no key update");
  return new Set(la.map((v) => v.id));
}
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
/**
 * Au-delà, une réponse automatique ne part plus d'elle-même : module masqué, fiche refusée ou arrêt d'urgence pendant des
 * semaines, tout partait d'un coup au retour (C07-218, C07-219). L'avis reste « à répondre ».
 */
export const AUTO_REPLY_MAX_AGE_DAYS = 7;
export const tropVieux = (at: Date, now: Date) => now.getTime() - at.getTime() > AUTO_REPLY_MAX_AGE_DAYS * 86_400_000;
/** Délai maximal : 7 jours (en minutes). */
export const MAX_DELAY_MINUTES = 10_080;
export const defaultLevels = (): AutopublishLevels =>
  Object.fromEntries(
    LEVEL_KEYS.map((k) => [k, { enabled: false, delayMinutes: DEFAULT_DELAYS[k] }]),
  ) as AutopublishLevels;
export const ALERT_ROLES: Role[] = ["owner", "admin", "director"];
export const bytes = (s: string) => Buffer.byteLength(s, "utf8");
export const parisHour = parisHourOf;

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
export const levelsSchema = z.object({
  "1": levelSchema,
  "2": levelSchema,
  "3": levelSchema,
  "4": levelSchema,
  "5": levelSchema,
});

export async function orgIsDemo(organizationId: string, dbx: DB | Tx) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

/** Réglage enregistré (ou défaut : tout désactivé). */
export async function settingsRow(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  const [r] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.establishmentId, establishmentId), eq(A.organizationId, organizationId)));
  return r ?? null;
}
/** Réglages enregistrés, délais en minutes (un réglage d'avant la v0.303 gardait `delayHours` : converti en minutes). */
export const levelsOf = (r: { levels: AutopublishLevels } | null): AutopublishLevels => {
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
export async function draftFacts(establishmentId: string, dbx: DB | Tx): Promise<DraftFacts> {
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
export async function draftFor(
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
  const d = buildReplyDraft(
    review,
    apologyInstead(review, {
      establishment: name,
      signature: signatureFor(facts.signature, name, language),
      action: level.action,
      template,
      keywords: await facts.keywords.get(lv)!,
      tone: pol.tone,
      language,
      forbiddenWords: pol.forbiddenWords,
    }),
  );
  const check = checkAutoReply({ ...review, text: original, translation }, d.text, name);
  return {
    text: d.text,
    blocked: d.blocked,
    hold: check.hold,
    tooLong: bytes(d.text) > REPLY_MAX_BYTES,
    establishmentName: name,
  };
}

/** Raison affichée d'une réponse retenue (mot interdit, trop longue, ou à relire). */
export const holdReason = (d: { blocked: string[]; tooLong: boolean; hold: string[] }) =>
  d.tooLong
    ? `Réponse de plus de ${REPLY_MAX_BYTES} octets.`
    : d.blocked.length
      ? "Mot interdit dans la réponse."
      : `À relire : ${d.hold.join(" ; ")}.`;
export const isHeld = (d: { blocked: string[]; tooLong: boolean; hold: string[] }) =>
  d.blocked.length > 0 || d.tooLong || d.hold.length > 0;

/* ───────── Publication (planificateur) ───────── */

export type Pub = typeof P.$inferSelect;
/** Même réponse, aux espaces de bord et aux retours à la ligne près. */
export const sameReply = (a: string, b: string) => {
  const n = (t: string) => t.replace(/\r\n?/g, "\n").trim();
  return n(a) === n(b);
};
