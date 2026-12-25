/**
 * Espaces insécables du français : « 41,6 % », « 2,5 °C », « Achats : » et « « Produit » » ne se coupent pas en bout de ligne au
 * téléphone, où un signe seul commençait la ligne suivante (C08-168). À appliquer à l'affichage, jamais aux données.
 */
export const insecable = (text: string) => text.replace(/ (?=[:;!?%€»]|°C)/g, "\u00a0").replace(/« /g, "«\u00a0");
