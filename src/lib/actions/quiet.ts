import { unstable_rethrow } from "next/navigation";
import { DomainError } from "@/lib/errors";
import { noteRefusal } from "./refusal";

/**
 * Enveloppe d'une action de formulaire sans retour (bouton simple) : un refus attendu (erreur métier) n'est pas une panne.
 * Il est journalisé en une ligne, sans pile, et son message s'affiche en bas de l'écran (`noteRefusal`) : avant (v0.874),
 * « mois clôturé » ou « fiche supprimée » ne disaient rien, et « déjà confirmée par un collègue » ouvrait la page d'erreur.
 * Les redirections et les vraies pannes passent.
 */
export async function quietAction(label: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (e) {
    unstable_rethrow(e);
    if (!(e instanceof DomainError)) throw e;
    const why = { introuvable: "ressource introuvable", mois_clos: "mois clôturé", refus: "règle métier" }[e.code];
    console.warn(`[action:${label}] refusée : ${why}`);
    await noteRefusal(e.message);
  }
}
