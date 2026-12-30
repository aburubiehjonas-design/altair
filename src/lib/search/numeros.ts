/**
 * Numéros d'appel cités par un texte. Fichier à part : l'écran le charge, et les règles d'urgence (`secours.ts`) ont des
 * expressions que les anciens iPad (Safari 15) ne lisent pas.
 */

/** Du 15 au 3928 (discriminations) : ceux que les consignes citent. */
const NUMEROS_D_APPEL = ["15", "17", "18", "112", "114", "115", "119", "3114", "3919", "3928"];

/** « Le 15 décembre », « le 15 du mois », « au 18 % », « au 17/12 » : une date ou un taux, pas un numéro (C11-171). */
const PAS_UN_NUMERO =
  "(?!\\s*(?:[%€/]|[.,]\\d|(?:janv|févr|mars|avril|mai\\b|juin|juil|août|sept|octo|nove|déce)|(?:du|de|de chaque) mois|heures?\\b|h\\b))";

/** Le centre antipoison : un produit avalé se règle au téléphone, et le numéro était seulement écrit (tour 225). */
const ANTIPOISON = "01 40 05 48 48";

/** Aide aux victimes, gratuit (justice.fr/je-suis-victime/116006, vu le 29/12/2026). */
const VICTIMES = "116 006";

/** Le centre de ressources sur la soumission chimique (info.gouv.fr, vu le 30/12/2026). */
const SOUMISSION_CHIMIQUE = "01 40 05 42 70";

/** « Appelez le 15 », « au 3114 » : les numéros à proposer d'un toucher. */
export const callNumbers = (text: string): string[] => [
  ...NUMEROS_D_APPEL.filter((n) => new RegExp(`\\b(?:le|au) ${n}\\b${PAS_UN_NUMERO}`, "i").test(text)),
  ...[ANTIPOISON, VICTIMES, SOUMISSION_CHIMIQUE].filter((n) => text.includes(n)),
];
