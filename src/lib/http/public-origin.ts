/**
 * Adresse publique du site (liens des QR codes, e-mails, PDF) : APP_URL, sinon https://ALTAIR_DOMAIN, sinon l'en-tête
 * de la requête. Une variable vide compte comme absente : en production docker-compose passe `APP_URL=""` quand elle
 * n'est pas réglée, ce qui donnait des liens relatifs (« /tablette?code=… ») inutilisables dans un QR code.
 */
export function publicOrigin(
  h: { get(name: string): string | null },
  env: Record<string, string | undefined> = process.env,
): string {
  const app = env.APP_URL?.trim().replace(/\/$/, "");
  if (app) return app;
  const domain = env.ALTAIR_DOMAIN?.trim();
  if (domain && /^[a-z0-9.-]+$/i.test(domain)) return `https://${domain}`;
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
