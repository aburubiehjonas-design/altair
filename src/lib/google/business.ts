/**
 * Client Google Business Profile (v0.132) : fonctions pures autour de `fetch`, sans base de données.
 *
 * Documentation officielle lue le 30/11/2026 (developers.google.com/my-business) :
 * - avis : GET https://mybusiness.googleapis.com/v4/{accounts/*\/locations/*}/reviews (pageSize ≤ 50, pageToken,
 *   orderBy « updateTime desc » par défaut) → reviews[], averageRating, totalReviewCount, nextPageToken ; établissement vérifié seulement ;
 * - réponse : PUT https://mybusiness.googleapis.com/v4/{accounts/*\/locations/*\/reviews/*}/reply, corps ReviewReply {comment} ;
 *   crée OU REMPLACE la réponse existante (ALTAIR vérifie donc lui-même qu'aucune réponse n'existe) ; 4096 octets au plus ;
 * - comptes : GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts (pageSize ≤ 20) ;
 * - établissements : GET https://mybusinessbusinessinformation.googleapis.com/v1/{accounts/*}/locations (readMask obligatoire, pageSize ≤ 100),
 *   `name` = « locations/{id} » sans le compte : le chemin v4 est reconstitué « {compte}/locations/{id} » (vérifié en vrai, K-222) ;
 * - accès : jeton du compte Google relié par l'unique connexion Google d'ALTAIR (google-account.ts, droit business.manage) ;
 *   aucune connexion OAuth propre à ce client (ADR-142).
 * - Actualités Google (v0.133, ADR-144), d'après la référence v4 accounts.locations.localPosts : création POST {accounts/*\/locations/*}/localPosts (corps
 *   LocalPost : languageCode, summary ≤ 1 500 caractères, topicType STANDARD | EVENT | OFFER, callToAction {actionType, url},
 *   event {title, schedule}, offer {couponCode, redeemOnlineUrl, termsConditions}, media [{mediaFormat, sourceUrl}]) → name, state,
 *   searchUrl ; liste GET …/localPosts (pageSize ≤ 100) ; lecture GET {name} ; suppression DELETE {name}.
 * - Photos de la fiche (v0.916, référence v4 accounts.locations.media et guide « Upload media », lus le 23/12/2026) :
 *   POST {accounts/*\/locations/*}/media:startUpload → {resourceName} ; octets par POST /upload/v1/media/{resourceName}?upload_type=media ;
 *   création POST …/media {mediaFormat, locationAssociation {category}, dataRef {resourceName}} → name ; retrait DELETE {name}.
 *   Image d'au moins 250 pixels de côté et 10 240 octets.
 * - Photos des avis : reviewMediaItems [{thumbnailUrl, thumbnailLabel, videoUrl}] (lecture seule).
 * Accès aux API accordé par Google le 10/12/2026 (300 requêtes par minute) ; avis, réponses, Réserver et actualités appelés en
 * vrai (K-221 à K-223, K-230). Documentation v4 relue le 23/12/2026. Les tests n'appellent jamais Google.
 */
import { refusalAdvice } from "./refus";
import { appelExterne } from "@/lib/http/appel-externe";
export const GBP_V4 = "https://mybusiness.googleapis.com/v4";
export const GBP_ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1";
export const GBP_INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
/** Taille maximale d'une réponse acceptée par Google (octets). */
export const REPLY_MAX_BYTES = 4096;

export type GoogleMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type GoogleFetcher = (
  url: string,
  init: { method: GoogleMethod; headers: Record<string, string>; body?: string; bytes?: Uint8Array },
) => Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;

/** Erreur à montrer telle quelle (français, jamais de jeton). `retryable` : un nouvel essai plus tard a un sens. */
export class GoogleError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly retryable = false,
    readonly code: "revoked" | "no_access" | null = null,
    readonly detail: "quota" | "rights" | "listing" | null = null,
  ) {
    super(message);
  }
}

/** Coupure ou panne pendant une écriture : Google a pu la faire quand même. À relire avant de dire qu'elle a échoué. */
export const peutEtreFait = (e: unknown) =>
  e instanceof GoogleError && e.retryable && (e.status === null || e.status >= 500);

/** Transport réel ; refusé pendant les tests (aucune requête vers Google depuis Vitest ou la CI). */
export function defaultFetcher(): GoogleFetcher {
  if (process.env.VITEST || process.env.ALTAIR_ENV === "test")
    throw new Error("Appel réseau vers Google interdit pendant les tests : passez un fetcher simulé.");
  return async (url, init) => {
    const r = await appelExterne(url, {
      method: init.method,
      headers: init.headers,
      body: init.bytes ? new Uint8Array(init.bytes) : init.body,
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    return { status: r.status, headers: r.headers, text: () => r.text() };
  };
}

/* ───────── Appels aux API ───────── */

/**
 * Jetons d'accès refusés par Google (401) avant leur date de fin : accès retiré ou jeton annulé. Le prochain appel demande un
 * nouveau jeton au lieu de réutiliser celui-ci jusqu'à une heure. En mémoire seulement, partagé par les paquets de Next.js.
 */
const refusedTokens = ((globalThis as { __altairGoogleRefused?: Set<string> }).__altairGoogleRefused ??= new Set());
export const isTokenRefused = (token: string) => refusedTokens.has(token);
function markTokenRefused(token: string) {
  if (refusedTokens.size >= 200) refusedTokens.clear();
  refusedTokens.add(token);
}

/** Message d'erreur selon le code HTTP (et le corps de l'erreur Google, sans rien recopier d'autre que des codes). */
export function classifyError(status: number, body: string): GoogleError {
  let reason = "",
    message = "",
    details: unknown = null;
  try {
    const e = (JSON.parse(body) as { error?: { message?: string; status?: string; details?: { reason?: string }[] } })
      .error;
    reason = [e?.status, ...(e?.details ?? []).map((d) => d.reason)].filter(Boolean).join(" ");
    message = e?.message ?? "";
    details = e?.details;
  } catch {
    /* corps non JSON */
  }
  if (status === 401)
    return new GoogleError("Google a refusé l'accès : ALTAIR le renouvelle au prochain essai.", 401, true);
  if (status === 403) {
    // Débit dépassé (passager) : à distinguer d'une API fermée, sinon une réponse prévue échouait pour de bon.
    if (/RATE_LIMIT|rateLimitExceeded/i.test(reason) && !/limit 0\b/i.test(message))
      return new GoogleError("Trop de requêtes vers Google : nouvel essai plus tard.", 403, true);
    if (/quota|RATE_LIMIT|RESOURCE_EXHAUSTED|SERVICE_DISABLED/i.test(`${reason} ${message}`))
      return new GoogleError(
        "Google n'a pas encore donné à ALTAIR l'accès aux fiches. Vous n'avez rien à faire : réessayez plus tard.",
        403,
        false,
        "no_access",
        "quota",
      );
    return new GoogleError(
      "Accès refusé par Google : droits insuffisants sur cette fiche.",
      403,
      false,
      "no_access",
      "rights",
    );
  }
  if (status === 404) return new GoogleError("Établissement introuvable chez Google ou fiche non vérifiée.", 404);
  if (status === 429) return new GoogleError("Trop de requêtes vers Google : nouvel essai plus tard.", 429, true);
  if (status >= 500) return new GoogleError("Google ne répond pas correctement pour le moment.", status, true);
  if (status === 400)
    return new GoogleError(
      `Demande refusée par Google${/policy/i.test(message) ? " (règles de contenu)" : ""}. ${refusalAdvice(details)}`,
      400,
    );
  return new GoogleError(`Réponse inattendue de Google (code ${status}).`, status);
}

export async function call(
  token: string,
  method: GoogleMethod,
  url: string,
  f: GoogleFetcher,
  body?: unknown,
  file?: { bytes: Uint8Array; mime: string },
): Promise<Record<string, unknown>> {
  let res, text;
  try {
    res = await f(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(file ? { "Content-Type": file.mime } : body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      ...(file ? { bytes: file.bytes } : {}),
    });
    text = await res.text();
  } catch {
    throw new GoogleError("Google ne répond pas : réessayez dans quelques minutes.", null, true);
  }
  if (res.status === 401) markTokenRefused(token);
  if (res.status < 200 || res.status >= 300) throw classifyError(res.status, text);
  let read: unknown;
  try {
    read = text ? JSON.parse(text, readable) : {};
  } catch {
    read = null;
  }
  // Acceptée mais illisible : l'effet chez Google est inconnu, à revérifier comme après une coupure.
  if (!read || typeof read !== "object" || Array.isArray(read))
    throw new GoogleError("Réponse illisible de Google.", null, true);
  return read as Record<string, unknown>;
}

/**
 * Lecture tolérante : la base refuse le caractère nul (un seul avis qui en contient arrêtait la lecture de tous les autres), et une
 * case vide dans une liste ne vaut rien.
 */
const readable = (_key: string, v: unknown): unknown =>
  typeof v === "string"
    ? v.replaceAll("\u0000", "")
    : Array.isArray(v)
      ? (v as unknown[]).filter((x) => x !== null)
      : v;

const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export interface GoogleAccount {
  name: string;
  accountName: string | null;
  type: string | null;
}
export async function listAccounts(token: string, f: GoogleFetcher = defaultFetcher()): Promise<GoogleAccount[]> {
  const out: GoogleAccount[] = [];
  let pageToken: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ pageSize: "20", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_ACCOUNTS}/accounts?${q}`, f);
    for (const a of arr(o.accounts)) {
      const name = str(a.name);
      if (name) out.push({ name, accountName: str(a.accountName), type: str(a.type) });
    }
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  return out;
}

/** `reviewUri` : lien « laisser un avis » donné par Google (metadata.newReviewUri, v0.303). */
/** Lien https donné par Google (sinon null : jamais un lien d'un autre type dans un QR code). */
export const httpsUri = (v: unknown) =>
  typeof v === "string" && /^https:\/\/[^\s]{4,500}$/.test(v.trim()) ? v.trim() : null;
export interface GoogleLocation {
  accountName: string;
  locationName: string;
  title: string;
  address: string | null;
  reviewUri: string | null;
}
export async function listLocations(
  token: string,
  accountName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<GoogleLocation[]> {
  if (!/^accounts\/[\w-]+$/.test(accountName)) throw new GoogleError("Compte Google invalide.");
  const out: GoogleLocation[] = [];
  let pageToken: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({
      readMask: "name,title,storefrontAddress,metadata",
      pageSize: "100",
      ...(pageToken ? { pageToken } : {}),
    });
    const o = await call(token, "GET", `${GBP_INFO}/${accountName}/locations?${q}`, f);
    for (const l of arr(o.locations)) {
      const id = str(l.name)?.match(/^locations\/([\w-]+)$/)?.[1];
      if (!id) continue;
      const a = (l.storefrontAddress ?? {}) as { addressLines?: unknown; locality?: unknown; postalCode?: unknown };
      const lines = [
        ...(Array.isArray(a.addressLines) ? a.addressLines.filter((x): x is string => typeof x === "string") : []),
        [str(a.postalCode), str(a.locality)].filter(Boolean).join(" "),
      ].filter(Boolean);
      out.push({
        accountName,
        locationName: `${accountName}/locations/${id}`,
        title: (str(l.title) ?? `Établissement ${id}`).slice(0, 200),
        address: lines.length ? lines.join(", ").slice(0, 300) : null,
        reviewUri: httpsUri((l.metadata as { newReviewUri?: unknown } | undefined)?.newReviewUri),
      });
    }
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  return out;
}

const LOCATION_RE = /^accounts\/[\w-]+\/locations\/[\w-]+$/;
const REVIEW_RE = /^accounts\/[\w-]+\/locations\/[\w-]+\/reviews\/[\w-]+$/;
export const isLocationName = (s: string) => LOCATION_RE.test(s);

/**
 * Avis du plus récent au plus ancien (date de modification) ; s'arrête dès qu'un avis n'a pas changé depuis `since`.
 * Au plus 20 pages de 50 avis par appel : au-delà, `truncated` est vrai et `nextPageToken` permet de reprendre la lecture
 * plus loin au prochain appel (`opts.pageToken`, v0.303, reprise des anciens avis).
 */
export async function listReviews(
  token: string,
  locationName: string,
  opts: { since?: Date | null; pageToken?: string | null } = {},
  f: GoogleFetcher = defaultFetcher(),
) {
  if (!LOCATION_RE.test(locationName)) throw new GoogleError("Établissement Google invalide.");
  const items: Record<string, unknown>[] = [];
  let pageToken: string | null = opts.pageToken ?? null,
    truncated = false,
    done = false;
  let rating: { average: number; total: number } | null = null;
  for (let i = 0; i < 20 && !done; i++) {
    const q = new URLSearchParams({ pageSize: "50", orderBy: "updateTime desc", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_V4}/${locationName}/reviews?${q}`, f);
    // Note moyenne exacte et nombre total d'avis tels que Google les calcule (v0.293, onglet Ma fiche).
    const total = Number(o.totalReviewCount);
    if (
      i === 0 &&
      typeof o.averageRating === "number" &&
      o.averageRating >= 0 &&
      o.averageRating <= 5 &&
      Number.isInteger(total) &&
      total >= 0
    )
      rating = { average: o.averageRating, total };
    for (const r of arr(o.reviews)) {
      const u = Date.parse(str(r.updateTime) ?? "");
      if (opts.since && Number.isFinite(u) && u <= opts.since.getTime()) {
        done = true;
        break;
      }
      items.push(r);
    }
    pageToken = str(o.nextPageToken);
    if (!pageToken) done = true;
    else if (i === 19) truncated = true;
  }
  return { items, truncated, rating, nextPageToken: truncated ? pageToken : null };
}

/** Relecture d'un avis juste avant de publier (réponse déjà présente ?). */
export async function getReview(token: string, reviewName: string, f: GoogleFetcher = defaultFetcher()) {
  if (!REVIEW_RE.test(reviewName)) throw new GoogleError("Avis Google invalide.");
  return call(token, "GET", `${GBP_V4}/${reviewName}`, f);
}

/** Publie la réponse (PUT …/reply). Refus local au-delà de 4096 octets. */
export async function updateReply(
  token: string,
  reviewName: string,
  comment: string,
  f: GoogleFetcher = defaultFetcher(),
) {
  if (!REVIEW_RE.test(reviewName)) throw new GoogleError("Avis Google invalide.");
  if (Buffer.byteLength(comment, "utf8") > REPLY_MAX_BYTES)
    throw new GoogleError(`Réponse trop longue pour Google (${REPLY_MAX_BYTES} octets au plus).`);
  const o = await call(token, "PUT", `${GBP_V4}/${reviewName}/reply`, f, { comment });
  return { comment: str(o.comment), updateTime: str(o.updateTime), state: str(o.reviewReplyState) };
}

/** Retire la réponse de la fiche (DELETE …/reply). Déjà retirée (404) : c'est fait. */
export async function deleteReply(token: string, reviewName: string, f: GoogleFetcher = defaultFetcher()) {
  if (!REVIEW_RE.test(reviewName)) throw new GoogleError("Avis Google invalide.");
  try {
    await call(token, "DELETE", `${GBP_V4}/${reviewName}/reply`, f);
  } catch (e) {
    if (!(e instanceof GoogleError) || e.status !== 404) throw e;
  }
}

/* ───────── Lecture d'un avis Google ───────── */

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
/** Note Google (`ONE` … `FIVE`) en nombre, ou null si absente ou inconnue. */
export const starRating = (v: unknown): number | null => STARS[String(v ?? "")] ?? null;
const parisDay = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

/** Date donnée par Google ; hors des années 2000 à 2100, elle ne vaut rien et la base refuserait toute la lecture. */
const dateOf = (v: unknown): Date => {
  const d = new Date(str(v) ?? "");
  const y = d.getUTCFullYear();
  return y >= 2000 && y <= 2100 ? d : new Date(Number.NaN);
};

export interface MappedReview {
  externalId: string;
  externalName: string | null;
  rating: number;
  author: string | null;
  text: string | null;
  reviewedOn: string;
  createdAt: Date;
  externalUpdatedAt: Date;
  reply: { text: string; at: Date } | null;
  photos: ReviewPhoto[];
}
export interface ReviewPhoto {
  url: string;
  label: string | null;
  video: boolean;
}
/** Miniatures servies par Google seulement : ALTAIR ne va jamais chercher une image à une autre adresse. */
export const isGooglePhotoUrl = (u: string) => /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s]{1,2000}$/i.test(u);
export const REVIEW_PHOTOS_MAX = 10;
function reviewPhotos(v: unknown): ReviewPhoto[] {
  return arr(v)
    .flatMap((m) => {
      const url = str(m.thumbnailUrl);
      return url && isGooglePhotoUrl(url)
        ? [{ url, label: str(m.thumbnailLabel)?.slice(0, 200) ?? null, video: !!str(m.videoUrl) }]
        : [];
    })
    .slice(0, REVIEW_PHOTOS_MAX);
}

/** Avis Google → avis ALTAIR (lecture tolérante) ; null si la note n'est pas précisée ou l'identifiant absent. */
export function mapReview(o: Record<string, unknown>): MappedReview | null {
  const externalId = str(o.reviewId);
  const rating = STARS[String(o.starRating ?? "")];
  if (!externalId || !rating) return null;
  const created = dateOf(o.createTime);
  if (Number.isNaN(created.getTime())) return null;
  const updatedRaw = dateOf(o.updateTime);
  const updated = Number.isNaN(updatedRaw.getTime()) ? created : updatedRaw;
  const reviewer = (o.reviewer ?? {}) as { displayName?: unknown; isAnonymous?: unknown };
  const author = reviewer.isAnonymous === true ? null : str(reviewer.displayName)?.trim().slice(0, 120) || null;
  const text = str(o.comment)?.trim().slice(0, 5000) || null;
  // Réponse refusée par Google : invisible des clients, l'avis reste « à répondre ».
  const sent = (o.reviewReply ?? null) as {
    comment?: unknown;
    updateTime?: unknown;
    reviewReplyState?: unknown;
  } | null;
  const rr = sent?.reviewReplyState === "REJECTED" ? null : sent;
  const replyText = rr ? str(rr.comment)?.trim() : null;
  const replyAt = rr ? dateOf(rr.updateTime) : null;
  const name = str(o.name);
  return {
    externalId,
    externalName: name && REVIEW_RE.test(name) ? name : null,
    rating,
    author,
    text,
    reviewedOn: parisDay(created),
    createdAt: created,
    externalUpdatedAt: updated,
    reply: replyText
      ? { text: replyText.slice(0, 5000), at: replyAt && !Number.isNaN(replyAt.getTime()) ? replyAt : updated }
      : null,
    photos: reviewPhotos(o.reviewMediaItems),
  };
}

/* ───────── Actualités Google (localPosts, v0.133) ───────── */

/** Longueur maximale du texte d'une actualité (caractères). */
export const LOCAL_POST_SUMMARY_MAX = 1500;
export const LOCAL_POST_TOPICS = ["STANDARD", "EVENT", "OFFER"] as const;
export type LocalPostTopic = (typeof LOCAL_POST_TOPICS)[number];
export const LOCAL_POST_ACTIONS = ["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"] as const;
export type LocalPostAction = (typeof LOCAL_POST_ACTIONS)[number];
const POST_RE = /^accounts\/[\w-]+\/locations\/[\w-]+\/localPosts\/[\w-]+$/;

/** Actualité à envoyer (forme ALTAIR, déjà vérifiée par les règles). Dates AAAA-MM-JJ, heures HH:MM (heure locale de la fiche). */
export interface LocalPostInput {
  topicType: LocalPostTopic;
  summary: string;
  languageCode?: string;
  cta?: { type: LocalPostAction; url: string | null } | null;
  event?: {
    title: string;
    startDate: string;
    startTime?: string | null;
    endDate: string;
    endTime?: string | null;
  } | null;
  offer?: { couponCode?: string | null; redeemOnlineUrl?: string | null; termsConditions?: string | null } | null;
  imageUrl?: string | null;
}

const gDate = (d: string) => {
  const [year, month, day] = d.split("-").map(Number);
  return { year, month, day };
};
const gTime = (t: string) => {
  const [hours, minutes] = t.split(":").map(Number);
  return { hours, minutes, seconds: 0, nanos: 0 };
};

/** Corps LocalPost (fonction pure) : pas d'adresse pour l'action CALL, événement obligatoire pour EVENT et OFFER. */
export function buildLocalPostBody(p: LocalPostInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    languageCode: p.languageCode ?? "fr",
    summary: p.summary,
    topicType: p.topicType,
  };
  if (p.cta)
    body.callToAction =
      p.cta.type === "CALL" || !p.cta.url ? { actionType: p.cta.type } : { actionType: p.cta.type, url: p.cta.url };
  if ((p.topicType === "EVENT" || p.topicType === "OFFER") && p.event) {
    body.event = {
      title: p.event.title,
      schedule: {
        startDate: gDate(p.event.startDate),
        endDate: gDate(p.event.endDate),
        // Heures facultatives dans ALTAIR, mais Google exige les quatre champs (TimeInterval : « It must contain all fields
        // to be valid », relu le 26/12/2026) : sans heure, la journée entière.
        startTime: gTime(p.event.startTime || "00:00"),
        endTime: gTime(p.event.endTime || "23:59"),
      },
    };
  }
  if (p.topicType === "OFFER" && p.offer) {
    const o: Record<string, string> = {};
    if (p.offer.couponCode) o.couponCode = p.offer.couponCode;
    if (p.offer.redeemOnlineUrl) o.redeemOnlineUrl = p.offer.redeemOnlineUrl;
    if (p.offer.termsConditions) o.termsConditions = p.offer.termsConditions;
    body.offer = o;
  }
  if (p.imageUrl) body.media = [{ mediaFormat: "PHOTO", sourceUrl: p.imageUrl }];
  return body;
}

export interface MappedLocalPost {
  name: string | null;
  state: string | null;
  searchUrl: string | null;
  summary: string | null;
  createTime: Date | null;
}
/** Actualité renvoyée par Google → forme ALTAIR (lecture tolérante). */
export function mapLocalPost(o: Record<string, unknown>): MappedLocalPost {
  const name = str(o.name);
  const c = dateOf(o.createTime);
  const link = str(o.searchUrl);
  return {
    name: name && POST_RE.test(name) ? name : null,
    state: str(o.state),
    // Affiché en lien : une adresse web, jamais une autre sorte de lien (C13-231).
    searchUrl: link && /^https:\/\//i.test(link) ? link : null,
    summary: str(o.summary),
    createTime: Number.isNaN(c.getTime()) ? null : c,
  };
}

/** Publie une actualité sur la fiche (POST …/localPosts). Refus local au-delà de 1 500 caractères. */
export async function createLocalPost(
  token: string,
  locationName: string,
  post: LocalPostInput,
  f: GoogleFetcher = defaultFetcher(),
): Promise<MappedLocalPost> {
  if (!LOCATION_RE.test(locationName)) throw new GoogleError("Établissement Google invalide.");
  if (!post.summary.trim() || post.summary.length > LOCAL_POST_SUMMARY_MAX)
    throw new GoogleError(`Texte de l'actualité vide ou trop long (1 500 caractères au plus).`);
  return mapLocalPost(await call(token, "POST", `${GBP_V4}/${locationName}/localPosts`, f, buildLocalPostBody(post)));
}

/** Actualités de la fiche (au plus 5 pages de 100), pour retrouver une publication interrompue. */
export async function listLocalPosts(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<MappedLocalPost[]> {
  if (!LOCATION_RE.test(locationName)) throw new GoogleError("Établissement Google invalide.");
  const out: MappedLocalPost[] = [];
  let pageToken: string | null = null;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ pageSize: "100", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_V4}/${locationName}/localPosts?${q}`, f);
    out.push(...arr(o.localPosts).map(mapLocalPost));
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  return out;
}

export async function getLocalPost(
  token: string,
  postName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<MappedLocalPost> {
  if (!POST_RE.test(postName)) throw new GoogleError("Actualité Google invalide.");
  return mapLocalPost(await call(token, "GET", `${GBP_V4}/${postName}`, f));
}

/**
 * Corrige le texte d'une actualité en ligne (PATCH {name}?updateMask=summary) ; le reste de l'actualité ne change pas.
 * Documentation « localPosts.patch » : « You must specify each field that is being updated in the mask ».
 */
export async function updateLocalPostText(
  token: string,
  postName: string,
  summary: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<MappedLocalPost> {
  if (!POST_RE.test(postName)) throw new GoogleError("Actualité Google invalide.");
  if (!summary.trim() || summary.length > LOCAL_POST_SUMMARY_MAX)
    throw new GoogleError("Texte de l'actualité vide ou trop long (1 500 caractères au plus).");
  return mapLocalPost(await call(token, "PATCH", `${GBP_V4}/${postName}?updateMask=summary`, f, { summary }));
}

/** Retire une actualité de la fiche (DELETE {name}). */
export async function deleteLocalPost(
  token: string,
  postName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<void> {
  if (!POST_RE.test(postName)) throw new GoogleError("Actualité Google invalide.");
  await call(token, "DELETE", `${GBP_V4}/${postName}`, f);
}

/* ───────── Photos de la fiche (media, v0.916) ───────── */

const MEDIA_RE = /^accounts\/[\w-]+\/locations\/[\w-]+\/media\/[\w-]+$/;
/** Taille minimale d'une photo de fiche acceptée par Google (octets). */
export const LISTING_PHOTO_MIN_BYTES = 10_240;

/**
 * Ajoute une photo à la fiche : réservation, envoi des octets, puis création. Seule la dernière étape la rend publique :
 * une coupure avant n'a rien publié ; `onCreate` est appelé juste avant elle.
 */
export async function createListingPhoto(
  token: string,
  locationName: string,
  photo: { bytes: Uint8Array; mime: string; category: string },
  f: GoogleFetcher = defaultFetcher(),
  onCreate: () => void = () => {},
): Promise<string | null> {
  if (!LOCATION_RE.test(locationName)) throw new GoogleError("Établissement Google invalide.");
  if (photo.bytes.length < LISTING_PHOTO_MIN_BYTES)
    throw new GoogleError("Photo trop légère pour Google (10 Ko au moins).");
  const start = await call(token, "POST", `${GBP_V4}/${locationName}/media:startUpload`, f);
  const resourceName = str(start.resourceName);
  if (!resourceName || !/^[\w\-./:=~%+]{1,1000}$/.test(resourceName) || resourceName.includes(".."))
    throw new GoogleError("Réponse illisible de Google.");
  await call(
    token,
    "POST",
    `https://mybusiness.googleapis.com/upload/v1/media/${resourceName}?upload_type=media`,
    f,
    undefined,
    photo,
  );
  onCreate();
  const o = await call(token, "POST", `${GBP_V4}/${locationName}/media`, f, {
    mediaFormat: "PHOTO",
    locationAssociation: { category: photo.category },
    dataRef: { resourceName },
  });
  const name = str(o.name);
  return name && MEDIA_RE.test(name) ? name : null;
}

/** Photo encore connue de Google (GET {name}, référence v4 media.get lue le 27/12/2026) ; 404 : elle n'est plus sur la fiche. */
export async function getListingPhoto(token: string, mediaName: string, f: GoogleFetcher = defaultFetcher()) {
  if (!MEDIA_RE.test(mediaName)) throw new GoogleError("Photo Google invalide.");
  await call(token, "GET", `${GBP_V4}/${mediaName}`, f);
}

/** Retire une photo de la fiche (DELETE {name}). */
export async function deleteListingPhoto(token: string, mediaName: string, f: GoogleFetcher = defaultFetcher()) {
  if (!MEDIA_RE.test(mediaName)) throw new GoogleError("Photo Google invalide.");
  await call(token, "DELETE", `${GBP_V4}/${mediaName}`, f);
}
