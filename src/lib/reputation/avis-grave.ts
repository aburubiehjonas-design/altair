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

/**
 * 4 ou 5 ★ avec un fait grave : la réponse préparée s'excuse et propose d'en parler. Le modèle de cette note (« Quel plaisir
 * de vous lire ! ») restait proposé, prêt à être publié d'un geste (C21-234).
 */
export function apologyInstead<T extends { template: string | null; action: string; keywords?: readonly string[] }>(
  review: { rating: number; text: string | null },
  options: T,
): T {
  if (review.rating < 4 || !seriousTopics(review.rating, review.text).length) return options;
  return { ...options, template: null, action: "alerte", keywords: [] };
}
