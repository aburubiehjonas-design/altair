import { NextResponse, type NextRequest } from "next/server";

/**
 * Redirection vers une page du site par un chemin relatif (« /login », « /reserver/… »).
 *
 * `new URL(chemin, req.url)` prend l'adresse d'écoute du serveur autonome (http://0.0.0.0:3000), pas celle du site :
 * derrière le proxy, le navigateur était renvoyé vers 0.0.0.0 (audit du code, v0.467). Un en-tête Location relatif est
 * résolu par le navigateur sur l'adresse qu'il affiche (RFC 9110 §10.2.2), quel que soit le proxy.
 */
export function redirectTo(
  path: string,
  status: 301 | 302 | 303 | 307 | 308 = 302,
  headers: Record<string, string> = {},
): Response {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("redirectTo : chemin interne attendu (« /… »).");
  return new Response(null, { status, headers: { Location: path, ...headers } });
}

/**
 * Redirection depuis le proxy (src/proxy.ts, middleware de Next.js), vers un chemin interne.
 *
 * Ne JAMAIS y utiliser `redirectTo` : Next.js relit l'en-tête Location d'une réponse du proxy avec `new URL(location)`,
 * sans base ; un chemin relatif y lève « Invalid URL » et la page répond 500 « Internal Server Error » (écran blanc des
 * applications des stores après la connexion, refus Apple 2.1(a) du 16/12/2026, v0.471 → v0.499). Ici l'adresse est
 * construite sur celle de la requête puis Next.js la remet lui-même en chemin relatif (même hôte) : le navigateur ne voit
 * jamais l'adresse d'écoute du serveur (0.0.0.0).
 */
export function proxyRedirectTo(
  request: NextRequest,
  path: string,
  status: 301 | 302 | 303 | 307 | 308 = 302,
): NextResponse {
  if (!path.startsWith("/") || path.startsWith("//"))
    throw new Error("proxyRedirectTo : chemin interne attendu (« /… »).");
  const target = request.nextUrl.clone();
  const [pathname, search = ""] = path.split("?", 2) as [string, string?];
  target.pathname = pathname;
  target.search = search ? `?${search}` : "";
  return NextResponse.redirect(target, status);
}
