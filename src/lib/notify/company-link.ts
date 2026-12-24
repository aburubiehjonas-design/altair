import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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

/** Texte d'un e-mail : chaque page d'ALTAIR y ouvre d'abord la société de l'alerte. Liens à jeton (« # ») laissés tels quels. */
export function linksToCompany(text: string, appUrl: string, organizationId: string): string {
  if (!appUrl) return text;
  const base = appUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${base}/[^\\s<>"]*`, "g"), (url) => {
    // Ponctuation de la phrase, pas de l'adresse.
    const end = /[.,;:!?)»]*$/.exec(url)![0];
    const link = url.slice(0, url.length - end.length);
    if (link.includes("#") || link.length <= appUrl.length + 1) return url;
    return `${link}${link.includes("?") ? "&" : "?"}${COMPANY_PARAM}=${organizationId}.${companyKey(organizationId)}${end}`;
  });
}

/** Page demandée avec « soc= » : adresse qui change de société puis ouvre la page, ou null (paramètre absent ou illisible). */
export function companySwitchUrl(pathname: string, params: URLSearchParams): string | null {
  const m = VALUE.exec(params.get(COMPANY_PARAM) ?? "");
  if (!m) return null;
  const rest = new URLSearchParams(params);
  rest.delete(COMPANY_PARAM);
  const vers = `${pathname}${rest.size ? `?${rest}` : ""}`;
  return `/api/notifications/ouvrir?${new URLSearchParams({ societe: m[1]!, cle: m[2]!, vers })}`;
}

/**
 * Retour après connexion : la page de connexion n'accepte qu'un chemin simple de 200 caractères, sans paramètre. Trop long :
 * null, la page s'ouvre alors dans la dernière société utilisée.
 */
export function companyReturnPath(organizationId: string, to: string): string | null {
  const path = `/notifications/ouvrir/${organizationId}/${companyKey(organizationId)}/${Buffer.from(to).toString("base64url")}`;
  return path.length <= 200 ? path : null;
}
export const returnTarget = (encoded: string): string => openTarget(Buffer.from(encoded, "base64url").toString("utf8"));
