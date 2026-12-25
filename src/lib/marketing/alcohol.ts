/**
 * Boissons alcoolisées dans une publication préparée sans personne (C04-217). La loi Évin (code de la santé publique,
 * L3323-4) demande le message sanitaire, sur l'image aussi pour les réseaux sociaux ; Google refuse d'inviter à acheter de
 * l'alcool. ALTAIR ne met donc jamais un alcool en avant de lui-même : une personne relit, puis valide.
 */
export const ALCOHOL_WARNING = "L'abus d'alcool est dangereux pour la santé. À consommer avec modération.";

export const ALCOHOL_HOLD =
  "Boisson alcoolisée dans le texte ou la photo : relisez avant de publier. La loi demande d'écrire « L'abus d'alcool est dangereux pour la santé », aussi sur l'image.";

const DRINK =
  "bi[eè]res?|pintes?|ipa|vins?|champagnes?|cr[eé]mants?|proseccos?|beaujolais|cidres?|kirs?|sangrias?|cocktails?|mojitos?|spritz|margaritas?|pi[nñ]a coladas?|gin(?: tonic)?|vodkas?|whisk(?:y|ys|ies|ey)|bourbon|rhums?|tequilas?|cognacs?|armagnacs?|calvados|pastis|ricard|liqueurs?|digestifs?|limoncellos?|sak[eé]s?|soju|baijiu|happy hours?";
const WORD = new RegExp(`(?<!\\p{L})(?:${DRINK})(?!\\p{L})`, "giu");
/** « Coq au vin », « moules au vin blanc », « baba au rhum », « sauce champagne » : un plat, pas un verre. */
const COOKING = /(?:au|aux|à la|à l['’]|sauce|vinaigre de|flamb[eé]e?s? au|r[eé]duction de|gel[eé]e de|sorbet)\s*$/iu;

export function mentionsAlcohol(text: string | null | undefined): boolean {
  const t = (text ?? "").normalize("NFC").replace(/#/g, " ");
  for (const m of t.matchAll(WORD)) {
    if (COOKING.test(t.slice(0, m.index))) continue;
    if (/^\s*(?:\p{L}+\s+)?sans alcool/iu.test(t.slice(m.index + m[0].length))) continue;
    return true;
  }
  return false;
}
