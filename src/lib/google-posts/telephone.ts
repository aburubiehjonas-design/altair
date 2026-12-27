/**
 * Numéro de téléphone français écrit dans un texte (tour 76). Google peut refuser une actualité qui en contient un et
 * conseille le bouton « Appeler », relié au téléphone de la fiche (aide Business Profile « Create & manage posts », relue
 * le 26/12/2026).
 */
const PHONE = /(?:^|[^\d+])(?:(?:\+|00)33[\s.-]*(?:\(0\))?|0)[\s.-]*[1-9](?:[\s.-]*\d{2}){4}(?!\d)/;
export const hasPhone = (text: string): boolean => PHONE.test(text);
