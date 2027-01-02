import { extractText as read, getDocumentProxy } from "unpdf";

/**
 * Texte d'un PDF pour les essais. Lu « d'un seul tenant », il tient sur une ligne : unpdf 1.9 y garde les retours à la ligne, et
 * un « ne contient pas » sur une phrase coupée en fin de ligne passerait au vert sans rien vérifier.
 */
export async function extractText(data: Parameters<typeof read>[0], options: { mergePages: true }) {
  const { text, totalPages } = await read(data, options);
  return { text: text.replace(/\s+/g, " "), totalPages };
}
export { getDocumentProxy };
