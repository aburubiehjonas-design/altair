import { quand } from "./mots";

/** Les plats peu vendus, les remplacements, les stocks et les heures supplémentaires. La première règle reconnue répond. */
export function lecture7(texte: string): string | null {
  // « Quel plat je vends jamais ? » : les moins vendus, et non leur marge.
  if (
    /^(?:quels? |quelles? |les )(?:plats?|produits?|desserts?|boissons?|vins?|entrees?) (?:\w+ ){0,5}?(?:jamais|presque pas|presque jamais|personne ne (?:prend|commande|mange))(?= |$)/.test(
      texte,
    )
  )
    return `${/(?:plats?|produits?|desserts?|boissons?|vins?|entrees?)/.exec(texte)![0].replace(/s?$/, "s")} les moins vendus ${quand(texte)}`.trim();
  // « Qui remplace Sacha s'il est malade ? » : trouver un remplaçant, et non la liste de ses absences.
  const remplace =
    /^(?:mais )?qui (?:peut |va |pourrait )?rempla(?:ce|cer|cera) (?:le |la |l |mon |ma )?([a-z]{2,}) (?:si |s |quand |pendant |demain|ce soir|aujourd hui)/.exec(
      texte,
    )?.[1];
  if (remplace && !/(?:jours?|heures?|produits?)/.test(remplace))
    return `qui peut remplacer ${remplace} ${/(?:demain|ce soir)/.exec(texte)?.[0] ?? ""}`.trim();
  // « Yanis peut faire 12 heures demain ? », « combien d'heures dans une journée ? » : la durée la plus longue permise.
  if (
    /(?<= |^)(?:peut|peuvent|a le droit de|ont le droit de) (?:faire|travailler) (?:plus de |jusqu a )?(?:1\d|combien d) ?(?:h|heures)(?= |$)(?!.*(?:semaine|mois|affilee|de suite|d un coup|sans pause))/.test(
      texte,
    ) ||
    /^combien (?:de temps|d heures) (?:max(?:imum)? )?(?:un |une |mon |ma )?(?:salariee?|employee?|serveu\w+|cuisinier\w*|commis|apprentie?) (?:adulte )?(?:peut|a le droit de) (?:faire|travailler)(?! .*(?:semaine|mois|affilee|de suite|sans pause))/.test(
      texte,
    )
  )
    return "combien d heures maximum par jour";
  // « Quel temps passe-t-on à table ? » : une durée que la caisse ne donne pas, et non les réservations.
  if (/^(?:combien de|quel) temps (?:passe|passent|reste|restent)(?: \w+){0,3} (?:a table|sur place)$/.test(texte))
    return "combien de temps passe un client a table";
  // « Mes stocks de vin valent combien ? »
  if (/^(?:mon |mes |le |les )stocks?(?: (?:de |d |du |des )\w+)? (?:vaut|valent)(?: combien)?$/.test(texte))
    return "valeur du stock";
  // « Prépare ma commande de la semaine » : ce qui manque au stock, et non les livraisons déjà prévues.
  if (
    /^(?:prepare|fais|faire|preparer|propose)(?: moi)? (?:ma |la |une |mes |les )(?:prochaine )?commandes?(?= |$)(?!.*(?:chez|a l equipe))/.test(
      texte,
    )
  )
    return "que dois je commander";
  // « Combien de bouteilles de champagne j'ai vendues ? » : des ventes, et non le stock.
  const bouteilles =
    /(?<= |^)(?:vendue?s?|ventes?) (?:combien )?(?:de |d )?(?:bouteilles?|verres?|coupes?) (?:de |d )([a-z]{4,}(?: rouge| blanc| rose)?)(?= |$)|(?<= |^)(?:bouteilles?|verres?|coupes?) (?:de |d )([a-z]{4,}(?: rouge| blanc| rose)?) (?:\w+ ){0,3}?vendue?s?(?= |$)/.exec(
      texte,
    );
  if (bouteilles && !/(?<= |^)reste\w*(?= |$)/.test(texte)) {
    const nom = bouteilles[1] ?? bouteilles[2]!;
    return `ventes de ${nom} ${texte.slice(bouteilles.index + bouteilles[0].length).replace(/^ j ai vendue?s?/, "")}`
      .replace(/ +/g, " ")
      .trim();
  }
  // « Ma plus grosse dépense hors salaires » : la liste des charges sans ce poste, et non les salaires.
  const horsPoste =
    /(?<= |^)plus (?:grosses?|grandes?|importantes?) (?:charges?|depenses?|frais|postes?)(?: de (?:charges?|depenses?))? (?:hors|sans|sauf|en dehors d|a part) (?:de |des |les |le |la |l |mes )?(salaires?|personnel|loyer|achats|marchandises)(?= |$)/.exec(
      texte,
    )?.[1];
  if (horsPoste) return `mes charges hors ${horsPoste} ${quand(texte)}`.trim();
  // « On tient combien de mois ? » : les jours d'avance en banque.
  if (
    /^(?:je|on|nous) (?:tiens|tient|tenons|peux tenir|peut tenir) (?:encore )?combien de (?:temps|jours|semaines|mois)$/.test(
      texte,
    )
  )
    return "je tiens combien de temps avec ma tresorerie";
  // « Est-ce que je tiens jusqu'à mars ? » : la banque à venir.
  const tenir =
    /^(?:est ce qu ?e? ?)?(?:je|on|ca|nous) (?:tiens|tient|tenons|tiendrai|tiendra|passe|passerai|vais tenir|va tenir) (?:encore )?jusqu (?:a |en |au )(.*)$/.exec(
      texte,
    );
  if (tenir)
    return `combien j aurai en banque ${/(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)/.test(tenir[1]!) ? `fin ${tenir[1]}` : ""}`.trim();
  // « Je veux gagner 5 000 par mois » : les ventes qu'il faut pour cela, et non le résultat des mois passés.
  const gagner =
    /^(?:je veux|je voudrais|j aimerais|on veut|je souhaite|il faut|je dois|comment)(?: que je| qu on)? gagner (\d{3,6}) ?(?:€|euros?)?(?: (?:net|nets))? ?(?:par mois|chaque mois|tous les mois|dans le mois)$/.exec(
      texte,
    )?.[1];
  if (gagner) return `combien de ventes pour gagner ${gagner} euros par mois`;
  // « Un cheveu dans l'assiette, je fais quoi ? » : la même consigne, même sans nommer le client.
  if (
    /(?<= |^)(?:cheveux?|poils?|insectes?|mouches?|cafards?|corps etrangers?|(?:bout|morceau|eclat) de (?:verre|plastique|metal)|vers?) dans (?:l |le |la |un |une |son |sa |mon |ma )?(?:assiettes?|plats?|salades?|soupes?|desserts?|pizzas?|burgers?)(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:combien|avale\w*|verse|mange)(?= |$)/.test(texte)
  )
    return "un client a trouve un cheveu dans son plat";
  // « Est-ce que le lundi vaut le coup ? » : ce que ce jour rapporte une fois payés les achats et l'équipe.
  const vautLeCoup =
    /^(?:est ce qu ?e? ?)?(?:ouvrir )?(?:le |les )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:vaut|vaux|valent|en vaut|me rapporte assez|est utile|sert)(?: (?:le coup|la peine|a quelque chose))?$|^(?:est ce qu ?e? ?)?(?:ca vaut le coup|ca vaut la peine|ca sert) (?:d ouvrir|d etre ouvert) (?:le )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/.exec(
      texte,
    );
  if (vautLeCoup) return `je peux fermer le ${vautLeCoup[1] ?? vautLeCoup[2]}`;
  // « Le personnel mange gratuitement, ça me coûte combien ? » : les repas, et non toute la masse salariale.
  if (
    /(?<= |^)(?:personnel|equipe|salaries|employes|serveurs) (?:mange|mangent|dejeune|dejeunent|dine|dinent)(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:cout\w*|combien|prix)(?= |$)/.test(texte)
  )
    return "combien me coutent les repas du personnel";
  // « Je dois déclarer un extra ? » : la déclaration d'embauche, et non une proposition de planning.
  if (
    /(?<= |^)declar(?:e|er|ation)(?= |$).*(?<= )(?:extras?|saisonniers?|stagiaires?|apprentis?|cdd)(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:accident|combien)(?= |$)/.test(texte)
  )
    return "dpae pour un extra";
  // « Assez de couverts pour vivre ? » : le nombre qu'il faut pour ne rien perdre, et non la vaisselle.
  if (
    /(?<= |^)(?:assez|suffisamment|combien) (?:de |d )(?:couverts|clients|monde|ventes)(?= ).*(?<= )pour (?:vivre|s en sortir|m en sortir|tenir|survivre|tourner)(?= |$)/.test(
      texte,
    )
  )
    return "combien de couverts pour etre rentable";
  // « Combien de couverts demain midi, à ton avis ? » : « avis » n'est pas un avis de client.
  const sansAvis = texte
    .replace(
      /(?<= |^)(?:a (?:ton|votre) avis|(?:d apres|selon) (?:toi|vous)|tu (?:penses|crois) (?:qu(?:e|oi)?)?)(?= |$)/g,
      " ",
    )
    .replace(/ +/g, " ")
    .trim();
  if (sansAvis && sansAvis !== texte) return sansAvis;
  // « Montre-moi les heures sup de décembre » : les heures faites, et non la règle des majorations.
  const sup =
    /^(?:montre|donne|affiche|liste|je veux (?:voir)?|fais voir)(?: moi| nous)? (?:les |mes |nos |des )?(heures sup\w*)(.*)$/.exec(
      texte,
    );
  if (sup) return `${sup[1]}${sup[2] || " ce mois ci"}`;

  return null;
}
