import type { OfflineAction } from "@/lib/haccp/offline-actions";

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

/**
 * Attente avant de reprendre un envoi coupé en route alors que l'appareil se dit toujours connecté (tour 26) : 5, 10, 20 puis
 * 40 secondes. Ensuite `null` : l'essai de chaque minute suffit. Avant, un Wi-Fi hésitant faisait patienter une minute à
 * chaque coupure, et l'équipe partait avec des saisies encore sur l'appareil.
 */
export const attenteReprise = (essais: number): number | null => (essais < 4 ? 5000 * 2 ** essais : null);

/** Où en est l'envoi, en clair. Sans réseau, on ne promet rien avant son retour ; avec réseau, on ne dit pas qu'il manque. */
export const etatEnvoi = (sansReseau: boolean, enCours: boolean): string =>
  sansReseau ? "envoi dès le retour du réseau." : enCours ? "envoi en cours…" : "nouvel essai dans un instant.";

/**
 * La session est finie : ALTAIR vient d'ouvrir la connexion ou l'appairage. L'envoi s'arrête là, sans reprise ; la saisie
 * suivante partait depuis l'écran de connexion et faisait revenir l'équipe dans un autre module.
 */
export const envoiRedirige = (e: unknown): boolean =>
  String((e as { digest?: unknown } | null)?.digest ?? "").startsWith("NEXT_REDIRECT");
