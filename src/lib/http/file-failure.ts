import { DomainError } from "@/lib/errors";

const code = (e: unknown) => (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;

/**
 * Fichier ou image que l'on n'a pas pu lire. Refus ou identifiant mal écrit : 404, comme avant. Panne chez nous : 503 noté au
 * journal, au lieu d'un « introuvable » qui fait croire que le fichier a été effacé (C04-122).
 */
export function fileFailure(e: unknown, scope: string, missing: string): Response {
  if (e instanceof DomainError || code(e) === "22P02") return new Response(missing, { status: 404 });
  console.error(`[${scope}]`, e);
  return new Response("Momentanément indisponible : réessayez dans un instant.", {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "60" },
  });
}
