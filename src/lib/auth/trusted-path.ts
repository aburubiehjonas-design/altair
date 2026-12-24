/**
 * Chemin de la requête transmis par le proxy aux gardes de page (double authentification imposée, pages de tablette,
 * journal des consultations). L'en-tête est signé (HMAC-SHA256) : une valeur fournie par le navigateur, ou une requête
 * qui n'est pas passée par le proxy, n'est jamais crue. Sans signature valide, le chemin est vide, donc refusé.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const PATH_HEADER = "x-altair-path";
/** « ?mode=… » de la page, réécrit par le proxy : sert seulement à revenir sur la même page (C01-092). */
export const SEARCH_HEADER = "x-altair-search";
export const PATH_SIG_HEADER = "x-altair-path-sig";

const FALLBACK = Symbol.for("altair.trusted-path.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };

/** Secret de signature : dérivé de la clé de chiffrement, sinon un secret aléatoire propre au processus. */
function secret(env: Record<string, string | undefined> = process.env): Buffer {
  const hex = env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:trusted-path:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}

export function signPath(path: string, nonce: string, env?: Record<string, string | undefined>): string {
  return createHmac("sha256", secret(env)).update(`${nonce}\n${path}`).digest("base64url");
}

/** Chemin vérifié, ou "" si l'en-tête est absent, falsifié ou non signé. */
export function verifiedPath(get: (name: string) => string | null, env?: Record<string, string | undefined>): string {
  const path = get(PATH_HEADER),
    sig = get(PATH_SIG_HEADER),
    nonce = get("x-nonce");
  if (!path || !sig || !nonce) return "";
  const want = Buffer.from(signPath(path, nonce, env));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? path : "";
}
