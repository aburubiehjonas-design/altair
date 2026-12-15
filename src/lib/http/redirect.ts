/**
 * Redirection vers une page du site par un chemin relatif (« /login », « /reserver/… »).
 *
 * `new URL(chemin, req.url)` prend l'adresse d'écoute du serveur autonome (http://0.0.0.0:3000), pas celle du site :
 * derrière le proxy, le navigateur était renvoyé vers 0.0.0.0 (audit du code, v0.467). Un en-tête Location relatif est
 * résolu par le navigateur sur l'adresse qu'il affiche (RFC 9110 §10.2.2), quel que soit le proxy.
 */
export function redirectTo(path: string, status: 301 | 302 | 303 | 307 | 308 = 302, headers: Record<string, string> = {}): Response {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("redirectTo : chemin interne attendu (« /… »).");
  return new Response(null, { status, headers: { Location: path, ...headers } });
}
