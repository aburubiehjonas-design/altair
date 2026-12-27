import { hasPhone } from "@/lib/google-posts/telephone";

/**
 * Coordonnées écrites dans le texte d'une actualité : Google peut retirer celles qu'il ne peut pas vérifier (numéro, e-mail,
 * compte de réseau social) et conseille le bouton « Appeler » (support.google.com/business/answer/7213077, relu le 26/12/2026).
 * Lu sur le téléphone : pas de regard en arrière dans les expressions, Safari 15 ne le lit pas.
 */
export function contactInPost(text: string): "un numéro de téléphone" | "une adresse e-mail" | "un compte @" | null {
  if (hasPhone(text)) return "un numéro de téléphone";
  if (/[\w.+-]+@[\w-]+\.[\p{L}]{2,}/u.test(text)) return "une adresse e-mail";
  return /(?:^|[^\p{L}\p{N}_.])@[\p{L}\p{N}_][\p{L}\p{N}_.]{2,}/u.test(text) ? "un compte @" : null;
}
