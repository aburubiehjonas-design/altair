/**
 * Adresse IP du client d'après `x-forwarded-for`. Nginx remplace cet en-tête par `$remote_addr` (deploy/install-shared.sh) ;
 * on lit quand même le DERNIER élément, celui ajouté par le proxy, pour qu'un en-tête envoyé par le client ne puisse jamais
 * choisir l'adresse comptée par les limites d'essais (défense en profondeur, audit sécurité du 17/12/2026).
 */
export function clientIpFrom(forwardedFor: string | null | undefined): string | null {
  return forwardedFor?.split(",").at(-1)?.trim() || null;
}

/** Adresse IP du client, ou null. Journal des téléchargements (ADR-096), limites d'essais. */
export function requestIp(req: Request): string | null {
  return clientIpFrom(req.headers.get("x-forwarded-for"));
}
