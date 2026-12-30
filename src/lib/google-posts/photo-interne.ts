/**
 * Titres de photos qui servent au restaurant, pas à ses clients (C04-486) : « facture metro », « frigo 2 », « à supprimer ».
 * En publication automatique, elles partaient seules sur Google, Instagram ou Facebook (« 📸 Facture metro, à savourer… »).
 * Une personne peut toujours les publier elle-même.
 */
const INTERNE =
  /(?:^|[^\p{L}])(?:factures?|tickets?|bons? de (?:livraison|commande)|devis|contrats?|planning|rib|kbis|passeport|pi[eè]ces? d['’ ]identit[eé]|carte d['’ ]identit[eé]|attestations?|frigos?|frigidaires?|chambres? froides?|cong[eé]lateurs?|thermom[eè]tres?|temp[eé]ratures?|haccp|dlc|poubelles?|nettoyage|d[eé]chets|fuite|panne|d[eé]g[aâ]ts?|moches?|rat[eé]es?|flou(?:e|es|s)?|[aà] (?:supprimer|jeter|effacer|refaire)|(?:ne )?pas (?:publier|utiliser)|brouillons?|tests?|essais?|logos?|qr[ -]?codes?|screenshots?|captures?)(?!\p{L})/iu;
export const photoInterne = (title: string | null | undefined): boolean =>
  INTERNE.test((title ?? "").normalize("NFC").replace(/_/g, " "));

/** Pourquoi ALTAIR ne la prend pas seul, à lire sur la photo. */
export const miseDeCote = (p: { title: string | null }) =>
  photoInterne(p.title) ? "Ne part pas seule" : "Nomme un autre restaurant";
