/**
 * Client Meta Graph API (Instagram professionnel et page Facebook), prêt à s'activer.
 * Il n'est appelé que pour un établissement dont la connexion Meta est enregistrée ET vérifiée (statut « connected ») :
 * tant que l'application Meta n'est pas créée et validée par Meta, aucune requête ne part et les publications restent
 * « planifiées, en attente d'accès ».
 *
 * Points d'accès utilisés (documentation publique Graph API, structure à revérifier à l'activation, voir INTEGRATION_REGISTRY.md) :
 * - vérification : GET /{page-id}?fields=name,instagram_business_account{id,username}
 * - Instagram : POST /{ig-user-id}/media (image_url, caption) puis POST /{ig-user-id}/media_publish (creation_id),
 *   GET /{media-id}?fields=permalink, GET /{media-id}/insights?metric=reach,likes,comments,shares,saved
 * - Facebook : POST /{page-id}/photos (url, message), GET /{post-id}?fields=permalink_url,shares,comments.summary(true).limit(0),reactions.summary(true).limit(0),
 *   GET /{post-id}/insights?metric=post_impressions_unique
 *
 * ALTAIR_META_TRANSPORT=mock (tests, e2e, poste de développement) : aucune requête réseau, réponses fictives.
 */
import { cleanStats } from "./rules";

export const META_GRAPH_VERSION = "v23.0";
const BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

export class MetaError extends Error {
  constructor(message: string, readonly retryable = false) { super(message); }
}

export type MetaFetcher = (url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }) => Promise<{ status: number; text(): Promise<string> }>;

export type MetaConnection = { token: string; pageId: string; igUserId: string | null };

const isId = (v: unknown): v is string => typeof v === "string" && /^\d{3,30}$/.test(v);

async function call(fetcher: MetaFetcher, token: string, method: "GET" | "POST", path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams(params).toString();
  const url = method === "GET" ? `${BASE}${path}${qs ? `?${qs}` : ""}` : `${BASE}${path}`;
  let res;
  try {
    res = await fetcher(url, { method, headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(method === "POST" ? { body: qs } : {}) });
  } catch {
    throw new MetaError("Meta injoignable (réseau).", true);
  }
  const raw = await res.text();
  let body: Record<string, unknown> = {};
  try { body = raw ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { /* réponse non JSON */ }
  if (res.status >= 200 && res.status < 300) return body;
  const err = (body.error ?? {}) as { message?: unknown; code?: unknown };
  const msg = typeof err.message === "string" ? err.message.slice(0, 200) : `HTTP ${res.status}`;
  if (res.status === 401 || err.code === 190) throw new MetaError(`Accès Meta refusé ou expiré : reconnectez la page (${msg}).`);
  if (res.status === 403 || err.code === 10 || err.code === 200) throw new MetaError(`Permission Meta manquante (${msg}).`);
  throw new MetaError(`Meta a refusé la requête (${msg}).`, res.status === 429 || res.status >= 500);
}

/** Vérifie le jeton de page et retrouve le compte Instagram professionnel relié. */
export async function verifyPage(token: string, pageId: string, fetcher: MetaFetcher = defaultFetcher()): Promise<{ pageName: string; igUserId: string | null; igUsername: string | null }> {
  if (!isId(pageId)) throw new MetaError("Identifiant de page Facebook invalide (chiffres seulement).");
  const b = await call(fetcher, token, "GET", `/${pageId}`, { fields: "name,instagram_business_account{id,username}" });
  const ig = b.instagram_business_account as { id?: unknown; username?: unknown } | undefined;
  return { pageName: typeof b.name === "string" ? b.name.slice(0, 120) : "Page Facebook", igUserId: isId(ig?.id) ? ig.id : null, igUsername: typeof ig?.username === "string" ? ig.username.slice(0, 40) : null };
}

/** Publie une image et sa légende sur Instagram (conteneur puis publication). */
export async function publishInstagram(c: MetaConnection, imageUrl: string, caption: string, fetcher: MetaFetcher = defaultFetcher()): Promise<{ id: string; permalink: string | null }> {
  if (!c.igUserId) throw new MetaError("Aucun compte Instagram professionnel relié à la page Facebook.");
  const container = await call(fetcher, c.token, "POST", `/${c.igUserId}/media`, { image_url: imageUrl, caption });
  if (!isId(container.id)) throw new MetaError("Réponse Meta inattendue (conteneur Instagram).", true);
  const pub = await call(fetcher, c.token, "POST", `/${c.igUserId}/media_publish`, { creation_id: container.id });
  if (!isId(pub.id)) throw new MetaError("Réponse Meta inattendue (publication Instagram).", true);
  let permalink: string | null = null;
  try {
    const m = await call(fetcher, c.token, "GET", `/${pub.id}`, { fields: "permalink" });
    permalink = typeof m.permalink === "string" && m.permalink.startsWith("https://") ? m.permalink : null;
  } catch { /* le lien n'est pas indispensable */ }
  return { id: pub.id, permalink };
}

/** Publie une photo et sa légende sur la page Facebook. */
export async function publishFacebook(c: MetaConnection, imageUrl: string, caption: string, fetcher: MetaFetcher = defaultFetcher()): Promise<{ id: string; permalink: string | null }> {
  const b = await call(fetcher, c.token, "POST", `/${c.pageId}/photos`, { url: imageUrl, message: caption });
  const postId = typeof b.post_id === "string" && /^[\d_]{3,60}$/.test(b.post_id) ? b.post_id : isId(b.id) ? b.id : null;
  if (!postId) throw new MetaError("Réponse Meta inattendue (publication Facebook).", true);
  let permalink: string | null = null;
  try {
    const m = await call(fetcher, c.token, "GET", `/${postId}`, { fields: "permalink_url" });
    permalink = typeof m.permalink_url === "string" && m.permalink_url.startsWith("https://") ? m.permalink_url : null;
  } catch { /* idem */ }
  return { id: postId, permalink };
}

/** Valeur d'un indicateur dans une réponse « insights » (values[0].value ou total_value.value). */
function insightValues(b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of Array.isArray(b.data) ? b.data as Record<string, unknown>[] : []) {
    if (typeof d.name !== "string") continue;
    const tv = (d.total_value as { value?: unknown } | undefined)?.value;
    const v = Array.isArray(d.values) ? (d.values[0] as { value?: unknown } | undefined)?.value : undefined;
    out[d.name] = tv ?? v;
  }
  return out;
}

/** Statistiques d'une publication Instagram (seuls les entiers rendus par Meta sont gardés). */
export async function instagramStats(c: MetaConnection, mediaId: string, fetcher: MetaFetcher = defaultFetcher()): Promise<Record<string, string>> {
  const b = await call(fetcher, c.token, "GET", `/${mediaId}/insights`, { metric: "reach,likes,comments,shares,saved" });
  return cleanStats(insightValues(b));
}

/** Statistiques d'une publication Facebook : réactions, commentaires, partages, personnes touchées. */
export async function facebookStats(c: MetaConnection, postId: string, fetcher: MetaFetcher = defaultFetcher()): Promise<Record<string, string>> {
  const b = await call(fetcher, c.token, "GET", `/${postId}`, { fields: "shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)" });
  const raw: Record<string, unknown> = {
    likes: (b.reactions as { summary?: { total_count?: unknown } } | undefined)?.summary?.total_count,
    comments: (b.comments as { summary?: { total_count?: unknown } } | undefined)?.summary?.total_count,
    shares: (b.shares as { count?: unknown } | undefined)?.count ?? (b.shares === undefined ? 0 : undefined),
  };
  try {
    const ins = insightValues(await call(fetcher, c.token, "GET", `/${postId}/insights`, { metric: "post_impressions_unique" }));
    raw.reach = ins.post_impressions_unique;
  } catch { /* la portée demande une permission de plus : indicateur laissé manquant */ }
  return cleanStats(raw);
}

/* ──────────────── Transport fictif (tests, e2e, développement) ──────────────── */

let mockSeq = 1000;
function mockResponse(method: string, url: URL): { status: number; body: unknown } {
  const p = url.pathname.replace(/^\/v[\d.]+/, "");
  if (method === "GET" && /^\/\d+$/.test(p) && url.searchParams.get("fields")?.includes("instagram_business_account"))
    return { status: 200, body: { id: p.slice(1), name: "Page de test", instagram_business_account: { id: "17841400000000001", username: "altair_test" } } };
  if (method === "POST" && /\/media$/.test(p)) return { status: 200, body: { id: String(++mockSeq) } };
  if (method === "POST" && /\/media_publish$/.test(p)) return { status: 200, body: { id: `1790000000${++mockSeq}` } };
  if (method === "POST" && /\/photos$/.test(p)) { const id = String(++mockSeq); return { status: 200, body: { id, post_id: `${p.split("/")[1]}_${id}` } }; }
  if (method === "GET" && /\/insights$/.test(p) && url.searchParams.get("metric")?.startsWith("reach"))
    return { status: 200, body: { data: [{ name: "reach", values: [{ value: 120 }] }, { name: "likes", values: [{ value: 14 }] }, { name: "comments", values: [{ value: 2 }] }, { name: "shares", values: [{ value: 1 }] }, { name: "saved", values: [{ value: 3 }] }] } };
  if (method === "GET" && /\/insights$/.test(p)) return { status: 200, body: { data: [{ name: "post_impressions_unique", values: [{ value: 80 }] }] } };
  if (method === "GET" && url.searchParams.get("fields") === "permalink") return { status: 200, body: { permalink: `https://www.instagram.com/p/test${p.slice(1)}/` } };
  if (method === "GET" && url.searchParams.get("fields") === "permalink_url") return { status: 200, body: { permalink_url: `https://www.facebook.com/${p.slice(1)}` } };
  if (method === "GET") return { status: 200, body: { shares: { count: 2 }, comments: { summary: { total_count: 1 } }, reactions: { summary: { total_count: 9 } } } };
  return { status: 404, body: { error: { message: "Inconnu (transport fictif)" } } };
}

function defaultFetcher(): MetaFetcher {
  if (process.env.ALTAIR_META_TRANSPORT === "mock") {
    return async (url, init) => {
      const { status, body } = mockResponse(init.method, new URL(url));
      return { status, text: async () => JSON.stringify(body) };
    };
  }
  return async (url, init) => {
    const r = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(20_000) });
    return { status: r.status, text: () => r.text() };
  };
}
