/**
 * Santé d'une connexion ALTAIR Connect et calendrier de la synchronisation automatique (fonctions pures, sans base).
 * Règle : une connexion n'est « en bonne santé » que si un appel réel a réussi récemment. Rien n'est supposé.
 */

export type ConnectionStatus = "not_configured" | "pending_verification" | "connected" | "error" | "disabled";
export type Health = "not_configured" | "disabled" | "never_synced" | "healthy" | "stale" | "failing" | "suspended";
export type SyncOutcome = "success" | "partial" | "error";

export const HEALTH_LABEL: Record<Health, string> = {
  not_configured: "Non connecté",
  disabled: "Déconnecté",
  never_synced: "Jamais synchronisé",
  healthy: "En bonne santé",
  stale: "Données anciennes",
  failing: "En erreur, nouvel essai prévu",
  suspended: "En erreur, reprise suspendue",
};
export const HEALTH_HELP: Record<Health, string> = {
  not_configured: "Aucun accès n'a été enregistré pour ce service.",
  disabled: "Le service a été déconnecté : accès et données lues effacés.",
  never_synced: "L'accès est enregistré mais aucune lecture n'a encore réussi.",
  healthy: "La dernière lecture a réussi et elle est récente.",
  stale: "La dernière lecture réussie est trop ancienne : lancez une synchronisation.",
  failing:
    "La dernière lecture a échoué. ALTAIR réessaiera automatiquement, avec un délai qui s'allonge à chaque échec.",
  suspended:
    "Après 6 échecs consécutifs, la synchronisation automatique est suspendue : corrigez l'accès puis relancez à la main.",
};
export const HEALTH_TONE: Record<Health, "success" | "warning" | "danger" | "neutral"> = {
  not_configured: "neutral",
  disabled: "neutral",
  never_synced: "warning",
  healthy: "success",
  stale: "warning",
  failing: "danger",
  suspended: "danger",
};

/** Nombre d'échecs consécutifs au-delà duquel la synchronisation automatique s'arrête (plus de nouvel essai). */
export const MAX_AUTO_FAILURES = 6;
/** Premier délai avant un nouvel essai après un échec (minutes), doublé à chaque échec, plafonné à l'intervalle normal. */
export const FIRST_RETRY_MINUTES = 15;
/** Sans synchronisation automatique, une lecture de plus de 7 jours est jugée ancienne. */
export const MANUAL_STALE_HOURS = 7 * 24;
export const MIN_INTERVAL_HOURS = 1;
export const MAX_INTERVAL_HOURS = 168;

export interface ConnectionState {
  status: ConnectionStatus;
  hasSecret: boolean;
  lastSyncAt: Date | null;
  autoSync: boolean;
  syncIntervalHours: number;
  consecutiveFailures: number;
}

const HOUR = 3_600_000;

/** Santé affichée pour une connexion (null = aucune ligne en base). */
export function connectionHealth(c: ConnectionState | null, now: Date): Health {
  if (!c || c.status === "not_configured") return "not_configured";
  if (c.status === "disabled" || !c.hasSecret) return c.status === "disabled" ? "disabled" : "not_configured";
  if (c.consecutiveFailures >= MAX_AUTO_FAILURES) return "suspended";
  if (c.status === "error" || c.consecutiveFailures > 0) return "failing";
  if (!c.lastSyncAt) return "never_synced";
  const limit = c.autoSync ? 2 * c.syncIntervalHours : MANUAL_STALE_HOURS;
  return now.getTime() - c.lastSyncAt.getTime() > limit * HOUR ? "stale" : "healthy";
}

/**
 * Prochaine lecture automatique après une lecture terminée.
 * Succès (complet ou partiel) : maintenant + intervalle. Échec : 15 min, 30 min, 1 h, 2 h… (plafonné à l'intervalle),
 * puis null (suspendue) à partir de MAX_AUTO_FAILURES échecs consécutifs. Sans synchronisation automatique : null.
 */
export function nextSyncAfter(
  now: Date,
  autoSync: boolean,
  intervalHours: number,
  failuresAfterRun: number,
): Date | null {
  if (!autoSync) return null;
  if (failuresAfterRun <= 0) return new Date(now.getTime() + intervalHours * HOUR);
  if (failuresAfterRun >= MAX_AUTO_FAILURES) return null;
  const minutes = Math.min(FIRST_RETRY_MINUTES * 2 ** (failuresAfterRun - 1), intervalHours * 60);
  return new Date(now.getTime() + minutes * 60_000);
}

/** Résultat global d'une lecture faite catégorie par catégorie. */
export function syncOutcome(parts: readonly { error: string | null }[]): SyncOutcome {
  if (!parts.length) return "error";
  const ok = parts.filter((p) => !p.error).length;
  if (ok === parts.length) return "success";
  return ok ? "partial" : "error";
}

export function isValidInterval(h: number): boolean {
  return Number.isInteger(h) && h >= MIN_INTERVAL_HOURS && h <= MAX_INTERVAL_HOURS;
}

export const OUTCOME_LABEL: Record<SyncOutcome, string> = { success: "Réussie", partial: "Partielle", error: "Échec" };
export const TRIGGER_LABEL: Record<"manual" | "auto", string> = { manual: "Manuelle", auto: "Automatique" };
