/**
 * Réputation (module « Réputation ») : avis clients saisis ou importés, réponses préparées, indicateurs.
 * Règles pures, sans base de données. Publication sur Google seulement par la publication automatique (v0.132, ADR-141),
 * une fois l'accès à l'API Business Profile accordé par Google (K-221) ; ailleurs, la réponse se copie.
 */
import { formatDiffere } from "@/lib/format/format-differe";
import { EVERYDAY_FOOD, EVERYDAY_PLACE, EVERYDAY_SERVICE } from "./theme-words";
import { FOREIGN, isForeign, type ReplyKind } from "./replies-foreign";
import type { ReplyLanguage } from "./review-language";
import { memoize } from "@/lib/cache/memo";
import { aLieu, deLieu, displayName, placerNom, unSeulPoint } from "@/lib/format/lieu";
import { personalize } from "@/lib/marketing/rules";
import { guillemetOuvert, parseCsvRecords } from "@/lib/imports/csv-records";
import { z } from "zod";
import { D } from "@/lib/finance";
import { findForbiddenWords, normalizeWord } from "./words";

export { findForbiddenWords } from "./words";
import { leftoverMarkers, ratingMismatch } from "./reply-safety";
import { insertTouch, personalTouch, reviewPlain, withoutPlaces } from "./personal-touch";
import { topicsTold, withoutLookalikes } from "./theme-topics";
import { valeurDe } from "@/lib/format/dictionnaire";

export const REVIEW_SOURCES = [
  { code: "google", label: "Google" },
  { code: "tripadvisor", label: "Tripadvisor" },
  { code: "thefork", label: "TheFork" },
  { code: "facebook", label: "Facebook" },
  { code: "yelp", label: "Yelp" },
  { code: "ubereats", label: "Uber Eats" },
  { code: "deliveroo", label: "Deliveroo" },
  { code: "direct", label: "En direct (e-mail, livre d'or)" },
  { code: "autre", label: "Autre" },
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number]["code"];
export const sourceLabel = (c: string) => REVIEW_SOURCES.find((s) => s.code === c)?.label ?? c;

export type Sentiment = "negatif" | "neutre" | "positif";
export const sentimentOf = (rating: number): Sentiment =>
  rating <= 2 ? "negatif" : rating === 3 ? "neutre" : "positif";
export const SENTIMENT_LABEL: Record<Sentiment, string> = { negatif: "Négatif", neutre: "Mitigé", positif: "Positif" };

/** Un avis négatif sans réponse depuis plus de ce délai est signalé. */
export const REPLY_DELAY_DAYS = 2;

export type ReviewLite = {
  rating: number;
  reviewedOn: string;
  repliedAt: Date | null;
  source: string;
  /** Avis supprimé chez Google : personne ne peut plus y répondre (C04-392). */
  gone?: boolean;
};

const avg = (xs: number[]) =>
  xs.length ? new D(xs.reduce((t, x) => t + x, 0)).div(xs.length).toDecimalPlaces(1).toFixed(1) : null;
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Indicateurs : note moyenne (sur 5), répartition, taux de réponse, avis négatifs en attente, évolution sur 90 jours. */
export function reviewStats(reviews: ReviewLite[], today: string) {
  const ratings = reviews.map((r) => r.rating);
  const dist = [1, 2, 3, 4, 5].map((n) => ({ stars: n, count: ratings.filter((r) => r === n).length }));
  const since90 = addDays(today, -90),
    since180 = addDays(today, -180);
  const recent = reviews.filter((r) => r.reviewedOn > since90).map((r) => r.rating);
  const before = reviews.filter((r) => r.reviewedOn > since180 && r.reviewedOn <= since90).map((r) => r.rating);
  const replied = reviews.filter((r) => r.repliedAt).length;
  const waiting = reviews.filter((r) => !r.repliedAt && !r.gone);
  const limit = addDays(today, -REPLY_DELAY_DAYS);
  const bySource = REVIEW_SOURCES.map((s) => {
    const xs = reviews.filter((r) => r.source === s.code).map((r) => r.rating);
    return { source: s.code, label: s.label, count: xs.length, average: avg(xs) };
  }).filter((s) => s.count);
  return {
    count: reviews.length,
    average: avg(ratings),
    distribution: dist,
    responseRatePct: reviews.length ? Math.round((replied / reviews.length) * 100) : null,
    replied,
    unanswered: waiting.length,
    lateNegative: waiting.filter((r) => r.rating <= 2 && r.reviewedOn <= limit).length,
    average90: avg(recent),
    averagePrevious90: avg(before),
    count90: recent.length,
    /** Date du plus ancien avis : début de la période des chiffres « tous les avis » (MK-19). */
    firstReviewedOn: reviews.reduce<string | null>((m, r) => (m === null || r.reviewedOn < m ? r.reviewedOn : m), null),
    bySource,
  };
}

const THEME_PHRASE: Record<ReviewTheme, string> = {
  service: "le service",
  attente: "l'attente",
  cuisine: "les plats",
  prix: "les prix",
  quantite: "les portions",
  ambiance: "l'ambiance",
  proprete: "la propreté",
  reservation: "la réservation",
};
const joinFr = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} et ${xs[xs.length - 1]}`;

/* ───────── Règles de réponse par note (v0.90, ADR-100) ───────── */

export const REPLY_ACTIONS = [
  { code: "remercier", label: "Remercier" },
  { code: "remercier_inviter", label: "Remercier et inviter à revenir" },
  { code: "demander_retour", label: "Remercier et demander ce qui aurait pu être mieux" },
  { code: "transmettre", label: "Transmettre à un responsable" },
  { code: "alerte", label: "Alerte immédiate à la direction" },
] as const;
export type ReplyAction = (typeof REPLY_ACTIONS)[number]["code"];
export const isReplyAction = (c: unknown): c is ReplyAction => REPLY_ACTIONS.some((a) => a.code === c);
export const replyActionLabel = (c: string | null | undefined) =>
  REPLY_ACTIONS.find((a) => a.code === c)?.label ?? "Aucune règle";

export type Level = 1 | 2 | 3 | 4 | 5;
export type LevelKey = "1" | "2" | "3" | "4" | "5";
export const levelOf = (rating: number): LevelKey => String(Math.min(5, Math.max(1, Math.round(rating)))) as LevelKey;
/** Défaut : 5 ★ remercier, 4 ★ remercier et inviter, 3 ★ demander un retour, 2 ★ transmettre, 1 ★ alerte immédiate. */
export const DEFAULT_LEVELS: Record<Level, ReplyAction> = {
  5: "remercier",
  4: "remercier_inviter",
  3: "demander_retour",
  2: "transmettre",
  1: "alerte",
};

export const TONES = [
  { code: "chaleureux", label: "Chaleureux" },
  { code: "formel", label: "Formel (vouvoiement, formule de politesse)" },
  { code: "sobre", label: "Sobre (phrases courtes)" },
] as const;
export type Tone = (typeof TONES)[number]["code"];
export const LANGUAGES = [
  { code: "fr", label: "Français" },
  { code: "en", label: "English" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];

/** Une alerte immédiate ou une transmission ne vaut que pour un avis récent (un import d'historique ne réveille personne). */
export const IMMEDIATE_WINDOW_DAYS = 7;
/**
 * Alertes 1 ★ et transmissions 2 ★ à l'arrivée d'un avis (cloche, e-mail, responsable désigné, automatisation « avis négatif »).
 * Retirées le 11/12/2026 à la demande de Jonas (« alerte et transmissions à enlever ») : ALTAIR_REVIEW_ALERTS=1 les rétablit,
 * les réglages enregistrés (e-mail, responsable) sont conservés.
 */
export const reviewAlertsEnabled = () => process.env.ALTAIR_REVIEW_ALERTS === "1";
export const TEMPLATE_PLACEHOLDERS = ["{prenom}", "{etablissement}", "{themes}", "{motcle}", "{perso}"] as const;
/** Mots-clés par note (v0.280) : 5 au plus, 40 caractères chacun ; un seul par réponse, choisi en alternance selon l'avis. */
export const KEYWORDS_MAX = 5;
export const KEYWORD_MAX_LEN = 40;
export function parseKeywords(v: unknown): string[] {
  const list = (Array.isArray(v) ? v.map(String) : String(v ?? "").split(/[,;\n]/))
    .map((k) => k.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const k of list) {
    if (k.length > KEYWORD_MAX_LEN)
      throw new ReputationPolicyError(
        `Mot-clé trop long (${KEYWORD_MAX_LEN} caractères au plus) : « ${k.slice(0, 20)}… ».`,
      );
    if (/[{}<>]/.test(k)) throw new ReputationPolicyError(`Mot-clé invalide : « ${k} ».`);
    if (!out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k);
  }
  if (out.length > KEYWORDS_MAX) throw new ReputationPolicyError(`${KEYWORDS_MAX} mots-clés au plus par note.`);
  return out;
}
/** Mot-clé de cet avis : toujours le même pour un même avis, et les avis suivants passent au mot-clé suivant. */
export function keywordFor(
  r: { author: string | null; text: string | null; rating: number },
  keywords: readonly string[],
): string | null {
  return keywordsFor(r, keywords, 1)[0] ?? null;
}
/** Jusqu'à `n` mots-clés différents pour cet avis (rotation stable : le même avis reçoit toujours les mêmes). */
export function keywordsFor(
  r: { author: string | null; text: string | null; rating: number },
  keywords: readonly string[],
  n = 2,
): string[] {
  if (!keywords.length) return [];
  let h = 0;
  for (const c of `${r.author ?? ""}|${r.text ?? ""}|${r.rating}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const out: string[] = [];
  for (let i = 0; i < Math.min(n, keywords.length); i++) out.push(keywords[(h + i) % keywords.length]!);
  return out;
}
export const TEMPLATE_MAX = 1000;
export const FORBIDDEN_MAX = 50;

export class ReputationPolicyError extends Error {}

/** Ligne de réglage (organisation ou établissement) : un champ null = hériter. */
export interface PolicyRow {
  levels: Partial<Record<LevelKey, { action: string; template?: string | null; keywords?: string[] }>>;
  tone: string | null;
  language: string | null;
  forbiddenWords: string[] | null;
  emailAlerts: boolean | null;
  escalateTo: string | null;
}
export type PolicyOrigin = "etablissement" | "organisation" | "defaut";
export interface EffectivePolicy {
  levels: Record<Level, { action: ReplyAction; template: string | null; keywords: string[]; origin: PolicyOrigin }>;
  tone: Tone;
  language: Lang;
  forbiddenWords: string[];
  emailAlerts: boolean;
  escalateTo: string | null;
  origins: {
    tone: PolicyOrigin;
    language: PolicyOrigin;
    forbiddenWords: PolicyOrigin;
    emailAlerts: PolicyOrigin;
    escalateTo: PolicyOrigin;
  };
}

const isTone = (c: unknown): c is Tone => TONES.some((t) => t.code === c);
const isLang = (c: unknown): c is Lang => LANGUAGES.some((l) => l.code === c);

/** Réglage effectif : établissement, puis organisation, puis défaut (chaleureux, français, aucun mot interdit, e-mail oui). */
export function resolvePolicy(org: PolicyRow | null, est: PolicyRow | null): EffectivePolicy {
  const pick = <T>(
    get: (r: PolicyRow) => T | null | undefined,
    ok: (v: unknown) => boolean,
    dflt: T,
  ): [T, PolicyOrigin] => {
    const e = est ? get(est) : null;
    if (e !== null && e !== undefined && ok(e)) return [e, "etablissement"];
    const o = org ? get(org) : null;
    if (o !== null && o !== undefined && ok(o)) return [o, "organisation"];
    return [dflt, "defaut"];
  };
  const levels = {} as EffectivePolicy["levels"];
  for (const n of [1, 2, 3, 4, 5] as Level[]) {
    const k = String(n) as LevelKey;
    const e = est?.levels?.[k],
      o = org?.levels?.[k];
    const kw = (l: { keywords?: unknown } | undefined) =>
      Array.isArray(l?.keywords)
        ? (l!.keywords as unknown[])
            .filter((k): k is string => typeof k === "string" && !!k.trim())
            .slice(0, KEYWORDS_MAX)
        : [];
    if (e && isReplyAction(e.action))
      levels[n] = { action: e.action, template: e.template?.trim() || null, keywords: kw(e), origin: "etablissement" };
    else if (o && isReplyAction(o.action))
      levels[n] = { action: o.action, template: o.template?.trim() || null, keywords: kw(o), origin: "organisation" };
    else levels[n] = { action: DEFAULT_LEVELS[n], template: null, keywords: [], origin: "defaut" };
  }
  const [tone, toneO] = pick<string>((r) => r.tone, isTone, "chaleureux");
  const [language, langO] = pick<string>((r) => r.language, isLang, "fr");
  const [forbiddenWords, fwO] = pick((r) => r.forbiddenWords, Array.isArray, [] as string[]);
  const [emailAlerts, emO] = pick(
    (r) => r.emailAlerts,
    (v) => typeof v === "boolean",
    true,
  );
  const [escalateTo, escO] = pick(
    (r) => r.escalateTo,
    (v) => typeof v === "string" && !!v,
    null as string | null,
  );
  return {
    levels,
    tone: tone as Tone,
    language: language as Lang,
    forbiddenWords: [...forbiddenWords],
    emailAlerts,
    escalateTo,
    origins: { tone: toneO, language: langO, forbiddenWords: fwO, emailAlerts: emO, escalateTo: escO },
  };
}

/** Liste de mots interdits saisie (virgules ou retours à la ligne) : nettoyée, 2 à 40 caractères, 50 au plus, sans doublon. */
export function parseForbiddenWords(raw: string | readonly string[]): string[] {
  const items = (typeof raw === "string" ? raw.split(/[,\n;]/) : [...raw])
    .map((w) => w.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of items) {
    if (w.length < 2 || w.length > 40)
      throw new ReputationPolicyError(`Mot interdit invalide : « ${w.slice(0, 40)} » (2 à 40 caractères).`);
    const n = normalizeWord(w);
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(w);
  }
  if (out.length > FORBIDDEN_MAX) throw new ReputationPolicyError(`Trop de mots interdits : ${FORBIDDEN_MAX} au plus.`);
  return out;
}

/** Modèle personnalisé : 1 000 caractères au plus, accolades réservées aux marqueurs connus. */
export function checkTemplate(t: string, n: number): string {
  if (t.length > TEMPLATE_MAX)
    throw new ReputationPolicyError(`Modèle ${n} ★ trop long (${TEMPLATE_MAX} caractères au plus).`);
  for (const m of t.match(/\{[^{}]*\}/g) ?? []) {
    if (!(TEMPLATE_PLACEHOLDERS as readonly string[]).includes(m))
      throw new ReputationPolicyError(
        `Marqueur inconnu : ${m} (marqueurs possibles : ${TEMPLATE_PLACEHOLDERS.join(", ")}).`,
      );
  }
  const rest = TEMPLATE_PLACEHOLDERS.reduce((s, p) => s.split(p).join(""), t);
  if (/[{}]/.test(rest))
    throw new ReputationPolicyError(
      `Modèle ${n} ★ : accolade isolée (marqueurs possibles : ${TEMPLATE_PLACEHOLDERS.join(", ")}).`,
    );
  // v0.611.4 (audit MKX-01/02) : « @[Prénom] », « [Nom] » ne sont pas des marqueurs ALTAIR (publiés tels quels avant),
  // et une réponse ne cite jamais une autre note que la sienne.
  const odd = leftoverMarkers(rest);
  if (odd.length)
    throw new ReputationPolicyError(
      `Modèle ${n} ★ : « ${odd[0]} » ne sera pas remplacé. Écrivez {prenom} pour le prénom du client.`,
    );
  const wrong = ratingMismatch(t, n);
  if (wrong.length)
    throw new ReputationPolicyError(
      `Modèle ${n} ★ : il parle de ${wrong[0]} étoile${wrong[0]! > 1 ? "s" : ""}. Chaque réponse ne cite que sa propre note.`,
    );
  return t;
}

export interface PolicyInput {
  establishmentId: string | null;
  levels: PolicyRow["levels"];
  tone: Tone | null;
  language: Lang | null;
  forbiddenWords: string[] | null;
  emailAlerts: boolean | null;
  escalateTo: string | null;
  signature?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emptyToNull = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v;
const rawSchema = z.object({
  establishmentId: z.preprocess(emptyToNull, z.string().regex(UUID, "Établissement invalide").nullable()),
  levels: z
    .record(
      z.string(),
      z.object({
        action: z.preprocess(emptyToNull, z.string().nullable()).optional(),
        template: z.preprocess(emptyToNull, z.string().nullable()).optional(),
        keywords: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
      }),
    )
    .optional()
    .default({}),
  tone: z.preprocess(emptyToNull, z.string().nullable()).optional(),
  language: z.preprocess(emptyToNull, z.string().nullable()).optional(),
  forbiddenWords: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  emailAlerts: z.union([z.boolean(), z.null()]).optional(),
  escalateTo: z.preprocess(emptyToNull, z.string().regex(UUID, "Responsable invalide").nullable()).optional(),
  signature: z.union([z.string(), z.null()]).optional(),
});

/** Validation d'un réglage saisi ; lève ReputationPolicyError (message en français). `forbiddenWords: null` = hériter. */
export function parsePolicyInput(raw: unknown): PolicyInput {
  const p = rawSchema.safeParse(raw);
  if (!p.success) throw new ReputationPolicyError(p.error.issues[0]?.message ?? "Réglage invalide.");
  const v = p.data;
  const forbiddenWords =
    v.forbiddenWords === undefined || v.forbiddenWords === null ? null : parseForbiddenWords(v.forbiddenWords);
  const levels: PolicyRow["levels"] = {};
  for (const [k, l] of Object.entries(v.levels)) {
    if (!/^[1-5]$/.test(k)) throw new ReputationPolicyError("Niveau invalide (1 à 5 étoiles).");
    const action = (l.action as string | null | undefined) ?? null;
    const template = ((l.template as string | null | undefined) ?? null)?.replace(/\r\n/g, "\n").trim() || null;
    const keywords = parseKeywords(l.keywords ?? []);
    if (action === null) {
      if (template) throw new ReputationPolicyError(`Niveau ${k} ★ : choisissez une action pour utiliser un modèle.`);
      if (keywords.length)
        throw new ReputationPolicyError(`Niveau ${k} ★ : choisissez une action pour utiliser des mots-clés.`);
      continue;
    }
    const badKw = findForbiddenWords(keywords.join(" "), forbiddenWords ?? []);
    if (badKw.length)
      throw new ReputationPolicyError(`Les mots-clés ${k} ★ contiennent un mot interdit : « ${badKw[0]} ».`);
    if (!isReplyAction(action)) throw new ReputationPolicyError(`Niveau ${k} ★ : action invalide.`);
    if (template) {
      checkTemplate(template, Number(k));
      const bad = findForbiddenWords(template, forbiddenWords ?? []);
      if (bad.length) throw new ReputationPolicyError(`Le modèle ${k} ★ contient un mot interdit : « ${bad[0]} ».`);
    }
    levels[k as LevelKey] = keywords.length ? { action, template, keywords } : { action, template };
  }
  const tone = (v.tone as string | null | undefined) ?? null,
    language = (v.language as string | null | undefined) ?? null;
  if (tone !== null && !isTone(tone)) throw new ReputationPolicyError("Ton invalide.");
  if (language !== null && !isLang(language)) throw new ReputationPolicyError("Langue invalide.");
  const signature = v.signature === undefined ? undefined : v.signature?.trim().slice(0, 200) || null;
  if (signature && findForbiddenWords(signature, forbiddenWords ?? []).length)
    throw new ReputationPolicyError("La signature contient un mot interdit.");
  return {
    establishmentId: (v.establishmentId as string | null) ?? null,
    levels,
    tone,
    language,
    forbiddenWords,
    emailAlerts: v.emailAlerts ?? null,
    escalateTo: (v.escalateTo as string | null | undefined) ?? null,
    ...(signature === undefined ? {} : { signature }),
  };
}

/* ───────── Brouillons (déterministes, sans IA) ───────── */

const THEME_PHRASE_EN: Record<ReviewTheme, string> = {
  service: "the service",
  attente: "the wait",
  cuisine: "the food",
  prix: "the prices",
  quantite: "the portions",
  ambiance: "the atmosphere",
  proprete: "cleanliness",
  reservation: "the booking",
};
const joinEn = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** Mots qui ouvrent un pseudonyme, un titre ou un nom d'entreprise : jamais un prénom. */
const NOT_A_FIRST_NAME =
  /^(?:m|mr|mrs|ms|mme|mlle|monsieur|madame|mademoiselle|dr|docteur|le|la|les|l|un|une|des|du|de|the|a|famille|family|restaurant|hotel|hôtel|agence|societe|société|sarl|sas|local|guide|google)$/i;
/**
 * Début d'un prénom composé, jamais un prénom à lui seul : « عبد الرحمن » donnait « Bonjour عبد », c'est-à-dire « Bonjour
 * serviteur » (appli MARKETING, tour 27). « Abou » et « Ben » sont aussi des prénoms : gardés.
 */
const HALF_A_FIRST_NAME = /^(?:abd|abdul|ibn|bin|umm|oum|el|al|عبد|أبو|ابو|أم|ام|ابن|بن|آل|ال)$/iu;
const isUpper = (w: string) => w.length > 1 && !/\p{Ll}/u.test(w);
/**
 * Prénom de l'auteur d'un avis, ou null quand rien n'y ressemble. « LE GALL Pierre » → Pierre, « MARIE » → Marie ;
 * « M. Dupont », « J. Martin », « jean75 », « La gourmande » → null : « Bonjour, » vaut mieux que « Bonjour M., » (C04-137).
 */
export const firstNameOf = (author: string | null): string | null => {
  const words = (author ?? "")
    .replace(/[^\p{L}\p{M}\p{N}\s.'’_@-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // Nom de famille en capitales écrit d'abord : le prénom est le premier mot en minuscules.
  const mixed = words.find((w) => /^\p{Lu}[\p{Ll}\p{M}]+(?:[-'’]\p{L}+)*$/u.test(w));
  const first = words[0] && isUpper(words[0]) && !words[0].endsWith(".") && mixed ? mixed : words[0];
  if (!first || !/^\p{L}[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u.test(first)) return null;
  if (
    NOT_A_FIRST_NAME.test(first) ||
    HALF_A_FIRST_NAME.test(first) ||
    /anonyme|utilisateur|client|anonymous|guest|user/i.test(first)
  )
    return null;
  const base = isUpper(first) ? first.toLocaleLowerCase("fr-FR") : first;
  return base.replace(/(^|-)(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toLocaleUpperCase("fr-FR"));
};

type BodyCtx = { est: string; about: string };
type Bodies = Record<ReplyKind, (c: BodyCtx) => string>;
const BODIES: Record<Lang, Record<Tone, Bodies>> = {
  fr: {
    chaleureux: {
      negatif: (c) =>
        `Merci d'avoir pris le temps de nous écrire, et nous sommes sincèrement désolés que votre passage ${aLieu(c.est)} n'ait pas été à la hauteur. ${c.about} Si vous le souhaitez, contactez-nous directement : nous aimerions en parler avec vous et vous faire revenir dans de meilleures conditions.`,
      retour: (c) =>
        `Merci d'avoir pris le temps de partager votre expérience ${aLieu(c.est)}. Vos remarques nous aident à progresser ; nous espérons vous montrer bientôt le meilleur de notre maison. Si vous le souhaitez, dites-nous directement ce qui aurait rendu votre visite parfaite.`,
      inviter: (c) =>
        `Merci beaucoup pour votre avis et pour ces mots qui font plaisir à toute l'équipe ${deLieu(c.est)}. Nous serons ravis de vous accueillir à nouveau : la prochaine fois, laissez-vous tenter par un autre plat de la carte ou par un autre service, midi ou soir.`,
      remercier: (c) =>
        `Merci beaucoup pour votre avis et pour ces mots qui font plaisir à toute l'équipe ${deLieu(c.est)}. Nous serons ravis de vous accueillir à nouveau très bientôt.`,
    },
    formel: {
      negatif: (c) =>
        `Nous vous remercions d'avoir pris le temps de nous faire part de votre expérience et vous prions de bien vouloir nous excuser : votre visite ${aLieu(c.est)} n'a pas été à la hauteur de vos attentes. ${c.about} Nous vous invitons à nous contacter directement afin que nous puissions en échanger avec vous.`,
      retour: (c) =>
        `Nous vous remercions d'avoir partagé votre expérience ${aLieu(c.est)}. Vos remarques nous sont précieuses pour progresser. Nous serions heureux de savoir ce qui aurait rendu votre visite parfaite, si vous souhaitez nous l'indiquer directement.`,
      inviter: (c) =>
        `Nous vous remercions pour votre avis et pour vos aimables paroles à l'égard de l'équipe ${deLieu(c.est)}. Nous serions honorés de vous accueillir de nouveau et de vous faire découvrir un autre plat de notre carte ou un autre service.`,
      remercier: (c) =>
        `Nous vous remercions pour votre avis et pour vos aimables paroles à l'égard de l'équipe ${deLieu(c.est)}. Nous serons heureux de vous accueillir de nouveau.`,
    },
    sobre: {
      negatif: (c) =>
        `Merci pour votre retour. Nous regrettons que votre visite ${aLieu(c.est)} vous ait déçu. ${c.about} Contactez-nous directement pour en parler.`,
      retour: (c) =>
        `Merci pour votre retour sur ${c.est}. Qu'est-ce qui aurait rendu votre visite parfaite ? Dites-le-nous directement.`,
      inviter: (c) =>
        `Merci pour votre avis. À bientôt ${aLieu(c.est)}, pour découvrir un autre plat ou un autre service.`,
      remercier: (c) => `Merci pour votre avis. À bientôt ${aLieu(c.est)}.`,
    },
  },
  en: {
    chaleureux: {
      negatif: (c) =>
        `Thank you for taking the time to write to us, and we are truly sorry that your visit to ${c.est} did not live up to expectations. ${c.about} If you wish, please contact us directly: we would love to talk it over and welcome you back in better conditions.`,
      retour: (c) =>
        `Thank you for taking the time to share your experience at ${c.est}. Your comments help us improve. If you like, tell us directly what would have made your visit perfect.`,
      inviter: (c) =>
        `Thank you so much for your review and your kind words for the whole team at ${c.est}. We would love to welcome you back: next time, why not try another dish from the menu or come for another service.`,
      remercier: (c) =>
        `Thank you so much for your review and your kind words for the whole team at ${c.est}. We look forward to welcoming you back very soon.`,
    },
    formel: {
      negatif: (c) =>
        `Thank you for sharing your experience with us. Please accept our apologies: your visit to ${c.est} did not meet your expectations. ${c.about} We would welcome the opportunity to discuss it with you directly.`,
      retour: (c) =>
        `Thank you for sharing your experience at ${c.est}. Your feedback is valuable to us. We would be grateful to hear what would have made your visit perfect.`,
      inviter: (c) =>
        `Thank you for your review and your kind words about the team at ${c.est}. We would be delighted to welcome you again and to introduce you to another dish or another service.`,
      remercier: (c) =>
        `Thank you for your review and your kind words about the team at ${c.est}. We look forward to welcoming you again.`,
    },
    sobre: {
      negatif: (c) =>
        `Thank you for your feedback. We are sorry your visit to ${c.est} was disappointing. ${c.about} Please contact us directly.`,
      retour: (c) =>
        `Thank you for your feedback on ${c.est}. What would have made your visit perfect? Let us know directly.`,
      inviter: (c) => `Thank you for your review. See you soon at ${c.est} to try another dish or service.`,
      remercier: (c) => `Thank you for your review. See you soon at ${c.est}.`,
    },
  },
};
/**
 * Note laissée sans un mot (fréquent sur Google) : rien à citer. « Merci pour ces mots » et « nous avons partagé vos remarques »
 * répondaient à un texte que le client n'a pas écrit (C21-145).
 */
const SILENT: Record<Lang, Record<Tone, Record<ReplyKind, (est: string) => string>>> = {
  fr: {
    chaleureux: {
      negatif: (e) =>
        `Nous sommes sincèrement désolés que votre passage ${aLieu(e)} n'ait pas été à la hauteur. Si vous le souhaitez, contactez-nous directement et dites-nous ce qui n'allait pas : nous aimerions vous faire revenir dans de meilleures conditions.`,
      retour: (e) =>
        `Merci d'avoir noté votre passage ${aLieu(e)}. Si vous le souhaitez, dites-nous directement ce qui aurait rendu votre visite parfaite : cela nous aidera à progresser.`,
      inviter: (e) =>
        `Merci beaucoup pour votre note, qui fait plaisir à toute l'équipe ${deLieu(e)}. Nous serons ravis de vous accueillir à nouveau : la prochaine fois, laissez-vous tenter par un autre plat de la carte ou par un autre service, midi ou soir.`,
      remercier: (e) =>
        `Merci beaucoup pour votre note, qui fait plaisir à toute l'équipe ${deLieu(e)}. Nous serons ravis de vous accueillir à nouveau très bientôt.`,
    },
    formel: {
      negatif: (e) =>
        `Nous vous prions de bien vouloir nous excuser : votre visite ${aLieu(e)} n'a pas été à la hauteur de vos attentes. Nous vous invitons à nous contacter directement afin que nous puissions comprendre ce qui n'a pas convenu.`,
      retour: (e) =>
        `Nous vous remercions d'avoir noté votre visite ${aLieu(e)}. Nous serions heureux de savoir ce qui l'aurait rendue parfaite, si vous souhaitez nous l'indiquer directement.`,
      inviter: (e) =>
        `Nous vous remercions pour votre note, à laquelle l'équipe ${deLieu(e)} est très sensible. Nous serions honorés de vous accueillir de nouveau et de vous faire découvrir un autre plat de notre carte ou un autre service.`,
      remercier: (e) =>
        `Nous vous remercions pour votre note, à laquelle l'équipe ${deLieu(e)} est très sensible. Nous serons heureux de vous accueillir de nouveau.`,
    },
    sobre: {
      negatif: (e) =>
        `Nous regrettons que votre visite ${aLieu(e)} vous ait déçu. Contactez-nous directement pour nous dire ce qui n'allait pas.`,
      retour: (e) =>
        `Merci pour votre note. Qu'est-ce qui aurait rendu votre visite ${aLieu(e)} parfaite ? Dites-le-nous directement.`,
      inviter: (e) => `Merci pour votre note. À bientôt ${aLieu(e)}, pour découvrir un autre plat ou un autre service.`,
      remercier: (e) => `Merci pour votre note. À bientôt ${aLieu(e)}.`,
    },
  },
  en: {
    chaleureux: {
      negatif: (e) =>
        `We are truly sorry that your visit to ${e} did not live up to expectations. If you wish, please contact us directly and tell us what went wrong: we would love to welcome you back in better conditions.`,
      retour: (e) =>
        `Thank you for rating your visit to ${e}. If you like, tell us directly what would have made it perfect: it will help us improve.`,
      inviter: (e) =>
        `Thank you so much for your rating: it means a lot to the whole team at ${e}. We would love to welcome you back: next time, why not try another dish from the menu or come for another service.`,
      remercier: (e) =>
        `Thank you so much for your rating: it means a lot to the whole team at ${e}. We look forward to welcoming you back very soon.`,
    },
    formel: {
      negatif: (e) =>
        `Please accept our apologies: your visit to ${e} did not meet your expectations. We would welcome the opportunity to hear directly from you what went wrong.`,
      retour: (e) =>
        `Thank you for rating your visit to ${e}. We would be grateful to hear what would have made it perfect.`,
      inviter: (e) =>
        `Thank you for your rating, which the team at ${e} greatly appreciates. We would be delighted to welcome you again and to introduce you to another dish or another service.`,
      remercier: (e) =>
        `Thank you for your rating, which the team at ${e} greatly appreciates. We look forward to welcoming you again.`,
    },
    sobre: {
      negatif: (e) => `We are sorry your visit to ${e} was disappointing. Please contact us directly to tell us why.`,
      retour: (e) =>
        `Thank you for your rating. What would have made your visit to ${e} perfect? Let us know directly.`,
      inviter: (e) => `Thank you for your rating. See you soon at ${e} to try another dish or service.`,
      remercier: (e) => `Thank you for your rating. See you soon at ${e}.`,
    },
  },
};
const CLOSING: Record<Lang, Partial<Record<Tone, string>>> = {
  fr: { formel: "Nous vous prions d'agréer nos salutations distinguées." },
  en: { formel: "Yours sincerely," },
};

function greeting(first: string | null, tone: Tone, lang: Lang) {
  if (lang === "en")
    return tone === "formel"
      ? first
        ? `Dear ${first},`
        : "Dear guest,"
      : tone === "sobre"
        ? "Hello,"
        : first
          ? `Hello ${first},`
          : "Hello,";
  if (tone === "sobre") return "Bonjour,";
  if (tone === "formel") return first ? `Bonjour ${first},` : "Madame, Monsieur,";
  return first ? `Bonjour ${first},` : "Bonjour,";
}

/** Signature quand le restaurant n'en a pas choisi, dans la langue de la réponse. */
export const defaultSignature = (establishment: string, lang: ReplyLanguage) => {
  const name = displayName(establishment);
  if (isForeign(lang)) return FOREIGN[lang].signature(name);
  return lang === "en" ? `The team at ${name}` : `L'équipe ${deLieu(name)}`;
};

/**
 * Signature de la réponse. « L'équipe de la Brasserie » se dit dans la langue du client ; un prénom ou un nom propre écrit
 * dans les réglages est gardé tel quel.
 */
export const signatureFor = (custom: string | null | undefined, establishment: string, lang: ReplyLanguage) =>
  custom &&
  (lang === "fr" || !/^\s*(?:toute\s+)?(?:l['’]\s*[ée]quipe|la direction|le patron|le g[ée]rant)/i.test(custom))
    ? custom
    : defaultSignature(establishment, lang);

export interface DraftOptions {
  establishment: string;
  signature: string;
  action: ReplyAction;
  template: string | null;
  tone: Tone;
  language: ReplyLanguage;
  forbiddenWords: readonly string[];
  keywords?: readonly string[];
}
export interface ReplyDraft {
  text: string;
  blocked: string[];
  method: "modele";
}

/** Modèle sans la phrase qui attend un mot-clé ; tel quel s'il ne resterait rien. */
export function withoutKeywordSentence(template: string): string {
  if (!template.includes("{motcle}")) return template;
  const kept = template
    .split("\n")
    .map((l) =>
      l.includes("{motcle}")
        ? (l.match(/[^.!?…]+(?:[.!?…]+|$)\s*/g) ?? [l])
            .filter((p) => !p.includes("{motcle}"))
            .join("")
            .trimEnd()
        : l,
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return /\p{L}/u.test(kept.replace(/\{[^}]*\}/g, "")) ? kept : template;
}

const replyKind = (a: ReplyAction, rating: number): ReplyKind => {
  // La note passe avant l'action choisie : « merci pour vos mots aimables » ne répond jamais à un avis de 1 à 3 ★.
  if (rating <= 2 || a === "alerte" || a === "transmettre") return "negatif";
  if (rating === 3 || a === "demander_retour") return "retour";
  return a === "remercier_inviter" ? "inviter" : "remercier";
};

/**
 * Brouillon de réponse, entièrement déterministe (modèles, sans IA) : salutation selon le ton et la langue, corps selon
 * l'action de la règle (ou modèle personnalisé), signature. `blocked` liste les mots interdits trouvés : le brouillon ne se copie
 * pas tant qu'ils restent. À relire et personnaliser. Publié automatiquement sur Google seulement si le porteur l'a activé pour
 * cette note (v0.132, ADR-141) et jamais s'il contient un mot interdit.
 */
export function buildReplyDraft(
  r: { rating: number; author: string | null; text: string | null },
  options: DraftOptions,
): ReplyDraft {
  const draft = composeReply(r, options);
  return { ...draft, text: unSeulPoint(draft.text, options.establishment) };
}

function composeReply(
  r: { rating: number; author: string | null; text: string | null },
  options: DraftOptions,
): ReplyDraft {
  // « LE SOLEIL D'OR » : la réponse dit « au Soleil d'Or », comme les actualités.
  const o = { ...options, establishment: displayName(options.establishment) };
  const first = firstNameOf(r.author);
  if (isForeign(o.language)) {
    const f = FOREIGN[o.language];
    const text = `${f.hello(first)}\n\n${f.bodies[replyKind(o.action, r.rating)](o.establishment.trim())}\n\n${o.signature}`;
    return { text, blocked: findForbiddenWords(text, o.forbiddenWords), method: "modele" };
  }
  const lang = o.language,
    tone = o.tone;
  // « une bonne table », « petit déjeuner complet » : jamais « vos remarques sur la réservation ».
  const booking = / (?:reservation|reserve|booking) /.test(reviewPlain(r.text ?? ""));
  const themes = replyThemes(r.text).filter((t) => t !== "reservation" || booking);
  const fr = themes.map((t) => THEME_PHRASE[t]).slice(0, 3),
    en = themes.map((t) => THEME_PHRASE_EN[t]).slice(0, 3);
  const about =
    lang === "en"
      ? en.length
        ? `We have shared your comments about ${joinEn(en)} with the team.`
        : "We have shared your comments with the team."
      : fr.length
        ? `Nous avons partagé vos remarques sur ${joinFr(fr)} avec l'équipe.`
        : "Nous avons partagé vos remarques avec l'équipe.";
  const kws = keywordsFor(r, o.keywords ?? [], 2);
  const kw = kws[0] ?? null;
  // Phrase personnalisée selon l'avis (v0.569) : ce que le client a aimé ou regretté.
  const touch = personalTouch(r, lang);
  let body: string;
  if (o.template) {
    const themePhrase =
      lang === "en" ? (en.length ? joinEn(en) : "your visit") : fr.length ? joinFr(fr) : "votre visite";
    // Sans mot-clé pour cette note, la phrase qui l'attend s'en va : « Venez pour {motcle} ! » donnait « Venez pour ! ».
    // « à / au / de / chez {etablissement} » : jamais « au Le Bistrot », « de Le Bistrot » ni « chez Le Bistrot ».
    body = placerNom(
      personalize(kw ? o.template : withoutKeywordSentence(o.template), first),
      "{etablissement}",
      o.establishment,
    )
      .split("{themes}")
      .join(themePhrase)
      .split("{motcle}")
      .join(kw ?? "")
      .replace(/[ \t]+([,.])/g, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    // Le texte du porteur reste tel quel ; la phrase personnalisée s'y glisse ({perso}, ou après la première phrase),
    // sauf s'il cite déjà les thèmes avec {themes}.
    if (!o.template.includes("{themes}") || o.template.includes("{perso}")) body = insertTouch(body, touch);
    // Modèle fait seulement de marqueurs, et rien à y mettre pour cet avis : la réponse habituelle, jamais un texte vide.
    if (!/[^\s.,!?…:;-]/u.test(body)) return composeReply(r, { ...options, template: null });
  } else {
    const b = BODIES[lang][tone];
    const key = replyKind(o.action, r.rating);
    const silent = !/\p{L}/u.test(r.text ?? "");
    body = silent ? SILENT[lang][tone][key](o.establishment) : b[key]({ est: o.establishment, about });
    if (touch && key !== "negatif") body = insertTouch(body, touch);
    // Mot-clé de la note (v0.280) : une phrase naturelle sur les avis positifs, jamais sur un avis négatif.
    // Après deux-points, un mot-clé tel quel (« terrasse », « restaurant Paris 11e ») reste du français correct.
    // v0.287 : deux mots-clés quand il y en a deux (réponses riches en mots-clés, demande du porteur).
    if (kw && (key === "remercier" || key === "inviter")) {
      const [a, b] = kws;
      body +=
        lang === "en"
          ? b
            ? ` We look forward to welcoming you back: ${a}, ${b}.`
            : ` We look forward to welcoming you back: ${a}.`
          : b
            ? ` Au plaisir de vous retrouver : ${a}, ${b}.`
            : ` Au plaisir de vous retrouver : ${a}.`;
    }
  }
  // v0.329 (Jonas, 11/12/2026) : « une réponse type par note […] celle que j'aurais mise » : son texte est publié tel quel,
  // sans salutation, formule ni signature ajoutées (seuls les marqueurs sont remplacés).
  if (o.template) return { text: body, blocked: findForbiddenWords(body, o.forbiddenWords), method: "modele" };
  const closing = CLOSING[lang][tone];
  const text = `${greeting(first, tone, lang)}\n\n${body}${closing ? `\n\n${closing}` : ""}\n\n${o.signature}`.trim();
  return { text, blocked: findForbiddenWords(text, o.forbiddenWords), method: "modele" };
}

/** Brouillon selon la note avec les règles par défaut (chaleureux, français) : compatibilité avec les versions antérieures. */
export function replyDraft(
  r: { rating: number; author: string | null; text: string | null },
  establishment: string,
  signature: string,
): string {
  return buildReplyDraft(r, {
    establishment,
    signature,
    action: DEFAULT_LEVELS[Number(levelOf(r.rating)) as Level],
    template: null,
    tone: "chaleureux",
    language: "fr",
    forbiddenWords: [],
  }).text;
}

/* ───────── Analyse : courbe mensuelle, délais de réponse, comparatif ───────── */

// Un seul formateur (tour 7 Marketing) : en créer un par avis coûtait ~0,4 s au comparatif sur 13 000 avis.
const PARIS_DAY = formatDiffere("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const parisDay = (d: Date) => PARIS_DAY.format(d);
const dayNum = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** Jours entiers (≥ 0) entre la date de l'avis et la date (heure de Paris) d'enregistrement de la réponse. */
export function responseDelayDays(reviewedOn: string, repliedAt: Date): number {
  return Math.max(0, Math.round(dayNum(parisDay(repliedAt)) - dayNum(reviewedOn)));
}

/** Mois « AAAA-MM » des `months` derniers mois (le mois de `today` compris), du plus ancien au plus récent. */
export function lastMonths(today: string, months = 12): string[] {
  const y = Number(today.slice(0, 4)),
    m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (months - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** Note moyenne par mois (Decimal, 1 décimale) ; un mois sans avis a `average: null` (« Donnée manquante »), jamais 0. */
export function monthlyRatings(reviews: readonly { rating: number; reviewedOn: string }[], today: string, months = 12) {
  return lastMonths(today, months).map((month) => {
    const xs = reviews.filter((r) => r.reviewedOn.slice(0, 7) === month).map((r) => r.rating);
    return { month, count: xs.length, average: avg(xs), ratings: xs };
  });
}

/** Valeurs brutes d'un établissement sur une période, pour les Figures du comparatif. */
export function establishmentReviewStats(
  rows: readonly { rating: number; reviewedOn: string; repliedAt: Date | null }[],
  period: { from: string; to: string },
) {
  const inP = rows.filter((r) => r.reviewedOn >= period.from && r.reviewedOn <= period.to);
  const replied = inP.filter((r) => r.repliedAt);
  return {
    ratings: inP.map((r) => r.rating),
    count: inP.length,
    replied: replied.length,
    delays: replied.map((r) => responseDelayDays(r.reviewedOn, r.repliedAt!)),
  };
}

export type ReviewRow = {
  reviewedOn: string;
  rating: number;
  author: string | null;
  text: string | null;
  source: ReviewSource;
  line: number;
};
export type ReviewImport = { rows: ReviewRow[]; errors: { line: number; message: string }[] };

const norm = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]/g, "");
const HEADERS: Record<string, keyof Omit<ReviewRow, "line">> = {
  date: "reviewedOn",
  note: "rating",
  etoiles: "rating",
  rating: "rating",
  auteur: "author",
  nom: "author",
  author: "author",
  client: "author",
  texte: "text",
  avis: "text",
  commentaire: "text",
  text: "text",
  source: "source",
  plateforme: "source",
};
function parseDay(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}

/** Import CSV (« ; » ou « , ») : date, note (1 à 5), auteur, texte, source (facultative). 2 000 lignes au plus. */
export function parseReviewsCsv(content: string, defaultSource: ReviewSource, today: string): ReviewImport {
  const errors: ReviewImport["errors"] = [];
  const parsed = parseCsvRecords(content.replace(/^﻿/, ""), errors, {
    delimitersToGuess: [";", ",", "\t"],
    transformHeader: (h) => valeurDe(HEADERS, norm(h)) ?? `?${h}`,
  });
  if (!parsed) return { rows: [], errors };
  const fields = parsed.meta.fields ?? [];
  for (const req of ["reviewedOn", "rating"])
    if (!fields.includes(req))
      errors.push({ line: 1, message: `Colonne obligatoire absente : ${req === "reviewedOn" ? "date" : "note"}` });
  const ouvert = guillemetOuvert(parsed.errors);
  if (ouvert) errors.push(ouvert);
  if (errors.length) return { rows: [], errors };
  if (parsed.data.length > 2000)
    return { rows: [], errors: [{ line: 0, message: "Trop de lignes (2 000 au plus par import)." }] };
  const rows: ReviewRow[] = [];
  parsed.data.forEach((raw, i) => {
    const line = i + 2;
    const day = parseDay(raw.reviewedOn ?? "");
    const rating = Number(
      String(raw.rating ?? "")
        .trim()
        .replace(",", ".")
        .replace(/\/5$/, ""),
    );
    if (!day) {
      errors.push({ line, message: "Date invalide (AAAA-MM-JJ ou JJ/MM/AAAA)" });
      return;
    }
    if (day > today) {
      errors.push({ line, message: "Date dans le futur" });
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      errors.push({ line, message: "Note invalide (1 à 5)" });
      return;
    }
    const src = norm(raw.source ?? "");
    const source = (REVIEW_SOURCES.find((s) => norm(s.code) === src || norm(s.label) === src)?.code ??
      defaultSource) as ReviewSource;
    rows.push({
      reviewedOn: day,
      rating,
      author: raw.author?.trim().slice(0, 120) || null,
      text: raw.text?.trim().slice(0, 5000) || null,
      source,
      line,
    });
  });
  return { rows, errors };
}

/** Empreinte d'un avis pour ne pas l'importer deux fois. */
export const reviewFingerprint = (r: {
  source: string;
  reviewedOn: string;
  rating: number;
  author: string | null;
  text: string | null;
}) =>
  [
    r.source,
    r.reviewedOn,
    r.rating,
    (r.author ?? "").toLowerCase().trim(),
    (r.text ?? "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 200),
  ].join("|");

/**
 * Thèmes des avis : repérés par mots-clés (français et quelques mots anglais courants), sans IA et sans rien envoyer
 * hors d'ALTAIR. Indicatif : un mot peut être mal compris (« pas cher » et « trop cher » tombent tous deux dans « Prix »,
 * c'est la note de l'avis qui dit si la mention est positive ou négative).
 */
export const REVIEW_THEMES = [
  {
    code: "service",
    label: "Service et accueil",
    words: [
      ...EVERYDAY_SERVICE,
      "waitress",
      "waiters",
      "owner",
      "owners",
      "hostess",
      "waitstaff",
      "service",
      "serveur",
      "serveurs",
      "serveuse",
      "serveuses",
      "accueil",
      "accueillant",
      "accueillante",
      "accueillants",
      "personnel",
      "equipe",
      "aimable",
      "aimables",
      "souriant",
      "souriants",
      "souriante",
      "souriantes",
      "sympathique",
      "sympathiques",
      "sympa",
      "sympas",
      "desagreable",
      "desagreables",
      "impoli",
      "impolis",
      "impolie",
      "staff",
      "waiter",
      "friendly",
      "rude",
    ],
  },
  {
    code: "attente",
    label: "Attente",
    words: [
      "waiting",
      "fast",
      "quick",
      "prompt",
      "attente",
      "attendu",
      "attendre",
      "long",
      "longue",
      "longs",
      "longues",
      "lent",
      "lente",
      "lents",
      "lentes",
      "lenteur",
      "rapide",
      "rapides",
      "rapidement",
      "retard",
      "oublie",
      "slow",
      "wait",
      "waited",
    ],
  },
  {
    code: "cuisine",
    label: "Cuisine et qualité des plats",
    words: [
      ...EVERYDAY_FOOD,
      "meal",
      "meals",
      "dish",
      "dishes",
      "dinner",
      "lunch",
      "breakfast",
      "steak",
      "fries",
      "soup",
      "bread",
      "burger",
      "flavour",
      "flavours",
      "flavor",
      "flavors",
      "plat",
      "plats",
      "nourriture",
      "cuisine",
      "delicieux",
      "delicieuse",
      "delicieuses",
      "savoureux",
      "savoureuse",
      "savoureuses",
      "gout",
      "fade",
      "fades",
      "salee",
      "tiede",
      "tiedes",
      "repas",
      "froid",
      "froide",
      "froids",
      "froides",
      "cuisson",
      "cuit",
      "cuits",
      "cuite",
      "cuites",
      "frais",
      "fraiche",
      "fraiches",
      "dessert",
      "desserts",
      "entree",
      "entrees",
      "viande",
      "viandes",
      "poisson",
      "poissons",
      "food",
      "tasty",
      "delicious",
    ],
  },
  {
    code: "prix",
    label: "Prix",
    words: [
      "pricing",
      "value",
      "prix",
      "cher",
      "chere",
      "chers",
      "cheres",
      "addition",
      "tarif",
      "tarifs",
      "rapport qualite",
      "qualite prix",
      "abordable",
      "hors de prix",
      "expensive",
      "price",
      "cheap",
    ],
  },
  {
    code: "quantite",
    label: "Portions",
    words: [
      "portion",
      "portions",
      "quantite",
      "copieux",
      "copieuse",
      "copieuses",
      "genereux",
      "genereuse",
      "genereuses",
      "petite assiette",
      "faim",
    ],
  },
  {
    code: "ambiance",
    label: "Ambiance et bruit",
    words: [
      ...EVERYDAY_PLACE,
      "setting",
      "terrace",
      "vibe",
      "vibes",
      "decoration",
      "ambiance",
      "cadre",
      "decor",
      "deco",
      "bruit",
      "bruyant",
      "bruyante",
      "musique",
      "calme",
      "chaleureux",
      "chaleureuse",
      "terrasse",
      "atmosphere",
      "noisy",
      "cosy",
    ],
  },
  {
    code: "proprete",
    label: "Propreté",
    words: [
      "toilets",
      "restroom",
      "restrooms",
      "spotless",
      "proprete",
      "propre",
      "sale",
      "sales",
      "salete",
      "toilettes",
      "wc",
      "hygiene",
      "dirty",
      "clean",
    ],
  },
  {
    code: "reservation",
    label: "Réservation et table",
    words: ["reservation", "reserve", "table", "complet", "booking"],
  },
] as const;
export type ReviewTheme = (typeof REVIEW_THEMES)[number]["code"];
export const themeLabel = (c: string) => REVIEW_THEMES.find((t) => t.code === c)?.label ?? c;
export const isTheme = (c: string): c is ReviewTheme => REVIEW_THEMES.some((t) => t.code === c);

const THEME_PATTERNS = REVIEW_THEMES.map((t) => ({ code: t.code as ReviewTheme, words: t.words.map((w) => ` ${w} `) }));

const plainTopics = (text: string) => withoutPlaces(reviewPlain(text));
/** Thèmes repris dans une réponse au client : mots sûrs seulement. */
const replyThemes = (text: string | null): readonly ReviewTheme[] => {
  if (!text) return [];
  const p = plainTopics(text);
  return THEME_PATTERNS.filter((t) => t.words.some((w) => p.includes(w))).map((t) => t.code);
};

/** Relus à chaque ouverture de l'accueil pour tous les avis de l'année : 0,05 s de calcul pour 4 000 avis (C10-056). */
const themesOfText = memoize((text: string): readonly ReviewTheme[] => {
  const p = plainTopics(text);
  const told = topicsTold(p);
  return Object.freeze(
    THEME_PATTERNS.filter((t) => {
      if (told.includes(t.code)) return true;
      const read = withoutLookalikes(p, t.code);
      return t.words.some((w) => read.includes(w));
    }).map((t) => t.code),
  );
}, 20_000);

/**
 * Thèmes abordés par un texte (ordre de la liste), pour l'analyse : « trop salé » parle de la cuisine, pas de la propreté ;
 * « un cheveu dans mon assiette » parle de propreté, « 1 h 30 pour avoir nos plats » d'attente (C21-241).
 */
export const themesOf = (text: string | null): readonly ReviewTheme[] => (text ? themesOfText(text) : []);

/** Par thème : nombre d'avis, dont négatifs (1-2 ★) et positifs (4-5 ★), sur les avis qui ont un texte. Thèmes jamais cités exclus ; les plus critiqués d'abord. */
export function themeStats(reviews: { rating: number; text: string | null }[]) {
  // Thèmes cherchés une seule fois par avis (tour 7 Marketing : 8 fois moins de travail, page Avis plus rapide).
  const withText = reviews.filter((r) => r.text?.trim()).map((r) => ({ rating: r.rating, t: themesOf(r.text) }));
  const rows = REVIEW_THEMES.map((t) => {
    const hits = withText.filter((r) => r.t.includes(t.code));
    const negative = hits.filter((r) => r.rating <= 2).length,
      positive = hits.filter((r) => r.rating >= 4).length;
    return { code: t.code as ReviewTheme, label: t.label, count: hits.length, negative, positive };
  }).filter((r) => r.count > 0);
  rows.sort((a, b) => b.negative - a.negative || b.count - a.count);
  return { analysed: withText.length, themes: rows };
}

/**
 * Évolution par thème (v0.698, Marketing lot 3) : avis négatifs (1-2 ★) et positifs (4-5 ★) des 90 derniers jours
 * comparés aux 90 jours d'avant. `trend` : « hausse » si les critiques augmentent d'au moins 2, « baisse » si elles
 * diminuent d'au moins 2, sinon « stable ». Thèmes cités sur aucune des deux périodes exclus.
 */
export function themeTrend(
  reviews: readonly { rating: number; text: string | null; reviewedOn: string }[],
  today: string,
) {
  const from = addDays(today, -89),
    prevFrom = addDays(today, -179);
  const inP = (r: { reviewedOn: string }, a: string, b: string) => r.reviewedOn >= a && r.reviewedOn <= b;
  const tagged = reviews.filter((r) => r.text?.trim()).map((r) => ({ ...r, t: themesOf(r.text) }));
  return REVIEW_THEMES.map((th) => {
    const hits = tagged.filter((r) => r.t.includes(th.code));
    const now = hits.filter((r) => inP(r, from, today)),
      before = hits.filter((r) => inP(r, prevFrom, addDays(from, -1)));
    const neg = now.filter((r) => r.rating <= 2).length,
      negBefore = before.filter((r) => r.rating <= 2).length;
    const trend: "hausse" | "baisse" | "stable" =
      neg - negBefore >= 2 ? "hausse" : negBefore - neg >= 2 ? "baisse" : "stable";
    return {
      code: th.code as ReviewTheme,
      negative: neg,
      negativeBefore: negBefore,
      positive: now.filter((r) => r.rating >= 4).length,
      positiveBefore: before.filter((r) => r.rating >= 4).length,
      trend,
    };
  }).filter((x) => x.negative + x.negativeBefore + x.positive + x.positiveBefore > 0);
}

/** Périodes de l'analyse : 90 derniers jours, 12 derniers mois (alignés sur la courbe mensuelle), année en cours. */
export const REPUTATION_PERIODS = [
  { code: "90j", label: "90 derniers jours" },
  { code: "12m", label: "12 derniers mois" },
  { code: "annee", label: "Année en cours" },
] as const;
export type ReputationPeriodCode = (typeof REPUTATION_PERIODS)[number]["code"];
export function reputationPeriod(code: ReputationPeriodCode, today: string): { from: string; to: string } {
  if (code === "90j") return { from: addDays(today, -89), to: today };
  if (code === "annee") return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: `${lastMonths(today, 12)[0]}-01`, to: today };
}
