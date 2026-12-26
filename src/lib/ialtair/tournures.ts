/**
 * Des tournures de tous les jours, dites avec les mots qu'IA.LTAIR sait déjà lire. Une ligne par tournure ; la première qui
 * correspond gagne. Le sens ne change jamais : une question à laquelle rien ne répond garde ses mots.
 */
const APPAREIL = "(?:frigo|refrigerateur|congelateur|congelo|chambre froide)";
const POSTE = "(?:loyer|electricite|gaz|energie|eau|assurance|telephone|entretien)";

const TOURNURES: readonly [RegExp, string | ((m: RegExpExecArray) => string)][] = [
  // « Quelle est ma meilleure heure ? »
  [
    /^(?:(?:quelle? (?:est|sont)|c est quoi) )?(?:ma |mes |la |les )?(?:meilleures?|plus (?:grosses?|fortes?)|pires?) heures?(?: de (?:vente|la journee|service))?( (?:en|de|du|cette|ce|hier|la|le) .+)?$/,
    (m) => `${/pires?/.test(m[0]) ? "l heure la plus calme" : "a quelle heure j ai le plus de monde"}${m[1] ?? ""}`,
  ],
  // « Mon loyer augmente de 5 %, ça change quoi ? » : une simulation, et non le loyer d'hier.
  [
    new RegExp(
      `^(?:et si )?(?:mon |ma |le |la |l )?(${POSTE}) (?:augmente|monte|va augmenter|prend|plus) (?:de )?(\\d{1,2}(?:,\\d)?) ?(?:%|pour ?cents?)(?: .*)?$`,
    ),
    (m) => `si mon ${m[1]} augmente de ${m[2]} %`,
  ],
  // « Ma plus grosse dépense sans compter les salaires » : les autres charges, et non la masse salariale.
  [
    /^(?:(?:quelle est|c est quoi) )?(?:ma |mes |la |les )?plus (?:grosses?|grandes?) (?:depenses?|charges?) (?:sans(?: compter)?|hors|a part|en dehors d\w*) (?:les |mes |des |la |de )*(?:salaires?|paies?|personnel|masse salariale|equipe)( .*)?$/,
    (m) => `ma plus grosse depense hors salaires${m[1] ?? ""}`,
  ],
  // « La chambre froide est à combien ? »
  [
    new RegExp(`^(?:le |la |mon |ma )?(${APPAREIL}(?: (?:du|de la|de l|des) \\w+)?) (?:est|sont) a combien(?: .*)?$`),
    (m) => `temperature du ${m[1]}`,
  ],
  // « Est-ce que je peux me payer ce mois-ci ? » : votre rémunération, et non le solde de la banque.
  [
    /^(?:est ce que )?(?:je peux|puis je|j ai de quoi) me payer(?: (?:ce mois(?: ci)?|en \w+|maintenant))?$/,
    "je peux me verser un salaire",
  ],
  // « Que mettre en haut du frigo ? » : le rangement, et non les degrés.
  [
    new RegExp(
      `(?<= |^)(?:mettre|mets|met|place\\w*|poser?|va) (?:\\w+ ){0,6}?(?:haut|bas|etageres?) (?:du|de la|dans le|dans la) ${APPAREIL}(?= |$)`,
    ),
    "comment ranger le frigo",
  ],
  // « La facture du frigo » : un papier à retrouver.
  [new RegExp(`^(?:ou est )?(?:la |ma )?factures? (?:du|de la) ${APPAREIL}$`), "ou retrouver une facture"],
  // « Faut-il que j'ouvre le 1er janvier ? » : la règle des jours fériés.
  [
    /^(?:est ce qu il )?(?:faut il|il faut|dois je|est ce que je dois|je dois|je peux|puis je|est ce que je peux) (?:que j )?ouvr\w+ ((?:le (?:\d|jour)|un jour ferie|les jours feries|a noel|a paques|l ascension|la toussaint).*)$/,
    (m) => `je dois ouvrir ${m[1]}`,
  ],
  // « Il me faut combien de personnes en salle samedi soir ? » : le besoin, et non le planning déjà fait.
  [
    /^(?:il (?:me|nous|m en) faut|j ai besoin de|on a besoin de|faut il) combien de (?:personnes?|monde|gens|serveurs?|cuisiniers?|salaries?)(?: en (?:salle|cuisine))?( .+)?$/,
    (m) => `combien de personnes il me faut${m[1] ?? ""}`,
  ],
  // « Mes clients dépensent plus qu'avant ? » : le ticket moyen, comparé.
  [
    /^(?:est ce que )?(?:mes |les |nos )?(?:clients?|gens|tables?) (?:depensent|consomment|paient|payent) (?:plus|moins|davantage) (?:qu avant|que d habitude|que le mois dernier|en ce moment)$/,
    "ticket moyen par rapport au mois dernier",
  ],
  // « Est-ce que je paye trop de loyer ? » : sa part dans les ventes.
  [
    /^(?:est ce que )?(?:(?:je|on|nous) pay\w+ trop (?:de |cher (?:de |le |mon )?)?loyer|(?:mon|le) loyer est (?:il )?(?:trop (?:cher|eleve|haut)|correct|normal))$/,
    "loyer en part du ca",
  ],
  // « Le comptable me demande les charges de novembre » : les charges, et non un poste « comptable ».
  [
    /^(?:mon |le |la |ma )?(?:expert )?(?:comptable|banquier|banque|associe) (?:me |nous )?(?:demande|reclame|veut)(?: d avoir| de connaitre| de savoir)? ((?:le |la |les |l |mes |mon |ma |mes )?(?:ca|chiffre d affaires|charges|resultat|benefice|masse salariale|achats|ventes|marge)(?: .+)?)$/,
    (m) => m[1]!,
  ],
  // « Quelle est la marge de mon tartare ? » : ce plat, et non tout le restaurant.
  [
    /^(?:(?:quelle est|c est quoi|combien est) )?(?:la |ma )?marge (?:de|sur) (?:mon|ma|mes|notre|nos) (?!(?:restaurants?|restos?|commerce|etablissements?|bar|cuisine|entreprise|boite|affaire|carte|menu|plats?|ventes?|activite|salle|boissons?|vins?|desserts?|entrees?|produits?|societe)(?= |$))([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `la marge du ${m[1]}`,
  ],
  // « Combien de salariés sans contrat ? » : les fiches sans contrat, et non le planning.
  [
    /^combien (?:de |d )?(?:salaries?|personnes?|employes?|gens) (?:(?:sont|travaillent|j ai) )?(?:sans contrat|n ont pas de contrat)$/,
    "qui n a pas de contrat",
  ],
  // « On ouvre le lundi de Pâques ? » : la règle des jours fériés.
  [
    /^(?:est ce qu |est ce que )?(?:on|je|nous) (?:ouvre|ouvrons|est ouvert|suis ouvert|sera ouvert|travaille) (?:a |le |pour )?(lundi de (?:paques|pentecote)|paques|pentecote|ascension)$/,
    (m) => `je dois ouvrir ${m[1]!.startsWith("lundi") ? "le" : "a"} ${m[1]}`,
  ],
  // « Fais-moi la liste de courses » : les produits à commander.
  [
    /^(?:(?:fais|donne|prepare|sors)(?: moi)? )?(?:la |une |ma )?liste (?:de |des )courses(?: .*)?$/,
    "que faut il commander",
  ],
  // « Qui a annulé samedi ? » : les réservations, et non la caisse.
  [
    /^(?:qui|quels clients|quelles tables) (?:a|ont) (?:annule|decommande)(?: (?:sa |leur |une )?(?:table|reservations?))?( .+)?$/,
    (m) => `reservations annulees${m[1] ?? ""}`,
  ],
  // « Yanis a combien d'heures en trop ? »
  [
    /^(?:est ce que )?([a-z]{3,}) (?:a|a fait) (?:combien d |des )heures (?:en trop|en plus|sup)( .+)?$/,
    (m) => `heures supplementaires de ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien de temps il me reste pour payer la TVA ? » : la date, et non la banque.
  [
    /^(?:combien de temps|combien de jours) (?:il )?(?:me |nous )?reste (?:t il )?(?:pour|avant de) (?:payer|declarer|regler) (?:la |l |les )?(tva|urssaf|impots?|cfe|salaires|paies?)$/,
    (m) => `quand payer ${m[1] === "tva" || m[1] === "cfe" ? "la " : m[1] === "urssaf" ? "l " : "les "}${m[1]}`,
  ],
  // « Fais le point sur l'équipe » : les heures, et non tout le restaurant.
  [
    /^(?:fais|donne)(?: moi)? (?:le |un )(?:point|bilan|resume) (?:sur|de) (?:l |mon |notre )?equipe( .+)?$/,
    (m) => `heures de l equipe${m[1] ?? " cette semaine"}`,
  ],
  // « Comment payer moins de charges ? » : les pistes tirées des vrais chiffres.
  [
    /^(?:comment|je veux|je voudrais|comment faire pour) (?:payer|avoir) moins de (?:charges|frais|depenses)$/,
    "quelles charges puis je baisser",
  ],
  // « L'eau a augmenté de combien ? » : la dépense, et non le prix d'une bouteille.
  [
    /^(?:l |le |la )?(eau) (?:a )?(?:augmente|monte|baisse|pris) (?:de )?combien( .+)?$/,
    (m) => `combien j ai depense en ${m[1]}${m[2] ?? " ce mois ci"} par rapport au mois dernier`,
  ],
  // « Le stock du congélateur » : les produits, et non les degrés.
  [new RegExp(`^(?:le |mon |les )?(?:stocks?|inventaire) (?:du|de la|dans le|dans la) ${APPAREIL}$`), "mon stock"],
];

/** La question avec les mots connus, ou telle quelle. */
export function relireTournure(ecrit: string): string {
  // « Le premier janvier » : une date, et non tout le mois.
  const texte = ecrit.replace(
    /(?<= |^)premier (?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/g,
    "1er ",
  );
  for (const [mots, dit] of TOURNURES) {
    const m = mots.exec(texte);
    if (m) return typeof dit === "string" ? dit : dit(m);
  }
  return texte;
}
