/**
 * Texte d'une ligne saisi ou collé dans l'Administration ALTAIR (noms, motifs, recherches). Un copier-coller depuis un PDF, une
 * messagerie ou un Mac apporte des caractères invisibles, des accents décomposés ou des espaces doublés : le nom paraît
 * identique à l'écran, mais la recherche ne le trouve pas et la confirmation d'une suppression le refuse (C14-117, C14-118).
 */
import { cleanText } from "@/lib/feedback/rules";

export const uneLigne = (v: string) =>
  cleanText(v.replace(/[\t\n\r]/g, " "))
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();

/** Nom retapé pour confirmer un geste : l'apostrophe droite du clavier vaut l'apostrophe courbe du nom enregistré (C14-117). */
export const memeNom = (retape: string, nom: string) => {
  const cle = (v: string) => uneLigne(v).replace(/[’‘ʼ]/g, "'");
  return cle(retape) === cle(nom);
};
