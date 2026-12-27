/**
 * Ce que l'écran a le droit de dire après une alerte (C16-231) : « les responsables sont prévenus » s'affichait même quand
 * personne ne l'avait reçue (aucun autre responsable, ou sujet coupé par tous), et l'équipe croyait le problème pris en main.
 */
export const DIT_LE = "Personne n'a reçu l'alerte dans ALTAIR : dites-le vous-même à votre responsable.";

/**
 * Phrase à ajouter quand personne n'a été prévenu. Vide si quelqu'un l'a été (`told`), si rien n'était à annoncer (absent), ou
 * si la personne est elle-même responsable du sujet (`chef`) : elle n'a personne à aller voir.
 */
export const siPersonne = (told: boolean | undefined, chef: boolean): string =>
  told === false && !chef ? ` ${DIT_LE}` : "";
