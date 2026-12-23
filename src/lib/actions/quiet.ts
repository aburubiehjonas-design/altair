import { unstable_rethrow } from "next/navigation";
import { DomainError, isMalformedId } from "@/lib/errors";
import { noteRefusal } from "./refusal";

/**
 * Une ressource absente ou hors de l'organisation : rien n'est modifié, aucune page d'erreur.
 * Reconnue par son code (ARC-10), jamais par le texte du message.
 */
export const isMissingResource = (e: unknown) =>
  (e instanceof DomainError && e.code === "introuvable") || isMalformedId(e);

/** Texte à montrer pour un refus attendu. */
export const refusalText = (e: unknown) => (e instanceof DomainError ? e.message : "Cette fiche n'existe plus.");

/**
 * Enveloppe d'une action de formulaire sans retour (bouton simple) : un refus attendu (erreur métier) n'est pas une panne.
 * Il est journalisé en une ligne, sans pile, et son message s'affiche en bas de l'écran (`noteRefusal`) : avant (v0.874),
 * « mois clôturé », « fiche supprimée » ou « déjà confirmée par un collègue » ne disaient rien à l'écran.
 * Les redirections et les vraies pannes passent.
 */
export async function quietAction(label: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (e) {
    unstable_rethrow(e);
    const missing = isMissingResource(e);
    if (!missing && !(e instanceof DomainError)) throw e;
    // Droit, établissement d'un autre restaurant, champ absent d'un envoi fabriqué (K-864), mois clôturé (FIN-004) :
    // rien n'est modifié, le bouton ne mène pas à une page d'erreur.
    const why = missing
      ? "ressource introuvable"
      : e instanceof DomainError && e.code === "mois_clos"
        ? "mois clôturé"
        : refusalText(e);
    console.warn(`[action:${label}] refusée : ${why}`);
    await noteRefusal(refusalText(e));
  }
}
