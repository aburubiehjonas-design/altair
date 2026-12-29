/**
 * Client Meta Graph API (Instagram professionnel et page Facebook).
 * Il n'est appelé que pour un établissement dont la connexion Meta est enregistrée ET vérifiée (statut « connected »).
 *
 * Connexion (v0.449) : « Relier Facebook et Instagram » = connexion Facebook (code d'autorisation) avec l'application Meta
 * d'ALTAIR (META_APP_ID / META_APP_SECRET), jeton utilisateur longue durée, puis jeton de la page choisie (sans expiration
 * tant que la personne reste administratrice de la page). Le collage manuel d'un jeton de page reste un recours.
 *
 * Points d'accès (documentation Meta vérifiée le 14/12/2026, voir INTEGRATION_REGISTRY.md) :
 * - connexion : www.facebook.com/{v}/dialog/oauth, GET /oauth/access_token (code, puis fb_exchange_token),
 *   GET /me/accounts?fields=id,name,access_token,instagram_business_account{id,username}
 *   GET /me/permissions (permission, status : granted ou declined)
 * - Instagram : POST /{ig}/media (image_url | is_carousel_item | media_type=CAROUSEL + children | media_type=STORIES),
 *   GET /{container}?fields=status_code, POST /{ig}/media_publish ; JPEG seulement ; 100 publications par 24 h ;
 *   statistiques GET /{media}/insights?metric=views,reach,likes,comments,shares,saved (« impressions » retirée ;
 *   story : views,reach,shares seulement, pendant 24 heures, et refus sous 5 spectateurs ; relu le 25/12/2026)
 * - Facebook : POST /{page}/photos (url, message | published=false), POST /{page}/feed (attached_media) pour plusieurs
 *   photos, POST /{page}/photo_stories (photo_id) ; statistiques GET /{post}/insights?metric=post_total_media_view_unique
 *   (post_impressions_unique supprimée par Meta en juin 2026)
 * - page : GET/POST /{page} (about, phone, website, emails, hours) ; Instagram : GET /{ig}?fields=username,biography,...
 *   (la bio et la photo de profil Instagram ne se modifient pas par l'API)
 *
 * ALTAIR_META_TRANSPORT=mock (tests, e2e, poste de développement) : aucune requête réseau, réponses fictives.
 */
import { appelExterne } from "@/lib/http/appel-externe";
import type { MetaExpiry } from "./renouvellement";
import { cleanStats, networkMetrics } from "./rules";

export const META_GRAPH_VERSION = "v25.0";
const BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
export const META_DIALOG_URL = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;
/** Autorisations demandées à la connexion (pages + Instagram : publication, statistiques, infos de la page). */
export const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_manage_metadata",
  "read_insights",
  "business_management",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
  // v0.762.1 : pages_read_user_content (avis de la page, v0.698) et instagram_manage_comments (commentaires Instagram,
  // v0.699) retirés de la demande : l'application Meta ne les propose pas encore, et Facebook bloque alors toute la
  // connexion (« Invalid Scopes », constaté par le porteur le 21/12/2026). v0.793.1 : pages_manage_engagement (réponses
  // aux commentaires Facebook) retirée aussi, car Facebook y ajoute d'office sa dépendance pages_read_user_content
  // (« Invalid Scopes: pages_read_user_content » le 22/12/2026). À remettre ici quand elles sont ajoutées aux cas
  // d'usage de l'application Meta (K-696).
] as const;

/** Ce qui ne marchera pas quand la case correspondante est décochée dans la fenêtre Facebook (tour 75). */
export const META_SCOPE_USES: Partial<Record<(typeof META_SCOPES)[number], string>> = {
  pages_manage_posts: "publier sur Facebook",
  instagram_content_publish: "publier sur Instagram",
  pages_read_engagement: "lire la page Facebook",
  instagram_basic: "lire le compte Instagram",
  pages_manage_metadata: "modifier les infos de la page",
  read_insights: "lire les statistiques Facebook",
  instagram_manage_insights: "lire les statistiques Instagram",
};

export class MetaError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    /** Publication ou commentaire qui n'existe plus chez Meta (code 100, sous-code 33). */
    readonly gone = false,
    /** Accès retiré ou expiré (code 190) : plus rien ne passera tant que la page n'est pas reliée de nouveau. */
    readonly revoked = false,
  ) {
    super(message);
  }
}

export type MetaFetcher = (
  url: string,
  init: { method: "GET" | "POST" | "DELETE"; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>;

export type MetaConnection = { token: string; pageId: string; igUserId: string | null };

const isId = (v: unknown): v is string => typeof v === "string" && /^\d{3,30}$/.test(v);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** L'envoi qui met la publication en ligne n'a pas eu de réponse : le refaire tout seul pourrait la publier deux fois. */
export const UNCERTAIN =
  "Meta n'a pas répondu à temps : la publication est peut-être déjà en ligne. Regardez sur le réseau avant de la relancer.";

/** Même doute pour une réponse à un commentaire : la refaire pourrait la publier deux fois sous le même commentaire. */
const REPLY_UNCERTAIN =
  "Meta n'a pas répondu à temps : votre réponse est peut-être déjà en ligne. Regardez sous le commentaire avant de la renvoyer.";

/** Connexion jamais établie (adresse introuvable, refus, délai de connexion) : rien n'est parti, un nouvel essai est sans risque. */
export function neverSent(e: unknown): boolean {
  const code = ((e as { cause?: { code?: unknown } } | null)?.cause ?? (e as { code?: unknown } | null))?.code;
  return ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(
    String(code),
  );
}

/** Objet JSON rendu par Meta, ou null (réponse vide, coupée, page d'un relais). */
function objetJson(raw: string): Record<string, unknown> | null {
  try {
    const lu: unknown = JSON.parse(raw);
    return lu && typeof lu === "object" && !Array.isArray(lu) ? (lu as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const ILLISIBLE = "Réponse illisible de Meta : nouvel essai plus tard.";

/** Liste rendue par Meta : toujours présente, même vide. Absente, la réponse est incomplète et ne vaut pas « aucun élément ». */
function liste(b: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(b.data)) throw new MetaError(ILLISIBLE, true);
  return (b.data as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
}

/** Comptes ou pages proposés au plus dans un choix. */
export const CHOIX_MAX = 200;
/** Toutes les pages d'une liste de Meta (50 à la fois), dans la limite de CHOIX_MAX. */
async function listeEntiere(
  fetcher: MetaFetcher,
  token: string,
  path: string,
  fields: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let after: string | null = null;
  while (out.length < CHOIX_MAX) {
    const b = await call(fetcher, token, "GET", path, { fields, limit: "50", ...(after ? { after } : {}) });
    out.push(...liste(b));
    const paging = b.paging as { next?: unknown; cursors?: { after?: unknown } } | undefined;
    const next = paging?.next ? paging.cursors?.after : null;
    if (typeof next !== "string" || !next || next === after) break;
    after = next;
  }
  return out.slice(0, CHOIX_MAX);
}

/** `goesLive` : cette demande met la publication en ligne ; sans réponse claire, elle n'est jamais rejouée automatiquement. */
/**
 * Refus de publication d'Instagram dits en français, avec ce qu'il faut faire (appli MARKETING, tour 20) : la phrase anglaise
 * de Meta était recopiée telle quelle. Codes : documentation « Error Codes » d'Instagram Platform, lue le 24/12/2026.
 * [texte, nouvel essai automatique]
 */
const IG_REFUSALS: Record<number, [string, boolean]> = {
  36000: ["Photo trop lourde pour Instagram (8 Mo au plus) : choisissez-en une autre.", false],
  36001: ["Format de photo refusé par Instagram : envoyez une photo JPEG.", false],
  36003: ["Photo trop haute ou trop large pour Instagram : recadrez-la, puis relancez.", false],
  36004: ["Légende trop longue pour Instagram : raccourcissez-la, puis relancez.", false],
  352: ["Format de vidéo refusé par Instagram : exportez-la en MP4 depuis votre téléphone.", false],
  25: ["Instagram limite votre compte : ouvrez l'application Instagram et suivez ses indications.", false],
  9004: ["Instagram n'a pas pu lire la photo ou la vidéo.", true],
  9007: ["Instagram prépare encore la publication : nouvel essai plus tard.", true],
  [-1]: ["Instagram est en panne pour le moment : nouvel essai plus tard.", true],
  [-2]: ["Instagram n'a pas gardé le fichier envoyé : nouvel envoi plus tard.", true],
};
/** Publication prise pour du spam : même code 4 que la limite d'appels, mais réessayer tout seul aggraverait le blocage. */
const IG_SPAM = 2207051;
/**
 * Limites d'appels de Meta, toutes passagères : application, personne, page, publicité, Instagram. Documentation « Rate Limits »
 * et « Handling Errors » de Graph API, lue le 29/12/2026. Prises pour un refus définitif, elles arrêtaient la lecture de la
 * publicité jusqu'à ce qu'une personne la relie de nouveau.
 */
const LIMITES = new Set([4, 9, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);

async function call(
  fetcher: MetaFetcher,
  token: string | null,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, string>,
  goesLive: boolean | string = false,
): Promise<Record<string, unknown>> {
  const unsure = typeof goesLive === "string" ? goesLive : UNCERTAIN;
  const qs = new URLSearchParams(params).toString();
  const url = method === "GET" ? `${BASE}${path}${qs ? `?${qs}` : ""}` : `${BASE}${path}`;
  let res, raw;
  try {
    res = await fetcher(url, {
      method,
      headers: {
        // Meta écrit alors son explication (`error_user_msg`) en français quand elle existe.
        "Accept-Language": "fr-FR",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      ...(method === "POST" ? { body: qs } : {}),
    });
    raw = await res.text();
  } catch (e) {
    if (goesLive && !neverSent(e)) throw new MetaError(unsure);
    throw new MetaError("Meta ne répond pas pour le moment.", true);
  }
  const lu = objetJson(raw),
    body = lu ?? {};
  if (res.status >= 200 && res.status < 300) {
    // Lecture acceptée mais illisible (réponse coupée, page d'un relais) : ce n'est pas « rien » (C04-413).
    if (method === "GET" && !lu) throw new MetaError(ILLISIBLE, true);
    return body;
  }
  // Panne d'un relais (502, 504…) sans message de Meta : impossible de savoir si la publication est passée.
  if (goesLive && res.status >= 500 && !body.error) throw new MetaError(unsure);
  const err = (body.error ?? {}) as {
    message?: unknown;
    code?: unknown;
    error_subcode?: unknown;
    error_user_msg?: unknown;
  };
  // « Erreur inconnue » (code 1) : Meta ne dit pas si la publication est passée ; la rejouer pourrait la doubler.
  if (goesLive && err.code === 1) throw new MetaError(unsure);
  // Texte prévu par Meta pour la personne d'abord (tour 78) ; sinon sa description technique.
  const msg = str(err.error_user_msg, 300) ?? str(err.message, 200) ?? `HTTP ${res.status}`;
  // Refus connus : l'équipe lit quoi faire, pas la phrase anglaise de Meta ; ses codes vont au journal du serveur (C04-258).
  const known = (text: string, retryable = false, revoked = false) => {
    console.error("[meta] refus", res.status, err.code ?? "", err.error_subcode ?? "");
    return new MetaError(text, retryable, false, revoked);
  };
  if (res.status === 401 || err.code === 190)
    throw known(
      "Accès Meta refusé ou expiré : reliez de nouveau le compte dans Réglages › Connexions.",
      false,
      err.code === 190,
    );
  // Limite d'appels : passagère. Avant le 403, qui accompagne parfois ce refus et ferait croire à un droit retiré (C04-411).
  if (LIMITES.has(Number(err.code)) && err.error_subcode !== IG_SPAM)
    throw known("Trop de demandes vers Meta pour le moment : nouvel essai plus tard.", true);
  if (res.status === 403 || err.code === 10 || err.code === 200)
    throw known(
      "Permission Meta manquante : reliez de nouveau le compte dans Réglages › Connexions et acceptez toutes les demandes.",
    );
  // Panne chez Instagram pendant la mise en ligne : même doute que sans réponse.
  if (goesLive && err.code === -1) throw new MetaError(unsure);
  if (err.error_subcode === IG_SPAM)
    throw new MetaError(
      "Instagram a bloqué cette publication, prise pour du spam : attendez quelques heures, changez le texte, puis relancez.",
    );
  const refusal = IG_REFUSALS[Number(err.code)];
  if (refusal) throw new MetaError(...refusal);
  // Codes 1 et 2 : panne passagère de Meta, quel que soit le statut HTTP. Rien n'a été mis en ligne par une simple lecture.
  if (!goesLive && (err.code === 1 || err.code === 2)) throw known("Meta ne répond pas pour le moment.", true);
  throw new MetaError(
    `Meta a refusé la requête (${msg.replace(/\.$/, "")}).`,
    res.status === 429 || res.status >= 500,
    err.code === 100 && err.error_subcode === 33,
  );
}

/* ──────────────── Connexion (OAuth) ──────────────── */

/** Adresse de la fenêtre de connexion Facebook (code d'autorisation, Instagram proposé dans la même fenêtre). */
export function metaLoginUrl(appId: string, redirectUri: string, state: string, renew = false): string {
  const q = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    display: "page",
    scope: META_SCOPES.join(","),
    // Sans ce réglage, Facebook ne repropose jamais une case décochée : « Relier de nouveau » ne réparait rien (tour 75,
    // documentation « Facebook Login, manual flow », relue le 26/12/2026).
    // Accès de 90 jours à renouveler (tour 83) : seul « reauthorize » en fait repartir le compte.
    auth_type: renew ? "reauthorize" : "rerequest",
    extras: JSON.stringify({ setup: { channel: "IG_API_ONBOARDING" } }),
  });
  return `${META_DIALOG_URL}?${q}`;
}

/** Code de retour → jeton utilisateur longue durée (environ 60 jours ; les jetons de page qui en découlent n'expirent pas). */
export async function exchangeMetaCode(
  app: { appId: string; appSecret: string; redirectUri: string },
  code: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<string> {
  const short = await call(fetcher, null, "GET", "/oauth/access_token", {
    client_id: app.appId,
    client_secret: app.appSecret,
    redirect_uri: app.redirectUri,
    code,
  }).catch((e: unknown) => {
    // Code déjà utilisé ou trop ancien (page de retour rechargée) : Meta répond par une phrase technique en anglais (C07-236).
    if (e instanceof MetaError && !e.retryable && e.message.startsWith("Meta a refusé la requête"))
      throw new MetaError("Facebook n'a pas confirmé la connexion : relancez-la.");
    throw e;
  });
  const shortToken = str(short.access_token, 1000);
  if (!shortToken) throw new MetaError("Meta n'a pas rendu d'accès : relancez la connexion.");
  const long = await call(fetcher, null, "GET", "/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: app.appId,
    client_secret: app.appSecret,
    fb_exchange_token: shortToken,
  });
  return str(long.access_token, 1000) ?? shortToken;
}

/* ──────────────── Publicité : LECTURE SEULE (v0.639, audit Marketing lot 6) ──────────────── */
/**
 * Dépenses publicitaires Meta en lecture : autorisation `ads_read` seule (jamais `ads_management`), demandée par une
 * connexion à part. Standard access suffit pour le compte publicitaire du restaurant de l'administrateur de l'application ;
 * les autres restaurants demandent l'accès avancé (examen Meta). Seulement des GET : ALTAIR ne crée, ne modifie ni ne
 * dépense rien. Documentation Meta vérifiée le 19/12/2026 (Marketing API › Authorization, Insights).
 */
export const META_ADS_SCOPES = ["ads_read"] as const;

export function metaAdsLoginUrl(appId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    display: "page",
    scope: META_ADS_SCOPES.join(","),
    auth_type: "rerequest",
  });
  return `${META_DIALOG_URL}?${q}`;
}

export type MetaAdAccount = { id: string; name: string; currency: string; active: boolean };

/** Comptes publicitaires visibles avec l'accès (« act_123… »). */
export async function listMetaAdAccounts(
  token: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<MetaAdAccount[]> {
  const data = await listeEntiere(fetcher, token, "/me/adaccounts", "id,name,currency,account_status");
  return data
    .filter((a) => typeof a.id === "string" && /^act_\d{3,30}$/.test(a.id))
    .map((a) => ({
      id: a.id as string,
      name: str(a.name, 120) ?? (a.id as string),
      currency: str(a.currency, 3) ?? "EUR",
      active: a.account_status === 1,
    }));
}

export type MetaAdDay = { day: string; spend: string; impressions: number; clicks: number; reach: number | null };
const DECIMAL = /^\d{1,10}(\.\d{1,10})?$/;
/** Un montant illisible n'est jamais un zéro : le budget du mois semblerait tenu. */
function depense(v: unknown): string {
  if (typeof v === "string" && DECIMAL.test(v)) return v;
  throw new MetaError("Meta a rendu une dépense illisible : nouvel essai plus tard.", true);
}
const intOf = (v: unknown) => (typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : 0);

/** Dépense et résultats jour par jour (montants rendus en texte par Meta, gardés en décimal exact). */
export async function readMetaAdDays(
  token: string,
  accountId: string,
  since: string,
  until: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<MetaAdDay[]> {
  if (!/^act_\d{3,30}$/.test(accountId)) throw new MetaError("Compte publicitaire invalide.");
  const r = await call(fetcher, token, "GET", `/${accountId}/insights`, {
    fields: "spend,impressions,clicks,reach",
    level: "account",
    time_increment: "1",
    time_range: JSON.stringify({ since, until }),
    limit: "100",
  });
  return liste(r)
    .filter((d) => typeof d.date_start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date_start))
    .map((d) => ({
      day: d.date_start as string,
      spend: depense(d.spend),
      impressions: intOf(d.impressions),
      clicks: intOf(d.clicks),
      reach: typeof d.reach === "string" && /^\d{1,12}$/.test(d.reach) ? Number(d.reach) : null,
    }));
}

export type MetaPage = { id: string; name: string; token: string; igUserId: string | null; igUsername: string | null };

/**
 * Autorisations décochées dans la fenêtre Facebook (`GET /me/permissions`, statut « declined »). Une autorisation absente
 * de la réponse n'est pas comptée : Meta n'y met pas celles que l'application n'a pas encore. Lecture impossible : [].
 */
export async function declinedMetaScopes(
  userToken: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<string[]> {
  let b: Record<string, unknown>;
  try {
    b = await call(fetcher, userToken, "GET", "/me/permissions", {});
  } catch {
    return [];
  }
  const declined = (Array.isArray(b.data) ? (b.data as Record<string, unknown>[]) : [])
    .filter((x) => x.status === "declined")
    .map((x) => x.permission);
  return Object.keys(META_SCOPE_USES).filter((scope) => declined.includes(scope));
}

/** « publier sur Facebook, lire les statistiques Instagram » : phrase pour l'écran, ou null si rien n'a été refusé. */
export function declinedUses(scopes: unknown): string | null {
  const uses = Array.isArray(scopes) ? scopes.map((x) => META_SCOPE_USES[x as keyof typeof META_SCOPE_USES]) : [];
  return uses.filter(Boolean).join(", ") || null;
}

/** Pages Facebook que la personne administre, avec leur jeton et le compte Instagram professionnel relié. */
export async function listMetaPages(userToken: string, fetcher: MetaFetcher = defaultFetcher()): Promise<MetaPage[]> {
  const pages = await listeEntiere(
    fetcher,
    userToken,
    "/me/accounts",
    "id,name,access_token,instagram_business_account{id,username}",
  );
  const out: MetaPage[] = [];
  for (const p of pages) {
    const token = str(p.access_token, 1000);
    if (!isId(p.id) || !token) continue;
    const ig = p.instagram_business_account as { id?: unknown; username?: unknown } | undefined;
    out.push({
      id: p.id,
      name: str(p.name, 120) ?? "Page Facebook",
      token,
      igUserId: isId(ig?.id) ? ig.id : null,
      igUsername: str(ig?.username, 40),
    });
  }
  return out;
}

/** Vérifie le jeton de page et retrouve le compte Instagram professionnel relié. */
export async function verifyPage(
  token: string,
  pageId: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<{ pageName: string; igUserId: string | null; igUsername: string | null }> {
  if (!isId(pageId)) throw new MetaError("Identifiant de page Facebook invalide (chiffres seulement).");
  const b = await call(fetcher, token, "GET", `/${pageId}`, { fields: "name,instagram_business_account{id,username}" });
  const ig = b.instagram_business_account as { id?: unknown; username?: unknown } | undefined;
  return {
    pageName: typeof b.name === "string" ? b.name.slice(0, 120) : "Page Facebook",
    igUserId: isId(ig?.id) ? ig.id : null,
    igUsername: typeof ig?.username === "string" ? ig.username.slice(0, 40) : null,
  };
}

/**
 * Dates de fin de l'accès (tour 83, « Debug Token »). Elles ne se lisent qu'avec les clés de l'application qui a créé le jeton.
 * null : illisibles, donc rien à annoncer.
 */
export async function readMetaExpiry(
  app: { appId: string; appSecret: string },
  token: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<MetaExpiry | null> {
  let b: Record<string, unknown>;
  try {
    b = await call(fetcher, `${app.appId}|${app.appSecret}`, "GET", "/debug_token", { input_token: token });
  } catch (e) {
    if (e instanceof MetaError) return null;
    throw e;
  }
  const d = b.data as Record<string, unknown> | undefined;
  if (!d || d.is_valid !== true) return null;
  const date = (v: unknown) => (typeof v === "number" && v > 0 ? new Date(v * 1000).toISOString() : null);
  return { all: date(d.expires_at), instagram: date(d.data_access_expires_at) };
}

/* ──────────────── Publication ──────────────── */

export type PublishKind = "post" | "carrousel" | "story";
export type Published = { id: string; permalink: string | null };
type Wait = (ms: number) => Promise<void>;
const realWait: Wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Attend qu'un conteneur Instagram soit prêt (images : presque toujours immédiat). */
async function waitContainer(fetcher: MetaFetcher, token: string, id: string, wait: Wait) {
  for (let i = 0; i < 6; i++) {
    const s = await call(fetcher, token, "GET", `/${id}`, { fields: "status_code" });
    if (s.status_code === undefined || s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED")
      throw new MetaError("Instagram n'a pas pu lire la photo : choisissez-en une autre, puis relancez.");
    await wait(5000);
  }
  throw new MetaError("Instagram prépare encore la publication : nouvel essai plus tard.", true);
}

/** Publie sur Instagram : photo (1 image), carrousel (2 à 10 images) ou story (1 image, sans légende). Images JPEG publiques. */
export async function publishInstagram(
  c: MetaConnection,
  imageUrls: string[],
  caption: string,
  kind: PublishKind = "post",
  fetcher: MetaFetcher = defaultFetcher(),
  wait: Wait = realWait,
): Promise<Published> {
  if (!c.igUserId) throw new MetaError("Aucun compte Instagram professionnel relié à la page Facebook.");
  if (!imageUrls.length) throw new MetaError("Aucune image à publier.");
  let creation: string;
  if (kind === "carrousel") {
    const children: string[] = [];
    for (const url of imageUrls.slice(0, 10)) {
      const item = await call(fetcher, c.token, "POST", `/${c.igUserId}/media`, {
        image_url: url,
        is_carousel_item: "true",
      });
      if (!isId(item.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
      children.push(item.id);
    }
    const box = await call(fetcher, c.token, "POST", `/${c.igUserId}/media`, {
      media_type: "CAROUSEL",
      children: children.join(","),
      caption,
    });
    if (!isId(box.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
    creation = box.id;
  } else {
    const params: Record<string, string> =
      kind === "story" ? { image_url: imageUrls[0]!, media_type: "STORIES" } : { image_url: imageUrls[0]!, caption };
    const box = await call(fetcher, c.token, "POST", `/${c.igUserId}/media`, params);
    if (!isId(box.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
    creation = box.id;
  }
  await waitContainer(fetcher, c.token, creation, wait);
  const pub = await call(fetcher, c.token, "POST", `/${c.igUserId}/media_publish`, { creation_id: creation }, true);
  if (!isId(pub.id)) throw new MetaError(UNCERTAIN);
  let permalink: string | null = null;
  try {
    const m = await call(fetcher, c.token, "GET", `/${pub.id}`, { fields: "permalink" });
    permalink = typeof m.permalink === "string" && m.permalink.startsWith("https://") ? m.permalink : null;
  } catch {
    /* le lien n'est pas indispensable */
  }
  return { id: pub.id, permalink };
}

/** Publie sur la page Facebook : photo, plusieurs photos dans une publication (carrousel) ou story photo. */
export async function publishFacebook(
  c: MetaConnection,
  imageUrls: string[],
  caption: string,
  kind: PublishKind = "post",
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<Published> {
  if (!imageUrls.length) throw new MetaError("Aucune image à publier.");
  let postId: string | null;
  if (kind === "story") {
    const photo = await call(fetcher, c.token, "POST", `/${c.pageId}/photos`, {
      url: imageUrls[0]!,
      published: "false",
    });
    if (!isId(photo.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
    const st = await call(fetcher, c.token, "POST", `/${c.pageId}/photo_stories`, { photo_id: photo.id }, true);
    postId = typeof st.post_id === "string" && /^[\d_]{3,60}$/.test(st.post_id) ? st.post_id : photo.id;
  } else if (kind === "carrousel") {
    const media: Record<string, string> = {};
    let i = 0;
    for (const url of imageUrls.slice(0, 10)) {
      const ph = await call(fetcher, c.token, "POST", `/${c.pageId}/photos`, { url, published: "false" });
      if (!isId(ph.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
      media[`attached_media[${i++}]`] = JSON.stringify({ media_fbid: ph.id });
    }
    const b = await call(fetcher, c.token, "POST", `/${c.pageId}/feed`, { message: caption, ...media }, true);
    postId = typeof b.id === "string" && /^[\d_]{3,60}$/.test(b.id) ? b.id : null;
  } else {
    const b = await call(
      fetcher,
      c.token,
      "POST",
      `/${c.pageId}/photos`,
      { url: imageUrls[0]!, message: caption },
      true,
    );
    postId = typeof b.post_id === "string" && /^[\d_]{3,60}$/.test(b.post_id) ? b.post_id : isId(b.id) ? b.id : null;
  }
  if (!postId) throw new MetaError(UNCERTAIN);
  let permalink: string | null = null;
  if (kind !== "story") {
    try {
      const m = await call(fetcher, c.token, "GET", `/${postId}`, { fields: "permalink_url" });
      permalink =
        typeof m.permalink_url === "string" && m.permalink_url.startsWith("https://") ? m.permalink_url : null;
    } catch {
      /* idem */
    }
  }
  return { id: postId, permalink };
}

/** Conteneur de reel à abandonner : le suivant en recrée un (C12-059), sinon la publication restait bloquée. */
export const REEL_ILLISIBLE =
  "Instagram n'a pas pu lire la vidéo (MP4 ou MOV en H.264 ou HEVC, son AAC, 3 s à 15 min) : exportez-la de nouveau en 1080p, 30 images par seconde.";
export const REEL_EXPIRE = "Instagram n'a pas gardé la vidéo préparée : elle va être préparée de nouveau.";

const reelStatus = async (c: MetaConnection, id: string, fetcher: MetaFetcher) =>
  (await call(fetcher, c.token, "GET", `/${id}`, { fields: "status_code" })).status_code;

/**
 * Reel Instagram (v0.637) : conteneur REELS lu par Instagram à l'adresse publique de la vidéo, puis publication quand
 * Instagram a fini de la préparer (souvent 30 s à 2 min). `container` : conteneur déjà créé lors d'un essai précédent.
 * Renvoie `{ pending }` si la vidéo n'est pas encore prête (nouvel essai au passage suivant, sans recréer le conteneur).
 */
export async function publishInstagramReel(
  c: MetaConnection,
  videoUrl: string,
  caption: string,
  container: { id: string; perime?: boolean } | null,
  fetcher: MetaFetcher = defaultFetcher(),
  wait: Wait = realWait,
): Promise<Published | { pending: string }> {
  if (!c.igUserId) throw new MetaError("Aucun compte Instagram professionnel relié à la page Facebook.");
  let creation = container?.id ?? null;
  // Légende ou compte changés depuis : ce conteneur garde l'ancien texte. S'il est déjà paru, il ne faut rien renvoyer.
  if (container?.perime && (await reelStatus(c, container.id, fetcher)) !== "PUBLISHED") creation = null;
  if (!creation) {
    const box = await call(fetcher, c.token, "POST", `/${c.igUserId}/media`, {
      media_type: "REELS",
      video_url: videoUrl,
      caption,
      share_to_feed: "true",
    });
    if (!isId(box.id)) throw new MetaError("Réponse incomplète de Meta : nouvel essai plus tard.", true);
    creation = box.id;
  }
  for (let i = 0; i < 12; i++) {
    const status = await reelStatus(c, creation, fetcher);
    if (status === "FINISHED") break;
    if (status === "PUBLISHED") throw new MetaError("Cette vidéo est déjà en ligne sur Instagram.");
    if (status === "EXPIRED") throw new MetaError(REEL_EXPIRE, true);
    if (status === "ERROR") throw new MetaError(REEL_ILLISIBLE);
    if (i === 11) return { pending: creation };
    await wait(10_000);
  }
  const pub = await call(fetcher, c.token, "POST", `/${c.igUserId}/media_publish`, { creation_id: creation }, true);
  if (!isId(pub.id)) throw new MetaError(UNCERTAIN);
  let permalink: string | null = null;
  try {
    const m = await call(fetcher, c.token, "GET", `/${pub.id}`, { fields: "permalink" });
    permalink = typeof m.permalink === "string" && m.permalink.startsWith("https://") ? m.permalink : null;
  } catch {
    /* le lien n'est pas indispensable */
  }
  return { id: pub.id, permalink };
}

/** Vidéo sur la page Facebook (v0.637) : POST /{page}/videos avec l'adresse publique (file_url) et la légende. */
export async function publishFacebookVideo(
  c: MetaConnection,
  videoUrl: string,
  caption: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<Published> {
  const b = await call(
    fetcher,
    c.token,
    "POST",
    `/${c.pageId}/videos`,
    { file_url: videoUrl, description: caption },
    true,
  );
  if (!isId(b.id)) throw new MetaError(UNCERTAIN);
  let permalink: string | null = null;
  try {
    const m = await call(fetcher, c.token, "GET", `/${b.id}`, { fields: "permalink_url" });
    const u = typeof m.permalink_url === "string" ? m.permalink_url : null;
    permalink = u ? (u.startsWith("https://") ? u : u.startsWith("/") ? `https://www.facebook.com${u}` : null) : null;
  } catch {
    /* idem */
  }
  return { id: b.id, permalink };
}

/**
 * Où en est une vidéo envoyée à Facebook (tour 82) : la page rend son identifiant tout de suite, puis la prépare ; la vidéo
 * peut encore être refusée. Documentation de Meta relue le 27/12/2026, « Video Status » (`video_status` : ready, processing, error)
 * et « Reels Publishing API » (`processing_phase.error.message`). null : réponse sans état connu.
 */
export async function facebookVideoStatus(
  c: MetaConnection,
  id: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<{ state: "ready" | "processing" | "error"; reason: string | null } | null> {
  const b = await call(fetcher, c.token, "GET", `/${id}`, { fields: "status" });
  const s = (b.status ?? {}) as Record<string, unknown>;
  const state = s.video_status;
  if (state !== "ready" && state !== "processing" && state !== "error") return null;
  const phases = [s.uploading_phase, s.processing_phase, s.publishing_phase] as (
    { error?: { message?: unknown } } | undefined
  )[];
  const reason = phases.map((p) => p?.error?.message).find((m): m is string => typeof m === "string" && !!m.trim());
  return { state, reason: reason?.trim().slice(0, 200) ?? null };
}

/* ──────────────── Statistiques ──────────────── */

/** Valeur d'un indicateur dans une réponse « insights » (values[0].value ou total_value.value). */
function insightValues(b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of liste(b)) {
    if (typeof d.name !== "string") continue;
    const tv = (d.total_value as { value?: unknown } | undefined)?.value;
    const v = Array.isArray(d.values) ? (d.values[0] as { value?: unknown } | undefined)?.value : undefined;
    out[d.name] = tv ?? v;
  }
  return out;
}

/**
 * Statistiques d'une publication Instagram (seuls les entiers rendus par Meta sont gardés). Une story ne se demande qu'avec
 * ses propres indicateurs : avec les j'aime dans la demande, Instagram refuse tout et la story restait sans chiffre (C04-197).
 */
export async function instagramStats(
  c: MetaConnection,
  mediaId: string,
  fetcher: MetaFetcher = defaultFetcher(),
  kind?: string,
): Promise<Record<string, string>> {
  const b = await call(fetcher, c.token, "GET", `/${mediaId}/insights`, {
    metric: networkMetrics("instagram", kind)
      .map((m) => m.code)
      .join(","),
  });
  return cleanStats(insightValues(b));
}

/** Statistiques d'une publication Facebook : réactions, commentaires, partages, personnes qui l'ont vue. */
export async function facebookStats(
  c: MetaConnection,
  postId: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<Record<string, string>> {
  const b = await call(fetcher, c.token, "GET", `/${postId}`, {
    fields: "shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)",
  });
  const raw: Record<string, unknown> = {
    likes: (b.reactions as { summary?: { total_count?: unknown } } | undefined)?.summary?.total_count,
    comments: (b.comments as { summary?: { total_count?: unknown } } | undefined)?.summary?.total_count,
    shares: (b.shares as { count?: unknown } | undefined)?.count ?? (b.shares === undefined ? 0 : undefined),
  };
  try {
    const ins = insightValues(
      await call(fetcher, c.token, "GET", `/${postId}/insights`, { metric: "post_total_media_view_unique" }),
    );
    raw.reach = ins.post_total_media_view_unique;
  } catch {
    /* la portée demande read_insights : indicateur laissé manquant */
  }
  return cleanStats(raw);
}

/* ──────────────── Commentaires (v0.699) ──────────────── */

export type SocialComment = {
  id: string;
  network: "instagram" | "facebook";
  author: string | null;
  text: string;
  createdAt: string;
  /** La page ou le compte a déjà répondu sous ce commentaire, et son auteur n'a pas posé d'autre question depuis. */
  answered: boolean;
  /** Ce que l'auteur a ajouté après la dernière réponse du restaurant (tour 89). */
  suite?: { text: string; createdAt: string };
};
export const COMMENT_MAX_CHARS = 2200;
export const COMMENT_WITHOUT_TEXT = "(photo, GIF ou autocollant, sans texte)";
const commentId = (v: unknown): v is string => typeof v === "string" && /^[\d_]{3,60}$/.test(v);

/**
 * Commentaires d'une publication, 50 au plus, en lecture directe (rien n'est enregistré).
 * Instagram : `GET /{ig-media-id}/comments` (id, text, username, timestamp, replies{username}), permissions
 * instagram_basic, instagram_manage_comments, pages_read_engagement (guide « Comment Moderation » relu le 20/12/2026).
 * Facebook : `GET /{post-id}/comments` (id, message, from, created_time, comments{from}), jeton de la page.
 */
export async function listComments(
  c: MetaConnection,
  network: "instagram" | "facebook",
  mediaId: string,
  ownName: string | null,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<SocialComment[]> {
  return (await readComments(c, network, mediaId, ownName, fetcher)).comments;
}

/** Pages de 50 commentaires lues au plus pour une publication. */
export const COMMENT_PAGES = 4;

/** Un commentaire de Meta, avec nos réponses et sa suite ; `null` : le nôtre, ou illisible. */
function commentRead(
  r: Record<string, unknown>,
  network: "instagram" | "facebook",
  own: string | null,
  pageId: string,
): SocialComment | null {
  const ig = network === "instagram";
  if (!commentId(r.id)) return null;
  // Le restaurant qui commente sa propre publication (mots-dièse, précision) n'attend aucune réponse (C04-126).
  if (
    ig ? !!own && str(r.username, 60)?.toLowerCase() === own : (r.from as { id?: unknown } | undefined)?.id === pageId
  )
    return null;
  // Photo, GIF ou autocollant seul : montré quand même, sinon l'écran annonçait « Tout est répondu » (tour 38).
  const text = str(ig ? r.text : r.message, COMMENT_MAX_CHARS) || COMMENT_WITHOUT_TEXT;
  const at = typeof (ig ? r.timestamp : r.created_time) === "string" ? String(ig ? r.timestamp : r.created_time) : "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(at)) return null;
  const sub = ((ig ? r.replies : r.comments) as { data?: unknown } | undefined)?.data;
  const replies = Array.isArray(sub) ? (sub as Record<string, unknown>[]) : [];
  const who = (x: Record<string, unknown>) =>
    ig ? str(x.username, 60)?.toLowerCase() : (x.from as { id?: unknown } | undefined)?.id;
  const when = (x: Record<string, unknown>) => Date.parse(String(ig ? x.timestamp : x.created_time)) || 0;
  const ours = replies.filter((x) => (ig ? !!own && who(x) === own : who(x) === pageId));
  // « Et le dimanche ? » après notre réponse : le commentaire restait « Répondu » et la question n'était jamais montrée
  // (tour 89). Un simple « Merci ! » est montré sans rouvrir le commentaire.
  const lastOurs = Math.max(0, ...ours.map(when));
  const author = who(r);
  const then = lastOurs
    ? replies.filter((x) => author && who(x) === author && when(x) > lastOurs).sort((a, b) => when(a) - when(b))
    : [];
  const suite = then.length
    ? {
        text: then.map((x) => str(ig ? x.text : x.message, COMMENT_MAX_CHARS) || COMMENT_WITHOUT_TEXT).join("\n"),
        createdAt: String(ig ? then.at(-1)!.timestamp : then.at(-1)!.created_time),
      }
    : undefined;
  const answered = ours.length > 0 && !(suite && /[?？؟]/.test(suite.text));
  const from = ig ? str(r.username, 60) : str((r.from as { name?: unknown } | undefined)?.name, 120);
  return { id: r.id, network, author: from, text, createdAt: at, answered, ...(suite ? { suite } : {}) };
}

/** Commentaires d'une publication, page après page ; `more` : il en reste au-delà de la limite. */
export async function readComments(
  c: MetaConnection,
  network: "instagram" | "facebook",
  mediaId: string,
  ownName: string | null,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<{ comments: SocialComment[]; more: boolean }> {
  if (!commentId(mediaId)) throw new MetaError("Publication inconnue chez Meta.");
  const ig = network === "instagram";
  const data: Record<string, unknown>[] = [];
  let after: string | null = null,
    more = false;
  for (let page = 0; page < COMMENT_PAGES; page++) {
    const b = await call(fetcher, c.token, "GET", `/${mediaId}/comments`, {
      fields: ig
        ? "id,text,username,timestamp,replies.limit(50){username,text,timestamp}"
        : "id,message,from,created_time,comments.limit(50){from,message,created_time}",
      limit: "50",
      // Facebook rend d'abord les plus anciens ; Instagram, déjà les plus récents.
      ...(ig ? {} : { order: "reverse_chronological" }),
      ...(after ? { after } : {}),
    });
    data.push(...liste(b));
    const paging = b.paging as { next?: unknown; cursors?: { after?: unknown } } | undefined;
    const next: unknown = paging?.next ? paging.cursors?.after : null;
    more = !!paging?.next;
    if (typeof next !== "string" || !next || next === after) break;
    after = next;
  }
  const own = ownName?.toLowerCase() ?? null;
  const out: SocialComment[] = [];
  for (const r of data) {
    const lu = commentRead(r, network, own, c.pageId);
    if (lu) out.push(lu);
  }
  return { comments: out, more };
}

/**
 * Réponse publique à un commentaire, toujours écrite ou validée par une personne. Instagram : `POST /{ig-comment-id}/replies`
 * (message) ; Facebook : `POST /{comment-id}/comments` (message, permission pages_manage_engagement).
 */
export async function replyToComment(
  c: MetaConnection,
  network: "instagram" | "facebook",
  id: string,
  message: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<string> {
  if (!commentId(id)) throw new MetaError("Commentaire inconnu chez Meta.");
  const b = await call(
    fetcher,
    c.token,
    "POST",
    network === "instagram" ? `/${id}/replies` : `/${id}/comments`,
    { message },
    REPLY_UNCERTAIN,
  );
  if (!commentId(b.id)) throw new MetaError(REPLY_UNCERTAIN);
  return b.id;
}

/* ──────────────── Comparaison de comptes Instagram (v0.699) ──────────────── */

export type DiscoveredAccount = {
  username: string;
  followers: number | null;
  posts: number | null;
  /** Dernières publications publiques (12 au plus) : date, j'aime, commentaires. */
  media: { at: string; likes: number | null; comments: number | null }[];
};
const INSTAGRAM_USERNAME = /^[a-z0-9._]{1,30}$/;

/**
 * Compte Instagram professionnel public d'un autre établissement, par Business Discovery :
 * `GET /{ig-user-id}?fields=business_discovery.username(x){followers_count,media_count,media.limit(12){timestamp,like_count,comments_count}}`
 * (permissions instagram_basic, instagram_manage_insights, pages_read_engagement ; référence relue le 20/12/2026).
 * Un compte personnel, privé ou réservé aux adultes n'est pas rendu par Meta : erreur lisible.
 */
export async function discoverAccount(
  c: MetaConnection,
  username: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<DiscoveredAccount> {
  if (!c.igUserId) throw new MetaError("Aucun compte Instagram professionnel relié à la page Facebook.");
  const u = username.trim().replace(/^@/, "").toLowerCase();
  if (!INSTAGRAM_USERNAME.test(u)) throw new MetaError(`Nom de compte Instagram invalide : ${username}.`);
  let b: Record<string, unknown>;
  try {
    b = await call(fetcher, c.token, "GET", `/${c.igUserId}`, {
      fields: `business_discovery.username(${u}){username,followers_count,media_count,media.limit(12){timestamp,like_count,comments_count}}`,
    });
  } catch (e) {
    if (e instanceof MetaError && /\(#?110|Invalid user|Cannot find User|not a business/i.test(e.message))
      throw new MetaError(
        `@${u} : compte introuvable ou non professionnel (Meta ne montre que les comptes pros publics).`,
      );
    throw e;
  }
  const d = (b.business_discovery ?? {}) as Record<string, unknown>;
  const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const media = Array.isArray((d.media as { data?: unknown } | undefined)?.data)
    ? ((d.media as { data: Record<string, unknown>[] }).data ?? [])
    : [];
  return {
    username: str(d.username, 30) ?? u,
    followers: int(d.followers_count),
    posts: int(d.media_count),
    media: media
      .filter((m) => typeof m.timestamp === "string" && /^\d{4}-\d{2}-\d{2}/.test(m.timestamp))
      .slice(0, 12)
      .map((m) => ({ at: String(m.timestamp), likes: int(m.like_count), comments: int(m.comments_count) })),
  };
}

/* ──────────────── Profil et page ──────────────── */

export type InstagramProfile = {
  username: string | null;
  name: string | null;
  biography: string | null;
  website: string | null;
  followers: number | null;
  posts: number | null;
  picture: string | null;
};

/** Profil Instagram professionnel (lecture seule : Meta ne permet pas de modifier la bio ni la photo par l'API). */
export async function instagramProfile(
  c: MetaConnection,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<InstagramProfile> {
  if (!c.igUserId) throw new MetaError("Aucun compte Instagram professionnel relié à la page Facebook.");
  const b = await call(fetcher, c.token, "GET", `/${c.igUserId}`, {
    fields: "username,name,biography,website,followers_count,media_count,profile_picture_url",
  });
  const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const pic = str(b.profile_picture_url, 2000);
  return {
    username: str(b.username, 40),
    name: str(b.name, 120),
    biography: str(b.biography, 300),
    website: str(b.website, 300),
    followers: int(b.followers_count),
    posts: int(b.media_count),
    picture: pic?.startsWith("https://") ? pic : null,
  };
}

/** Hôtes d'images de Meta acceptés pour la photo de profil (garde contre toute autre adresse). */
const META_IMAGE_HOST = /(^|\.)(fbcdn\.net|cdninstagram\.com)$/i;
const PICTURE_MAX_BYTES = 300_000;
const PICTURE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Photo de profil Instagram copiée en « data: » : la politique de sécurité d'ALTAIR n'affiche que ses propres
 * images, donc l'adresse fbcdn de Meta restait une image cassée. Lecture côté serveur, hôte Meta seulement,
 * 300 Ko au plus, 5 s au plus ; sinon rien (la carte s'affiche sans photo).
 */
export async function inlineMetaPicture(url: string | null, fetchImpl?: typeof fetch): Promise<string | null> {
  if (!url || (!fetchImpl && process.env.ALTAIR_META_TRANSPORT === "mock")) return null;
  const get = fetchImpl ?? appelExterne;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !META_IMAGE_HOST.test(u.hostname)) return null;
  try {
    const res = await get(u, { redirect: "error", signal: AbortSignal.timeout(5_000) });
    const type = ((res.headers.get("content-type") ?? "").split(";")[0] ?? "").trim().toLowerCase();
    if (!res.ok || !PICTURE_TYPES.has(type)) return null;
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > PICTURE_MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > PICTURE_MAX_BYTES) return null;
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Horaires de la page Facebook : clés « mon_1_open » … « sun_2_close » → « HH:MM ». */
export type PageHours = Record<string, string>;
export type PageInfo = {
  name: string | null;
  about: string | null;
  phone: string | null;
  website: string | null;
  email: string | null;
  hours: PageHours;
  followers: number | null;
  link: string | null;
};
export const PAGE_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const HOURS_KEY = /^(mon|tue|wed|thu|fri|sat|sun)_[12]_(open|close)$/;

/** Infos publiques de la page Facebook. */
export async function readPageInfo(c: MetaConnection, fetcher: MetaFetcher = defaultFetcher()): Promise<PageInfo> {
  const b = await call(fetcher, c.token, "GET", `/${c.pageId}`, {
    fields: "name,about,phone,website,emails,hours,followers_count,link",
  });
  const hours: PageHours = {};
  if (b.hours && typeof b.hours === "object")
    for (const [k, v] of Object.entries(b.hours as Record<string, unknown>))
      if (HOURS_KEY.test(k) && typeof v === "string" && /^\d{2}:\d{2}$/.test(v)) hours[k] = v;
  const emails = Array.isArray(b.emails) ? b.emails : [];
  const link = str(b.link, 300);
  return {
    name: str(b.name, 120),
    about: str(b.about, 255),
    phone: str(b.phone, 40),
    website: str(b.website, 300),
    email: str(emails[0], 120),
    hours,
    followers:
      typeof b.followers_count === "number" && Number.isSafeInteger(b.followers_count) ? b.followers_count : null,
    link: link?.startsWith("https://") ? link : null,
  };
}

export interface PageRecommendation {
  createdAt: string;
  /** « positive » ou « negative » ; null si Facebook ne le dit pas (ancien avis à étoiles). */
  type: "positive" | "negative" | null;
  /** Étoiles des anciens avis seulement ; null pour une recommandation (Facebook n'en donne plus). */
  rating: number | null;
  text: string | null;
}
/**
 * Recommandations de la page (avis Facebook), 50 dernières au plus, en lecture. Graph API `GET /{page-id}/ratings`
 * (permission `pages_read_user_content`, jeton de la page) ; champs du nœud Recommendation (documentation relue le
 * 20/12/2026) : created_time, recommendation_type, review_text, has_rating, rating. L'auteur n'est pas demandé (ALTAIR
 * n'en a pas besoin et l'API le limite). Aucune réponse possible par l'API sur ce point d'accès : on répond sur Facebook.
 */
export async function readPageRatings(
  c: MetaConnection,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<PageRecommendation[]> {
  const b = await call(fetcher, c.token, "GET", `/${c.pageId}/ratings`, {
    fields: "created_time,recommendation_type,review_text,has_rating,rating",
    limit: "50",
  });
  return liste(b)
    .map((r) => {
      const t = r.recommendation_type;
      const rating =
        r.has_rating === true &&
        typeof r.rating === "number" &&
        Number.isInteger(r.rating) &&
        r.rating >= 1 &&
        r.rating <= 5
          ? r.rating
          : null;
      const created = typeof r.created_time === "string" ? r.created_time : "";
      return {
        createdAt: /^\d{4}-\d{2}-\d{2}/.test(created) ? created : "",
        type: t === "positive" || t === "negative" ? t : null,
        rating,
        text: str(r.review_text, 2000),
      } satisfies PageRecommendation;
    })
    .filter((r) => r.createdAt);
}

/** Modifie les infos de la page Facebook (seuls les champs fournis sont envoyés). */
export async function updatePageInfo(
  c: MetaConnection,
  info: { about?: string; phone?: string; website?: string; email?: string; hours?: PageHours },
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<void> {
  const p: Record<string, string> = {};
  if (info.about !== undefined) p.about = info.about;
  if (info.phone !== undefined) p.phone = info.phone;
  if (info.website !== undefined) p.website = info.website;
  if (info.email !== undefined) p.emails = JSON.stringify(info.email ? [info.email] : []);
  if (info.hours !== undefined) p.hours = JSON.stringify(info.hours);
  if (!Object.keys(p).length) return;
  const b = await call(fetcher, c.token, "POST", `/${c.pageId}`, p);
  if (b.success === false) throw new MetaError("Facebook n'a pas enregistré la modification.");
}

/**
 * Texte d'une publication de la page déjà en ligne : `POST /{page_post_id}` (message). Facebook ne l'accepte que pour une
 * publication faite par la même application. Documentation « Pages API › Posts » lue le 28/12/2026.
 */
export async function updateFacebookPost(
  c: MetaConnection,
  postId: string,
  message: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<void> {
  if (!commentId(postId)) throw new MetaError("Publication inconnue chez Meta.");
  const b = await call(fetcher, c.token, "POST", `/${postId}`, { message });
  if (b.success === false) throw new MetaError("Facebook n'a pas enregistré la correction.");
}

/** Retire une publication de la page : `DELETE /{page_post_id}`. Déjà retirée sur Facebook : c'est fait. */
export async function deleteFacebookPost(
  c: MetaConnection,
  postId: string,
  fetcher: MetaFetcher = defaultFetcher(),
): Promise<void> {
  if (!commentId(postId)) throw new MetaError("Publication inconnue chez Meta.");
  try {
    const b = await call(fetcher, c.token, "DELETE", `/${postId}`, {});
    if (b.success === false) throw new MetaError("Facebook n'a pas retiré la publication.");
  } catch (e) {
    if (!(e instanceof MetaError) || !e.gone) throw e;
  }
}

/* ──────────────── Transport fictif (tests, e2e, développement) ──────────────── */

let mockSeq = 1000;
/** Compte, jeton, droits, page et publicité. */
function mockAccount(method: string, p: string, params: URLSearchParams): { status: number; body: unknown } | null {
  if (p === "/oauth/access_token")
    return {
      status: 200,
      body: {
        access_token: `EAAmock${"x".repeat(40)}${params.get("grant_type") ? "long" : "short"}`,
        token_type: "bearer",
        expires_in: 5_184_000,
      },
    };
  if (method === "GET" && p === "/me/adaccounts")
    return {
      status: 200,
      body: { data: [{ id: "act_1234567890", name: "Compte pub de test", currency: "EUR", account_status: 1 }] },
    };
  if (method === "GET" && /^\/act_\d+\/insights$/.test(p)) {
    const range = JSON.parse(params.get("time_range") ?? "{}") as { since?: string; until?: string };
    const out = [];
    for (
      let d = new Date(`${range.since}T12:00:00Z`);
      d <= new Date(`${range.until}T12:00:00Z`);
      d = new Date(d.getTime() + 86_400_000)
    ) {
      const day = d.toISOString().slice(0, 10);
      out.push({ date_start: day, date_stop: day, spend: "12.50", impressions: "1000", clicks: "20", reach: "800" });
    }
    return { status: 200, body: { data: out } };
  }
  if (method === "GET" && p === "/debug_token")
    return { status: 200, body: { data: { is_valid: true, expires_at: 0, data_access_expires_at: 0 } } };
  if (method === "GET" && p === "/me/permissions")
    return { status: 200, body: { data: META_SCOPES.map((permission) => ({ permission, status: "granted" })) } };
  if (method === "GET" && p === "/me/accounts")
    return {
      status: 200,
      body: {
        data: [
          {
            id: "100200300",
            name: "Page de test",
            access_token: `EAAPage${"y".repeat(40)}`,
            instagram_business_account: { id: "17841400000000001", username: "altair_test" },
          },
        ],
      },
    };
  return null;
}

/** Profils, concurrents et commentaires. */
function mockProfile(p: string, fields: string): { status: number; body: unknown } | null {
  if (/^\/\d+$/.test(p) && fields.includes("instagram_business_account"))
    return {
      status: 200,
      body: {
        id: p.slice(1),
        name: "Page de test",
        instagram_business_account: { id: "17841400000000001", username: "altair_test" },
      },
    };
  if (/^\/\d+$/.test(p) && fields.startsWith("username"))
    return {
      status: 200,
      body: {
        username: "altair_test",
        name: "Restaurant de test",
        biography: "Cuisine maison",
        followers_count: 1312,
        media_count: 87,
      },
    };
  if (/^\/\d+$/.test(p) && fields.startsWith("name,about"))
    return {
      status: 200,
      body: {
        name: "Page de test",
        about: "Brasserie de test",
        phone: "+33 1 23 45 67 89",
        website: "https://altair.paris",
        emails: ["contact@example.com"],
        hours: { tue_1_open: "12:00", tue_1_close: "14:30" },
        followers_count: 640,
        link: "https://www.facebook.com/100200300",
      },
    };
  if (fields.startsWith("business_discovery")) {
    const u = /username\(([a-z0-9._]+)\)/.exec(fields)?.[1] ?? "concurrent";
    const n = [...u].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    return {
      status: 200,
      body: {
        business_discovery: {
          username: u,
          followers_count: 500 + (n % 50) * 40,
          media_count: 40 + (n % 30),
          media: {
            data: Array.from({ length: 12 }, (_, i) => ({
              timestamp: new Date(Date.UTC(2026, 11, 19) - i * (2 + (n % 3)) * 86_400_000).toISOString(),
              like_count: 10 + ((n + i * 7) % 40),
              comments_count: (n + i) % 6,
            })),
          },
        },
      },
    };
  }
  if (/\/comments$/.test(p)) {
    const ig = fields.startsWith("id,text");
    const base = Date.UTC(2026, 11, 19, 18);
    const rows = [
      { a: "julie.m", t: "Superbe ! Vous êtes ouverts dimanche midi ?", r: false },
      { a: "marc_75", t: "Le meilleur tartare du quartier 👌", r: true },
    ];
    return {
      status: 200,
      body: {
        data: rows.map((x, i) =>
          ig
            ? {
                id: `1780${p.replace(/\D/g, "").slice(-6)}${i}`,
                text: x.t,
                username: x.a,
                timestamp: new Date(base - i * 3_600_000).toISOString(),
                replies: {
                  data: x.r
                    ? [
                        { username: "altair_test", text: "Merci !", timestamp: new Date(base).toISOString() },
                        { username: x.a, text: "À bientôt", timestamp: new Date(base + 3_600_000).toISOString() },
                      ]
                    : [],
                },
              }
            : {
                id: `${p.split("/")[1]}_${i + 1}`,
                message: x.t,
                from: { name: x.a, id: "9" },
                created_time: new Date(base - i * 3_600_000).toISOString(),
                comments: { data: x.r ? [{ from: { id: "100200300" } }] : [] },
              },
        ),
      },
    };
  }
  return null;
}

/** Publications, réponses et suppressions. */
function mockWrite(
  method: string,
  p: string,
  fields: string,
  body: URLSearchParams,
): { status: number; body: unknown } | null {
  if (method === "POST" && /\/(replies|comments)$/.test(p)) return { status: 200, body: { id: `1781${++mockSeq}` } };
  if (method === "GET" && fields === "status_code") return { status: 200, body: { status_code: "FINISHED" } };
  if (method === "DELETE") return { status: 200, body: { success: true } };
  if (method === "POST" && /^\/\d+(_\d+)?$/.test(p)) return { status: 200, body: { success: true } };
  if (method === "POST" && /\/media$/.test(p)) return { status: 200, body: { id: String(++mockSeq) } };
  if (method === "POST" && /\/media_publish$/.test(p)) return { status: 200, body: { id: `1790000000${++mockSeq}` } };
  if (method === "POST" && /\/photos$/.test(p)) {
    const id = String(++mockSeq);
    return {
      status: 200,
      body: body.get("published") === "false" ? { id } : { id, post_id: `${p.split("/")[1]}_${id}` },
    };
  }
  if (method === "POST" && /\/videos$/.test(p)) return { status: 200, body: { id: String(++mockSeq) } };
  if (method === "POST" && /\/feed$/.test(p)) return { status: 200, body: { id: `${p.split("/")[1]}_${++mockSeq}` } };
  if (method === "POST" && /\/photo_stories$/.test(p))
    return { status: 200, body: { success: true, post_id: `${p.split("/")[1]}_${++mockSeq}` } };
  return null;
}

/** Chiffres et état d'une publication. */
function mockStats(p: string, fields: string, params: URLSearchParams): { status: number; body: unknown } {
  if (/\/insights$/.test(p) && params.get("metric")?.startsWith("views"))
    return {
      status: 200,
      body: {
        data: [
          { name: "views", values: [{ value: 180 }] },
          { name: "reach", values: [{ value: 120 }] },
          { name: "likes", values: [{ value: 14 }] },
          { name: "comments", values: [{ value: 2 }] },
          { name: "shares", values: [{ value: 1 }] },
          { name: "saved", values: [{ value: 3 }] },
        ].filter((x) => params.get("metric")!.split(",").includes(x.name)),
      },
    };
  if (/\/insights$/.test(p))
    return { status: 200, body: { data: [{ name: "post_total_media_view_unique", values: [{ value: 80 }] }] } };
  if (fields === "status") return { status: 200, body: { status: { video_status: "ready" } } };
  if (fields === "permalink")
    return { status: 200, body: { permalink: `https://www.instagram.com/p/test${p.slice(1)}/` } };
  if (fields === "permalink_url")
    return { status: 200, body: { permalink_url: `https://www.facebook.com/${p.slice(1)}` } };
  return {
    status: 200,
    body: {
      shares: { count: 2 },
      comments: { summary: { total_count: 1 } },
      reactions: { summary: { total_count: 9 } },
    },
  };
}

function mockResponse(method: string, url: URL, body: URLSearchParams): { status: number; body: unknown } {
  const p = url.pathname.replace(/^\/v[\d.]+/, "");
  const fields = url.searchParams.get("fields") ?? "";
  const found =
    mockAccount(method, p, url.searchParams) ??
    (method === "GET" ? mockProfile(p, fields) : null) ??
    mockWrite(method, p, fields, body);
  if (found) return found;
  if (method === "GET") return mockStats(p, fields, url.searchParams);
  return { status: 404, body: { error: { message: "Inconnu (transport fictif)" } } };
}

function defaultFetcher(): MetaFetcher {
  if (process.env.ALTAIR_META_TRANSPORT === "mock") {
    return async (url, init) => {
      const { status, body } = mockResponse(init.method, new URL(url), new URLSearchParams(init.body ?? ""));
      return { status, text: async () => JSON.stringify(body) };
    };
  }
  return async (url, init) => {
    const r = await appelExterne(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      signal: AbortSignal.timeout(20_000),
    });
    return { status: r.status, text: () => r.text() };
  };
}
