import { unstable_rethrow } from "next/navigation";
import { DomainError, isMalformedId } from "@/lib/errors";

/**
 * Une ressource absente ou hors de l'organisation : rien n'est modifié, aucune page d'erreur.
 * Reconnue par son code (ARC-10), jamais par le texte du message.
 */
export const isMissingResource = (e: unknown) =>
  (e instanceof DomainError && e.code === "introuvable") || isMalformedId(e);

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
    if (e instanceof DomainError && e.code === "mois_clos") {
      console.warn(`[action:${label}] refusée : mois clôturé`);
      return;
    }
    // Refus métier (droit, établissement d'un autre restaurant, champ obligatoire absent d'un envoi fabriqué, K-864) :
    // rien n'est modifié, le bouton ne mène pas à une page d'erreur.
    if (e instanceof DomainError) {
      console.warn(`[action:${label}] refusée : ${e.message}`);
      return;
    }
    throw e;
  }
}
