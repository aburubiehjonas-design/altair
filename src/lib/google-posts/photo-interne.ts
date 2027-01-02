/**
 * Titres de photos qui servent au restaurant, pas à ses clients (C04-486) : « facture metro », « frigo 2 », « à supprimer ».
 * En publication automatique, elles partaient seules sur Google, Instagram ou Facebook (« 📸 Facture metro, à savourer… »).
 * Une personne peut toujours les publier elle-même.
 */
const INTERNE =
  /(?:^|[^\p{L}])(?:factures?|fiches? de paie|bulletins? de (?:paie|salaire)|relev[eé]s? (?:bancaires?|de compte|d['’]heures)|arr[eê]ts?[ -](?:de[ -]travail|maladie)|ch[eè]ques?(?!s?[ -](?:cadeaux?|vacances|d[eé]jeuner))|bordereaux?|tickets?|bons? de (?:livraison|commande)|devis|contrats?|planning|kbis|passeport|pi[eè]ces? d['’ ]identit[eé]|carte d['’ ]identit[eé]|attestations?|frigos?|frigidaires?|chambres? froides?|cong[eé]lateurs?|thermom[eè]tres?|temp[eé]ratures?|haccp|dlc|poubelles?|nettoyage|d[eé]chets|fuite|en panne|pannes? (?:du|de la|four|frigo|cave|machine|lave[ -]vaisselle|clim\w*)|d[eé]g[aâ]ts?|(?:photos?|trop|tr[eè]s|bien) moches?|rat[eé]es?|flou(?:e|es|s)?|[aà] (?:supprimer|jeter|effacer|refaire)|(?:ne )?pas (?:publier|utiliser)|brouillons?|tests?|logos?|qr[ -]?codes?|screenshots?|captures? d['’ ][eé]cran|rib (?:banque|bancaire|soci[eé]t[eé]|pro))(?!\p{L})/iu;
/** « RIB », « essai 2 », « capture 12-10 » : internes seuls ou numérotés. « Prime rib » et « Captures du jour au homard » sont des plats. */
const INTERNE_SEUL =
  /^(?:photos? |images? )?(?:rib|moches?|essais?|captures?|pannes?)(?: photos?)?[\s(-]*(?:\d[\d\s()/.:-]*)?(?:\.\p{L}{3,4})?$/iu;
export const photoInterne = (title: string | null | undefined): boolean => {
  const t = (title ?? "").normalize("NFC").replace(/_/g, " ").trim();
  // « Agneau à basse température » est une cuisson.
  return INTERNE_SEUL.test(t) || INTERNE.test(t.replace(/basses? temp[eé]ratures?/giu, ""));
};

/** Pourquoi ALTAIR ne la prend pas seul, à lire sur la photo. */
export const miseDeCote = (p: { title: string | null }) =>
  photoInterne(p.title) ? "Ne part pas seule" : "Nomme un autre restaurant";
