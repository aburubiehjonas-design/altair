/**
 * Texte tapé par l'équipe, suivi d'une autre phrase dans une alerte ou un écart (tour 208) : il finit par un seul point.
 * « Listeria sur la planche Prélevé : … » se lisait d'un trait, et « Produits jetés.. » avait deux points. Le texte lui-même
 * n'est pas retouché : la déclaration d'intoxication reconnaît un double envoi en y cherchant ce qui a été tapé.
 */
export const phraseTapee = (texte: string): string => {
  const t = texte.trim();
  return /[.!?…][»")]?$/.test(t) ? t : `${t}.`;
};
