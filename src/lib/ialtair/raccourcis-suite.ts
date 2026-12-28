/** Phrases réécrites avant lecture, deuxième partie (voir `raccourcis.ts` pour l'ordre). */

/** Effectif, contrats, renforts, plats, frigos et échéance de TVA. */
export const raccourcisContratsEtPlanning = (texte: string): string =>
  texte
    // « Mon effectif », « qui est en CDI », « mes extras » : l'équipe, et non un planning ni des documents.
    .replace(
      /^(?:l |mon |notre |quel est (?:mon |l |notre ))?effectif(?: total| actuel| aujourd hui)?(?: (en (?:cuisine|salle)))?$/,
      (_tout, equipe: string | undefined) => `combien de salaries ${equipe ?? "j ai"}`,
    )
    .replace(
      /^(?:(?:qui|quel(?:le)?s? (?:salarie|employe|personne|serveur|cuisinier)e?s?) (?:est|sont) (?:en |a |mes |les |nos |un )?|(?:mes|les|nos) (?:salaries en |employes en )?)(cdi|cdd|apprenti|alternan|stag|extra|temps partiel|temps plein)[a-z]*$/,
      (_tout, contrat: string) =>
        contrat.startsWith("temps")
          ? `combien de ${contrat} j ai`
          : `liste des ${{ apprenti: "apprentis", alternan: "apprentis", stag: "stagiaires", extra: "extras" }[contrat] ?? contrat}`,
    )
    .replace(/^(?:j ai|on a|nous avons) besoin d (?:un |une )?(?:extra|renfort)s?(?= |$)/, "faut il un extra")
    // « Il me manque quelqu'un demain ? » : le planning face aux ventes prévues, et non la liste de ceux qui viennent.
    .replace(
      /^(?:est ce qu |est ce que )?(?:il (?:me |nous )?manque|je manque de|on manque de) (?:t il )?(?:quelqu un|du monde|du personnel|des gens|une personne|personnel)(?= |$)(?! pour)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qui (?:est|a|fait)|combien (?:de (?:salaries?|personnes?) )?(?:sont )?|(?:quels? |combien de |les |mes )?(?:salaries?|personnes?)?) ?(?:sont |ont )?(?:un |en |au |aux |a )?(?:contrats? (?:de |a |d )?)?(\d{2}(?:,\d+)?) ?h(?:eures?)?(?: (?:au|par|de) contrat)?$/,
      "combien de salaries a $1 heures au contrat",
    )
    .replace(
      /^(?:mon |mes |le |les |quel est (?:mon |le ))?(?:food cost|couts? (?:de )?matieres?) (?:par|de chaque|pour chaque) (?:plat|produit|recette)s?(?= |$)/,
      "rentabilite de mes plats",
    )
    .replace(
      /^((?:quel |mon |le )?(?:ca|chiffre(?: d affaires)?)) (?:en )?(?:moyen(?:ne)? )?(?:par|de l) heure(?= |$)(?! travaill)/,
      "ventes par heure",
    )
    .replace(/^(?:mes |les )?(charges|depenses) (?:(?:qui sont |sont )?en hausse)(?= |$)/, "$1 qui augmentent")
    .replace(/(?<= |^)plus (?:grosse|grande) table (?:reservee?|de reservation)(?= |$)/, "plus grosse reservation")
    .replace(/(jours?(?: \w+){0,5} (?:plus|moins) de monde) en salle(?= |$)/, "$1")
    .replace(
      /^combien (?:de |d )(?:personnes?|clients?|tables?|gens) (?:\w+ )?(?:ont |a )?annulee?s?(?= |$)/,
      "combien de reservations annulees",
    )
    // « Quel frigo déconne ? » : les degrés relevés disent lequel.
    .replace(
      /^(?:quels?|un|mon|le|les|mes|j ai un) (?:frigos?|congelateurs?|chambres? froides?) (?:qui |ne )?(?:\w+ )?(?:hors (?:norme|limite|temperature)s?|trop chauds?|deconne(?:nt)?|bugg?u?e?(?:nt)?|chauffe(?:nt)?|refroidit? pas|a un probleme|ont un probleme)$/,
      "temperatures des frigos",
    )
    .replace(
      /^quand (?:est ce que |est ce qu )?(?:je |on |il )?(?:dois|doit|faut)(?: je| on| t on| il)? (?:payer|regler|verser|declarer) (?:la |ma )?tva$/,
      "date de la prochaine tva",
    )
    .replace(
      /^comment (?:\w+ ){0,2}(?:faire|gagner|vendre) (?:\w+ )?\d+ ?(?:%|pour cent) de plus(?: .*)?$/,
      "comment augmenter mon ca",
    );

/** Factures déjà payées, remises, plus grosses charges, caisse et coût horaire. */
export const raccourcisChargesEtPaiements = (texte: string): string =>
  texte
    // « Est-ce que j'ai payé METRO ? » : ses factures qui restent à payer.
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|ai je|on a|a t on)(?: bien| deja)* (?:paye|regle) (?:bien |deja )?(?:la |le |les |l )?(?!(?:la|le|les|l|mes|mon|ma|tous?|toutes?|trop|combien|plus|moins|assez|un|une|du|des|de|pour|en|cher|ce|cette|quoi|hier)(?= |$)|(?:salaires?|salariee?s?|paies?|equipe|employes?|urssaf|tva|impots?|cotisations?|charges?|taxes?|factures?|fournisseurs?|loyers?|electricite|eau|gaz|energie|edf|engie|assurances?|telephone|internet|comptable|credits?|emprunts?|prets?)(?= |$))([a-z]{3,}(?: [a-z]{3,}){0,2})$/,
      "factures a payer chez $1",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|ai je|on a|a t on)(?: bien| deja)* (?:paye|regle) (?:bien |deja )?(?:tou(?:s|tes) )?(?:les |mes |nos )(?:fournisseurs|factures)(?: fournisseurs| d achat)?$/,
      "factures a payer",
    )
    .replace(
      /^(?:a partir de |depuis )?(?:quand|quel(?:le)? (?:jour|date|moment))(?: du mois| dans le mois)? (?:est ce que |est ce qu )?(?:je |on |nous )?(?:suis|est|sommes|deviens|devient|serai) (?:je |on )?rentables?(?= |$)/,
      "seuil de rentabilite",
    )
    .replace(
      /^(?:combien |que )?(?:j ai |on a |ai je |ca m a |m ont )?(?:perdu|coute|coutent)(?: \w+){0,2} (?:avec |a cause de |a cause des |en |sur |par )?(?:les |des |mes |nos )?(offerts|remises|reductions|ristournes)(?= |$)/,
      "remises et offerts",
    )
    .replace(
      /^(?:(?:quel|c est quoi) (?:est )?)?(?:mon |le |notre )?(?:plus (?:gros|grand) )?(?:poste|budget) (?:de |d )?(?:depenses?|charges?|couts?) (?:le plus (?:gros|important|eleve) )?(?=(?:hors|sans|sauf|en dehors) |$)/,
      "mes plus grosses charges ",
    )
    .replace(
      /^(?:sur |dans )(?:quoi|quel sujet|quels sujets) (?:est ce que |est ce qu )?(?:je |on |nous )?(?:dois |doit |devons |devrais |faut )?(?:je |on |il )?(?:me |se |nous )?(?:concentre\w*|focalise\w*|mobilise\w*)/,
      "mes priorites",
    )
    .replace(
      /^(?:(?:mes |les |total des |combien de )?(?:charges|depenses|frais))(?= (?:hors|sans|sauf) (?:les |mes |des )?(?:salaires?|personnel|masse salariale)(?= |$))/,
      "mes plus grosses charges",
    )
    .replace(
      /^(?:les |mes |nos |quelles sont (?:les |mes )?)?(meilleures|pires|moins bonnes) ventes(?= |$)(?! (?:par|du restaurant|de l annee)(?= |$))(?!.*(?:jours?|semaines?|services?|heures?))/,
      (_, x: string) => `produits les ${x === "meilleures" ? "plus" : "moins"} vendus`,
    )
    .replace(
      /^(?:et )?(?:quelle|quelles|quel|quels) (?:charges?|depenses?|frais|couts?) (?:\w+ )?(?:a |ont |me |m a )*(?:le |la |les )?(?:plus )?(?:pese|pesent|coute|coutent)(?: le plus| lourd)?(?= |$)/,
      "mes plus grosses charges",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:(?:tous |tout )?(?:mes|les|nos) (?:salaries|employes|equipiers)|toute l equipe|tout le monde) (?:ont|a|ont ils|a t il) (?:bien |tous |tout )?(?:un |leur |son )?contrats?(?: de travail)?(?: a jour| signes?)?$/,
      "qui n a pas de contrat",
    )
    .replace(
      /^(?:ou|chez qui) (?:est ce que |est ce qu )?(?:je |on )?(?:peux |peut )?(?:acheter?|commander?|trouver?|payer?) (?:du |de la |de l |des |le |la |les |l )?([a-z]{3,}(?: [a-z]{3,})?) (?:au |a |le )?(?:moins cher|meilleur prix)$/,
      "prix du $1",
    )
    .replace(
      /^(?:j ai |il y a |on a |il reste )?(?:combien|quelle somme) (?:d argent )?(?:j ai |il y a |on a |il reste |y a t il )?(?:d argent )?(?:en|dans la|dans ma) caisse$|^(?:j ai|il y a|on a) combien (?:en|dans la|dans ma) caisse$/,
      "especes en caisse",
    )
    .replace(
      /^(?:quel est |combien coute |combien me coute |c est quoi )?(?:le |un |une |mon )?(?:cout |prix )?(?:d |de )?(?:une |un )?(?:heure )?(?:d |de )?(?:un |une |mon |mes |l )?(?:serveuse|serveur|cuisinier|cuisiniere|salarie|employe|equipier|equipe|personnel)s? (?:par heure|de l heure|a l heure)$/,
      "cout horaire moyen de l equipe",
    )
    // « J'aimerais bien connaître la marge » : la politesse n'est pas un mot de la question.
    .replace(
      /^(?:euh |ok |alors |bon |ben |la )*(?:j aimerais|je souhaite|je souhaiterais|j ai besoin de|j aurais besoin de) (?:bien )?(?:savoir|connaitre|avoir|voir)(?= )/,
      "je voudrais savoir",
    );

/** Rentabilité d'un plat ou d'un jour, gaspillage, groupes, budget d'achats et factures en retard. */
export const raccourcisMargesEtReservations = (texte: string): string =>
  texte
    // « CA par jour », « ventes de chaque jour » : une ligne par date, et non un seul total (C19-448).
    .replace(
      /^(?:mes |mon |le |les )?(?:ca|chiffre d affaires|ventes|recettes?|encaissements)(?: ht| ttc)? (?:par jour|(?:de |pour )?chaque jour)(?= |$)(?! (?:(?:de|dans) (?:la )?semaine$|et |ouvert|en moyenne|par |de service|en (?:carte|cb|espece|liquide|cheque|ticket|titre|virement|ligne)))/,
      "ventes jour par jour",
    )
    .replace(
      /^ventes jour par jour (?:de |sur |pour )(?=la semaine (?:derniere|passee)|cette semaine)/,
      "ventes jour par jour ",
    )
    // « CA de novembre par jour » : la période écrite avant.
    .replace(
      /^(?:mes |mon |le |les )?(?:ca|chiffre d affaires|ventes|recettes?|encaissements) (?:de |du |en |d )?((?:la |cette )?semaine(?: derniere| passee)?|(?:ce )?mois(?: ci| dernier| passe)?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)( \d{4})? par jour$/,
      "ventes jour par jour $1$2",
    )
    // « Combien je vends par jour en moyenne » : le CA moyen d'un jour, et non les couverts (C19-448).
    .replace(
      /^combien (?:est ce que )?(?:je |on |nous )(?:vends?|vendons) par (jour|semaine|mois)(?: en moyenne)?$/,
      "ca moyen par $1",
    )
    // « Encaissements moyens par mois » : le tableau des ventes, et non le seul mois en cours (C19-446).
    .replace(
      /^(?:mes |les )?encaissements (?:moyens?|totaux moyens) (?:par mois|mensuels?)(?= |$)|^(?:mes |les )?encaissements par mois en moyenne(?= |$)/,
      "ca moyen par mois",
    )
    .replace(
      /^(?:mes |les )?encaissements (?:totaux )?(?:(?:par|chaque) mois|mois par mois|mensuels?)(?= |$)(?! (?:en|par) (?:carte|cb|espece|liquide|cheque|ticket|titre|virement|ligne))/,
      "ventes par mois",
    )
    // « Combien j'ai fait de plus que l'an dernier en novembre » : les ventes, et non les achats (C19-452).
    .replace(
      /^combien (?:est ce que )?(?:j ai|on a|nous avons) fait (?:de|en) (?:plus|moins)(?: (?:que |qu en |qu |par rapport (?:a |au |aux )))?(?= |$|l |le |la |les |en |ce |cette |\w+$)/,
      (m) => (/ (?:que |qu |qu en |a |au |aux )$/.test(m) ? "ca par rapport a " : "ca"),
    )
    // « Top 3 des mois », « top 5 des jours en novembre » : les journées ou les mois, et non les plats (C19-453).
    .replace(
      /^(?:mon |le |mes )?top (\d{1,2}) (?:de |des |de mes )?(?:meilleure?s )?(jour|journee|mois|semaine)s?(?: de vente)?(?= |$)/,
      (_, n: string, quoi: string) =>
        quoi === "mois" ? "ventes par mois" : quoi === "semaine" ? "ventes par semaine" : `mes ${n} meilleurs jours`,
    )
    // « Masse salariale par heure travaillée » : le coût d'une heure (C19-453).
    .replace(
      /^(?:ma |la )?(?:masse salariale|salaires?) par heure(?: travaillee| de travail)?(?= |$)/,
      "cout horaire moyen de l equipe",
    )
    // « Ticket moyen par service », « quel service a le meilleur ticket moyen » : le midi face au soir (C19-449).
    .replace(
      /^(?:mon |le )?(ticket moyen|panier moyen) (?:par|de chaque|selon le) service(?= |$)|^quel service (?:a|fait) (?:le |mon )?(?:meilleur|plus gros|plus haut|plus bas) (?:ticket|panier)(?: moyen)?(?= |$)/,
      "ticket moyen le midi et le soir",
    )
    .replace(
      /^quel (?:est|etait|a ete) (?:mon |le )?(?:plus (?:mauvais|faible)|pire|moins bon) mois(?: de vente)?(?= |$)(?!.*(?:pour|en terme))/,
      "ventes par mois",
    )
    .replace(
      /^quel est (?:le |mon )?(plat|dessert|produit) (?:le |qui est le )(plus|moins) rentable(?= |$)/,
      "quel $1 est le $2 rentable",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:perds?|perdons|gagnes?|gagnons) (?:de l )?argent (?:quand j ouvre )?le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "ca vaut le coup d ouvrir le $1",
    )
    .replace(
      /^combien (?:je |on |nous |est ce que je |est ce qu on )(?:gagne|gagnons|me fais|se fait|margent?) (?:sur|avec|par) (?:un |une |le |la |les |chaque |mon |ma )(?=[a-z]{3,}(?: [a-z]+){0,2}$)(?!mois|jour|semaine|an$|annee|couvert|client|service|salarie|heure|midi|soir)/,
      "marge du ",
    )
    .replace(
      /^(?:j ai|on a|nous avons) jete combien de (?:marchandises?|nourriture|produits?)(?= |$)|^combien de (?:marchandises?|nourriture) (?:j ai|on a|nous avons) jetee?s?(?= |$)/,
      "gaspillage",
    )
    .replace(
      /^(?:quel|quels|chez quel) (?:est le )?fournisseurs? (?:est |vend |qui est )?(?:le |la |les )?(?:plus|moins) chere?s? (?:pour|sur|en) (?:le |la |les |l |du |de la )?(?=[a-z]{3,}$)/,
      "prix du ",
    )
    // « Ma masse salariale mois par mois » : sur un an, quand aucune période n'est dite.
    .replace(
      /^((?:ma |mon |le |la |mes |les )?(?:masse salariale|cout matieres?|marge(?: brute)?|ticket moyen|couverts) (?:mois par mois|par mois|de chaque mois))$/,
      "$1 sur les 12 derniers mois",
    )
    .replace(
      /^qui (?:a |ont )?annulee? (?:sa |leur |une |la |des )?(?:reservations?|tables?)(?= |$)/,
      "reservations annulees",
    )
    .replace(
      /^(?:combien (?:de |d ))?(?:gros )?(?:groupes?|grandes? tables?)(?: (?:reservee?s?|prevue?s?|attendue?s?))?(?= (?:cette|ce|aujourd|demain|la semaine|samedi|dimanche|vendredi|en |lundi|mardi|mercredi|jeudi))/,
      "grandes tables reservees",
    )
    .replace(
      /^si (?:mon |le |la |mes |les )?(?:loyer|assurance|energie|electricite|gaz|charges|credit|emprunt) (?:augmente|augmentent|monte|montent)(?:nt)? (?:de )?(\d+(?:,\d+)?) ?(?:€|euros?)(?: .*)?$/,
      "combien de ca pour financer une depense de $1 euros",
    )
    // « Si je baisse mon loyer de 500 € » : ce que cette économie rapporte, et non le prix d'un plat (C19-399).
    .replace(
      /^(?!.*(?<= )par (?:an|semaine|jour)(?= |$))(?:et )?(?:combien (?:je |j |on )(?:gagne\w*|economise\w*) )?si (?:(?:je |j |on )(?:baisse|reduis|reduit|diminue|economise) )?(?:(?:mon |le |la |mes |les |l )?(?:loyer|assurances?|energie|electricite|gaz|charges|depenses|frais) )?(?:baissent |baisse |diminuent |diminue )?(?:de )?(\d+(?:,\d+)?) ?(?:€|euros?)(?: (?:de moins|en moins))?(?: par mois)?(?: (?:de |sur (?:mes |les |le |mon )|sur l )(?:charges|loyer|depenses|frais|energie|electricite))?(?: (?:ca |cela |je |j |on |combien).*)?$/,
      (tout, somme: string) =>
        /(?<= )(?:baiss\w*|redui\w*|diminu\w*|economise\w*)(?= )/.test(tout) &&
        /(?<= )(?:loyer|assurances?|energie|electricite|gaz|charges|depenses|frais)(?= |$)/.test(tout)
          ? `combien de ca pour financer une economie de ${somme} euros`
          : tout,
    )
    // « Combien il me reste si je paie toutes mes factures ? » : le solde de la banque moins ces factures (C19-400).
    .replace(
      /^(?:et )?(?:(?:combien |qu est ce qu |que )?(?:il )?(?:me |nous )?(?:reste|resterait|restera|resterai)(?: t il)?(?: en banque| sur (?:le|mon) compte)? )?(?:si (?:je |on )(?:paie|paye|payais|regle|reglais)|une fois (?:payees? )?|apres (?:avoir (?:paye|regle) )?) ?(?:toutes )?(?:mes |les |nos )?factures(?: fournisseurs)?(?: (?:payees?|reglees?|il (?:me |nous )?(?:reste|resterait) (?:combien|quoi)|combien il (?:me |nous )?(?:reste|resterait)))?$/,
      "solde en banque apres toutes mes factures",
    )
    // « Combien devrait être ma masse salariale ? » : le repère du métier, et non le seul chiffre du mois (C19-401).
    .replace(
      /^(?:quel(?:le)? (?:est |serait )|c est quoi |combien )?(?:(?:la |le |une? |ma )?(?:bon(?:ne)? |ideale? )?(?:(?:pourcentage|taux|part|ratio) (?:ideale? )?(?:de |des |du )(?:la )?)?(?:masse salariale|salaires|personnel) (?:ideale?|recommandee?|conseillee?|a viser|a ne pas depasser)|(?:la |le |une? )(?:bon(?:ne)? |ideale? )(?:(?:pourcentage|taux|part|ratio) (?:de |des |du )(?:la )?)?(?:masse salariale|salaires|personnel)|(?:devrait|doit) (?:etre|representer|faire|peser) (?:ma |la |mes |les )(?:masse salariale|salaires))$/,
      "quelle part de salaires est normale en restauration",
    )
    // « La CFE est due quand ? » : sa date (CA19-249).
    .replace(
      /^(?:et )?(?:la |ma )?(?:cfe|cotisation fonciere)(?: des entreprises)? (?:est |se |elle |a )*(?:due |payer |paie |paye |tombe |a payer )*(?:pour |c est |le )*(?:quand|quel jour|quelle date)$/,
      "quand payer la cfe",
    )
    .replace(/^qui (?:a |s est )?(?:fait|occupe) (?:du |le )?menage(?= |$)/, "qui a fait le nettoyage haccp")
    .replace(
      /^(?:un |une |des |les |quels? )?(?:nouveaux? )?contrats? a (?:faire|rediger|preparer)$/,
      "qui n a pas de contrat",
    )
    .replace(
      /^comment (?:\w+ ){0,3}(?:calculer?|calcules|fixer?|fixes) (?:le |mon |un |mes |les |des )?(?:bon )?prix de vente(?= |$).*$/,
      "c est quoi le coefficient multiplicateur",
    )
    // « Combien il me reste à dépenser en achats » : le budget d'achats, et non le résultat.
    .replace(
      /^combien (?:(?:il |ca )?(?:me |nous )?reste(?: t il)?|(?:j ai|on a|ai je)) (?:encore )?(?:a|pour) (?:depenser|acheter|commander)(?: (?:en|pour|d|de|des|les|mes))?(?: (?:achats|marchandises|nourriture|courses))?(?= |$)/,
      "budget achats",
    )
    // « Factures en retard de paiement de Metro » : en retard, tout simplement (C19-454).
    .replace(
      /^((?:quelles? (?:sont )?)?(?:les |mes |la )?factures? en retard) (?:de |du )?(?:paiement|reglement)(?= |$)/,
      "$1",
    )
    // « Factures en retard de novembre » : les factures à payer, et non des achats de « retard » (C19-454).
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |la )?factures? en retard (?:de |en |du mois de |d )(?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/,
      "factures impayees de ",
    )
    // « Combien je dois à Boucherie Martin » : un fournisseur au nom composé (C19-454).
    .replace(
      /^combien (?:est ce que )?(?:je |on )?doi[st](?: je| on)?(?: encore)? (?:a |a la |au )(?=(?:boucherie|boulangerie|poissonnerie|cremerie|fromagerie|primeur|grossiste)(?= |$)|(?:cave|maison|epicerie|minoterie|brasserie|societe) \w{3,})/,
      "factures a payer chez ",
    )
    // « Factures en retard de chez Metro » : ce qui reste à lui payer. « De novembre » est une date,
    // et aucun fournisseur ne s'appelle « paiement » (C19-438).
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |la )?factures? (?:en retard|impayees?|a payer) (?:de chez|chez|de|du) (?!(?:la |ce|cette|l |plus|moins|\d|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois|jour|semaine|paiement|reglement))(?=\w{3,})/,
      "factures a payer chez ",
    )
    // « Factures impayées Metro » : ce fournisseur aussi, sans petit mot devant (C19-454).
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |la )?factures? (?:en retard|impayees?|a payer) (?=(?:metro|transgourmet|promocash|pomona|sysco|brake|episaveurs|passionfroid|terreazur|davigel|rungis)(?= |$))/,
      "factures a payer chez ",
    );

/** Sorties d'argent, TVA, creux de la semaine, pannes, entretiens et comparaison des restaurants. */
export const raccourcisBanqueEtMateriel = (texte: string): string =>
  texte
    // « Dépenses prévues », « combien je vais payer la semaine prochaine » : ce qui sortira de la banque.
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |des )?(?:(?:depenses?|paiements?|decaissements?) (?:prevue?s?|a venir)|sorties? (?:d argent |de tresorerie |bancaires? )?(?:prevues?|a venir)|prochaine?s? (?:depenses?|paiements?|decaissements?|sorties?(?: d argent)?))(?= |$)/,
      "l argent qui sortira",
    )
    .replace(
      /^(?:combien (?:d argent )?(?:je |on |nous )(?:vais|va|allons) (?:payer|debourser|decaisser|sortir|depenser)|(?:qu est ce qui|combien|ce qui|quoi) (?:va|doit) (?:etre (?:preleve|debite)|sortir)(?: (?:du|de la|sur le) (?:compte|banque))?) (?=(?:demain|la semaine prochaine|le mois prochain|cette semaine|ce mois|d ici|en \w+))/,
      "l argent qui sortira ",
    )
    // « Prévision de trésorerie à 3 mois », « trésorerie sur 30 jours » : ce qui vient, et non ce qui est passé (C19-332).
    .replace(
      /^(?:(?:ma |la |mon |le |une )?(?:prevision|previsionnel|projection|plan)s? (?:de |d )?(?:la |ma )?)?(?:ma |la )?(?:tresorerie|solde)(?: (?:previsionnel(?:le)?|prevue?|bancaire))? (?:a|sur|pour|dans)(?: les)? (\d{1,3}|un|deux|trois|six) (?:prochaine?s )?(jours?|semaines?|mois)(?: prochaine?s)?$/,
      "tresorerie dans $1 $2",
    )
    // « Quand est-ce que je passe dans le rouge » : la banque sous zéro, et non le résultat du mois (C19-332).
    .replace(
      /^(?:a partir de )?quand (?:est ce que )?(?:je |on |nous )?(?:vais je |va t on )?(?:passe|passer|passerai|passera|serai|sera|suis|serons|tombe|tomber|tomberai|vais passer|vais etre|va passer|va etre)(?: je| on)? (?:dans le|en) (?:rouge|negatif)$/,
      "quand serai je a decouvert",
    )
    // « Combien me coûte un salarié absent ? » : le coût d'une absence, et non leur nombre (C19-381).
    .replace(
      /^combien (?:ca |cela )?(?:me |nous )?coute (?:une absence|une? (?:salariee?|employee?|serveu\w+|cuisinier\w*|personne) absente?|(?:quand|si) (?:quelqu un|une? (?:salariee?|employee?|serveu\w+|cuisinier\w*)) (?:est|n est pas) (?:absente?|la))$/,
      "cout d une absence",
    )
    // « Qu'est-ce qui a le plus augmenté dans mes charges ? » : les charges, et non les prix des fournisseurs (C19-382).
    .replace(
      /^(?:qu est ce qui|c est quoi qui|qui|quoi) (?:a (?:le plus )?(?:augmente|monte)|(?:augmente|monte)(?: le plus)?)(?: le plus)? (?:dans |sur |de )?(?:mes |les |nos )?(charges|depenses|frais)(?= |$)/,
      "quelle charge a le plus augmente",
    )
    // « Combien d'électricité par couvert ? » : ce poste, sans l'appeler un produit vendu (C19-356, C19-383).
    .replace(
      /^combien (?:je depense |je paie |ca fait |ca coute )?(?:d |de |en )?(?:electricite|courant|energie|gaz) par (?:couvert|client)(?= |$)/,
      "energie par couvert",
    )
    // « Combien il me reste sur une commande Uber Eats ? » : la commission, et non le résultat (C19-384).
    .replace(
      /^combien (?:il |ca )?(?:me |nous )?(?:reste|je garde|je touche|je gagne)(?: t il)?(?: vraiment)? (?:sur |avec |d )?(?:une |les |mes |chaque )(?:commandes?|livraisons?)(?: (?:sur |de |en |par )?(?:uber eats|uber|deliveroo|just eat|livraison))?$/,
      "combien uber eats me prend par commande",
    )
    // « Je dépense combien en moyenne ? » : toutes les charges d'un mois moyen, et non les couverts (C19-421).
    .replace(
      /^(?:combien (?:est ce que )?(?:je |on |nous )(?:depense|depensons)|(?:je |on |nous )(?:depense|depensons) combien)(?: d argent)?(?: (?:par|chaque) mois)? en moyenne(?: (?:par|chaque) mois)?$/,
      "mes charges moyennes par mois",
    )
    // « Combien je dépense en moyenne chaque semaine ? », « dépenses moyennes par semaine » : ni les ventes, ni un mois (C19-428).
    .replace(
      /^(?:combien (?:est ce que )?(?:je |on |nous )(?:depense|depensons)|(?:je |on |nous )(?:depense|depensons) combien)(?: d argent)? (?:en moyenne (?:par|chaque) semaine|(?:par|chaque) semaine en moyenne)(?= |$)/,
      "mes charges moyennes par semaine",
    )
    .replace(
      /^combien (?:est ce que )?(?:je |on |nous )(?:depense|depensons)(?: d argent)? en moyenne (par|chaque) (jour|an)(?= |$)/,
      "mes charges $1 $2",
    )
    .replace(
      /^(?:mes |les )?depenses (?:(?:moyennes |en moyenne )?(?:par|chaque) semaine(?: en moyenne)?|semaine par semaine)(?= |$)(?!(?: de)? chez )/,
      "mes charges moyennes par semaine",
    )
    .replace(
      /^(?:combien (?:est ce que )?(?:je |on |nous )(?:gagne|gagnons)|(?:je |on |nous )(?:gagne|gagnons) combien)(?: d argent)? (?:en moyenne (?:par|chaque) semaine|(?:par|chaque) semaine en moyenne)(?= |$)/,
      "mon resultat moyen par semaine",
    )
    // « Heures moyennes par semaine de mes salariés » : les heures, et non leur coût ni le maximum légal (C19-429).
    .replace(
      /^(?:(?:les |mes )?heures (?:travaillees )?(?:moyennes|en moyenne) (?:par|chaque) semaine|combien d heures (?:par semaine en moyenne|en moyenne par semaine)|combien d heures (?:font|travaillent|fait|travaille) (?:mes |les |mon |l )(?:salaries|employes|equipe|equipes) (?:en moyenne )?par semaine(?: en moyenne)?)(?: (?:de |pour )(?:mes |les |l |mon )(?:salaries|employes|equipe|equipes))?(?= |$)/,
      "moyenne des heures par semaine",
    )
    // « CA moyen par service » : le midi et le soir, et non les couverts (C19-394).
    .replace(
      /^(?:quel est )?(?:mon |le )?(?:ca|chiffre d affaires) (?:moyen )?par service(?= |$)/,
      "ventes du midi et du soir",
    )
    // « Combien de couverts les jours fériés » : ceux de ces jours, et non la liste des jours fériés (C19-460).
    .replace(
      /^combien de (?:couverts|clients) (?:je fais |on fait |j ai |j ai fait )?(?:les |le |un |pendant les |lors des )?jours? feries?(?= |$)/,
      "couverts des jours feries",
    )
    // « Mon restaurant le plus rentable » : le classement des restaurants, et non le total ni les services (C19-461).
    .replace(
      /^(?:quel est |c est quoi )?(?:mon |le )(restaurant|etablissement) (?:qui est )?le (plus|moins) rentable(?= |$)/,
      "quel $1 est le $2 rentable",
    )
    // « Croissance par rapport à 2025 », « ma croissance en novembre » : les ventes, face à l'an dernier si rien n'est dit (C19-462).
    .replace(/^(?:quelle est )?(?:ma |la |mon |le )?(?:taux de )?croissance (?=(?:par rapport|contre) )/, "ca ")
    .replace(
      /^(?:quelle est |quel est )?(?:ma |la |mon |le )?(?:taux de )?croissance((?: (?:en |ce |cet |cette |depuis |(?:de |du )(?=mois|trimestre|semestre|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|20\d)).+)?)$/,
      "ca$1 par rapport a l an dernier",
    )
    .replace(
      /^(?:quelle est )?(?:la )?croissance (?:du |des |de (?:la |mes |ma |mon )?)(charges|depenses|benefice|resultat|masse salariale)((?: (?!par rapport).+)?)$/,
      "$1$2 par rapport a l an dernier",
    )
    // « Combien je dois sortir d'ici la fin du mois » : les sorties prévues, et non les seules factures (C19-463).
    .replace(
      /^combien (?:d argent )?(?:je |on )(?:dois|doit|vais|va) (?:devoir )?(?:sortir|decaisser)(?= |$)/,
      "sorties prevues",
    )
    // « Marge de sécurité », « IS à payer » : le vocabulaire du comptable (C19-464).
    .replace(
      /^(?:quelle est )?(?:ma |la )marge de securite(?= |$)(?! incendie)|^marge de securite(?= |$)(?! incendie)/,
      "seuil de rentabilite",
    )
    .replace(/^(?:mon |l |le )?is a payer(?= |$)/, "impot sur les societes a payer")
    // « Combien rapporte le midi par rapport au soir », « CA du midi comparé au soir » : les deux services (C19-455).
    .replace(
      /^(?:combien (?:me |nous )?(?:rapporte|fait|vaut) |(?:quel est )?(?:mon |le )?(?:ca|chiffre d affaires) (?:de |du )?)(?:le |du )?(midi|soir) (?:(?:est )?compare[es]* (?:a |au |avec )|face (?:a |au )|contre |par rapport (?:a |au ))(?:celui )?(?:le |du |au )?(?!\1)(?:midi|soir)(?= |$)/,
      "ventes du midi et du soir",
    )
    // « Combien de tickets annulés ? » : les annulations, et non tous les tickets (C19-395).
    .replace(/^(?:combien (?:de |d )?|mes |les )?tickets? (?:annulee?s?|supprimee?s?)(?= |$)/, "annulations en caisse")
    // « Top 5 des charges » : les charges, et non les plats les plus vendus (C19-396).
    .replace(
      /^(?:mon |le |mes )?top (\d{1,2}) (?:de |des |de mes )?(?:plus grosses )?(?:charges|depenses)(?= |$)/,
      "les $1 plus grosses charges",
    )
    // « Combien de tickets resto j'ai encaissés ? » : ce moyen de paiement, et non les couverts (C19-391).
    .replace(
      /^(?:combien (?:de |en )?)?(?:tickets?|titres?) (?:restos?|restaurants?) (?:j ai |on a |ai je )?(?:encaissee?s?|recus?|pris|touchee?s?)(?= |$)/,
      "encaissements en titres restaurant",
    )
    // « Combien il reste à payer sur mon prêt ? » : l'emprunt, et non les factures (C19-392).
    .replace(
      /^(?:combien )?(?:il )?(?:me |nous )?reste(?: t il)? (?:encore )?a payer (?:sur |de |du |pour )(?:mon |le |notre |l )?(?:pret|credit|emprunt)(?: bancaire)?$/,
      "combien il me reste a rembourser sur mon pret",
    )
    // « Combien j'économise si j'enlève un serveur » : ce que coûte ce poste, et non les ventes d'un service (C19-373).
    .replace(
      /^(?:combien )?(?:est ce que )?(?:j |je |on )(?:economise\w*|gagne\w*) (?:combien )?(?:si |en )(?:j |je |on )?(?:enlev|retir|supprim)\w+ (une? (?:serveu\w+|cuisinier\w*|commis|plongeu\w+|salariee?|barman|extra|poste de \w+))(?: par mois)?$/,
      "combien coute $1 par mois",
    )
    // « Quelle est ma marge par mois ? » : chaque mois, et non le seul mois en cours (C19-374).
    .replace(
      /^(?:quel(?:le)?s? (?:est|sont) )?(?:ma |mon |la |le )?(marge brute|marge|taux de marge|masse salariale|cout matiere|food cost) par mois$/,
      "$1 mois par mois sur les 12 derniers mois",
    )
    // « Combien je facture par heure travaillée » : la productivité, et non les heures (C19-375).
    .replace(
      /^combien (?:est ce que )?(?:je |on |nous )(?:facture|vends?|fais|fait|encaisse|genere) par heure (?:travaillee|de travail)(?= |$)/,
      "ventes par heure travaillee",
    )
    // « Combien je rembourse par mois à la banque » : les emprunts, et non le solde (C19-376).
    .replace(
      /^combien (?:est ce que )?(?:je |on |nous )rembourse(?:ns)? (?:par mois|chaque mois)(?: a la banque| a ma banque)?$/,
      "mensualites de mes emprunts",
    )
    // « Quel mois a été le plus rentable » : le résultat de chaque mois, et non ses ventes (C19-333).
    .replace(
      /^quel(?:s)? (?:est |etait |a ete )?(?:le |mon |notre )?mois (?:a ete |est |etait |fut )?(?:le |mon )?(plus|moins) rentable(?= |$)/,
      "quel mois j ai gagne le $1 d argent",
    )
    .replace(/^(?:le |mon )?mois (?:le |qui est le )moins rentable(?= |$)/, "quel mois j ai gagne le moins d argent")
    .replace(
      /^(?:quel (?:est |a ete )?(?:le |mon )?)?(trimestre|semestre) (?:a ete |est |etait )?(?:le |mon )?(?:plus|moins) rentable(?= |$)/,
      "resultat par $1",
    )
    // « Les 3 derniers mois par rapport aux 3 mois d'avant » : la période qui précède, et non le mois dernier seul (C19-338).
    .replace(
      /(?<= )(?:par rapport|compare[es]*|face|contre) (?:aux?|les|des|a) (?:\d{1,3}|deux|trois|quatre|six) (?:jours|semaines|mois) (?:d avant|precedente?s|avant)$/,
      "par rapport a la periode d avant",
    )
    // « De combien mon CA a augmenté en 3 mois » : une évolution, et non le seul CA du mois (C19-338).
    .replace(
      /^de combien (mon ca|mon chiffre d affaires|mes ventes|mon benefice|mon resultat|mes charges) (?:a|ont) (?:augmente|baisse|evolue|progresse|diminue|change)(?: de combien)? (?:en|sur|depuis|ces) (?:les )?(\d{1,2}|deux|trois|six) (?:derniers )?mois$/,
      "$1 des $2 derniers mois par rapport a la periode d avant",
    )
    // « CA cumulé depuis le début de l'année par rapport à 2025 » (C19-338).
    .replace(
      /^(.*?)(?: cumulee?s?)? depuis (?:le )?debut (?:de l |d )annee (?=(?:par rapport|compare[es]*|contre|face) )/,
      "$1 cette annee ",
    )
    // « Combien d'argent puis-je sortir sans risque » : ce que la banque permet, et non les sorties prévues (C19-339).
    .replace(
      /^combien (?:d argent )?(?:(?:puis|pourrais) je|(?:est ce que )?je (?:peux|pourrais)) (?:sortir|retirer|prendre|prelever)(?: de (?:la banque|la societe|l entreprise|la caisse))?(?: sans (?:risque|danger|probleme))?$/,
      "combien je peux me verser",
    )
    // « Quel est mon coût de loyer par rapport à mon CA » : une seule question, la part du loyer (C19-341).
    .replace(
      /^(?:combien (?:me )?coute|quel(?:le)? est) (?:mon |le |ma |la )(loyer|energie|electricite|assurance) (?:par rapport (?:a|au)|dans|sur) (?:mon |le |mes )?(?:ca|chiffre d affaires|ventes)$/,
      "part $1",
    )
    // « Pourquoi mon bénéfice a baissé ? » sans date : le dernier mois fini, et non la liste des points anormaux (C19-341).
    .replace(
      /^pourquoi (?:est ce que )?(?:mon |le )(?:benefice|resultat) (?:a |est en )?(?:baisse|diminue|chute|recule)$/,
      "pourquoi mon resultat a baisse le mois dernier",
    )
    // « Quel est mon crédit de TVA » : la TVA en votre faveur, et non un emprunt (C19-334).
    .replace(
      /^(?:quel est |combien j ai de |(?:est ce que )?j ai |ai je )?(?:le |mon |un |du )?credit de (?:la )?tva(?= |$)/,
      "credit de tva",
    )
    // « Combien me doit-on » : vos clients, et non un avoir de fournisseur (C19-336).
    .replace(
      /^(?:combien (?:d argent )?(?:me |nous )doit on(?: encore)?|combien on (?:me |nous )doit(?: encore)?|(?:est ce qu |qu est ce qu )?on (?:me |nous )doit combien)$/,
      "qui me doit de l argent",
    )
    // « Combien d'argent est sorti ce mois-ci » : ce qui est déjà sorti de la banque, ni le CA ni les sorties prévues (C19-326).
    .replace(
      /^combien (?:d argent |de sous )?(?:est |a )?(?:sorti|parti)(?: (?:du compte|de la banque|en banque))?(?= |$)/,
      "argent sorti",
    )
    // « Quel est le dernier relevé importé », « quelles opérations sont à classer » (C19-329).
    .replace(
      /^(?:(?:quel (?:est|etait)|c est quand|quand (?:est|date)|de quand date) )?(?:le |mon |notre )?dernier (?:releve|import)(?: de compte)?(?: bancaire| de (?:la |ma )?banque)(?: importe)?$|^(?:(?:quel (?:est|etait)|c est quand|quand (?:est|date)|de quand date) )?(?:le |mon |notre )?dernier releve(?: de compte)?(?: importe)?$/,
      "dernier releve bancaire",
    )
    .replace(
      /^(?:(?:quelles?|combien d|combien de|les|mes|des|il reste des|ai je des) )?operations? (?:bancaires? )?(?:(?:sont|reste|restent|j ai|il reste|me reste) )?(?:encore )?(?:a classer|non classees?|pas classees?|sans categorie)(?= |$)/,
      "operations bancaires a classer",
    )
    // « Combien de CDI et de CDD ? » : l'effectif, contrat par contrat.
    .replace(
      /^combien (?:j ai |on a )?(?:de |d )(?:cdi|cdd) (?:et|ou) (?:de |d )?(?:cdi|cdd)$/,
      "combien de salaries j ai",
    )
    // « Quel mois je paie la TVA ? » : l'échéance, et non le meilleur mois de vente.
    .replace(
      /^quels? (?:mois|jours?) (?:est ce que )?(?:je |on |nous )?(?:dois |doit |devons )?(?:paie|paye|payer|payons|declare|declarer) (?:la |ma )?tva$/,
      "quand payer la tva",
    )
    // « Le creux de la semaine », « CA par tranche horaire », « faut-il ouvrir l'après-midi ? ».
    .replace(
      /^(?:quel est )?(?:mon |le |notre )?(?:jour (?:le plus )?)?creux de (?:la |ma )semaine$/,
      "quel jour je vends le moins",
    )
    .replace(/(?<= |^)par (?:tranches?|creneaux?|plages?) horaires?(?= |$)/, "par heure")
    .replace(
      /^(?:faut il|est ce qu il faut|je dois|dois je|(?:est ce que )?(?:ca vaut (?:le coup|la peine)|c est (?:rentable|utile)) d|est ce que je dois) ?(?:ouvrir|rester ouvert) l apres midi$/,
      "ventes entre 14h et 18h",
    )
    .replace(
      /^(?:quel fournisseur|qui) (?:me |nous )?(?:vend|fait|propose) (?:le |la |les |du |de la |des )(\w+(?: (?!le |au |moins |meilleur )\w+)?) (?:le |au )?(?:moins cher|meilleur prix)$/,
      "prix du $1",
    )
    // « Pannes en cours », « pannes » : le matériel, et non le CA de la période en cours.
    .replace(
      /^(?:les |mes |des )?pannes?(?: (?:en cours|actuelles?|du moment|ouvertes?|non resolues?|a traiter))?$/,
      "materiel en panne",
    )
    // « Entretien de la clim » : ce qui est prévu dans Pannes et entretien.
    .replace(
      /^(?:(?:quand (?:est|a lieu) )?(?:le |la )?(?:prochaine?|dernier|derniere) )?(?:entretien|revision|maintenance) (?:de la |des |du |de l )(?:clim|climatisation|chaudiere|ascenseur|chambre froide|four|lave vaisselle|frigos?|machine a \w+)$/,
      "entretiens a prevoir",
    )
    // « Quel restaurant a le ticket moyen le plus bas », « quel restaurant reçoit le plus de monde ».
    .replace(
      /^quel(?:le)? (?:restaurant|etablissement|site|adresse) (?:a |fait )(?:eu )?(?:le |la )?(?:(?:meilleur|plus (?:gros|grand|haut|petit|bas|faible)) )?(ticket|panier) moyen(?: le plus (?:gros|grand|haut|eleve|petit|bas|faible))?(?= |$)/,
      "$1 moyen par restaurant",
    )
    .replace(
      /^quel(?:le)? (?:restaurant|etablissement|site|adresse) (?:a |fait |recoit |accueille )(?:eu |recu |accueilli )?(?:le |la )?(?:plus|moins) (?:de |d )(?:monde|clients?|couverts?|affluence)(?= |$)/,
      "couverts par restaurant",
    )
    // « Combien les commissions m'ont coûté ce mois-ci » : ces charges-là, et non le total des charges (C19-346).
    .replace(
      /^(?:combien (?:de |(?:(?:j ai |on a |je |on |nous )(?:payer?|paie|verse|donne) (?:de |en )?)|(?:coutent |m ont coute |me coutent )?(?:les |mes ))?|(?:quel est |quels sont )?(?:le |mon )?(?:total|montant|cout) (?:de |des )(?:mes |les )?|les |mes |quelles sont (?:les |mes ))?commissions?(?: (?:(?:m |nous )(?:ont|a) coute|me coutent|nous coutent|coutent|payees?|prelevees?|j ai paye|on a paye))?((?: (?:en |de l an|de 20|du |ce |cette |le mois|la semaine|l annee|au |depuis |hier).*)?)$/,
      "charges de commissions$1",
    )
    // « À quelle date je couvre mes charges », « à partir de quand je gagne de l'argent dans le mois » : le jour du seuil (C19-347).
    .replace(
      /^(?:quand|a quelle date|quel jour(?: du mois)?|(?:a partir|depuis) (?:de )?(?:quand|quel jour|quelle date)) (?:est ce (?:que |qu )?)?(?:dans le mois )?(?:je |j |on |nous )(?:ai |a |avons |commence a |vais |peux )?(?:couvr\w*|couvert|gagn\w*|rembours\w*|suis (?:rentable|dans le vert)|fais (?:du |un )?(?:benefice|profit)) ?(?:toutes )?(?:(?:mes |les |nos )(?:charges|frais)(?: fixes)?|de l argent|de l argent)?(?: (?:dans|du|ce) (?:le )?mois(?: ci)?)?$/,
      "seuil de rentabilite atteint quand ce mois ci",
    )
    // « Évolution du CA sur un an » : cette année face à l'an dernier, et non le dernier mois face à janvier (C19-350).
    .replace(
      /^(?:quelle est l |donne moi l |l )?evolution (?:de |du |des )(?:mon |mes |le |les )?(?:ca|chiffre d affaires|ventes) (?:sur (?:un|1) an|(?:par rapport|compare\w*) (?:a |avec )l (?:an|annee) (?:dernier|derniere|passee?|precedente?))$|^(?:mon |le )?(?:ca|chiffre d affaires) a (?:evolue|augmente|baisse|bouge|progresse) (?:comment|de combien) (?:sur|en) (?:un|1) an$/,
      "ca de cette annee par rapport a l an dernier",
    )
    // « Meilleur restaurant en marge » : la marge de chacun, et non le CA (C19-351).
    .replace(
      /^(?:quel est )?(?:le |mon )?(?:meilleur|plus rentable|pire) (?:restaurant|etablissement|site) en (marge|benefice|resultat)(?= |$)/,
      (_m, sujet: string) => `quel restaurant a ${sujet === "marge" ? "la meilleure" : "le meilleur"} ${sujet}`,
    )
    // « Dépenses non catégorisées » : les opérations à classer.
    .replace(
      /^(?:quelles sont )?(?:les |mes )?depenses (?:non (?:categorisees|classees)|sans categorie|a (?:classer|categoriser))(?= |$)/,
      "operations bancaires a classer",
    )
    // « Combien de remboursements ce mois-ci ? » : ceux de la caisse, et non le résultat ni un plat de ce nom (C19-408).
    .replace(
      /^(?!.*(?<= )(?:tva|credits?|prets?|emprunts?|impots?|fournisseurs?|mutuelle|transports?|navigo|frais|avances?|notes?|urssaf|assurances?|consignes?|acomptes?|cautions?)(?= |$))(?:combien (?:(?:je |j |on |nous )(?:ai |a |avons )?(?:perds?|perdu|perdons|fais|fait|rembourse) )?|quel est (?:le |mon )|(?:le |mon )?(?:montant|total) )?(?:sur |avec |en |a cause )?(?:de |des |les |mes |d )*remboursements?(?: (?:de |des |aux |a des |des )?clients?)?(?: en caisse)?((?: (?:de |en |du |ce |cette |le mois|la semaine|l annee|au |depuis |hier|aujourd).*)?)$/,
      "remboursements en caisse$1",
    )
    // « Le ticket moyen du midi comparé au soir » : les deux côte à côte, que « ticket moyen le midi » donne déjà (C19-410).
    .replace(
      /^(?!.*(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?(?= |$))(?:(?:quel est |compare |comparer )?(?:le |mon )?)?(ticket|panier) moyen (?:du |le |au |de )?midi (?:(?:est )?compare[es]* (?:a |au |avec )|face (?:a |au )|contre |par rapport (?:a |au )|et )(?:celui )?(?:le |du |au )?soir(?= |$)/,
      "$1 moyen du midi",
    )
    // « Combien j'ai emprunté ? » : les emprunts, et non les achats (C19-413).
    .replace(
      /^combien (?:d argent )?(?:j ai |on a |nous avons )emprunte(?: (?:a la banque|en tout|au total))?$/,
      "mes emprunts",
    )
    // « Combien j'ai économisé par rapport à l'an dernier ? » : les charges comparées, et non les ventes (C19-413).
    .replace(
      /^(?:combien |(?:est ce que )?)(?:j ai |on a |nous avons )economise (?:par rapport a |depuis )(l an dernier|l annee derniere|l an passe)$/,
      "mes charges cette annee par rapport a l an dernier",
    )
    // « Et si je paie tout ? » : le solde une fois les factures payées (C19-400).
    .replace(/^(?:et )?si (?:je |on )(?:paie|paye|regle) tout$/, "solde en banque apres toutes mes factures");
