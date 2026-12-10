const FALLBACK = "https://altair.klencio.fr";

/**
 * Adresse publique du site (APP_URL en production), pour les liens canoniques, le plan du site et les aperçus de partage.
 * APP_URL peut être vide (« APP_URL: ${APP_URL:-} » dans docker-compose) ou mal saisie : on retombe alors sur l'adresse
 * connue au lieu de laisser `new URL("")` faire tomber toutes les pages publiques (v0.314).
 */
export const siteUrl = (): string => {
  const raw = (process.env.APP_URL ?? "").trim();
  if (!raw) return FALLBACK;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : FALLBACK;
  } catch {
    return FALLBACK;
  }
};
