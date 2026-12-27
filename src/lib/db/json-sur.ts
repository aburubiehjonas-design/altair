/**
 * JSON que PostgreSQL accepte toujours (audit 360°, chantier 13, C13-229). Il refuse deux choses qu'un texte JavaScript permet :
 * le caractère nul et une moitié d'émoji (« 😀 » coupé en deux par une limite de longueur). Un seul de ces caractères dans une
 * fiche, un journal ou une réponse reçue faisait échouer tout l'enregistrement.
 */
// Aucune expression qui regarde en arrière : ce fichier part aussi dans des écrans, et Safari 15 ne sait pas la lire (test anciens-ipad).
// Les paires « \\ » sont avalées d'abord : dans « \\u0000 », la barre est un vrai caractère et rien n'est à retirer.
const NUL = /((?:\\\\)+)|\\u0000/g;
const DEMI = /(^|[^\\])((?:\\\\)*)\\ud[89a-f][0-9a-f]{2}/g;

/** Texte JSON reçu : le caractère nul en est retiré. Les émojis écrits en deux codes, permis dans un JSON reçu, restent. */
export const sansNul = (json: string): string => (json.includes("\\u0000") ? json.replace(NUL, "$1") : json);

/**
 * Valeur écrite dans une colonne JSON. `JSON.stringify` n'écrit le code d'un demi-émoji que s'il est seul : il devient « � »,
 * comme PostgreSQL le garde déjà dans une colonne de texte.
 */
export function jsonSur(valeur: unknown): string {
  const json = JSON.stringify(valeur);
  if (!json?.includes("\\u")) return json;
  // Deux passages : de deux demi-émojis collés, le premier passage ne voit que le premier.
  return sansNul(json).replace(DEMI, "$1$2\ufffd").replace(DEMI, "$1$2\ufffd");
}
