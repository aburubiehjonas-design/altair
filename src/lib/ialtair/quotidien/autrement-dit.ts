/** Des tournures entières qui ont déjà leur réponse sous un autre nom. */

export const AUTREMENT_DIT: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:c est )?quand (?:est ce que |est ce qu )?(?:je |on |nous )?(?:dois |doit |devons )?(?:paie|paye|payer|payons|regle|regler|declare|declarer) (?:la |ma )?tva$/,
    "prochaine echeance de tva",
  ],
  [
    /^(?:est ce qu |est ce que )?(?:il y a |y a t il |j ai |on a |quels? sont )?(?:un |des |les )?(?:paiements?|depenses?|operations?|prelevements?|mouvements?) (?:qui (?:n est|n etait|ne sont|sont) pas |pas |qui (?:est|sont) )?(?:normale?s?|normaux|anormale?s?|anormaux|bizarres?|suspecte?s?|etranges?|louches?)$/,
    "y a t il des anomalies",
  ],
  [
    /^(?:quels? |quelles? )postes? (?:de (?:depenses?|charges?|couts?) )?(?:a|ont|qui a|qui ont) (?:le plus )?(?:explose|augmente|derape|monte|flambe|grimpe)s?(?: le plus)?$/,
    "quelles charges ont augmente",
  ],
  [
    /^(?:et )?si je (?:vire|licencie|supprime|enleve|retire|me separe d) (?:un |une )(?:serveu\w+|cuisini\w+|salariee?|employee?|personne|poste)(?= |$).*(?:combien|gagne|economis\w*)(?= |$)/,
    "combien coute un serveur par mois",
  ],
  [
    /^qui (?:a|ont) (?:encore )?(?:le plus|beaucoup|le plus gros solde) (?:de |d )(?:jours (?:de )?)?conges?(?: (?:a prendre|a poser|restants?|en retard|en stock|de cote))?$/,
    "conges restants de l equipe",
  ],
  [
    /^(?:que |qu est ce que |quoi )(?:dois je |je dois |faut il |il faut )?dire (?:a |au )(?:l equipe|mes equipes|staff|briefing)$/,
    "fais moi le point de la semaine",
  ],
  [
    /^(?:est ce que )?(?:un|une) (?:temps (?:plein|partiel)|salariee?|employee?|serveu\w+|cuisini\w+|personne) (?:de plus|en plus|supplementaire) (?:ca |c est )?(?:passe|possible|tient|est possible|jouable)$/,
    "est ce que je peux embaucher quelqu un",
  ],
  [
    /^(?:est ce que )?(?:qui|quelqu un) (?:n a|a) pas (?:encore )?pointe(?: ce matin| ce midi| ce soir)?$/,
    "pointages manquants",
  ],
  [
    /^(?:est ce que )?(?:je |on |nous )(?:paie|paye|payons)s? (?:trop |beaucoup |combien )(?:d |de |en )?impots?$|^mes impots? (?:sont )?(?:trop )?(?:eleves?|chers?|hauts?)$/,
    "quel impot je vais payer",
  ],
  [
    /^(?:que |qu est ce que )(?:dois je|je dois|faut il|il faut|on doit) (?:verifier|controler|penser a faire|regler|boucler|preparer) (?:avant|d ici|pour) (?:la )?fin (?:du mois|de l annee|de semaine)$/,
    "qu est ce que j ai a faire",
  ],
  [
    /^(?:est ce que )?(?:je suis|on est|nous sommes) (?:bien )?(?:dans (?:les clous|les temps|l objectif)|en (?:avance|retard) sur (?:l |mon )?objectif)(?= |$)(?! (?:sur|pour|cote) (?:le |la |les |mon |ma |mes )?(?:personnel|salaires|masse|equipe|loyer|matieres?|marchandises|food|energie))/,
    "ou j en suis de mon objectif",
  ],
  [
    /^(?:qui (?:me )?(?:coute|fait|a fait|a) le plus (?:en |d |de |cher en )?heures? sup\w*|heures? sup\w* (?:par|de chaque) (?:personne|salarie|employe)|combien d heures? sup\w* par (?:personne|salarie|employe))(?= |$)/,
    "qui a fait des heures sup",
  ],
  [
    /^(?:est ce que )?(?:mon |le |notre )?planning (?:est|sont|reste) (?:il |bien |tout a fait )*(?:legal|en regle|conforme|dans les regles|aux normes)$/,
    "mon planning respecte la loi",
  ],
  [
    /^(?:est ce que )?(?:(?:un|une|mon|ma|le|la) )?\w+ (?:peut|a le droit de|doit) (?:il |elle )?(?:faire|travailler) (?:plus de )?\d{1,2} ?h(?:eures?)? (?:dans la|par|en une|dans une|sur une|la meme) journee$|^(?:est ce que )?(?:(?:un|une|mon|ma|le|la) )?\w+ (?:peut|a le droit de) (?:faire|travailler) (?:plus de )?\d{1,2} ?h(?:eures?)? (?:par jour|de suite|d affilee)$/,
    "duree maximale de travail par jour",
  ],
  [
    /^(?:de |sur )?quoi (?:est ce qu )?(?:ils|les clients|les gens|mes clients) (?:se )?(?:plaignent|critiquent|reprochent)$|^(?:qu est ce que |que |ce que )(?:les |mes )?(?:clients|gens) (?:n aiment pas|critiquent|reprochent)$/,
    "les avis negatifs",
  ],
  [
    /^(?:il faut |je dois |on doit )?repondre (?:a )(?:quels?|combien d) avis$|^(?:a )?quels avis (?:il faut|je dois|on doit|faut il|dois je) repondre$/,
    "avis sans reponse",
  ],
  [
    /^combien (?:on |je |ca |ca me |nous )?(?:perds?|perdons|coute) (?:de (?:ca|chiffre|ventes|clients) )?(?:quand|lorsqu|lorsque|les jours ou|un jour ou) il (?:pleut|neige|fait (?:froid|mauvais))$/,
    "effet de la pluie sur mes ventes",
  ],
  [
    /^(?:(?:on |je )(?:fait|fais) (?:quoi|combien)(?: comme (?:chiffre|ca|ventes))?|(?:quel |le |mon )*(?:ca|chiffre)(?: d affaires)?|mes ventes|combien (?:je |on )(?:fais|fait)) (?:un |les |par |en |quand )?(?:jours? (?:de |avec de la )?|temps de |il y a de la |il )?(?:pluie|pleut|pluvieux)$/,
    "effet de la pluie sur mes ventes",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:tout le monde|toute l equipe|l equipe|chacun) (?:a|ont) (?:bien )?(?:recu|eu|vu) (?:son|le|leur) planning(?: de la semaine(?: prochaine)?)?$/,
    "le planning est il envoye",
  ],
  [
    /^(?:est ce que )?(?:la |ma )?caisse (?:d hier|du jour|de ce (?:soir|midi)|de samedi) (?:est (?:elle )?(?:bien )?)?(?:juste|bonne|exacte|equilibree?)$|^(?:est ce que )?(?:le |les |mes )?comptes? (?:est|sont) (?:il |ils )?bons? (?:entre|avec|dans) (?:la |ma )?(?:caisse|banque)(?: et (?:la |ma )?(?:caisse|banque))?$/,
    "ma caisse est juste",
  ],
  [
    /^(?:quels?|combien de|mes|les) (?:plats?|desserts?|boissons?) (?:\w+ ){0,2}(?:en rupture|manquent|epuises?|epuisees?)$/,
    "quels produits sont en rupture",
  ],
  [
    /^(?:quand (?:etait|a eu lieu|est) )?(?:le |mon |notre )?dernier (?:controle haccp|releve(?: haccp| de temperature)?)(?: (?:c etait|date de|remonte a|etait|a eu lieu)(?: de)? quand)?$/,
    "dernier releve de temperature",
  ],
  [
    /^qui (?:a oublie|oublie|n a pas) (?:de |d )?(?:badger|badge|pointer|pointe)(?=(?: .*)?$)(?: (?:en (?:sortant|partant|arrivant)|sa (?:sortie|fin)|son (?:arrivee|entree|depart)|(?:a|de) la sortie))*$/,
    "pointages manquants",
  ],
  [
    /^(?:c est )?quel(?:le)? (?:jour|journee) (?:est ce qu )?(?:on a|j ai|nous avons|a t on) (?:fait|vendu|encaisse) le moins(?= |$)(?! (?:de|d) )/,
    "le jour le plus faible du mois",
  ],
  [
    /^(?:c est )?quel(?:le)? (?:jour|journee) (?:est ce qu )?(?:on a|j ai|nous avons|a t on) (?:fait|vendu|encaisse) le (?:plus|mieux)(?= |$)(?! (?:de|d) )/,
    "le meilleur jour du mois",
  ],
  [
    /^qui (?:est|sont|a ete|ont ete|vient d etre) (?:arrivee?s?|embauchee?s?|recrutee?s?|entree?s?|nouveaux?)(?: dans l equipe)?(?= |$)(?! (?:en retard|a l heure|le premier|avant|apres|hier|aujourd))/,
    "nouveaux salaries",
  ],
  [
    /^(?:est ce que )?(?:le |mon )?(?:menage|nettoyage) (?:de |d )?(?:ce matin|du matin) (?:est|a ete|a t il ete) (?:fait|termine|fini)$/,
    "le menage a ete fait ce matin",
  ],
  [
    /^combien (?:d |de )(?:electricite|courant)(?: (?:par mois|je paie|on paie|je consomme|on consomme))*(?= |$)(?! par (?:couvert|client))/,
    "combien coute l electricite",
  ],
  [
    /^combien (?:d |de )gaz(?: (?:par mois|je paie|on paie|je consomme|on consomme))*(?= |$)(?! par (?:couvert|client))/,
    "combien coute le gaz",
  ],
  [
    /^(?:est ce que )?(?:je|on|nous|mon equipe|l equipe|les salaries|mes salaries|ils) (?:respecte(?:nt)?|respectons|suit|suivent) (?:bien )?(?:le |les |leurs? )(?:planning|horaires?)$/,
    "qui est en retard",
  ],
  [
    /^combien (?:il )?(?:me |nous )?(?:il )?reste (?:t il )?(?:apres (?:avoir paye )?|une fois )(?:les |mes )?(?:salaires|paies|charges)(?: payee?s| versee?s)?$/,
    "resultat",
  ],
];
