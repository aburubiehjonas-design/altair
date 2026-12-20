import { BRAND_URL } from "@/lib/brand";

/** Adresse officielle d'ALTAIR depuis le 12/12/2026 (v0.342), tirée de src/lib/brand.ts. */
export const OFFICIAL_URL = BRAND_URL;
const FALLBACK = OFFICIAL_URL;

/**
 * Anciennes adresses d'ALTAIR, encore servies par le serveur : un visiteur de navigateur sans session y est renvoyé
 * (301) vers l'adresse officielle. Les applications des stores (qui ont altair.klencio.fr inscrit dans leur code), les
 * comptes déjà connectés et les tablettes déjà appairées y restent, pour ne rien casser (voir `legacyRedirect`).
 */
export const LEGACY_HOSTS: readonly string[] = ["altair.klencio.fr"];

/**
 * Adresse publique du site (APP_URL en production), pour les liens canoniques, le plan du site et les aperçus de partage.
 * APP_URL peut être vide (« APP_URL: ${APP_URL:-} » dans docker-compose) ou mal saisie : on retombe alors sur l'adresse
 * connue au lieu de laisser `new URL("")` faire tomber toutes les pages publiques (v0.314).
 */
export const siteUrl = (): string => {
  const raw = (process.env.APP_URL ?? "").trim();
  if (!raw) return FALLBACK;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : FALLBACK;
  } catch {
    return FALLBACK;
  }
};

/**
 * Redirection d'une ancienne adresse vers l'adresse officielle (v0.342), ou null.
 * Seulement : une lecture (GET/HEAD), sur une ancienne adresse, d'un navigateur qui n'est pas une application des stores
 * et n'a ni session ni tablette appairée (témoins liés à l'adresse : les perdre déconnecterait le compte ou désappairerait
 * la tablette). Rien ne se passe tant que l'adresse officielle (APP_URL) est encore l'ancienne.
 */
export function legacyRedirect(
  req: { method: string; host: string | null; pathAndQuery: string; isStoreApp: boolean; hasSession: boolean },
  target: string = siteUrl(),
): string | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (req.isStoreApp || req.hasSession) return null;
  const host = (req.host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (!LEGACY_HOSTS.includes(host)) return null;
  let official: URL;
  try {
    official = new URL(target);
  } catch {
    return null;
  }
  if (LEGACY_HOSTS.includes(official.hostname) || official.hostname === host) return null;
  const path = req.pathAndQuery.startsWith("/") ? req.pathAndQuery : `/${req.pathAndQuery}`;
  return `${official.origin}${path}`;
}
