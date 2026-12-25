/**
 * Texte d'une ligne saisi ou collé dans l'Administration ALTAIR (noms, motifs, recherches). Un copier-coller depuis un PDF, une
 * messagerie ou un Mac apporte des caractères invisibles, des accents décomposés ou des espaces doublés : le nom paraît
 * identique à l'écran, mais la recherche ne le trouve pas et la confirmation d'une suppression le refuse (C14-117, C14-118).
 */
// Hors de assistance.ts : le bandeau de toutes les pages importe ce dernier, et ces règles y pesaient pour rien.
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

const ASSISTANCE_REASON_MAX = 200;

/** Motif saisi avant de se connecter : une ligne, espaces réduits, 200 caractères au plus ; vide → null. */
export function cleanAssistanceReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = uneLigne(raw.replace(/[\u0000-\u001f\u007f]+/g, " "));
  return v ? v.slice(0, ASSISTANCE_REASON_MAX) : null;
}
