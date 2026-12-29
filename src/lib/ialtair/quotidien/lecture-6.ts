import { MOIS, quand, jours, A_PAYER } from "./mots";

/** L'essai d'un salarié, les parts des ventes, la trésorerie à venir et les simulations. */
function essaiEtSimulations(texte: string): string | null {
  // « C'était comment hier soir niveau monde » : les couverts de ce moment.
  const monde =
    /^(?:c etait comment|ca a donne quoi|comment c etait) (.+?) (?:niveau|cote|question) (?:monde|couverts?|clients?|frequentation)$/.exec(
      texte,
    );
  if (monde) return `combien de couverts ${monde[1]}`;

  // « Quand finit l'essai de Lina » : sa période d'essai.
  const essai =
    /^(?:quand|a quelle date|quel jour) (?:est ce que )?(?:se |s )?(?:finit|termine|arrete|fini) (?:l |son |la fin de l )?(?:periode d )?essai (?:de |d )(.+)$/.exec(
      texte,
    );
  if (essai) return `periode d essai de ${essai[1]}`;

  // « Si l'électricité passe à 900 € par mois » : un montant mensuel, et non un tableau mois par mois.
  if (/^(?:et )?si .* (?:passe\w*|monte\w*|descend|baisse|tombe) a \d[\d ]* ?(?:€|euros?)? par mois$/.test(texte))
    return texte.replace(/ par mois$/, "");

  // « Si je supprime la livraison ? » : ce que ces ventes rapportent, et non les livraisons des fournisseurs.
  if (
    /^si (?:je |on )?(?:supprime|arrete|enleve|stoppe|coupe)(?: tout)? (?:la |les |uber |deliveroo)?(?:livraisons?|uber(?: eats)?|deliveroo)$/.test(
      texte,
    )
  )
    return "ventes par canal";

  // « Mon loyer, c'est combien de pour cent du chiffre ? » : sa part des ventes.
  const part =
    /^(?:mon |ma |mes |le |la |les |l )?(loyer|electricite|energie|personnel|salaires|assurances?|charges) (?:c est|ca fait|ca represente|fait|represente|pese) (?:combien|quel) (?:de |d )?(?:pour ?cents?|%|pourcentage)(?: (?:de |du |des |sur )(?:mon |mes |le |les )?(?:ca|chiffre(?: d affaires)?|ventes?))?$/.exec(
      texte,
    );
  if (part) return `${part[1] === "charges" || part[1] === "salaires" ? "les" : "le"} ${part[1]} represente combien`;

  // « Quel mois je vais manquer d'argent ? » : la trésorerie, et non un classement des mois.
  if (
    /^(?:quel mois|quand) (?:est ce que )?(?:je |on )(?:vais |va |risque de )?(?:manquer|manque|etre a court) (?:d argent|de tresorerie|de cash)$/.test(
      texte,
    )
  )
    return "ma tresorerie tient jusqu a quand";

  // « De combien ont augmenté mes charges depuis un an ? » : vos charges, et non les prix des fournisseurs.
  const hausse =
    /^de combien (?:ont |a )?(?:augmente|baisse|monte|evolue)(?:nt|s|es)? (?:mes |les |mon |le |la |ma )?(charges|depenses|ventes|salaires|loyer|electricite|chiffre(?: d affaires)?|ca)(?: (?:depuis|en|sur) (?:un an|1 an|l an dernier))?$/.exec(
      texte,
    );
  if (hausse) return `${hausse[1]} le mois dernier par rapport a l an dernier`;

  // « Combien de couverts pour payer mon loyer » : la même question que « combien je dois vendre ».
  const chargeEnCouverts = new RegExp(
    `^(?:il faut |il me faut )?combien de (?:couverts|clients|repas) (?:il (?:me )?faut )?pour (?:payer|couvrir|rembourser) (?:le |la |les |l |mon |ma |mes )(${A_PAYER})$`,
  ).exec(texte)?.[1];
  if (chargeEnCouverts) return `combien je dois vendre pour payer mon ${chargeEnCouverts}`;

  // « Combien de couverts pour payer un salaire de 2 500 € » : les ventes à faire, dites aussi en couverts.
  const couvertsPour =
    /^(?:il faut |il me faut )?combien de (?:couverts|clients|repas) (?:en plus )?(?:il faut )?pour (?:payer|financer|couvrir|rembourser) (?:un |une |le |la |mon |ma )?((?:[a-z]+ ){1,3}?)(?:de |a |d )?(\d{2,6}) ?(?:€|euros?)?(?: de plus)?$/.exec(
      texte,
    );
  if (couvertsPour) return `combien de ventes pour payer ${couvertsPour[1]}a ${couvertsPour[2]} euros`;

  // « Si j'augmente mes prix de 5 %, je gagne combien de plus ? » : la simulation, sans la fin de la phrase.
  const prix =
    /^(si (?:j |je |on |nous )?(?:augmente|monte|baisse|reduis|diminue)(?: tous)? (?:mes |les |nos )prix de \d{1,2}(?:,\d+)? ?(?:%|pour ?cents?))(?: (?:je|on|ca|cela|combien|quoi|gagne|gagnerais|gagnerai|perds|perdrais|rapporte|rapporterait|fait|ferait|donne|me|nous|de|en|plus|moins|par|mois))+$/.exec(
      texte,
    )?.[1];
  if (prix && !/(?<= )(?:vendre|dois|faut|perdre)(?= |$)/.test(texte)) return prix;

  // « Combien d'anomalies HACCP ce mois-ci ? » : les contrôles, et non les chiffres inhabituels.
  if (
    /(?<= |^)(?:anomalies?|problemes?|ecarts?|non conformites?|soucis?)(?= |$)/.test(texte) &&
    /(?<= |^)(?:haccp|hygiene)(?= |$)/.test(texte)
  )
    return `controles haccp ${jours(texte) || quand(texte)}`.trim();

  // « Comment baisser mon coût matière ? » : des pistes, et non le chiffre seul.
  if (
    /^(?:comment|que faire pour|quoi faire pour) (?:faire )?(?:baisser|reduire|diminuer|ameliorer|faire baisser) (?:mon |ma |mes |le |la |les )(?:cout matieres?|food cost|ratio matieres?|masse salariale|cout du personnel|charges|depenses|couts?|rentabilite)$/.test(
      texte,
    )
  )
    return "comment gagner plus d argent";
  return null;
}

/** Un jour faible, les tables, les livraisons en retard et les règles d'hygiène. */
function joursEtLivraisons(texte: string): string | null {
  // « Pourquoi samedi dernier était faible ? » : les ventes de ce jour, avec d'où vient l'écart.
  const faible = new RegExp(
    `^pourquoi (?:(?:le |ce )?((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?|hier|avant hier|(?:la )?semaine derniere|mois dernier|(?:mois de )?(?:${MOIS}))) (?:etait|a ete|fut)(?: si| aussi| tres| trop)? (?:faible|calme|mauvaise?|nulle?|mou|bas|basse|vide|bonne?|fort|forte)$`,
  ).exec(texte)?.[1];
  if (faible) return `ca de ${faible.replace(/^(?:la|le) /, "").replace(/^mois de /, "")}`;

  // « Combien de tables pour le 31 décembre ? », « le plus gros groupe à venir »
  const tables = /^combien (?:de |j ai de |on a de )tables? (?:pour |le |au )(.+)$/.exec(texte)?.[1];
  if (tables && !/(?<= |^)(?:faire|gagner|atteindre|payer|salle|terrasse)(?= |$)/.test(tables))
    return `combien de reservations ${tables}`;
  if (
    /^(?:quel(?:le)? est |c est quand )?(?:le |la |mon |ma )?(?:plus )?(?:gros|grosse|grand|grande|prochain|prochaine) (?:groupe|tablee?|reservation)(?: (?:a venir|prevue?|attendue?|reservee?))?$/.test(
      texte,
    )
  )
    return "grandes tables reservees des 30 prochains jours";

  // « Il manque quelqu'un ce week-end ? » : le planning suffit-il ?
  const manque =
    /^(?:est ce qu )?(?:il |nous )?(?:me )?manque(?: t il)? (?:quelqu un|du monde|des gens)((?: .+)?)$/.exec(texte);
  if (manque) return `est ce qu il manque du monde au planning${manque[1] || " aujourd hui"}`;

  // « Le café me revient à combien ? »
  const revient =
    /^(?:le |la |les |l |mon |ma )?([a-z]{3,}(?: [a-z]+)?) (?:me |nous )(?:revient|reviennent) a combien$/.exec(
      texte,
    )?.[1];
  if (revient) return `prix du ${revient}`;

  // « Lequel de mes deux restaurants est le plus rentable ? »
  const lequel =
    /^(?:lequel|laquelle) (?:de |des |entre )?(?:mes |nos |ces )?(?:deux |trois |2 |3 )?(?:restaurants?|etablissements?|sites?|adresses?) (.+)$/.exec(
      texte,
    )?.[1];
  if (lequel) return `quel restaurant ${lequel}`;

  // « Un serveur peut travailler combien d'heures d'affilée ? » : la pause due, et non les heures d'une personne.
  if (
    /(?<= |^)(?:combien|quand)(?= |$)/.test(texte) &&
    /(?<= |^)heures? (?:d affilee|de suite|d un coup|sans pause)(?= |$)/.test(texte)
  )
    return "pause obligatoire au bout de combien d heures";
  // « La date du jambon est dépassée de 2 jours », « le lait est périmé depuis hier » : on jette, quel que soit le délai.
  if (
    /(?<= |^)(?:(?:est|sont|etait|etaient) (?:perimee?s?|depassee?s?)|perimee?s? (?:depuis|d hier|de \d+)|(?:date|dlc) (?:\w+ ){0,4}(?:depassee?s?|passee?s?))(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:combien|quels?|quelles?|qui|liste|ddm|preference|documents?|contrats?|titres?|cartes?|recepisses?|permis|passeport|assurances?|extincteurs?|visites?|attestations?|certificats?|factures?|licences?|sejour|paiement|delais?|budget|objectifs?|temperatures?|seuils?|heures?|horaires?|demain|bientot|quand|j ai|a t on|y a t il)(?= |$)/.test(
      texte,
    )
  )
    return "la dlc est depassee je le jette";
  // « Qui m'a livré en retard ? » : les livraisons, et non les retards de l'équipe.
  if (
    /(?<= |^)(?:qui|quels?|quelles?|fournisseurs?|livreurs?)(?= |$)/.test(texte) &&
    /(?<= |^)(?:livre|livree?s?|livrent|livraisons?|fournisseurs?) (?:\w+ ){0,3}?(?:en|du) retard(?= |$)/.test(texte)
  )
    return "livraisons en retard";
  // « Quelqu'un a annulé pour ce soir ? » : les tables annulées, et non le planning.
  if (
    !/(?<= |^)derniere? (?:moment|minute)(?= |$)/.test(texte) &&
    /^(?:est ce qu )?(?:quelqu un a|il y a (?:des gens )?qui (?:a|ont)|des (?:clients|gens) ont|on a|une table a) (?:\w+ )?annulee?(?= |$)/.test(
      texte,
    )
  )
    return `combien de reservations annulees ${/(?<= |^)(?:ce soir|ce midi|aujourd hui|demain(?: soir| midi)?|hier(?: soir| midi)?|ce week end|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi)?)(?= |$)/.exec(texte)?.[0] ?? quand(texte)}`.trim();
  // « Quel mois je vais avoir du mal en trésorerie ? » : la banque à venir, et non les ventes de chaque mois.
  if (
    /(?<= |^)(?:tresorerie|banque|argent)(?= |$)/.test(texte) &&
    /(?<= |^)(?:du mal|difficultes?|problemes?|dans le rouge|juste|serree?|tendue?|coince\w*)(?= |$)/.test(texte) &&
    /(?<= |^)(?:vais|va|allons|serai|sera|serons|quand|quel mois)(?= |$)/.test(texte)
  )
    return "quand est ce que je serai a decouvert";

  return null;
}

/** L'essai d'un salarié, les livraisons, la trésorerie à venir et les règles d'hygiène. La première règle reconnue répond. */
export function lecture6(texte: string): string | null {
  return essaiEtSimulations(texte) ?? joursEtLivraisons(texte);
}
