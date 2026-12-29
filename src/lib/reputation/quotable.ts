/**
 * Avis qu'un restaurant ne recopie pas lui-même dans une actualité publique (tour 120, C21-283), même sans rien de grave :
 * l'écarter ne coûte rien, un autre avis est cité à sa place. Lu en français et en anglais, seules langues citées.
 */
const w = (s: string) => `(?<!\\p{L})(?:${s})(?!\\p{L})`;
const any = (...parts: string[]) => new RegExp(parts.join("|"), "u");
/** Quelques mots au plus, sans sortir de la phrase. */
const GAP = "[^.!?\\n]{0,40}";

/** Texte en minuscules, sans accents. */
const PLAIN: readonly RegExp[] = [
  // Cadeau contre un avis : interdit par Google, et le citer l'avoue.
  any(
    w(`(?:offert|offerte|offerts|cadeau|gratuit|gratuite|remise|reduction)${GAP}(?:avis|commentaire|etoiles)`),
    w(`(?:avis|commentaire)${GAP}(?:en echange|contre) (?:de |d'|d’|un |une )`),
    w(`(?:free|discount|complimentary|gift)${GAP}(?:review|stars|rating)`),
    w(`review${GAP}(?:in exchange|in return)`),
  ),
  // Prix et remises : faux dès que la carte change.
  any("\\d ?(?:€|%|euros?(?!\\p{L})|eur(?!\\p{L}))|[€$£] ?\\d", w("promo|promotion|code promo|discount|happy hour")),
  // Horaires racontés par un client : la fiche seule fait foi.
  any(
    w("(?:ouvert|ouverts|ouverte|ferme|fermes|fermee) (?:le|les|tous|toute|jusqu|tard)"),
    w("(?:open|closed) (?:on|until|till|late|every|all)"),
  ),
  // Compte ou site du client.
  any(
    "(?:^|[^\\p{L}\\d.])@[\\p{L}\\d]",
    w("(?:mon|ma|mes|my|our|notre) (?:compte|page|chaine|blog|insta|instagram|tiktok|channel|account|profile?)"),
    w("(?:suivez|suis|follow|abonnez)[- ](?:moi|mes|nous|me|us|my|vous)"),
    "\\p{L}{3}\\.(?:fr|com|net|org|be|ch|eu|io|paris)(?!\\p{L})",
    "(?:\\+|\\b00)\\d[\\d .()-]{6,}\\d|\\b0\\d(?:[ .-]?\\d){7,}",
  ),
  // Écrit par quelqu'un de la maison ou un proche, ou qui parle de l'ancien propriétaire.
  any(
    w("je (?:travaille|bosse|suis (?:serveur|serveuse|employee?|salariee?)) (?:ici|la|dans ce|pour (?:ce|le))"),
    w("i (?:work|used to work) (?:here|there|at this|for (?:this|the))"),
    w(
      "(?:soeur|frere|cousine?|mere|pere|femme|mari|fils|fille|amie?|copine|copain|sister|brother|friend|wife|husband) (?:du|de la|de l'|des|of the) ?(?:chef|patronn?e?|gerante?|proprietaires?|proprio|serveu[rs]e?|owner)",
    ),
    w(
      "(?:ancien|ancienne|anciens|nouveau|nouveaux|changement de) (?:proprietaires?|patrons?|proprio|gerants?|direction)",
    ),
    w("(?:previous|former|new|old|change of) (?:owners?|management|ownership)"),
  ),
  // Physique ou vie privée de l'équipe.
  any(
    w(
      `(?:jolie?s?|belles?|beau|beaux|sexy|canon|charmantes?|magnifiques?|sublimes?|blondes?|brune?s?|rousses?|mignonn?e?s?) (?:petite?s? )?(?:serveuses?|serveurs?|patronnes?|barmans?|barmaids?|hotesses?)`,
    ),
    w(
      "(?:serveuses?|serveurs?|patronnes?|barmaids?|hotesses?) (?:\\p{L}+ ){0,2}(?:jolies?|belles?|beaux?|sexy|canons?|magnifiques?|sublimes?|blondes?|brunes?|rousses?|mignonn?e?s?)",
    ),
    w(
      "(?:pretty|sexy|hot|beautiful|gorgeous|cute|handsome|blonde?) (?:waitress(?:es)?|waiters?|hostess(?:es)?|barmaids?|bartenders?)",
    ),
    w(
      "(?:waitress(?:es)?|waiters?|hostess(?:es)?|barmaids?) (?:is|are|was|were) (?:\\p{L}+ )?(?:pretty|sexy|hot|beautiful|gorgeous|cute|handsome)",
    ),
    w("prison|prisonnier|jail|police"),
  ),
  // Origine des personnes, politique.
  any(
    w(
      "(?:pour|vrais?|par|tenus? par|de) (?:des |un |une |les )?(?:francais de souche|chinois|chinoises?|arabes?|noirs?|juifs?|musulmans?|etrangers|asiatiques|gitans?|roumains?|africains?|maghrebins?)(?! (?:menus?|plats?))",
    ),
    w("(?:par|chez) (?:des|de vrais) francais"),
    w(
      "macron|le pen|melenchon|bardella|zemmour|trump|biden|putin|poutine|a bas (?:l'|le|la|les|macron)|gilets jaunes|politique|politics|gaza|israel|ukraine",
    ),
  ),
  // Autre restaurant dénigré, nommé ou non.
  any(
    w(
      `(?:mieux|meilleure?s?|better|cheaper|nicer) (?:que|than)${GAP}(?:restaurants?|brasseries?|bistrots?|pizzerias?|adresses|autres|voisins?|others?|places|d'a cote|next door)`,
    ),
    w("rien a voir avec|nothing like|contrairement (?:a|au|aux)|unlike"),
  ),
  // Adresse décriée, distinction perdue.
  any(
    w("(?:quartier|rue|coin) (?:\\p{L}+ ){0,3}(?:craint|glauque|mal famee?|dangereu(?:x|se)|sale)"),
    w("perdu (?:son|leur|une|sa) (?:etoile|macaron)"),
  ),
  // Grossièretés.
  any(
    w(
      "putain|merde|bordel|cul|couilles?|conn?(?:ard|asse|erie)s?|chiants?|chiante|pet(?:e|er|es) (?:le|la|les|un)|foutre|foutu|gueule|fuck\\p{L}*|shit\\p{L}*|damn|ass|bitch\\p{L}*|crap",
    ),
  ),
  // Essai de saisie.
  any(w("test test|avis (?:de )?test|test review|ceci est un test|this is a test")),
];

/** Texte d'origine, où les majuscules comptent. */
const NAMED: readonly RegExp[] = [
  // Personne nommée par son nom, enfant et son âge, école.
  /(?<!\p{L})(?:Mme|Mlle|Madame|Monsieur|Mr|Mrs|Ms|M\.) ?\p{Lu}\p{L}+/u,
  /(?<!\p{L})\p{Lu}\p{Ll}+,? (?:\(?\d{1,2} (?:ans|mois)|(?:who )?(?:is )?\d{1,2} years? old)/u,
  /(?<!\p{L})(?:[ée]cole|coll[èe]ge|lyc[ée]e|cr[èe]che) \p{Lu}/u,
  // « On va au Flunch d'habitude » : un autre établissement nommé.
  /(?:d['’]habitude|d['’]ordinaire|usually)[^.!?\n]{0,30}(?<!\p{L})(?:au|chez|à|to|at) \p{Lu}|(?<!\p{L})(?:au|chez|à|to|at) \p{Lu}[\p{L}-]+ (?:d['’]habitude|d['’]ordinaire|usually)/u,
];

/** Peut-on recopier cet avis dans une actualité publique ? */
export function isQuotable(text: string): boolean {
  const raw = text.normalize("NFC");
  const plain = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/œ/g, "oe")
    .replace(/’/g, "'");
  return !PLAIN.some((re) => re.test(plain)) && !NAMED.some((re) => re.test(raw));
}

/** « Notre serveur Julien » reste « notre serveur » : un salarié ne paraît pas par son prénom dans une publication. */
const STAFF =
  /((?<!\p{L})(?:[Nn]otre|[Nn]os|[Ll]e|[Ll]a|[Ll]es|[Cc]e|[Cc]ette|[Uu]ne?|[Oo]ur|[Tt]he|[Aa]) (?:jeune |young )?(?:serveu(?:rs?|ses?)|barmans?|barmaids?|sommeli[eè](?:r|re)s?|h[ôo]tesses?|apprenti(?:e)?s?|waiters?|waitress(?:es)?|servers?|bartenders?|hostess(?:es)?)),? \p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?(?:(?:, | et | and )\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?)*/gu;
export const withoutStaffNames = (text: string): string => text.replace(STAFF, "$1");
