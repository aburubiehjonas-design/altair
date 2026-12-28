/**
 * Les questions dictées ou tapées d'une main en cuisine (tour 139) : « ya quoi a jeter », « dlc creme », « combien decart ».
 * Chaque tournure est réécrite en question entière, que les registres HACCP savent lire. Rien d'autre n'est touché.
 */
const JOUR = "(aujourd hui|d aujourd hui|hier|d hier|ce matin|ce midi|ce soir|cette semaine)";
const QUAND =
  "(aujourd hui|hier|avant hier|ce matin|ce midi|ce soir|cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const TOURNURES: readonly [RegExp, (m: RegExpExecArray) => string][] = [
  // « Kel produit je doi jeté », « ya quoi a jeter », « montre moi les truc périmé ».
  [
    /^(?:quels? (?:produits?|trucs?) (?:je|on|il) (?:doi|dois|doit|faut) (?:jete|jeter)|(?:il )?y a quoi a (?:jeter|jete)|quoi a (?:jeter|jete)|(?:montre moi |donne moi |voir )?(?:les |des )?(?:produits?|trucs?) (?:perimes?|a jeter))$/,
    () => "quels produits je dois jeter",
  ],
  // « La crème a été jetée ? », « qui a jeté la crème ? » : l'étiquette de ce produit dit s'il est sorti (C01-457).
  [
    /^(?:est ce que )?(?:le |la |les |l )(?!clients?|personnes?|equipe)([a-z]+(?: [a-z]+){0,2}) (?:a|ont) (?:bien |deja )?ete jetee?s?$|^(?:qui|quand (?:est ce qu )?on) a jete (?:le |la |les |l )([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `c est quand la dlc de la ${m[1] ?? m[2]}`,
  ],
  // Tour 117 (C01-449 à C01-452) : ces questions donnaient les ventes, le planning ou le prix d'un produit.
  [
    new RegExp(
      `^(?:on a (?:fait|note) )?combien de releves(?: (?:de )?temperatures?)?(?: (?:faits?|notes?|a t on faits?))? ${QUAND}$`,
    ),
    // Le mot « température » reste : sans lui, « aujourd'hui » et « ce matin » donnaient les tâches du jour.
    (m) => `les releves de temperature de ${m[1]}`,
  ],
  [
    /^(?:quand (?:est ce qu )?(?:on a|a t on|ont ete|a ete)|c est quand qu on a) (?:verifie\w*|etalonne\w*|controle\w*) (?:la |le |les |nos |ma |mon )?(?:sondes?|thermometres?)(?: (?:pour )?la derniere fois)?$/,
    () => "dernieres verifications des thermometres",
  ],
  [
    /^(?:est ce que )?tout est (?:fait|bon|ok|pret) (?:pour (?:ce soir|aujourd hui|le service) )?(?:en cuisine|en haccp|en hygiene)$|^qu est ce qu(?: il|i)? (?:manque|reste) (?:a faire )?(?:en cuisine |en haccp )?avant (?:de fermer|la fermeture)$/,
    () => "que reste t il a faire en haccp aujourd hui",
  ],
  [
    new RegExp(
      `^(?:quels? plats? (?:n a pas|n ont pas|ont|a) (?:ete )?(?:mal cuits?|pas assez cuits?|atteint (?:sa|la|leur) temperature))(?: ${QUAND})?$`,
    ),
    (m) => (m[1] ? `les controles de plats de ${m[1]}` : "les controles de plats"),
  ],
  [
    new RegExp(
      `^quel(?:le)?s? (?:zones?|postes?|surfaces?) (?:n a pas|n ont pas) ete (?:nettoyee?s?|faite?s?)(?: ${QUAND})?$`,
    ),
    (m) =>
      m[1] && !/^aujourd hui|^ce /.test(m[1])
        ? `quels jours on a oublie les nettoyages ${m[1]}`
        : "quels nettoyages restent a faire",
  ],
  [
    /^(?:quand (?:est ce qu )?expirent )?(?:mes |les |nos )?attestations? (?:de formation )?(?:a l |d |en )?(?:hygiene|haccp)(?: (?:expirent|se terminent|finissent) quand)?$/,
    () => "qui doit repasser sa formation hygiene",
  ],
  // « Quels plats ont été mal refroidis ? » donnait la rentabilité des plats.
  [
    new RegExp(
      `^quels? (?:plats?|produits?|preparations?|sauces?) (?:(?:a|ont) (?:ete )?mal (?:refroidie?s?)|(?:n a pas|n ont pas) (?:ete )?(?:bien |assez )?refroidie?s?)(?: ${QUAND})?$`,
    ),
    (m) => `quels refroidissements ont ete rates${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [/^(?:les |des |mes )?(?:ecarts?) a (?:faire|voir)$/, () => "quels ecarts restent a traiter"],
  [
    /^combien (?:decarts?|ecarts?|d ecarts?)(?: (?:il y a|on a|j ai))?$/,
    () => "combien d ecarts sont ouverts en hygiene",
  ],
  [
    /^(?:kess?kil|keskil|qu est ce qu il|il|quoi)(?: me| nous)? reste(?: quoi)? a (?:netoyer|nettoyer|laver)(?: ce soir| aujourd hui)?$/,
    () => "quels nettoyages restent a faire",
  ],
  [/^(?:les |des )?refroidiss?ements? en cours$/, () => "quels refroidissements sont en cours"],
  // « La livraison de ce matin était conforme ? » : les refus et réserves de ce jour-là.
  [
    new RegExp(
      `^(?:est ce que )?(?:la |les |ma |mes )?(?:livraisons?|receptions?) (?:de )?${JOUR} (?:etait|etaient|est|sont|a ete|ont ete) (?:bonnes?|ok|conformes?)$`,
    ),
    (m) => `quelles livraisons ont ete refusees ${m[1]}`,
  ],
  [
    /^(?:le )?labo(?:ratoire)? (?:passe|vient|repasse) quand$|^quand (?:passe|vient|repasse) le labo(?:ratoire)?$/,
    () => "quand est la prochaine analyse",
  ],
  [new RegExp(`^etiquettes? (?:de )?${JOUR}$`), (m) => `les etiquettes faites ${m[1]}`],
  [
    /^combien (?:fait|il fait|est|marque) (?:dans |a )?(?:le |la |l )?((?:frigo|congelateur|congelo|chambre froide|chambre negative|vitrine|armoire froide)(?: [a-z]+){0,3})$/,
    (m) => `temperature ${m[1]!.replace(/^congelo/, "congelateur")}`,
  ],
  // « DLC crème » : sans article ni verbe.
  [
    /^(?:dlc|date limite) (?!(?:de|du|des|d|la|le|les|l|aujourd|demain|depassee?s?|secondaire|et|ou|pour|sur|dans|max\w*|legale?|haccp|hier|bientot|proches?|du) ?)([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `c est quand la dlc de la ${m[1]}`,
  ],
  [
    /^(?:quand|depuis quand) (?:est ce qu )?(?:on a|a t on|ont ete|a ete) (?:decongelee?s?|sortie?s? du congelateur) (?:le |la |les |l )([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `la ${m[1]} a ete ouverte quand`,
  ],
  [
    /^(?:le |la |les |l )([a-z]+(?: [a-z]+){0,2}) (?:est |sont |c est )(?:encore )?(?:bonne?s? |valables? )?jusqu a quand$/,
    (m) => `c est quand la dlc de la ${m[1]}`,
  ],
];
/**
 * « Le lot L-T33 est rappelé ? », « y a un rappel sur la crème ? » : une question. Sans « ? », c'est peut-être une nouvelle, et la
 * consigne « ne le servez plus » doit sortir au lieu d'un « aucun rappel » trompeur.
 */
const RAPPEL =
  /^(?:est ce que )?le lot .+ (?:est|a ete)(?: t il)? rappele$|^(?:est ce qu )?(?:il )?(?:y a t il |y a )(?:un |des )?rappels? (?:en cours |ouverts? )?(?:sur|pour|de|du|d) .+$/;

export function enClair(texte: string, question: boolean): string | null {
  if (question && RAPPEL.test(texte)) return "quels lots sont rappeles";
  for (const [dit, reecrit] of TOURNURES) {
    const m = dit.exec(texte);
    if (!m) continue;
    const clair = reecrit(m);
    return clair === texte ? null : clair;
  }
  return null;
}
