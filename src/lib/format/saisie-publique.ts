/**
 * Saisie d'un formulaire public (réservation, carte de fidélité) reprise dans un e-mail au nom du restaurant (audit 360°,
 * C13-029) : un inconnu y glissait une adresse de site et l'envoyait à la personne de son choix, depuis la vraie boîte du
 * restaurant. Un nom et une demande n'ont jamais besoin d'un lien.
 */
const LIEN =
  /:\/\/|\bwww\.|[\p{L}\p{N}-]\.\p{L}{2,}\/|[\p{L}\p{N}-]{2,}\.(?:com|net|org|info|biz|fr|eu|uk|be|ch|io|co|ly|ru|cn|tk|top|xyz|shop|store|site|online|link|live|club|app|dev|page|click)(?![\p{L}\p{N}])/iu;

/** Une adresse e-mail n'est pas un lien : « écrivez-moi à lea@exemple.fr » reste possible. */
export const contientUnLien = (v: string) => LIEN.test(v.replace(/[^\s@]+@[^\s@/]+/g, " "));

/** Un nom tient sur une ligne : un retour à la ligne y ajoutait un faux paragraphe à l'e-mail. */
export const surUneLigne = (v: string) =>
  v
    .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
    .replace(/ {2,}/g, " ")
    .trim();

/** Page publique : la case « nouvelles par e-mail » est cochée sans adresse. */
export const EMAIL_POUR_NOUVELLES =
  "Indiquez votre e-mail pour recevoir les nouvelles, ou décochez la case « par e-mail ».";
