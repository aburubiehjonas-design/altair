import type { OfflineAction } from "@/lib/haccp/offline-actions";
import type { OfflineBatch } from "@/lib/haccp/offline-queue";

/** Ancienneté acceptée au retour du réseau pour toute l'équipe ; au-delà, un responsable HACCP seulement. */
export const OFFLINE_MAX_HOURS = 12;
/** On prévient quatre heures avant la limite. */
const PREVENIR_APRES_HEURES = 8;
const HEURE = 3_600_000;

/**
 * Heure limite d'envoi des saisies gardées (appli HACCP, tour 18), quand la plus ancienne approche des 12 heures. Avant,
 * rien ne le disait : les relevés d'une journée sans réseau étaient refusés le lendemain matin. `null` : rien à signaler.
 */
export function limiteEnvoi(dates: readonly string[], now: number): number | null {
  const plusAncienne = Math.min(...dates.map((d) => Date.parse(d)).filter((d) => !Number.isNaN(d)));
  if (!Number.isFinite(plusAncienne) || now - plusAncienne < PREVENIR_APRES_HEURES * HEURE) return null;
  return plusAncienne + OFFLINE_MAX_HOURS * HEURE;
}

/** Suite de mesures à garder dans l'ordre : le refroidissement concerné, sinon `null`. */
export const suiteDe = (a: OfflineAction): string | null =>
  a.payload.kind === "refroidissement" ? a.payload.coolingId : null;

/** Nombre de saisies encore à envoyer sur cet appareil (relevés, nettoyages, listes, huiles, refroidissements). */
export const resteAEnvoyer = (actions: readonly OfflineAction[], tournees: readonly OfflineBatch[]): number =>
  actions.length + tournees.reduce((n, b) => n + b.entries.length, 0);
