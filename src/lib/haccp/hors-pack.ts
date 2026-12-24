/**
 * Restaurant qui n'a que le HACCP (appli HACCP, tour 27) : les pages Équipe et Menus lui sont fermées. Les écrans HACCP qui y
 * renvoyaient menaient à une impasse. Fonctions pures, testées.
 */
import { pathHidden, type ModuleView } from "@/lib/modules/packs";

/** L'équipe se gère-t-elle depuis le HACCP ? Oui quand la page Équipe est fermée à ce restaurant. */
export const equipeDansHaccp = (view: ModuleView): boolean => pathHidden("/equipe", view);

/** Ce qu'il faut faire quand il n'y a aucune fiche technique, selon ce que la personne peut vraiment ouvrir. */
export function sansFicheTechnique(view: ModuleView, tablette: boolean): string {
  if (pathHidden("/menus", view))
    return "Les plats viennent des fiches techniques du module Achats, qui n'est pas activé pour votre restaurant.";
  return tablette
    ? "Demandez à votre responsable de créer les fiches techniques."
    : "Créez vos plats dans Menus, avec un prix de vente pour ceux de la carte.";
}
