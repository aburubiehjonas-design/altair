import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { RETURN_MAX } from "@/lib/auth/return-path";
import { openTarget } from "@/lib/notify/notification-href";

/**
 * Lien d'un e-mail de notification pour une personne de plusieurs sociétés (tour 2 du chantier 16) : l'adresse de la page
 * est gardée telle quelle (l'application du téléphone la reconnaît), avec « soc=<société>.<clé> ». La clé (HMAC-SHA256,
 * dérivée de ALTAIR_ENCRYPTION_KEY) prouve que le lien vient d'ALTAIR : un e-mail s'ouvre depuis un autre site, où le
 * changement de société est refusé sans elle. Elle ne donne aucun accès : il faut la session d'un membre de la société.
 */
export const COMPANY_PARAM = "soc";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const VALUE = new RegExp(`^(${UUID})\\.([A-Za-z0-9_-]{22})$`, "i");

const FALLBACK = Symbol.for("altair.company-link.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };
function secret(): Buffer {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:company-link:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}
export const companyKey = (organizationId: string): string =>
  createHmac("sha256", secret()).update(organizationId.toLowerCase()).digest("base64url").slice(0, 22);

export function companyKeyValid(organizationId: string, key: string | null): boolean {
  const want = Buffer.from(companyKey(organizationId)),
    got = Buffer.from(key ?? "");
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Paramètre ajouté avant l'ancre (« #interventions ») : après elle, il ne partirait jamais au serveur. */
const linkWith = (link: string, param: string): string => {
  const [page = "", ...anchor] = link.split("#");
  return `${page}${page.includes("?") ? "&" : "?"}${param}${anchor.length ? `#${anchor.join("#")}` : ""}`;
};

/** Récrit les adresses d'ALTAIR d'un texte ; accueil et liens à jeton (« #jeton= ») laissés tels quels. */
function eachLink(text: string, appUrl: string, param: (link: string) => string | null): string {
  if (!appUrl) return text;
  const base = appUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${base}/[^\\s<>"]*`, "g"), (url) => {
    // Ponctuation de la phrase, pas de l'adresse.
    const end = /[.,;:!?)»]*$/.exec(url)![0];
    const link = url.slice(0, url.length - end.length);
    const add = link.includes("#jeton=") || link.length <= appUrl.length + 1 ? null : param(link);
    return add ? linkWith(link, add) + end : url;
  });
}

/** Texte d'un e-mail : chaque page d'ALTAIR y ouvre d'abord la société de l'alerte. */
export const linksToCompany = (text: string, appUrl: string, organizationId: string): string =>
  eachLink(text, appUrl, () => `${COMPANY_PARAM}=${organizationId}.${companyKey(organizationId)}`);

/** Texte d'un e-mail d'alerte : ouvrir la page de l'alerte la marque comme lue dans la cloche (tour 29). */
export const NOTICE_PARAM = "avis";
export function linksToNotice(text: string, appUrl: string, href: string, noticeId: string): string {
  const page = appUrl + href.split(/[?#]/)[0]!;
  return eachLink(text, appUrl, (link) => (link.split(/[?#]/)[0] === page ? `${NOTICE_PARAM}=${noticeId}` : null));
}
const NOTICE = new RegExp(`^${UUID}$`, "i");

/**
 * Page demandée avec « soc= » ou « avis= » : adresse qui change de société, marque l'alerte comme lue, puis ouvre la page.
 * Null si aucun des deux n'est lisible.
 */
export function companySwitchUrl(pathname: string, params: URLSearchParams): string | null {
  const m = VALUE.exec(params.get(COMPANY_PARAM) ?? "");
  const asked = params.get(NOTICE_PARAM) ?? "";
  const notice = NOTICE.test(asked) ? asked : null;
  if (!m && !notice) return null;
  const rest = new URLSearchParams(params);
  if (m) rest.delete(COMPANY_PARAM);
  if (notice) rest.delete(NOTICE_PARAM);
  const vers = `${pathname}${rest.size ? `?${rest}` : ""}`;
  return `/api/notifications/ouvrir?${new URLSearchParams({
    ...(m ? { societe: m[1]!, cle: m[2]! } : {}),
    ...(notice ? { avis: notice } : {}),
    vers,
  })}`;
}

/**
 * Retour après connexion : la page de connexion n'accepte qu'un chemin simple et court (`RETURN_MAX`), sans paramètre. L'adresse
 * complète y est donc encodée, avec l'alerte à marquer comme lue s'il reste la place. Sans société (`null`) : « - ».
 * Trop long : null, la page s'ouvre alors sans ses paramètres, dans la dernière société utilisée.
 */
export function companyReturnPath(organizationId: string | null, to: string, notice?: string | null): string | null {
  const at = organizationId ? `${organizationId}/${companyKey(organizationId)}` : "-/-";
  const asked = notice && NOTICE.test(notice) ? [linkWith(to, `${NOTICE_PARAM}=${notice}`), to] : [to];
  const paths = asked.map((x) => `/notifications/ouvrir/${at}/${Buffer.from(x).toString("base64url")}`);
  return paths.find((x) => x.length <= RETURN_MAX) ?? null;
}

/** Page demandée sans session, avec ses paramètres (« ?d= », « ?e= ») quand elle en a. */
export function pageReturnPath(path: string, search: string | null): string {
  const q = new URLSearchParams(search ?? "");
  q.delete("_rsc"); // ajouté par Next pour ses propres requêtes
  return (q.size && companyReturnPath(null, `${path}?${q}`)) || path;
}

/** Page et alerte encodées par `companyReturnPath`. */
export function returnTarget(encoded: string): { to: string; notice: string | null } {
  const u = new URL(openTarget(Buffer.from(encoded, "base64url").toString("utf8")), "https://altair.invalid");
  const notice = u.searchParams.get(NOTICE_PARAM);
  if (!notice || !NOTICE.test(notice)) return { to: u.pathname + u.search + u.hash, notice: null };
  u.searchParams.delete(NOTICE_PARAM);
  return { to: u.pathname + u.search + u.hash, notice };
}

/**
 * Connexion réussie : page simple encodée avec ses paramètres (ni société, ni alerte), ouverte sans passer par
 * `/notifications/ouvrir`. Ce détour montrait un instant le cadre de gestion à un salarié (appli Planning, tour 41).
 */
export function directReturn(path: string | null): string | null {
  const encoded = path && /^\/notifications\/ouvrir\/-\/-\/([A-Za-z0-9_-]+)$/.exec(path)?.[1];
  if (!encoded) return path;
  const { to, notice } = returnTarget(encoded);
  return notice ? path : to;
}

/**
 * Endroit de la page (« #a-declarer ») d'une alerte touchée sans session (C16-361). Le navigateur ne l'envoie jamais au serveur :
 * la page de connexion le lit dans sa propre adresse et le rend ici. Un jeton (« #jeton= ») n'est jamais repris.
 */
export function withAnchor(path: string | null, anchor: unknown): string | null {
  if (!path || typeof anchor !== "string" || !/^#[A-Za-z0-9_-]{1,80}$/.test(anchor)) return path;
  const m = /^(\/notifications\/ouvrir\/[^/]+\/[^/]+\/)([A-Za-z0-9_-]+)$/.exec(path);
  if (!m) return path.includes("#") ? path : path + anchor;
  const to = Buffer.from(m[2]!, "base64url").toString("utf8");
  return to.includes("#") ? path : m[1]! + Buffer.from(to + anchor).toString("base64url");
}
