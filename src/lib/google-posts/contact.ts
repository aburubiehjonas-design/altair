/**
 * Coordonnées écrites dans le texte d'une actualité : Google peut retirer celles qu'il ne peut pas vérifier (numéro, e-mail,
 * compte de réseau social) et conseille le bouton « Appeler » (support.google.com/business/answer/7213077, relu le 26/12/2026).
 * Lu sur le téléphone : pas de regard en arrière dans les expressions, Safari 15 ne le lit pas.
 */
export function contactInPost(text: string): "un numéro de téléphone" | "une adresse e-mail" | "un compte @" | null {
  if (/(?:^|[^\d+])(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\d)/.test(text))
    return "un numéro de téléphone";
  if (/[\w.+-]+@[\w-]+\.[\p{L}]{2,}/u.test(text)) return "une adresse e-mail";
  return /(?:^|[^\p{L}\p{N}_.])@[\p{L}\p{N}_][\p{L}\p{N}_.]{2,}/u.test(text) ? "un compte @" : null;
}
