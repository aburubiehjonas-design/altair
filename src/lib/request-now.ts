/**
 * Heure de la requête, pour les composants serveur (rendus une fois par visite) :
 * un composant React doit rester « pur » à l'affichage, l'heure est donc lue ici,
 * en dehors du composant, et passée comme une donnée.
 */
export function requestNow(): Date {
  return new Date();
}
