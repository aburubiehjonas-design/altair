import { splitTranslation } from "@/lib/google/moderation";
import { checkAutoReply } from "./reply-safety";

/**
 * Sujets graves d'un avis tel que Google l'écrit (texte du client et traduction), dans toutes les langues et à toute note :
 * exactement ceux qui retiennent la réponse automatique. L'alerte et le rapport du mois ne lisaient que le français, à 3 ★ et
 * moins : l'avis attendait une personne que rien n'avait prévenue (C21-233).
 */
export function seriousTopics(rating: number, text: string | null): string[] {
  const { original, translation } = splitTranslation(text);
  return checkAutoReply({ rating, text: original, translation }, "").topics;
}
