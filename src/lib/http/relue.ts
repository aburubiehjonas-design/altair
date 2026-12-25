import { createHash } from "node:crypto";

/**
 * Image privée que le navigateur garde sans pouvoir la montrer seul (C13-148) : il redemande à chaque affichage, le serveur
 * vérifie la connexion puis répond « inchangée » (304) sans renvoyer l'image. Une session fermée ou expirée n'ouvre plus rien.
 */
export function imageRelue(req: Request, data: Uint8Array, mime: string): Response {
  const etag = `"${createHash("sha256").update(data).digest("base64url").slice(0, 27)}"`;
  const headers = { ETag: etag, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
  // nginx compresse parfois et rend l'empreinte « faible » (W/) : la même image reste reconnue.
  const known = req.headers.get("if-none-match")?.split(",") ?? [];
  if (known.some((k) => k.trim().replace(/^W\//, "") === etag)) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(data), { headers: { ...headers, "Content-Type": mime } });
}
