/**
 * Annulation par le client depuis le lien de ses e-mails (v0.171). Fonctions pures partagées par le service et la page publique.
 * Règle : réservation « à confirmer » ou « confirmée », annulation en ligne activée par l'établissement, et au moins
 * `minutes` avant l'heure de la réservation. Après ce délai, le client appelle le restaurant.
 */
export const SELF_CANCEL_DEFAULT_MINUTES = 120;
export const MANAGE_TOKEN_RE = /^[0-9a-f]{64}$/;

export type SelfCancelState =
  | { canCancel: true; deadline: Date }
  | { canCancel: false; reason: "deja_annulee" | "passee" | "desactivee" | "trop_tard"; deadline: Date | null };

export function selfCancelState(
  r: { status: string; startsAt: Date },
  settings: { enabled: boolean; minutes: number },
  now: Date,
): SelfCancelState {
  if (r.status === "annulee") return { canCancel: false, reason: "deja_annulee", deadline: null };
  if (!["en_attente", "confirmee"].includes(r.status) || r.startsAt.getTime() <= now.getTime())
    return { canCancel: false, reason: "passee", deadline: null };
  const deadline = new Date(r.startsAt.getTime() - settings.minutes * 60_000);
  if (!settings.enabled) return { canCancel: false, reason: "desactivee", deadline };
  if (now.getTime() > deadline.getTime()) return { canCancel: false, reason: "trop_tard", deadline };
  return { canCancel: true, deadline };
}

export const SELF_CANCEL_MESSAGES: Record<Exclude<SelfCancelState, { canCancel: true }>["reason"], string> = {
  deja_annulee: "Cette réservation est annulée.",
  passee: "Cette réservation n'est plus modifiable en ligne.",
  desactivee: "Pour annuler, contactez directement le restaurant.",
  trop_tard: "Le délai d'annulation en ligne est passé : contactez directement le restaurant.",
};

/** Statut dit au client : « À confirmer » ou « Non venue » sont des mots de l'équipe (il croyait devoir confirmer lui-même). */
export function clientStatus(status: string, over = false): string {
  if (status === "en_attente")
    return over ? "Passée, sans réponse du restaurant" : "En attente de la réponse du restaurant";
  if (status === "annulee") return "Annulée";
  return status === "confirmee" ? "Confirmée" : "Passée";
}

/** Adresse publique du site ; null si elle n'est pas configurée (APP_URL ou ALTAIR_DOMAIN). */
export const siteBase = (env: NodeJS.ProcessEnv = process.env) =>
  env.APP_URL
    ? env.APP_URL.replace(/\/$/, "")
    : env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)
      ? `https://${env.ALTAIR_DOMAIN}`
      : null;

/** Lien personnel du client ; null si l'adresse publique du site n'est pas configurée. */
export function manageLink(token: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = siteBase(env);
  return base && token && MANAGE_TOKEN_RE.test(token) ? `${base}/ma-reservation/${token}` : null;
}

/** Lien de la page de réservation du restaurant, à partir du jeton rendu par `openBookingToken` (page vraiment ouverte). */
export function bookingLink(token: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = siteBase(env);
  return base && token ? `${base}/reserver/${token}` : null;
}
