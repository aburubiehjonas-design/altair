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
  never_synced: "Jamais lu",
  healthy: "En bonne santé",
  stale: "Données anciennes",
  failing: "En erreur, nouvel essai prévu",
  suspended: "En erreur, un essai par jour",
};
export const HEALTH_HELP: Record<Health, string> = {
  not_configured: "Aucun accès n'a été enregistré pour ce service.",
  disabled: "Le service a été déconnecté : son accès est effacé.",
  never_synced: "L'accès est enregistré mais aucune lecture n'a encore réussi.",
  healthy: "La dernière lecture a réussi et elle est récente.",
  stale: "La dernière lecture réussie est trop ancienne : relancez la lecture.",
  failing:
    "La dernière lecture a échoué. ALTAIR réessaiera automatiquement, avec un délai qui s'allonge à chaque échec.",
  suspended:
    "Six essais de suite ont échoué. ALTAIR réessaie une fois par jour : vérifiez l'accès, ou relancez à la main.",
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

/** Nombre d'échecs consécutifs à partir duquel ALTAIR ne réessaie plus qu'une fois par jour (C07-051). */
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
 * puis une fois par jour à partir de MAX_AUTO_FAILURES échecs : une panne d'une nuit chez l'éditeur arrêtait la lecture
 * jusqu'à ce que quelqu'un la relance (C07-051). Sans synchronisation automatique : null.
 */
export function nextSyncAfter(
  now: Date,
  autoSync: boolean,
  intervalHours: number,
  failuresAfterRun: number,
): Date | null {
  if (!autoSync) return null;
  if (failuresAfterRun <= 0) return new Date(now.getTime() + intervalHours * HOUR);
  if (failuresAfterRun >= MAX_AUTO_FAILURES) return new Date(now.getTime() + Math.max(24, intervalHours) * HOUR);
  const minutes = Math.min(FIRST_RETRY_MINUTES * 2 ** (failuresAfterRun - 1), intervalHours * 60);
  return new Date(now.getTime() + minutes * 60_000);
}

/** Panne passagère chez l'éditeur (injoignable, trop de demandes, serveur en erreur) : l'accès n'est pas en cause. */
export const pannePassagere = (status: number | null) =>
  status !== null && (status === INJOIGNABLE || status === 429 || status >= 500);
/** Code des erreurs de réseau, quand l'éditeur n'a pas répondu du tout. */
export const INJOIGNABLE = 0;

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
/** Ce qu'une lecture a rapporté, en français : l'historique montrait « supplier invoice » ou « closures » (C12-147). */
const COUNT_LABEL: Record<string, string> = {
  supplier_invoice: "Factures fournisseurs",
  customer_invoice: "Factures clients",
  transaction: "Transactions bancaires",
  bank_account: "Comptes bancaires",
  closures: "Clôtures lues",
  imported: "Clôtures importées",
  tickets: "Tickets",
};
export const countsText = (counts: Record<string, number>): string =>
  Object.entries(counts)
    .map(([k, n]) => `${COUNT_LABEL[k] ?? k.replace(/_/g, " ")} : ${n}`)
    .join(" · ");
/** Fréquence d'une lecture automatique, en toutes lettres : « toutes les semaine » se lisait dans le choix. */
export function intervalText(hours: number): string {
  if (hours === 1) return "toutes les heures";
  if (hours === 168) return "toutes les semaines";
  if (hours % 24) return `toutes les ${hours} h`;
  return hours === 24 ? "tous les jours" : `tous les ${hours / 24} jours`;
}
export const TRIGGER_LABEL: Record<"manual" | "auto", string> = { manual: "Manuelle", auto: "Automatique" };
