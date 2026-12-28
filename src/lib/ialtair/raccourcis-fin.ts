/** Phrases réécrites avant lecture, dernière partie (voir `raccourcis.ts` pour l'ordre). */

/** Mois par mois, meilleures journées, jour à ouvrir, objectif de coût et service par service. */
export const raccourcisEvolutions = (texte: string): string =>
  texte
    // « Il reste combien samedi ? » : le résultat du jour, et non le stock.
    .replace(
      /^(?:il |ca )(?:me |nous )?(?:reste|laisse) combien (?=(?:hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|ce mois|cette semaine|le mois|la semaine|en \w+)(?= |$))/,
      "resultat ",
    )
    // « Bénéfice après impôt par mois » : le tableau des mois, qui dit qu'il est avant impôt (C19-437).
    .replace(
      /^(?:mon |le |notre )?(resultat|benefice) apres (?:l )?impots? (?=(?:par|chaque) mois(?= |$)|mois par mois(?= |$))/,
      "$1 net ",
    )
    // « Bénéfice par semaine », « marge par semaine » : le tableau des semaines, et non la semaine en cours (C19-443).
    .replace(
      /^(?:mes |les |mon |ma |la |le )?(benefice|resultat|marge|masse salariale|charges|frais) (?:par semaine|semaine par semaine|chaque semaine)(?= |$)/,
      "$1 en moyenne par semaine",
    )
    // « Résultat net », « bénéfice net » : après l'impôt. Celui du comptable garde sa réponse (C19-437).
    .replace(
      /^(?:quel est |c est quoi )?(?:mon |le |notre )?(?:resultat|benefice) net(?= |$)(?! (?:comptable|(?:par|chaque) mois|mois par mois|par rapport|du (?:comptable|bilan|pre bilan)|de mon comptable|d apres|selon|chez|pour le|pour mon|d impots?|avant|apres))/,
      "benefice apres impot",
    )
    // Ce qui entre en banque, les offerts, le ratio matière et personnel, l'écart de stock : dits autrement (C19-439).
    .replace(
      /^(?:mes |les )?(?:r?entrees? d argent|(?:encaissements|recettes|entrees) bancaires?|combien (?:est |d argent est )(?:r?entre|arrive) (?:sur|a|en|dans) (?:la |ma )?banque)(?! prevue)(?= |$)/,
      "argent recu en banque",
    )
    .replace(/^(?:mes |les )?offerts(?= |$)/, "combien d offerts")
    .replace(
      /^(?:mon |le |quel est mon )?ratio (?:cout )?(?:matieres?|marchandises?) (?:plus|et) (?:masse salariale|personnel|salaires?)(?= |$)/,
      "prime cost",
    )
    .replace(/^(?:mes |les |mon |l )?ecarts? de stocks?(?= |$)/, "ecart d inventaire")
    // « De combien mon loyer a augmenté en un an », « mon CA a-t-il doublé en un an » : l'année face à la précédente (C19-430).
    .replace(
      /^(?:de combien )?(?:est ce que )?(?:mon |ma |mes |le |la |les |l )?(ca|chiffre d affaires|ventes|loyer|electricite|energie|assurances?|charges|depenses|masse salariale|salaires|benefice|resultat|couverts) (?:a|ont)(?: t (?:il|elle|ils|elles))? (?:augmente|baisse|diminue|progresse|double|bouge|evolue|change)(?: de combien)? (?:en|sur|depuis) (?:un|1) an$/,
      "$1 cette annee par rapport a l an dernier",
    )
    .replace(
      /^(?:est ce que )?(?:mon |ma |mes )(ca|chiffre d affaires|ventes|benefice|resultat) (?:a|ont)(?: t (?:il|elle|ils|elles))? double$/,
      "$1 cette annee par rapport a l an dernier",
    )
    // « Commissions moyennes par mois » : cette charge, et non les couverts ni le résultat (C19-433).
    .replace(
      /^(?:charges de |mes |les )?commissions (?:(?:de )?(?:cartes?|cb|carte bancaire|bancaires?) )?(?:moyennes |en moyenne )?par mois(?: en moyenne)?$/,
      "frais bancaires moyens par mois",
    )
    .replace(
      /^(?:charges de |mes |les )?commissions (?:(?:de )?(?:cartes?|cb|carte bancaire|bancaires?) )?mois par mois$/,
      "frais bancaires mois par mois",
    )
    // « Coût du personnel par heure travaillée » (C19-434).
    .replace(
      /^(?:quel est le |le |mon )?cout (?:moyen )?(?:du personnel|de l equipe|salarial|des salaries) (?:par heure|de l heure|a l heure|par heure travaillee)(?= |$)(?: travaillee(?= |$))?/,
      "cout horaire moyen de l equipe",
    )
    // « Évolution de la fréquentation depuis septembre » : les couverts, et non le chiffre d'affaires (C19-429).
    .replace(
      /^(comment (?:evoluent|evolue|ont evolue|a evolue) (?:mes |mon |ma |les |le |la |l )?|(?:quelle est )?(?:l |la )?evolution (?:de |du |des )(?:mes |mon |ma |les |la |l )?)(?:frequentation|affluence|clientele|clients|nombre de (?:clients|couverts))(?= (?:sur|depuis|cette annee|en 20\d\d)(?= |$)|$)/,
      "$1couverts",
    )
    .replace(/^(?:la |ma )?(?:frequentation|affluence) (?=mois par mois(?= |$))/, "couverts ")
    // « Évolution du ticket moyen » : mois par mois, et non le seul mois en cours.
    .replace(
      /^(?:quelle est )?(?:l |la )?(?:evolution|courbe|progression) (?:de |du |des |de la |de ma |de mes |de mon )(ticket moyen|masse salariale|couverts|marge|charges)$/,
      "$1 mois par mois sur les 12 derniers mois",
    )
    .replace(
      /^(?:quelle est )?(?:l |la )?(?:evolution|courbe|progression) (?:de |du |des |de la |de ma |de mes |de mon )(couverts|charges) sur (?:les )?(\d{1,2}) (?:derniers )?mois$/,
      "$1 mois par mois sur les $2 derniers mois",
    )
    // « Comment évoluent mes charges sur 6 mois », « mon loyer évolue comment depuis janvier » : mois par mois (C19-426).
    .replace(
      /^(?:comment (?:evoluent|evolue|ont evolue|a evolue) (?:mes |mon |ma |les |le |la |l )?|(?:quelle est )?(?:l |la )?evolution (?:de |du |des )(?:mes |mon |ma |les |la |l )?)(charges|depenses|loyer|electricite|energie|tva|masse salariale|salaires|marge|couverts|benefice|resultat) (?=(?:sur (?:les )?(?:[2-9]|\d\d) (?:derniers )?mois|depuis \w+|cette annee|en 20\d\d)$)/,
      "$1 mois par mois ",
    )
    .replace(
      /^(?:mes |mon |ma |les |le |la |l )?(charges|depenses|loyer|electricite|energie|tva|masse salariale|salaires|marge|couverts|benefice|resultat) (?:evoluent|evolue|ont evolue|a evolue)(?: comment)? (?=(?:sur (?:les )?(?:[2-9]|\d\d) (?:derniers )?mois|depuis \w+|cette annee|en 20\d\d)$)/,
      "$1 mois par mois ",
    )
    .replace(
      /^quelles? (?:categories?|familles?) (?:se |s )?(?:vend|marche|rapporte)(?:ent)?(?= |$).*$/,
      "ventes par categorie",
    )
    .replace(/^(combien de jours) de fermeture(?= |$)/, "$1 ferme")
    .replace(
      /^(?:est ce qu |est ce que )?(?:on|je|nous) (?:a|ai|avons) progresse depuis (?=\w)/,
      "ventes par mois depuis ",
    )
    .replace(
      /^(?:quels? (?:sont |ont ete )?)?(?:les |mes |nos )?(?:\d{1,2} )?(meilleurs|pires) jours (?:de |d |en )(?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?$)/,
      (_, m: string) => `${m === "pires" ? "pire" : "meilleure"} journee de `,
    )
    .replace(
      /^combien (?:me |nous )?rapporte le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "ca vaut le coup d ouvrir le $1",
    )
    .replace(
      /^(?:mon |le |quel (?:est |serait )?(?:mon |le )?)?(?:resultat|benefice) si (?:je |on |nous )?(?:ferme|fermais|fermait|fermons) (?=le )/,
      "combien je perds si je ferme ",
    )
    .replace(
      /^(?:combien (?:d |de )?heures (?:de |en )?(?:moins|trop) )(?:\w+ ){0,3}(?:au |le )?repere$/,
      "ma masse salariale",
    )
    .replace(
      /^(?:(?:mon |un )?objectif (?:de |d )?|viser |avoir )?(?:ma |mon |une |un |la |le )?(masse salariale|personnel|food cost|cout matieres?) (?:a |de |sous |inferieure? a |en dessous de |sous les )(\d{1,2}(?:,\d+)?) ?%(?: du ca)?$/,
      (_, x: string, n: string) => `${/food|cout/.test(x) ? "achats" : "masse salariale"} pour rester a ${n} %`,
    )
    // « Combien j'ai en banque ce matin » : le solde connu, et non les ventes du matin.
    .replace(
      /^(.*(?<= |^)(?:banque|tresorerie|solde|sur (?:le|mon) compte)) (?:de )?(?:ce|du) (?:matin|midi|soir)$/,
      "$1",
    )
    .replace(
      /^(?:combien )?(?:me |ca me |ca )?coute(?:nt)? (?:un|une|le|les) ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))s? (?:en |de )(?:personnel|salaires?|equipe|masse salariale)$/,
      "cout du personnel le $1",
    )
    .replace(
      /^(?:quel(?:le)? (?:est )?)?(?:le |mon |la )?(meilleure?|plus faible|pire|plus calme) (?:creneau|service) (?:du |le |de )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "$1 service par service le $2",
    )
    .replace(
      /^quel service (?:marche|fonctionne|vend|tourne|rapporte) (?:le (mieux|plus|moins(?: bien)?))(?= |$)/,
      "ventes par service $1",
    );

/** Face à l'an dernier, produit vendu, embauche à financer, congés et repos. */
export const raccourcisComparaisonsEtSalaires = (texte: string): string =>
  texte
    .replace(
      /^(si (?:je |on |nous )?(?:baisse|baissais|reduis|diminue|gagne)(?:s|ns)? )(?:mes |les |mon |le )?(?:achats?|marchandises?|cout d achat)(?= (?:de |d )?\d+(?:,\d+)? points?)/,
      "$1mon cout matiere",
    )
    // « Face à la même semaine l'an dernier » : la comparaison à un an, sur les mêmes jours.
    .replace(
      /(?<= |^)(?:face a|contre|par rapport a|compare a) (?:la |le |aux? )?memes? (?:semaine|mois|periode|jours?|date) (?:de |d |il y a )?(?:l )?(?:an dernier|annee derniere|an passe|annee passee|un an)(?= |$)/,
      "par rapport a l an dernier",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:on|je|nous) (?:fait|fais|faisons|a|ai) (plus|moins) de couverts (?=que |qu )/,
      "couverts $1 ",
    )
    .replace(
      /^(?:est ce que )?(?:je|on) (?:gagne|gagnais) (?:de l argent )?(?:plus|moins|mieux)(?: d argent)? (?:que|qu) /,
      "resultat par rapport a ",
    )
    .replace(
      /^combien (?:me )?(?:rapporte|fait gagner) une heure (?:de travail|travaillee|de salarie)$/,
      "ca par heure travaillee",
    )
    .replace(
      /^((?:le |la )?(?:\w+ )?(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi)(?: dernier)?) (?:contre|par rapport a) /,
      "ca de $1 par rapport a ",
    )
    // « Burgers vendus le midi » : ce produit-là, et non le classement de tous.
    .replace(
      /^(?:les |mes |des )?(?!(?:plus|moins|mieux|produits?|plats?|articles?|boissons|couverts|tickets?|menus?|formules?|ventes?|quoi|bien|jamais|pas|non|top|meilleure?s?|pires?|tout|tous|ont|est|sont|a|total)(?= |$))([a-z]{4,}s) vendue?s(?= |$)/,
      "combien de $1 vendus",
    )
    // « Est-ce que mon CA baisse depuis l'été ? » : mois par mois, et non le total depuis cette date.
    .replace(
      /^(?:est ce que |est ce qu )?(?:mon |mes |le |les |notre |nos )?(?:ca|chiffre(?: d affaires)?|ventes) (?:est |sont |il |elles |a |ont )?(?:en )?(?:baisse|baissent|monte|montent|augmente|augmentent|diminue|diminuent|recule|reculent|progresse|progressent|stagne|stagnent|chute|chutent|hausse) depuis (?=(?:l |le )?(?:ete|hiver|automne|printemps|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre))/,
      "ventes par mois depuis ",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:peux|peut|puis|pouvons)(?: je| on| nous)? (?:embaucher|recruter|prendre) ((?:\w+ ){0,5}?)(?:a |paye |payee )(\d{4})(?: net| brut)?(?: par mois)?$/,
      "combien de ca pour financer un salaire de $2 euros",
    )
    .replace(
      /^combien (?:me |ca |va me )?(?:coute|couterait|coutera) (?:l embauche (?:d |de )?|d embaucher |de recruter )(?:\w+ ){0,4}?a (\d{4})(?: ?(?:€|euros?))?(?: net| brut)?(?: par mois)?$/,
      "combien de ca pour financer un salaire de $1 euros",
    )
    // « Est-ce que je peux embaucher à 2 000 € ? » : ce qu'il faudrait vendre en plus.
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:peux|peut|puis|pouvons)(?: je| on| nous)? (?:embaucher|recruter|me payer|prendre) (?:\w+ ){0,5}?(?:a |paye |payee )?(\d{3,5}) ?(?:€|euros?)(?: .*)?$/,
      "combien de ca pour financer un salaire de $1 euros",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on )(?:paie|paye|achete) trop cher (?:le |la |les |l |mon |ma |mes )/,
      "prix du ",
    )
    .replace(
      /^(?:qui|quels? salaries?) (?:ne |n )?(?:a |ont |est |va )?(?:pas (?:du tout )?(?:travaille|bosse|venu)\w*|(?:travaille|bosse)\w* pas)(?= |$)/,
      "qui est en repos",
    )
    .replace(
      /^(?:qui|quels? salaries?) (?:a|ont) (?:encore |toujours )?des conges(?: payes)? (?:a (?:prendre|poser|solder)|en reste|restants?)$/,
      "solde de conges",
    )
    .replace(
      /^quand (?:est ce que |est ce qu )?(?:\w+ ){0,3}(?:atteint|atteins|atteindre|passe|depasse) (?:le |mon |notre )?(?:seuil(?: de rentabilite)?|point mort)(?= |$)/,
      "seuil de rentabilite",
    )
    .replace(
      /^(?:est ce que |est ce qu )?((?:mes |les )?ventes (?:de |d |des )(?:\w+ ){1,3}?)(?:baissent|augmentent|montent|diminuent|progressent|chutent)(?= |$)/,
      "$1",
    );

/** Une fois la phrase nettoyée : heures creuses, frigo, planning à compléter, caisse muette, heures faites. */
export const raccourcisDerniers = (texte: string): string =>
  texte
    .trim()
    // « Mes heures creuses en novembre » : celles des ventes, et non des heures de travail.
    .replace(
      /^(?:quelles? (?:sont |est )?)?(?:mes |les |mon |l |nos )?heures? creuses?(?= |$)/,
      "l heure la plus calme",
    )
    // « Combien j'ai fait à la fête des mères ? » : les ventes de ce jour.
    .replace(
      /^(?:combien (?:est ce qu |est ce que )?(?:j ai|on a|nous avons|ai je|a t on) (?:fait|vendu|encaisse) (?:a |pour |le jour de )?|(?:(?:le |mon )?ca|(?:les |mes )?ventes) (?:de |pour |a )?)(?:la )?(?=fete des )/,
      "ca ",
    )
    .replace(
      /^(?:(?:le|mon|la|ma) )?((?:frigo|congelateur|chambre froide)(?: \w+){0,2}) (?:est |fait )?a (?:combien|quelle temperature)(?: de degres)?$/,
      "temperature du $1",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|on a|ai je|a t on) (?:bien |deja )*(?:paye|regle)e? (?:la |les |ma |mes )(?:dernieres? )?factures? (?:du |de la |de l |de |des |chez )/,
      "factures a payer chez ",
    )
    .replace(
      /^(?:quels? |les |des |il y a des |combien de )?(?:shifts?|postes?|creneaux?|services?) (?:\w+ ){0,3}(?:pas|non|a) (?:pourvus?|pourvoir|couverts|remplis?)(?= |$)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qu est ce qu |qu est ce que |que |quoi |qu )?(?:(?:il |on |je |reste t il |il reste )*(?:faut|doit|dois|reste|a) (?:il |on |je )?(?:a |encore )*)?(?:nettoyer|nettoyages? a faire)(?= |$)/,
      "nettoyages a faire haccp",
    )
    .replace(
      /^pourquoi (?:je (?:ne |n )?(?:vois|ai) pas|on (?:ne |n )?(?:voit|a) pas|il (?:n )?y a pas|j ai pas|je n ai pas) (?:encore )?(?:de |d |mes |les |le |mon )?(?:ventes?|ca|chiffres?)(?= |$).*$/,
      "ma caisse est elle connectee",
    )
    .replace(
      /^(?:quels? |les |mes )?(plats?|produits?|desserts?|entrees?|boissons?|vins?) (?:qui )?(?:ne |n )?se vend(?:ent)? jamais(?= |$)/,
      "$1 les moins vendus",
    )
    .replace(
      /^(?:est ce qu |est ce que )?(?:y a t il|il y a|j ai|ai je|on a|a t on) assez de (?:serveu\w*|cuisini\w*|monde|personnel|gens|salaries|personnes|bras)(?= |$)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qu est ce qui|c est quoi qui|quoi) (?:me |nous )?coute le plus(?: cher)?(?= |$)(?! (?:en|chez|dans) )/,
      "ma plus grosse charge",
    )
    .replace(
      /(?<= |^)salaires? moyens?(?: (?:de|dans|pour) (?:l |mon |notre |toute l )?equipe)?(?= |$)(?! (?:de|d|en france|du secteur))/,
      "cout moyen d un salarie",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on )?(?:peux|peut|puis|ai le droit|a le droit)(?: je| on)? (?:de )?faire (?:travailler|bosser) (?:\w+ ){1,3}\d{1,2} ?h(?:eures?)?(?: (?:par|dans la|en une) (?:jour|journee))?$/,
      "duree de travail legale par jour",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:mon |ma |mes |le |la |l )?(assurances?|bail|licences?|permis|kbis|contrat d entretien) (?:est|sont)(?: il| elle)? (?:encore |toujours |bien )*(?:valables?|valides?|perimee?s?|expiree?s?)$/,
      "quand expire mon $1",
    )
    .replace(/(?<= |^)en fermant(?= |$)/, "si je ferme")
    .replace(/^qui (?:est la|travaille ici) depuis (?:quand|combien de temps)$/, "anciennete de l equipe")
    .replace(/^(?:les |mes )([a-z]+s(?: [a-z]+s)?) (?:me |nous )?rapportent combien(?= |$)/, "ventes de $1")
    // « Qui fait trop d'heures ? » : les alertes du planning, et non le coût du personnel.
    .replace(/^qui (?:fait|a|a fait|travaille) trop(?: d heures)?(?= |$)/, "quelqu un fait trop d heures")
    // « Heures par semaine en novembre » : les heures faites, et non la durée légale.
    .replace(/^(?:nombre d |combien d )?heures? par semaine (?=(?:en|de|depuis|ce|cette) )/, "heures travaillees ");
