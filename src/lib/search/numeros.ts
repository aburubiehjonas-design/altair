/**
 * Numéros d'appel cités par un texte. Fichier à part : l'écran le charge, et les règles d'urgence (`secours.ts`) ont des
 * expressions que les anciens iPad (Safari 15) ne lisent pas.
 */

/** Du 15 au 3928 (discriminations) : ceux que les consignes citent. */
const NUMEROS_D_APPEL = ["15", "17", "18", "112", "114", "115", "119", "3114", "3919", "3928"];

/** « Appelez le 15 », « au 3114 » : les numéros à proposer d'un toucher. */
export const callNumbers = (text: string): string[] =>
  NUMEROS_D_APPEL.filter((n) => new RegExp(`\\b(?:le|au) ${n}\\b`, "i").test(text));
