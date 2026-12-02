import { unstable_rethrow } from "next/navigation";

/** Une ressource absente ou hors de l'organisation : rien n'est modifié, aucune page d'erreur. */
export const isMissingResource = (e: unknown) => e instanceof Error && /introuvable/i.test(e.message);

/**
 * Enveloppe d'une action de formulaire sans retour (bouton simple) : une ressource introuvable n'est pas une panne.
 * Elle est journalisée en une ligne, sans pile, au lieu d'une erreur 500. Les redirections et les vraies pannes passent.
 */
export async function quietAction(label: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (e) {
    unstable_rethrow(e);
    if (isMissingResource(e)) {
      console.warn(`[action:${label}] refusée : ressource introuvable`);
      return;
    }
    // Écriture dans un mois clôturé (FIN-004) : refus attendu, rien n'est modifié, pas une panne.
    if (e instanceof Error && e.name === "PeriodClosedError") {
      console.warn(`[action:${label}] refusée : mois clôturé`);
      return;
    }
    throw e;
  }
}
