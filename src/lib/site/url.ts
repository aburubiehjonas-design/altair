/** Adresse publique du site (APP_URL en production), pour les liens canoniques, le plan du site et les aperçus de partage. */
export const siteUrl = (): string => (process.env.APP_URL ?? "https://altair.klencio.fr").replace(/\/$/, "");
