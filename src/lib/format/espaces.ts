/**
 * Espaces insécables du français : « 41,6 % », « 2,5 °C », « Achats : » et « « Produit » » ne se coupent pas en bout de ligne au
 * téléphone, où un signe seul commençait la ligne suivante (C08-168). À appliquer à l'affichage, jamais aux données.
 */
export const insecable = (text: string) => text.replace(/ (?=[:;!?%€»]|°C)/g, "\u00a0").replace(/« /g, "«\u00a0");

/** « 5 ★ » et « 14 h 30 » restent sur une seule ligne (tour 49 : « 12 h – 14 h / 30 » se coupait dans la fiche Google). */
export const notesEtHeures = (text: string) =>
  text.replace(/(\d) (?=★|h(?![a-zà-ÿ]))/g, "$1\u00a0").replace(/(\d\u00a0h) (?=\d\d(?!\d))/g, "$1\u00a0");
