/**
 * Client Google Business Profile (v0.131) : fonctions pures autour de `fetch`, sans base de données.
 *
 * Documentation officielle lue le 30/11/2026 (developers.google.com/my-business) :
 * - avis : GET https://mybusiness.googleapis.com/v4/{accounts/*\/locations/*}/reviews (pageSize ≤ 50, pageToken,
 *   orderBy « updateTime desc » par défaut) → reviews[], averageRating, totalReviewCount, nextPageToken ; établissement vérifié seulement ;
 * - réponse : PUT https://mybusiness.googleapis.com/v4/{accounts/*\/locations/*\/reviews/*}/reply, corps ReviewReply {comment} ;
 *   crée OU REMPLACE la réponse existante (ALTAIR vérifie donc lui-même qu'aucune réponse n'existe) ; 4096 octets au plus ;
 * - comptes : GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts (pageSize ≤ 20) ;
 * - établissements : GET https://mybusinessbusinessinformation.googleapis.com/v1/{accounts/*}/locations (readMask obligatoire, pageSize ≤ 100),
 *   `name` = « locations/{id} » sans le compte : le chemin v4 est reconstitué « {compte}/locations/{id} » (à vérifier au premier appel réel, K-222) ;
 * - accès : jeton du compte Google relié par l'unique connexion Google d'ALTAIR (google-account.ts, droit business.manage) ;
 *   aucune connexion OAuth propre à ce client (ADR-142).
 * L'accès aux API n'est PAS accordé à ce jour (K-221) : aucun appel réel n'a jamais été fait. Les tests n'appellent jamais Google.
 */
export const GBP_V4 = "https://mybusiness.googleapis.com/v4";
export const GBP_ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1";
export const GBP_INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
/** Taille maximale d'une réponse acceptée par Google (octets). */
export const REPLY_MAX_BYTES = 4096;

export type GoogleFetcher = (url: string, init: { method: "GET" | "POST" | "PUT"; headers: Record<string, string>; body?: string }) =>
  Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;

/** Erreur à montrer telle quelle (français, jamais de jeton). `retryable` : un nouvel essai plus tard a un sens. */
export class GoogleError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly retryable = false, readonly code: "revoked" | "no_access" | null = null) { super(message); }
}

/** Transport réel ; refusé pendant les tests (aucune requête vers Google depuis Vitest ou la CI). */
export function defaultFetcher(): GoogleFetcher {
  if (process.env.VITEST || process.env.ALTAIR_ENV === "test") throw new Error("Appel réseau vers Google interdit pendant les tests : passez un fetcher simulé.");
  return async (url, init) => {
    const r = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(20_000), cache: "no-store" });
    return { status: r.status, headers: r.headers, text: () => r.text() };
  };
}

/* ───────── Appels aux API ───────── */

/** Message d'erreur selon le code HTTP (et le corps de l'erreur Google, sans rien recopier d'autre que des codes). */
export function classifyError(status: number, body: string): GoogleError {
  let reason = "", message = "";
  try {
    const e = (JSON.parse(body) as { error?: { message?: string; status?: string; details?: { reason?: string }[] } }).error;
    reason = [e?.status, ...(e?.details ?? []).map((d) => d.reason)].filter(Boolean).join(" ");
    message = e?.message ?? "";
  } catch { /* corps non JSON */ }
  if (status === 401) return new GoogleError("Jeton d'accès Google refusé.", 401, true);
  if (status === 403) {
    if (/quota|RATE_LIMIT|RESOURCE_EXHAUSTED|SERVICE_DISABLED/i.test(`${reason} ${message}`))
      return new GoogleError("Accès API non accordé par Google (quota 0 ou API non activée) : demande d'accès Business Profile à faire ou en attente.", 403, false, "no_access");
    return new GoogleError("Accès refusé par Google : droits insuffisants sur cette fiche.", 403, false, "no_access");
  }
  if (status === 404) return new GoogleError("Établissement introuvable chez Google ou fiche non vérifiée.", 404);
  if (status === 429) return new GoogleError("Trop de requêtes vers Google : nouvel essai plus tard.", 429, true);
  if (status >= 500) return new GoogleError("Google ne répond pas correctement pour le moment.", status, true);
  if (status === 400) return new GoogleError(`Demande refusée par Google${/policy/i.test(message) ? " (règles de contenu)" : ""}.`, 400);
  return new GoogleError(`Réponse inattendue de Google (code ${status}).`, status);
}

async function call(token: string, method: "GET" | "PUT", url: string, f: GoogleFetcher, body?: unknown): Promise<Record<string, unknown>> {
  let res;
  try {
    res = await f(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new GoogleError("Google injoignable depuis le serveur ALTAIR (réseau).", null, true); }
  const text = await res.text();
  if (res.status < 200 || res.status >= 300) throw classifyError(res.status, text);
  try { return (text ? JSON.parse(text) : {}) as Record<string, unknown>; } catch { throw new GoogleError("Réponse illisible de Google."); }
}

const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export interface GoogleAccount { name: string; accountName: string | null; type: string | null }
export async function listAccounts(token: string, f: GoogleFetcher = defaultFetcher()): Promise<GoogleAccount[]> {
  const out: GoogleAccount[] = [];
  let pageToken: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ pageSize: "20", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_ACCOUNTS}/accounts?${q}`, f);
    for (const a of arr(o.accounts)) { const name = str(a.name); if (name) out.push({ name, accountName: str(a.accountName), type: str(a.type) }); }
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  return out;
}

export interface GoogleLocation { accountName: string; locationName: string; title: string; address: string | null }
export async function listLocations(token: string, accountName: string, f: GoogleFetcher = defaultFetcher()): Promise<GoogleLocation[]> {
  if (!/^accounts\/[\w-]+$/.test(accountName)) throw new GoogleError("Compte Google invalide.");
  const out: GoogleLocation[] = [];
  let pageToken: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ readMask: "name,title,storefrontAddress,metadata", pageSize: "100", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_INFO}/${accountName}/locations?${q}`, f);
    for (const l of arr(o.locations)) {
      const id = str(l.name)?.match(/^locations\/([\w-]+)$/)?.[1];
      if (!id) continue;
      const a = (l.storefrontAddress ?? {}) as { addressLines?: unknown; locality?: unknown; postalCode?: unknown };
      const lines = [...(Array.isArray(a.addressLines) ? a.addressLines.filter((x): x is string => typeof x === "string") : []), [str(a.postalCode), str(a.locality)].filter(Boolean).join(" ")].filter(Boolean);
      out.push({ accountName, locationName: `${accountName}/locations/${id}`, title: (str(l.title) ?? `Établissement ${id}`).slice(0, 200), address: lines.length ? lines.join(", ").slice(0, 300) : null });
    }
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  return out;
}

const LOCATION_RE = /^accounts\/[\w-]+\/locations\/[\w-]+$/;
const REVIEW_RE = /^accounts\/[\w-]+\/locations\/[\w-]+\/reviews\/[\w-]+$/;
export const isLocationName = (s: string) => LOCATION_RE.test(s);

/** Avis du plus récent au plus ancien (date de modification) ; s'arrête dès qu'un avis n'a pas changé depuis `since`. */
export async function listReviews(token: string, locationName: string, opts: { since?: Date | null } = {}, f: GoogleFetcher = defaultFetcher()) {
  if (!LOCATION_RE.test(locationName)) throw new GoogleError("Établissement Google invalide.");
  const items: Record<string, unknown>[] = [];
  let pageToken: string | null = null, truncated = false, done = false;
  for (let i = 0; i < 20 && !done; i++) {
    const q = new URLSearchParams({ pageSize: "50", orderBy: "updateTime desc", ...(pageToken ? { pageToken } : {}) });
    const o = await call(token, "GET", `${GBP_V4}/${locationName}/reviews?${q}`, f);
    for (const r of arr(o.reviews)) {
      const u = Date.parse(str(r.updateTime) ?? "");
      if (opts.since && Number.isFinite(u) && u <= opts.since.getTime()) { done = true; break; }
      items.push(r);
    }
    pageToken = str(o.nextPageToken);
    if (!pageToken) done = true;
    else if (i === 19) truncated = true;
  }
  return { items, truncated };
}

/** Relecture d'un avis juste avant de publier (réponse déjà présente ?). */
export async function getReview(token: string, reviewName: string, f: GoogleFetcher = defaultFetcher()) {
  if (!REVIEW_RE.test(reviewName)) throw new GoogleError("Avis Google invalide.");
  return call(token, "GET", `${GBP_V4}/${reviewName}`, f);
}

/** Publie la réponse (PUT …/reply). Refus local au-delà de 4096 octets. */
export async function updateReply(token: string, reviewName: string, comment: string, f: GoogleFetcher = defaultFetcher()) {
  if (!REVIEW_RE.test(reviewName)) throw new GoogleError("Avis Google invalide.");
  if (Buffer.byteLength(comment, "utf8") > REPLY_MAX_BYTES) throw new GoogleError(`Réponse trop longue pour Google (${REPLY_MAX_BYTES} octets au plus).`);
  const o = await call(token, "PUT", `${GBP_V4}/${reviewName}/reply`, f, { comment });
  return { comment: str(o.comment), updateTime: str(o.updateTime), state: str(o.reviewReplyState) };
}

/* ───────── Lecture d'un avis Google ───────── */

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
/** Note Google (`ONE` … `FIVE`) en nombre, ou null si absente ou inconnue. */
export const starRating = (v: unknown): number | null => STARS[String(v ?? "")] ?? null;
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export interface MappedReview {
  externalId: string; externalName: string | null; rating: number; author: string | null; text: string | null;
  reviewedOn: string; createdAt: Date; externalUpdatedAt: Date; reply: { text: string; at: Date } | null;
}

/** Avis Google → avis ALTAIR (lecture tolérante) ; null si la note n'est pas précisée ou l'identifiant absent. */
export function mapReview(o: Record<string, unknown>): MappedReview | null {
  const externalId = str(o.reviewId);
  const rating = STARS[String(o.starRating ?? "")];
  if (!externalId || !rating) return null;
  const created = new Date(str(o.createTime) ?? "");
  if (Number.isNaN(created.getTime())) return null;
  const updatedRaw = new Date(str(o.updateTime) ?? "");
  const updated = Number.isNaN(updatedRaw.getTime()) ? created : updatedRaw;
  const reviewer = (o.reviewer ?? {}) as { displayName?: unknown; isAnonymous?: unknown };
  const author = reviewer.isAnonymous === true ? null : (str(reviewer.displayName)?.trim().slice(0, 120) || null);
  const text = str(o.comment)?.trim().slice(0, 5000) || null;
  const rr = (o.reviewReply ?? null) as { comment?: unknown; updateTime?: unknown } | null;
  const replyText = rr ? str(rr.comment)?.trim() : null;
  const replyAt = rr ? new Date(str(rr.updateTime) ?? "") : null;
  const name = str(o.name);
  return {
    externalId, externalName: name && REVIEW_RE.test(name) ? name : null, rating, author, text, reviewedOn: parisDay(created), createdAt: created, externalUpdatedAt: updated,
    reply: replyText ? { text: replyText.slice(0, 5000), at: replyAt && !Number.isNaN(replyAt.getTime()) ? replyAt : updated } : null,
  };
}
