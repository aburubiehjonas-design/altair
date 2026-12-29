/**
 * Restaurant qui n'a que le HACCP (appli HACCP, tour 27) : les pages Équipe et Menus lui sont fermées. Les écrans HACCP qui y
 * renvoyaient menaient à une impasse. Fonctions pures, testées.
 */
import { pathHidden, type ModuleView } from "@/lib/modules/packs";

/** L'équipe se gère-t-elle depuis le HACCP ? Oui quand la page Équipe est fermée à ce restaurant. */
export const equipeDansHaccp = (view: ModuleView): boolean => pathHidden("/equipe", view);

/** Ce qu'il faut faire quand il n'y a aucune fiche technique, selon ce que la personne peut vraiment ouvrir (Menus n'est pas dans l'appli HACCP). */
export function sansFicheTechnique(view: ModuleView, peutCreer: boolean, dansAppli = false): string {
  if (pathHidden("/menus", view))
    return "Les plats viennent des fiches techniques du module Achats, qui n'est pas activé pour votre restaurant.";
  return peutCreer
    ? `Créez vos plats dans Achats › Fiches techniques${dansAppli ? ", sur le site altair.paris" : ""}, avec un prix de vente pour ceux de la carte.`
    : "Demandez à votre responsable de créer les fiches techniques.";
}

/** Contrat du laboratoire ou du dératiseur : le conseil s'adresse à la personne qui peut l'enregistrer (tour 45). */
export function conseilContrat(cas: "absent" | "bientot" | "echu", prestataire: string, peutGerer: boolean): string {
  if (!peutGerer)
    return cas === "absent"
      ? "Demandez à votre responsable d'enregistrer le contrat pour suivre les passages prévus."
      : "Prévenez votre responsable pour renouveler le contrat.";
  if (cas === "absent") return `Ajoutez le contrat de votre ${prestataire} pour suivre les passages prévus.`;
  if (cas === "bientot") return `Appelez votre ${prestataire}, puis enregistrez la nouvelle date de fin.`;
  return "Renouvelez-le ou enregistrez le nouveau contrat.";
}
