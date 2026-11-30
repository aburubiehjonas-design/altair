/** Adresse IP du client (premier élément de `x-forwarded-for`, posé par le proxy), ou null. Journal des téléchargements (ADR-096). */
export function requestIp(req: Request): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}
