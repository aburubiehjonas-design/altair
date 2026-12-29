import { PRODUIT, MOIS, avec } from "./mots";

/** Les ventes et les achats qui changent, les prix de la carte, l'effectif. */
function ventesEtAchats(texte: string): string | null {
  // « Quel jour de la semaine je fais le moins de chiffre ? » : tous les jours de la semaine, et non la semaine en cours.
  const jourFort =
    /^quels? (?:est le )?jours?(?: de la semaine)? (?:est ce que |ou |que )?(?:(?:je|on|nous) (?:fais|fait|faisons|vends|vend|vendons|encaisse)|(?:j|on) (?:ai|a)|ca (?:marche|travaille)) (?:le )?(plus|moins|mieux|pire)(?: bien)?(?: (?:de |d )(?:chiffre(?: d affaires)?|ca|ventes|recettes|argent|monde|clients))?$/.exec(
      texte,
    )?.[1];
  if (jourFort) return `quel jour est le plus ${/moins|pire/.test(jourFort) ? "calme" : "fort"}`;

  // « Mes achats de viande ont augmenté ? », « je dépense plus en boissons qu'avant ? » : ces achats, comparés.
  const achatDe =
    /^(?:est ce que )?(?:mes |les |nos )?(?:achats?|depenses?) (?:de |d |en )([a-z]{3,}) (?:ont |a |sont |est )?(?:en )?(?:augment|baiss|mont|diminu|hausse|explos|grimp|recul)\w*(?= |$)/.exec(
      texte,
    )?.[1] ??
    /^(?:est ce que )?(?:je|on|nous) (?:depense|depensons|achete|achetons) (?:plus|moins) (?:en |de |d )([a-z]{3,}) (?:qu avant|que d habitude|que le mois dernier|en ce moment)$/.exec(
      texte,
    )?.[1];
  if (achatDe && !/^(?:personnel|loyer|energie|electricite|gaz)$/.test(achatDe))
    return avec(`combien j ai depense en ${achatDe}`, texte);

  // « Mes ventes de vin ont baissé ? » : ses ventes, le sens est dit par `direTendance`.
  const vendu = new RegExp(
    `^(?:est ce que )?(?:mes |les |nos )?ventes (?:de |d |du |des )(${PRODUIT}) (?:ont |sont |est )?(?:en )?(?:augment|baiss|mont|diminu|hausse|chut|recul|progress)\\w*(?= |$)`,
  ).exec(texte)?.[1];
  if (vendu) return avec(`mes ventes de ${vendu}`, texte);

  // « Mon produit le plus cher », « avec 10 % de remise il faut combien de clients en plus ? »
  if (
    /^(?:quels? est |c est quoi )?(?:mon |le )?(?:produit|article|vin|dessert|cocktail|biere|boisson|menu|formule|entree) le (?:plus|moins) cher(?: a la carte| en ce moment)?$/.test(
      texte,
    )
  )
    return `quel est le plat le ${/moins/.test(texte) ? "moins" : "plus"} cher de ma carte`;
  const remise =
    /^(?:avec|si je fais|pour) (\d{1,2}(?:,\d+)? ?%) de (?:remise|reduction|rabais|promo\w*) .*combien de (?:clients|couverts|ventes)(?= |$)/.exec(
      texte,
    )?.[1];
  if (remise) return `si je baisse mes prix de ${remise} combien de clients en plus`;

  // « Comment je fais pour baisser mes charges de personnel ? » : des pistes, et non l'adresse d'une page.
  if (
    /^comment (?:est ce que )?(?:je |on |nous )?(?:(?:fais|fait|peux|peut|dois) )?(?:pour )?(?:baiss|redui|diminu|optimis|maitris)\w* (?:mes |mon |ma |le |la |les )?(?:charges?|couts?|frais|depenses?|masse salariale|food cost|ratio)(?: (?:de |d )?(?:personnel|matieres?|salaires?|salariales?|marchandises?|achats?))?$/.test(
      texte,
    )
  )
    return "ou est ce que je perds de l argent";

  // « Combien de repas par service on fait en moyenne ? »
  if (
    /^(?:on fait |je fais )?combien (?:de |d )(?:repas|couverts|clients|assiettes) (?:par|a chaque) service(?: (?:on fait|je fais|en moyenne|on sert|je sers))*$/.test(
      texte,
    )
  )
    return "combien de couverts en moyenne par jour";

  // « Le deuxième trimestre était meilleur ? » : ses ventes, comparées, et non un classement.
  const trimestre =
    /^(?:est ce que )?(?:le |mon )?((?:premier|deuxieme|second|troisieme|quatrieme|dernier) (?:trimestre|semestre)) (?:etait|est|a ete|a) (?:il )?(?:meilleur|mieux|bon|bien|pire|moins bon|mauvais|marche|mieux marche|bien marche)$/.exec(
      texte,
    )?.[1];
  if (trimestre) return `chiffre d affaires du ${trimestre}`;

  // « Quand Yanis est en repos ? » : ses jours, et non la règle du repos.
  const enRepos =
    /^(?:quand (?:est ce que |est ce qu )?|quels? jours? )?(?!(?:qui|on|je|il|elle|personne|equipe|tout|salarie|cuisine|salle|combien)(?= ))([a-z]{3,}) est (?:en|de) repos(?: (?:quand|quels? jours?|cette semaine|la semaine prochaine|demain|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))?$/.exec(
      texte,
    );
  if (enRepos) return texte.replace(enRepos[0], `jours de repos de ${enRepos[1]}`);

  // « Combien de cuisiniers j'ai », « combien j'ai de serveurs » : l'effectif, et non le service du jour.
  const effectif =
    /^combien (?:(?:j ai|on a|nous avons|ai je) )?(?:de |d )?(cuisiniers?|cuisinieres?|serveurs?|serveuses?|personnes en (?:cuisine|salle))(?: (?:j ai|on a|nous avons|ai je|a t on|est ce que j ai|dans (?:mon|l) equipe|en tout|au total))*$/.exec(
      texte,
    )?.[1];
  if (effectif) return `effectif en ${/^cuisin|cuisine$/.test(effectif) ? "cuisine" : "salle"}`;

  // « Mes clients augmentent ou pas », « mes ventes sont stables ? » : le sens est dit par `direTendance`.
  const clients =
    /^(?:est ce que |pourquoi )?(?:mes |les |nos |le nombre de )(?:clients|couverts) (?:baiss|augment|diminu|recul|progress)\w*(?: ou (?:pas|non))?(?: depuis quand)?$/;
  if (clients.test(texte)) return "couverts et ticket moyen";
  if (/^(?:est ce que )?(?:mes |les )?ventes (?:sont|restent) stables?$/.test(texte)) return "mes ventes baissent";
  return null;
}

/** Les factures, les congés, les charges à venir et ce que rapporte un produit. */
function facturesEtCharges(texte: string): string | null {
  // « Est-ce que la boucherie est payée », « factures en attente »
  const chez =
    /^(?:est ce que )?(?:la |le |l |mon |ma )(boucherie|boucher|poissonnerie|poissonnier|primeur|maraicher|boulangerie|boulanger|cremerie|brasseur|caviste) (?:est|a ete|a bien ete) (?:bien |deja )*(?:payee?|reglee?)$/.exec(
      texte,
    )?.[1];
  if (chez) return `factures a payer chez ${chez}`;
  if (
    /^(?:j ai )?(?:combien de |quelles? |mes |les )?factures? (?:sont |encore )*en attente(?: de paiement)?$/.test(
      texte,
    )
  )
    return "factures a payer";
  if (/^(?:mes |les |quelles? )?factures? en attente de (?:validation|verification|controle)$/.test(texte))
    return "factures a valider";

  // « Est-ce que tout est propre »
  if (/^(?:est ce que )?(?:tout|la cuisine|le restaurant|la salle) est (?:bien )?propre$/.test(texte))
    return "la cuisine a ete nettoyee";

  // « Compare novembre à novembre dernier » : le même mois, un an avant, et non ce mois comparé à lui-même.
  const memeMois = new RegExp(
    `^(?:compare(?:r|z)?(?: moi)? )?(.*?)(?<= |^)(${MOIS}) (?:a|et|avec|contre|vs|par rapport a|versus) (?:celui de |mois de )?\\2 (?:dernier|passe|precedent|d avant)$`,
  ).exec(texte);
  if (memeMois)
    return `${memeMois[1]!.trim() ? `${memeMois[1]}${memeMois[2]}` : `ca de ${memeMois[2]}`} par rapport a l an dernier`;

  // « Il me manque combien pour finir le mois comme novembre »
  const comme = new RegExp(
    `^(?:combien )?(?:il )?(?:me |nous )?manque(?: t il)? (?:combien )?pour (?:finir|faire)(?: le mois| un mois)? comme (?:en )?(${MOIS})$`,
  ).exec(texte)?.[1];
  if (comme) return `combien il manque pour faire autant qu en ${comme}`;

  // « Yanis a droit à combien de congés »
  const droits = /^(\w{3,}) a (?:encore )?(?:droit a )?combien de (?:jours de )?conges?$/.exec(texte)?.[1];
  if (droits && !/^(?:elle|equipe|personne|salarie|salariee)$/.test(droits))
    return `combien de jours de conges reste a ${droits}`;

  // « Et si je paie 10 000 € de travaux » : ce qu'il resterait en banque, et non les salaires.
  const depense =
    /^(?:et )?si (?:je |on |nous )(?:paie|paye|depense|investis|investit|achete|sors)s? (?:pour )?(\d{3,7}) (?:€|euros?) (?:de |d |en |pour )(?:des |les |la |le |un |une )?(?!plus|moins)(\w+(?: \w+)?)$/.exec(
      texte,
    );
  if (depense) return `est ce que je peux acheter ${depense[2]} a ${depense[1]} euros`;

  // « Combien coûte la viande par semaine ? » : les achats de viande, et non les ventes de la semaine.
  const ALIMENT =
    "viandes?|poissons?|legumes?|fruits?|volailles?|poulets?|fromages?|pains?|boissons?|surgeles?|epicerie";
  const aliment =
    new RegExp(
      `^combien (?:est ce que )?(?:(?:me |nous |ca )?coute(?:nt)?|(?:je |on |nous )(?:depense|depensons|achete|achetons)) (?:en |de |d |la |le |les |l )?(${ALIMENT}) (?:par|chaque) (jour|semaine|mois)$`,
    ).exec(texte) ??
    new RegExp(
      `^(?:la |le |les |l |achats? (?:de |d |en )?)(${ALIMENT})(?: (?:me |nous |ca )*coute(?:nt)?(?: combien)?)? (?:par|chaque) (jour|semaine|mois)$`,
    ).exec(texte);
  if (aliment)
    return `achats de ${aliment[1]} ${aliment[2] === "mois" ? "le mois dernier" : "ces 4 dernieres semaines"}`;
  // « Mes charges sont trop élevées ? » : toutes les charges, et non les seuls salaires.
  if (
    /^(?:est ce que )?(?:mes |les |nos )(?:charges|frais|depenses) (?:sont|c est) (?:elles )?(?:trop )?(?:elevee?s|hautes?|lourdes?|grosses?|importantes?|normales?)$/.test(
      texte,
    )
  )
    return "charges du mois dernier";
  // « Si je supprime le service du dimanche » : ne plus ouvrir ce jour-là.
  const sansJour =
    /^si (?:je |on )(?:supprime|arrete|enleve) (?:le |les )?(?:services?|midis?|soirs?)? ?(?:du |le |des |de )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: (?:je|on|ca) .*)?$/.exec(
      texte,
    )?.[1];
  if (sansJour && !/midi|soir/.test(texte)) return `si je ferme le ${sansJour}`;

  // « Le plat du soir rapporte combien par semaine », « combien rapporte le vin par semaine » : ce produit seul.
  const rapporte =
    new RegExp(
      `^(?:le |la |les |l )?(${PRODUIT}) (?:me |nous )?(?:rapporte(?:nt)?|fait|font) combien par (jour|semaine|mois)$`,
    ).exec(texte) ??
    new RegExp(
      `^combien (?:me |nous )?(?:rapporte(?:nt)?|fait|font) (?:le |la |les |l )?(${PRODUIT}) par (jour|semaine|mois)$`,
    ).exec(texte);
  if (rapporte) return `ventes de ${rapporte[1]} par ${rapporte[2]}`;

  // « Montre-moi les avis négatifs »
  if (
    /^(?:montre|donne|affiche|lis)(?: moi)? (?:les |mes |des )?(?:avis (?:negatifs?|mauvais)|mauvais avis)$/.test(texte)
  )
    return "les derniers mauvais avis";

  return null;
}

/** Les ventes et les achats qui changent, les congés, les factures et les charges à venir. La première règle reconnue répond. */
export function lecture2(texte: string): string | null {
  return ventesEtAchats(texte) ?? facturesEtCharges(texte);
}
