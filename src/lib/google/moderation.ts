/**
 * Contrôle de Google après une publication (v4 `accounts.locations.reviews` et `accounts.locations.localPosts`, relus le
 * 23/12/2026) : une réponse (`reviewReplyState` PENDING, APPROVED, REJECTED + `policyViolation`) ou une actualité (`state`
 * PROCESSING, LIVE, REJECTED…) acceptée à l'envoi peut être refusée quelques minutes plus tard. Module pur.
 */
import { GoogleError, listLocalPosts, listReviews, type GoogleFetcher } from "./business";

/** Relecture d'une publication récente : 7 jours, toutes les 10 minutes la première heure, puis toutes les 6 heures. */
export const RECHECK_DAYS = 7;
export const RECHECK_FAST_MINUTES = 10;
export const RECHECK_SLOW_HOURS = 6;
/** Relectures au plus par organisation et par passe (quota partagé de 300 requêtes par minute). */
export const RECHECK_MAX = 20;

/** Motif de refus de Google en clair. Un motif inconnu (la liste de Google grandit) reste un refus, sans détail inventé. */
const VIOLATIONS: Record<string, string> = {
  ADVERTISING_AND_SOLICITATION: "contenu publicitaire ou commercial",
  FAKE_ENGAGEMENT: "contenu jugé incité ou manipulé",
  ADULT_THEMED: "contenu pour adultes",
  SEXUALLY_EXPLICIT: "contenu sexuel",
  DANGEROUS: "contenu dangereux",
  GIBBERISH_AND_REPETITIVE: "texte répété ou peu clair",
  REPETITIVE: "texte identique publié plusieurs fois",
  UNCLEAR: "texte peu clair",
  ILLEGAL: "contenu illégal",
  OFF_TOPIC: "hors sujet",
  OFFENSIVE: "propos offensants",
  VIOLENCE_AND_GORE: "contenu violent",
  CHILD_SAFETY: "protection des enfants",
  HARASSMENT: "propos jugés agressifs envers une personne",
  HATE_SPEECH: "propos haineux",
  IMPERSONATION: "usurpation d'identité",
  MISINFORMATION: "information trompeuse",
  MISREPRESENTATION: "information trompeuse",
  OBSCENITY_AND_PROFANITY: "vocabulaire grossier",
  PERSONAL_INFO: "information personnelle dans le texte (téléphone, e-mail, nom…)",
  PRIVACY: "information personnelle dans le texte",
  REGULATED_GOODS_AND_SERVICES: "produit réglementé (alcool, tabac…)",
  PHOTOS_AND_VIDEOS_CRITERIA: "photo ou vidéo non conforme",
  MODERATION_ERROR: "erreur du contrôle de Google",
  EDITING_RESTRICTION: "modifications de la fiche limitées par Google",
  LOCATION_SUSPENDED: "fiche Google suspendue",
  LOCATION_DISABLED: "fiche Google désactivée",
  LOCATION_VERIFICATION_REQUIRED: "fiche Google à valider",
  OWNERSHIP_REVOKED: "un autre compte Google gère maintenant la fiche",
  ACCOUNT_RESTRICTED_AND_SUSPENDED: "compte Google limité, fiche suspendue",
  ACCOUNT_RESTRICTED_AND_EDIT_REJECTED: "compte Google limité",
  ASSOCIATED_ACCOUNT_SUSPENDED: "compte Google suspendu",
  BUSINESS_INELIGIBLE: "établissement non accepté par Google",
};
export const violationLabel = (v: unknown): string | null => (typeof v === "string" ? (VIOLATIONS[v] ?? null) : null);

export const rejectedReplyMessage = (violation: unknown) => {
  const why = violationLabel(violation);
  return `Google a refusé cette réponse${why ? ` : ${why}` : " (règles de contenu)"}. Elle n'est pas visible : corrigez-la, puis publiez de nouveau.`;
};
export const REJECTED_POST =
  "Google a refusé cette actualité (règles de contenu). Elle n'est pas visible : corrigez le texte ou l'image, puis publiez de nouveau.";
export const POST_GONE = "Cette actualité n'est plus sur votre fiche Google (retirée directement chez Google).";
/** Réponse absente d'un avis que la lecture vient de rendre : retirée chez Google, ou refusée longtemps après l'envoi. */
export const REPLY_NOT_VISIBLE = "Cette réponse n'est plus visible sur Google (retirée ou refusée).";
export const REPLY_GONE = "Cette réponse n'est plus sur Google (retirée directement chez Google).";

/**
 * Avis supprimé chez Google (v0.654.3) : Google répond 404 sur l'avis alors que la fiche répond normalement. L'avis et sa
 * réponse ne sont plus en ligne : rien à corriger, la réponse sort de la liste « à corriger ».
 */
export const REVIEW_GONE =
  "Avis supprimé chez Google (par son auteur ou par Google) : la réponse n'est plus en ligne, rien à corriger.";
/**
 * Après un 404 sur un avis : la fiche répond-elle ? Oui, l'avis a été supprimé ; non (404), c'est la fiche qui n'est plus
 * lisible. Toute autre erreur (panne, débit, accès) remonte : elle ne dit rien de la fiche.
 */
export async function listingAnswers(token: string, reviewName: string, now: Date, f?: GoogleFetcher) {
  try {
    await listReviews(token, reviewName.replace(/\/reviews\/[^/]+$/, ""), { since: now }, f);
    return true;
  } catch (e) {
    if (isGone(e)) return false;
    throw e;
  }
}
export const isReviewDeleted = (token: string, reviewName: string, now: Date, f?: GoogleFetcher) =>
  listingAnswers(token, reviewName, now, f).catch(() => false);

/** Même contrôle pour une actualité : la fiche répond et l'actualité n'y est plus. */
export async function isPostDeleted(token: string, postName: string, f?: GoogleFetcher) {
  try {
    const posts = await listLocalPosts(token, postName.replace(/\/localPosts\/[^/]+$/, ""), f);
    return !posts.some((p) => p.name === postName);
  } catch {
    return false;
  }
}

export type ReplyState = { state: string | null; violation: unknown; comment: string | null };
/** État de la réponse d'un avis lu chez Google ; null s'il n'y a pas de réponse. */
export function replyStateOf(review: Record<string, unknown>): ReplyState | null {
  const r = review.reviewReply;
  if (!r || typeof r !== "object") return null;
  const o = r as { reviewReplyState?: unknown; policyViolation?: unknown; comment?: unknown };
  return {
    state: typeof o.reviewReplyState === "string" ? o.reviewReplyState : null,
    violation: o.policyViolation ?? null,
    comment: typeof o.comment === "string" && o.comment.trim() ? o.comment.trim() : null,
  };
}
export const isRejected = (r: ReplyState | null) => r?.state === "REJECTED";

/** États affichés en français (jamais un code brut à l'écran). */
const POST_STATES: Record<string, string> = {
  PROCESSING: "contrôle par Google en cours",
  LIVE: "en ligne",
  SCHEDULED: "programmée chez Google",
  RECURRING: "répétée par Google",
  REJECTED: "refusée par Google",
  DELETED: "retirée de Google",
};
export const postStateLabel = (s: string | null) => (s ? (POST_STATES[s] ?? null) : null);

/** Un 404 sur la publication elle-même (et non sur la fiche). */
export const isGone = (e: unknown) => e instanceof GoogleError && e.status === 404;

/**
 * Avis traduit par Google : « (Translated by Google) traduction (Original) texte » ou « texte (Translated by Google)
 * traduction ». L'original sert à répondre dans la bonne langue ; la traduction reste affichée à part.
 */
export function splitTranslation(text: string | null): { original: string | null; translation: string | null } {
  if (!text) return { original: text, translation: null };
  const T = "(Translated by Google)",
    O = "(Original)";
  const t = text.indexOf(T);
  if (t < 0) return { original: text, translation: null };
  const o = text.indexOf(O, t);
  const original = (o >= 0 ? text.slice(o + O.length) : text.slice(0, t)).trim();
  const translation = text.slice(t + T.length, o >= 0 ? o : undefined).trim();
  return original
    ? { original, translation: translation || null }
    : { original: translation || text, translation: null };
}
