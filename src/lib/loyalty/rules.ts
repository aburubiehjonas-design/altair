/**
 * Règles du programme de fidélité : une récompense toutes les N visites honorées.
 * Solde = visites comptées + ajustements − visites déjà échangées. Tout est en nombres entiers de visites :
 * aucun montant, aucun flottant, rien qui ressemble à une écriture comptable.
 */
import { pluriel } from "@/lib/format/pluriel";

export const MIN_VISITS_PER_REWARD = 2;
export const MAX_VISITS_PER_REWARD = 50;
/** Mouvements montrés sur la fiche client : au-delà, l'écran dit que la liste est coupée. */
export const LOYALTY_HISTORY_MAX = 20;
/** Ajustement manuel borné : corriger une erreur ou ajouter une visite non réservée, pas créer un solde de toutes pièces. */
export const MAX_ADJUSTMENT = 20;
/** Statuts de réservation qui comptent comme une visite. */
export const VISIT_STATUSES = ["arrivee", "terminee"] as const;

export interface LoyaltyCounts {
  /** Visites honorées depuis le début du programme. */
  visits: number;
  /** Somme signée des ajustements manuels. */
  adjustments: number;
  /** Visites retirées par les récompenses remises (nombre positif). */
  consumed: number;
}

export interface LoyaltyState {
  balance: number;
  /** Récompenses disponibles maintenant. */
  available: number;
  /** Visites accumulées vers la prochaine récompense (0 à N − 1). */
  progress: number;
  /** Visites encore nécessaires pour la prochaine récompense. */
  toNext: number;
}

export function loyaltyState(c: LoyaltyCounts, visitsPerReward: number): LoyaltyState {
  if (
    !Number.isInteger(visitsPerReward) ||
    visitsPerReward < MIN_VISITS_PER_REWARD ||
    visitsPerReward > MAX_VISITS_PER_REWARD
  )
    throw new RangeError("Nombre de visites par récompense invalide.");
  for (const v of [c.visits, c.adjustments, c.consumed])
    if (!Number.isInteger(v)) throw new RangeError("Compteur de fidélité non entier.");
  const balance = c.visits + c.adjustments - c.consumed;
  const usable = Math.max(balance, 0);
  const available = Math.floor(usable / visitsPerReward);
  const progress = usable % visitsPerReward;
  return { balance, available, progress, toNext: visitsPerReward - progress };
}

/** « 3 / 10 visites » ou « 1 récompense disponible ». */
export function loyaltySummary(s: LoyaltyState, visitsPerReward: number): string {
  const next = `${s.progress} / ${visitsPerReward} visite${visitsPerReward > 1 ? "s" : ""} vers la prochaine`;
  return s.available > 0
    ? `${s.available} récompense${s.available > 1 ? "s" : ""} disponible${s.available > 1 ? "s" : ""} · ${next}`
    : next;
}

/**
 * Venues d'un membre en une phrase. Un tampon est une visite : « 0 visite · 3 tampons » faisait croire que le client n'était
 * jamais venu (C04-265).
 */
export function memberVisits(visits: number, adjustments: number): string {
  if (adjustments < 0)
    return `${pluriel(visits, "visite")} · ${pluriel(-adjustments, "visite retirée", "visites retirées")}`;
  const total = visits + adjustments;
  if (!total) return "Carte prise, pas encore de visite";
  if (!adjustments) return pluriel(total, "visite");
  if (!visits) return pluriel(total, "visite tamponnée", "visites tamponnées");
  return `${pluriel(total, "visite")}, dont ${adjustments} par tampon`;
}
