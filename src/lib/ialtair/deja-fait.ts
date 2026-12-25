/**
 * « Qui a travaillé dimanche ? », « Camille a été malade combien de jours ? » : un fait passé. Le planning et les absences
 * regardent d'habitude devant ; ces tournures les font regarder derrière.
 */
export const DEJA_FAIT =
  /(?<= |^)(?:(?:a|ont|avait|avaient) (?:deja |bien |vraiment )?(?:travaille|bosse|ete (?:malades?|absente?s?|en conges?|presente?s?|la|arretee?s?)|fait (?:l ouverture|la fermeture)|manque)|(?:etait|etaient) (?:malades?|absente?s?|presente?s?|la|en conges?|de service|de repos))(?= |$)/;
