import { nomSur } from "@/lib/files/nom-fichier";

/** Réponses « fichier » du module Administratif : jamais en cache, type imposé, nom d'origine gardé (accents compris). */
export const textResponse = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

export function fileResponse(
  body: Uint8Array | ReadableStream<Uint8Array>,
  givenName: string,
  mime: string,
  disposition: "inline" | "attachment" = "inline",
) {
  const fileName = nomSur(givenName, mime);
  const ascii = fileName
    .normalize("NFD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\]/g, "_");
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `${disposition}; filename="${ascii || "document"}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
