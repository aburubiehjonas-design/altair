import { offerShown } from "@/lib/billing/switch";

/** Un appareil de cuisine n'est pas un prénom : « nettoyer la hotte ». */
export const MATERIEL =
  /^(?:hottes?|fours?|friteuses?|planchas?|filtres?|conduits?|plonge|trancheuses?|cafetieres?|percolateurs?|vitrines?|congelateurs?)$/;

/** Ce qu'ALTAIR ne sait pas répondre ici : le dire, plutôt qu'un chiffre voisin marqué « sûr ». */
export const LIMITES: readonly {
  mots: RegExp;
  titre: string;
  texte: string;
  lien?: { href: string; label: string };
}[] = [
  {
    mots: /^(?:il (?:me |nous )?reste )?combien (?:de temps|d heures?|de minutes?) (?:il )?(?:(?:me |nous )?reste(?: t il)? )?(?:avant|jusqu au?|d ici) (?:le |l |la )?(?:service|ouverture|coup de feu|rush|midi|soir)$|^(?:quelle )?heure (?:est il|il est)$|^il est quelle heure$/,
    titre: "L'heure",
    texte:
      "Je ne donne pas l'heure et je ne connais pas l'heure de votre service. Pour ce qui presse avant d'ouvrir, demandez « Que faire en premier ? ». Pour l'équipe, demandez « Qui arrive le premier aujourd'hui ? ».",
  },
  {
    mots: /^(?:si )?(?:je |on |nous )?(?:passe|passons|ajoute|ajoutons|rajoute|mets|met|enleve|enlevons)(?: de)? \d+(?: a \d+)? (?:tables?|places?|couverts?|chaises?)(?: (?:en plus|de plus|en moins))?(?: .*)?$/,
    titre: "Changer le nombre de tables",
    texte:
      "Je ne peux pas le chiffrer : cela dépend du nombre de services où vous êtes complet, et ALTAIR ne connaît pas votre taux de remplissage. Une table de plus ne rapporte que si vous refusez du monde. Comptez les refus pendant deux semaines, puis multipliez les couverts gagnés par votre ticket moyen : demandez « Quel est mon ticket moyen ? ».",
  },
  {
    mots: /(?<= |^)(?:(?:mon|mes|les|le|un|ce|ces) )?(?:voisins?|concurrents?|concurrence|(?:autres|d autres) (?:restaurants?|restos?|restaurateurs?|etablissements? du quartier)|restos? d a cote|restaurants? d a cote)(?= |$)(?!.*(?:se plaint|plaint|bruit|plainte|copi\w*|avis|prix|carte|ouvr\w*|chere?s?))(?<=(?:combien|plus|moins|mieux|fait|font|gagne\w*|vend\w*) .*)/,
    titre: "Les autres restaurants",
    texte:
      "Je ne connais pas les chiffres des autres : je lis seulement les vôtres. Pour vous situer, demandez « Mes ratios sont-ils bons ? » : je compare vos coûts aux repères du métier.",
  },
  {
    mots: /(?<= |^)combien (?:me |nous )?coute(?:nt)? (?:un |le |les |mon |chaque )?(?:services? (?:du |de |le )?)?(?:midis?|soirs?|dejeuners?|diners?)$|^combien (?:est ce que )?(?:je |on |nous )(?:gagne|gagnons|perds?|perdons) (?:de benefice )?(?:le|les|sur le|sur les|au) (?:service (?:du )?)?(?:midis?|soirs?)$|^(?:je |on |nous )(?:gagne|perds?) combien (?:le|au|sur le) (?:service (?:du )?)?(?:midi|soir)$/,
    titre: "Bénéfice d'un service",
    texte:
      "Je ne sépare pas vos charges entre le midi et le soir : je ne peux pas dire ce que coûte ou rapporte un seul service. Demandez « Mes ventes du midi et du soir » pour les ventes de chacun, ou « Mon résultat par jour de la semaine ».",
  },
  {
    mots: /^(?:quel(?:le)? (?:est|etait|a ete) )?(?:le |la |mon |ma )?plus (?:gros|grosse|grand|grande|petit|petite) (?:tickets?|additions?|notes?)(?: (?:du|de|d|des|ce|cette|hier|en|la|le|aujourd) ?.*)?$/,
    titre: "Un ticket en particulier",
    texte:
      "Je ne classe pas vos tickets un par un : j'ai les ventes par jour et par produit. Demandez « Quel est mon ticket moyen ? », et cherchez la plus grosse addition dans votre caisse.",
  },
  {
    mots: /^(?:on |je |nous )?(?:ouvre|ouvrons|ferme|fermons) (?:a )?(?:quelle heure|quand le (?:matin|soir))(?: .*)?$|^(?:a )?quelle heure (?:on |je |est ce qu on |est ce que je |nous )?(?:ouvre|ferme)(?: .*)?$|^(?:mes |nos |les )?(?:horaires?|heures?) d ouverture(?: .*)?$/,
    titre: "Heures d'ouverture",
    texte:
      "Je ne connais pas vos heures d'ouverture au public. Je peux vous donner l'heure de la première arrivée : demandez « Qui arrive le premier demain ? ». Pour savoir si un jour est noté fermé, demandez « Quels jours on est fermé ce mois-ci ? ».",
  },
  {
    mots: /^(?:combien de temps|quel (?:temps|delai)|quel est le (?:temps|delai)) (?:\w+ ){0,3}entre (?:l |la |le |les |deux )?(?:entrees?|plats?|desserts?|services?|commande)(?= |$)/,
    titre: "Temps entre les plats",
    texte:
      "Je ne mesure pas le temps entre deux plats : votre caisse ne me le donne pas. Un chef peut le noter sur quelques tables pour voir où ça attend.",
  },
  {
    mots: /^(?:qu est ce que |qu est ce qu |quoi )?(?:j ai|on a|nous avons) (?:commande|passe comme commandes?)(?: quoi| combien)?(?= |$)(?!.* (?:chez|de|du|des) )|^(?:mes |les )?commandes? (?:passees?|envoyees?)(?= |$)/,
    titre: "Commandes passées",
    texte:
      "Je ne liste pas ici ce que vous avez commandé. La page Commandes le montre, commande par commande, avec la date et le fournisseur.",
    lien: { href: "/achats/commandes", label: "Ouvrir les commandes" },
  },
  {
    mots: /(?<= |^)clients? (?:\w+ ){0,3}(?:reclame|demande|veut|voudrait|souhaite) (?:une |sa |la )(?:facture|note)(?= |$)|^(?:une )?facture pour (?:un |une |le |mon )client(?= |$)|^(?:comment )?(?:faire (?:une )?facture (?:a |pour )(?:un |une |mon )?client|facturer (?:un |une |mon )?client)(?= |$)/,
    titre: "Facture pour un client",
    texte:
      "La note ou la facture d'un repas se fait sur votre caisse, qui garde les données fiscales : ALTAIR ne la crée pas. Les factures à régler par vos clients sont dans la page Factures client, lue dans Pennylane.",
  },
  {
    mots: /^(?:est ce que )?(?:mes |les )?salaires? (?:vont|va|devraient)(?: t)?(?: ils| il)? (?:augmenter|baisser|monter|diminuer|changer)(?= |$)/,
    titre: "Salaires à venir",
    texte:
      "Je ne prévois pas l'évolution de vos salaires : elle dépend du planning, des contrats et du SMIC. Demandez « Masse salariale du mois », ou « Masse salariale le mois prochain » une fois le planning rempli.",
  },
  {
    mots: /(?<= |^)(?:ecarts? (?:de stocks? )?(?:d |de l |des |du |a l |au )?(?:dernier )?inventaires?|(?:perdu|perte|pertes|manqu\w*) (?:\w+ ){0,3}?(?:a l |au |dans l |sur l |lors de l |lors du )(?:dernier )?inventaire)(?= |$)/,
    titre: "Écart d'inventaire",
    texte:
      "Je ne donne pas ce calcul ici. La page Théorique / réel compare, entre deux inventaires, ce qui a été consommé et ce qui aurait dû l'être.",
    lien: { href: "/stocks/ecarts", label: "Voir les écarts" },
  },
  {
    mots: /^(?:mais )?(?:non )?(?:c est|ton chiffre est|ta reponse est|le chiffre est|tu dis) (?:faux|pas (?:ca|juste|vrai|bon)|n importe quoi|errone)(?: (?:ton|ta|ce|le|ces) \w+)?$|^(?:t es|tu es|c est) (?:trop |vraiment )?(?:nul(?:le)?|bete|mauvaise?)$|^(?:tu te trompes?|(?:j ai |je n ai )?(?:rien|pas) compris(?: (?:a )?(?:ta|la|votre|cette) reponse)?|(?:explique|expliquez)(?: moi)? (?:ta|la|votre|cette) reponse|je (?:n ai |ne )?comprends? (?:rien|pas))$/,
    titre: "Vérifier une réponse",
    texte:
      "Chaque réponse dit d'où vient le chiffre, la période lue et ce qui manque : lisez « À savoir » sous la réponse. Reposez la question avec d'autres mots, par exemple « CA de novembre ». Si le chiffre reste faux, écrivez-le à l'équipe ALTAIR.",
    lien: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
  },
  {
    mots: /(?<= |^)(?:(?:salaries?|employes?|serveurs?|personnes?) (?:\w+ ){0,3}(?:moins|plus) de \d\d ans|quel age(?! (?:minimum|minimal|legal|faut|on peut|peut on|pour))|date de naissance|ne en quelle annee|anniversaires? d)(?= |$)/,
    titre: "Âge d'une personne",
    texte:
      "Je ne donne pas l'âge d'une personne : c'est une donnée personnelle. La date de naissance est dans la fiche de chacun, ouverte aux comptes qui en ont le droit.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)affichages? (?:obligatoires?|legal|legaux|reglementaires?)(?= |$)|(?<= |^)(?:dois|doit|faut)(?: (?:je|on|il|t il))? (?:obligatoirement )?afficher(?= |$)|(?<= |^)(?:quoi|qu est ce qu(?: il|on| on)?) (?:\w+ ){0,3}afficher(?= |$)|(?<= |^)obligatoires? (?:a |d )afficher(?= |$)/,
    titre: "Affichage obligatoire",
    texte:
      "La liste de vos affichages obligatoires est dans la page Affichage. Je ne vérifie pas ici ce qui est affiché au mur. Cette page prépare chaque panneau avec les informations de votre restaurant, prêt à imprimer.",
    lien: { href: "/administratif/affichage", label: "Voir l'affichage" },
  },
  {
    mots: /^(?:les |mes )?(?:fiches|bulletins) de (?:paie|paye|salaire)(?: (?:de|du|en|d)(?: \w+){1,3})?$|(?<= |^)(?:(?:qui|quel(?:le)?s? \w+|combien de \w+) (?:\w+ ){0,5}(?:fiches?|bulletins?) de (?:paie|paye|salaire)|(?:fiches?|bulletins?) de (?:paie|paye|salaire) (?:\w+ ){0,2}(?:manquante?s?|en retard|envoyee?s?|distribuee?s?))(?= |$)/,
    titre: "Fiches de paie",
    texte:
      "Je ne sais pas qui a reçu sa fiche de paie : ALTAIR ne suit pas leur remise. Les documents déposés pour chaque personne sont dans sa fiche.",
    lien: { href: "/equipe", label: "Voir l'équipe" },
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:\w+ ){0,3}heures? (?:d ouverture|de fermeture)(?= |$)|(?<= |^)heures? (?:d ouverture|de fermeture) (?:\w+ ){0,5}cout(?:e|ent|erait)(?= |$)/,
    titre: "Coût d'une heure d'ouverture",
    texte:
      "Je ne calcule pas ce coût : il faudrait répartir toutes vos charges sur vos heures d'ouverture. Demandez « Quelles sont mes charges fixes par jour ? » pour vous en approcher.",
  },
  {
    mots: /(?<= |^)registre (?:unique )?(?:du |de )?(?:personnel|l equipe|salaries)(?= |$)/,
    titre: "Registre du personnel",
    texte: "Le registre unique du personnel se télécharge depuis la page Équipe, avec une ligne par embauche.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:peux tu |tu peux )?(?:ecri(?:s|re|vez)|redige[rz]?|prepare[rz]?)(?: moi| nous)? (?:un |une |le |la |des )?(?:\w+ )?(?:messages?|mails?|emails?|sms|lettres?|annonces?|courriers?|posts?|textes?)(?= |$)/,
    titre: "Écrire un texte",
    texte:
      "Je n'écris pas de message ni d'annonce : je réponds à partir des chiffres et des plannings d'ALTAIR. Je peux vous donner de quoi l'écrire, par exemple « résume-moi la semaine » ou « qui travaille samedi ? ».",
  },
  {
    mots: /(?<= |^)(?:qui|quel(?:le)?s? (?:serveu\w*|salarie\w*|employe\w*)) (?:\w+ ){0,4}(?:remises?|offerts|reductions?|ristournes?)(?= |$)|(?<= |^)(?:remises?|offerts|reductions?|ristournes?) (?:\w+ ){0,2}par (?:serveu\w*|salarie\w*|employe\w*|personne)(?= |$)/,
    titre: "Remises par personne",
    texte:
      "Je ne sais pas qui a fait chaque remise : je n'ai que le total. Demandez « Combien de remises ce mois-ci ? », et regardez le détail par serveur dans votre caisse.",
  },
  {
    mots: /(?<= |^)mutuelles?(?= |$)/,
    titre: "Mutuelle",
    texte:
      "Je ne donne pas la mutuelle ici. L'organisme, l'affiliation ou la dispense de chaque personne sont dans sa fiche, avec les parts payées.",
    lien: { href: "/equipe", label: "Voir l'équipe" },
  },
  {
    mots: /^(?:un )?groupe (?:de |d )(?:\w+ )?(?:personnes?|couverts?|clients?)(?: (?:demain|samedi|dimanche|vendredi|ce soir|ce midi).*)?$/,
    titre: "Place pour un groupe",
    texte:
      "Je ne calcule pas s'il reste la place pour un groupe. Je peux vous dire combien de couverts sont déjà réservés ce jour-là : « réservations de samedi soir ».",
    lien: { href: "/reservations-google", label: "Voir les réservations" },
  },
  {
    mots: /(?<= |^)depuis (?:que |qu )(?:j ai |on a |nous avons |je |on |le |la |les )/,
    titre: "Depuis quelle date ?",
    texte:
      "Je ne connais pas la date de cet événement. Écrivez-la dans la question, par exemple « mon CA depuis le 3 novembre ».",
  },
  {
    mots: /(?<= |^)(?:factures?|paiements?|virements?) (?:\w+ ){0,3}(?:en double|doublons?|deux fois)(?= |$)|(?<= |^)doublons? (?:\w+ ){0,2}factures?(?= |$)/,
    titre: "Factures en double",
    texte:
      "Je ne cherche pas les factures en double ici. Triez vos factures par fournisseur : deux lignes avec le même numéro ou le même montant à quelques jours d'écart sont à vérifier.",
    lien: { href: "/achats", label: "Voir les achats" },
  },
  {
    mots: /(?<= |^)(?:dois je|je dois|faut il|on doit|vaut il mieux|je (?:peux|devrais)|vaut (?:le coup|la peine) d|(?:interessant|rentable) d) (?:\w+ ){0,2}(?:ouvrir|fermer) (?:le \d+|demain|noel|(?:a|pour) noel|le (?:1er|jour))/,
    titre: "Ouvrir ou fermer ce jour-là",
    texte:
      "Cette décision est la vôtre. Pour vous aider, demandez-moi les ventes du même jour l'an dernier, les réservations de ce jour et le coût de l'équipe prévue.",
  },
  {
    mots: /(?<= |^)(?:faire|fais|editer|creer|sortir|generer) (?:\w+ ){0,3}(?:fiches?|bulletins?) de (?:paie|paye|salaire)(?= |$)/,
    titre: "Fiches de paie",
    texte:
      "Je ne fais pas de fiche de paie : c'est le travail de votre cabinet de paie. ALTAIR prépare les heures et les absences à lui donner.",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /^(?:c est quoi un ratio|comment (?:on |je |est ce qu on )?(?:calcule\w*|calculer) (?:un |des |le |les |mes )?ratios?)$/,
    titre: "Calculer un ratio",
    texte:
      "Un ratio est la part d'un coût dans vos ventes : le coût divisé par le CA HT, multiplié par 100. Exemple : 3 000 € de personnel pour 10 000 € de ventes HT font 30 %.",
  },
  {
    mots: /(?<= |^)(?:ventes?|ca|chiffre|addition|ticket|depense|montant)(?: moyenne?)? (?:\w+ ){0,2}(?:par|d une|de chaque) tables?(?= |$)/,
    titre: "Vente par table",
    texte:
      "Je ne calcule pas de moyenne par table : la caisse n'envoie pas toujours la table. Demandez « Quel est mon ticket moyen ? » : c'est ce que dépense un client.",
    lien: { href: "/ventes", label: "Voir les ventes" },
  },
  {
    mots: /^(?:c est )?qui (?:me |nous )?coute le (?:plus|moins)(?: cher)?(?= |$)(?! d | en heures? )|^(?:c est )?(?:qui|quel (?:salarie|employe)) (?:a|gagne|touche|est) (?:le |la |les )?(?:(?:plus|moins)(?: (?:gros|grosse|haut|bas|petit|eleve|bien))?|meilleure?) (?:salaires?|payee?s?|paies?)$/,
    titre: "Qui coûte le plus",
    texte:
      "Je ne classe pas les personnes par salaire : c'est une donnée personnelle. Demandez « Quel est mon plus gros fournisseur ? » ou « Quelle est ma plus grosse charge ? ».",
  },
  {
    mots: /^(?:c est )?qui (?:a )?(?:fait|fais|font|ferme|ouvre|fermait|ouvrait)(?: \w+){0,2} (?:le )?(?:plus|moins)(?: souvent| d| de)?(?: (?:ouvertures?|fermetures?))?(?= |$)(?<=souvent|ouvertures?|fermetures?)|^combien (?:de |d )(?:ouvertures?|fermetures?) (?:a |ont )?(?:fait|faites|fais|font)(?= |$)/,
    titre: "Ouvertures et fermetures par personne",
    texte:
      "Je ne compte pas encore les ouvertures et les fermetures de chaque personne. Les heures de début et de fin de chacun sont dans le planning, semaine par semaine. Demandez « Qui finit en dernier ce soir ? » pour un jour précis.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:sign\w*|garder|conserver)(?= |$))(?:.* )?(?:documents?|pieces?|papiers?|dossiers?) (?:\w+ ){0,4}(?:salaries?|employes?|personnel|equipe)(?: (?:incomplete?s?|manquante?s?|complete?s?|a jour|en regle|sont \w+))?$/,
    titre: "Dossiers des salariés",
    texte:
      "Je ne liste pas ici les pièces qui manquent à chaque salarié. La page Contrôle de RH montre, pour chacun, ce qui est prêt et ce qui manque.",
    lien: { href: "/rh/controle", label: "Ouvrir le contrôle RH" },
  },
  {
    mots: /(?<= |^)fours? (?:\w+ ){0,3}(?:a )?\d{2,3} ?(?:°c?|degres?)(?= |$)|(?<= |^)(?:temperature|degres?|regler|thermostat) (?:\w+ ){0,4}fours?(?= |$)/,
    titre: "Réglage du four",
    texte:
      "Je ne sais pas à combien régler un four : cela dépend de la recette et de l'appareil. Notez la température et la durée dans la fiche technique du plat, pour que toute l'équipe fasse pareil.",
    lien: { href: "/menus", label: "Voir les fiches" },
  },
  {
    mots: /(?<= |^)(?:paie|paye|payons|achete) (?:\w+ )?trop cher (?:mon |ma |mes |chez |le |la |les )?(?:boucher|boulanger|poissonnier|primeur|fournisseurs?|brasseur|grossiste|maraicher|caviste)s?(?= |$)/,
    titre: "Comparer un fournisseur",
    texte:
      "Je ne connais pas les prix du marché : je ne peux pas dire si ce fournisseur est trop cher. Je sais suivre ses prix : demandez « Quels prix ont augmenté ? ».",
  },
  {
    mots: /(?<= |^)(?:cui(?:t|re|s|sent|sson)|cuite?s?)(?= ).*(?<= )(?:a combien|temperatures?|degres?)(?= |$)|(?<= |^)temperatures? (?:\w+ ){0,3}(?:de cuisson|a coeur|(?:pour )?cuire|(?:je |on )?cui[st])(?= |$)/,
    titre: "Température de cuisson",
    texte:
      "Je ne donne pas de température de cuisson : votre plan de maîtrise sanitaire et le guide de bonnes pratiques du restaurateur font foi. ALTAIR suit les relevés de froid, de maintien au chaud et de refroidissement.",
    lien: { href: "/haccp/temperatures", label: "Voir les températures" },
  },
  {
    mots: /(?<= |^)depuis (?:quand|combien de temps) (?:est ce que )?(?:j |je |on |nous )(?:achete|achetons|commande|travaille|travaillons|bosse|suis (?:client|avec))(?= |$)/,
    titre: "Ancienneté d'un fournisseur",
    texte:
      "Je ne sais pas depuis quand vous travaillez avec un fournisseur : je ne vois que les factures enregistrées dans ALTAIR. Demandez par exemple « Combien ai-je acheté cette année, et chez qui ? ».",
    lien: { href: "/achats/commandes", label: "Voir les commandes" },
  },
  {
    mots: /(?<= |^)en retard (?:sur|pour|dans|de) (?:le |la |les |l |mes |mon |ma )?(?:paiements? (?:de |des |d )?(?:la |l )?)?(?:impots?|urssaf|tva|cotisations?|cfe|charges sociales)(?= |$)/,
    titre: "Retard d'impôts ou de cotisations",
    texte:
      "Je ne peux pas le savoir : ALTAIR ne lit pas vos comptes des impôts ni de l'Urssaf. Regardez votre espace professionnel sur impots.gouv.fr et sur urssaf.fr. Pour les dates à venir, demandez « Quand payer la TVA ? ».",
  },
  {
    mots: /^(?:(?:peux tu|tu peux|pourrais tu) )?(?:rappell?e|rappeler|fais)(?: moi| me)? (?:de |d |penser a |que je dois )(?=\w+)|^(?:mets|ajoute|cree|programme)(?: moi)? un (?:rappel|pense bete)(?= |$)/,
    titre: "Je ne crée pas de rappel",
    texte:
      "Je lis et je calcule, mais je ne programme aucun rappel. ALTAIR affiche déjà ce qui est à payer et à faire : demandez « Qu'est-ce que j'ai à faire ? » ou « Quelles sont mes prochaines échéances ? ».",
  },
  {
    mots: /(?<= |^)(?:(?:garder|conserver|se garde|se conserve) (?:\w+ ){0,4}(?:savons?|shampoings?|produits? d entretien|degraissants?|desinfectants?|javel|lessive|creme solaire)|(?:savons?|shampoings?|produits? d entretien|degraissants?|desinfectants?|javel|lessive|creme solaire) (?:\w+ ){0,2}se (?:garden?t?|conserven?t?))(?= |$)/,
    titre: "Garder un produit non alimentaire",
    texte:
      "La durée est sur l'étiquette du fabricant : une date, ou un nombre de mois après ouverture. Laissez le produit dans son emballage d'origine, fermé et rangé loin des aliments.",
    lien: { href: "/haccp/nettoyage", label: "Ouvrir le nettoyage" },
  },
  {
    mots: /^(?:c est quoi |quelle est |quelle )?(?:la )?(?:dlc|duree de (?:conservation|vie)) (?:pour|de|du|des|d|mettre) (?!.*(?<= )(?:videos?|images?|donnees|documents?|factures?|bulletins?|photos?|papiers?)(?= |$))|(?<= |^)(?:date limite|dlc|duree) (?:\w+ ){0,3}(?:yaourts?|lait|creme|beurre|sauces?|fromages?|jambon|viandes?|poissons?|mayonnaise|oeufs?|bouteilles?|jus|produits?|pots?|boites?) (?:\w+ )?(?:ouverte?s?|entamee?s?)(?= |$)|(?<= |^)combien de (?:temps|jours) (?!.*(?<= )(?:videos?|cameras?|videosurveillance|images?|enregistrements?|solaires?|shampoings?|savons?|entretien|javel|lessive)(?= |$))(?:\w+ ){0,4}(?:garder|conserver|gardes?|conserves?|tient|se garde\w*|se conserve\w*)(?= |$)|(?<= |^)(?:garder|conserver|stocker) (?!(?:\w+ )?(?:videos?|images?|enregistrements?)(?= |$))(?:\w+ ){0,4}(?:combien de (?:temps|jours)|a quelle temperature|(?:jusqu a|pour) (?:demain|apres demain|ce soir|lundi))(?= |$)|(?<= |^)(?:a )?(?:quelle temperature|combien) (?:on |je |nous |il faut |faut il )?(?:garde\w*|conserve\w*|stocke\w*) (?:le |la |les |l |mes |nos |un |une )|^(?!.*(?<= )(?:videos?|images?|donnees|documents?|factures?|bulletins?|photos?|papiers?|releves?|registres?|temoins?|contrats?)(?= |$))(?:le |la |les |l |un |une |du |mon |ma )(?:\w+ ){1,5}(?:se |s )(?:garden?t?|conserven?t?) (?:combien de temps|combien de jours|jusqu a quand)$|(?<= |^)temperature (?:max\w*|min\w*|ideale|legale|reglementaire|obligatoire)(?= |$)|(?<= |^)quelle temperature (?:pour|faut il pour) (?:le |la |les |l |du |de la |des )/,
    titre: "Conserver un produit",
    texte:
      "Je ne donne pas de durée ni de température de conservation : l'étiquette du fabricant et votre plan de maîtrise sanitaire font foi. Pour une préparation maison, c'est vous qui fixez cette durée : écrivez-la dans ce plan, et notez le jour de fabrication sur chaque bac. Les étiquettes d'ALTAIR suivent vos produits ouverts et leur date limite.",
    lien: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
  },
  {
    mots: /(?<= |^)(?:coute(?:nt)?|cout|prix) (?:d |de |du )?(?:un |une |les |l |mes |des )?(?:arrets?(?: de travail| maladie)?|absences?|accidents? du travail)(?= |$)/,
    titre: "Coût d'une absence",
    texte:
      "Je ne calcule pas le coût d'un arrêt ou d'une absence : il dépend de l'ancienneté, du contrat et de la prise en charge. Votre cabinet de paie peut vous le donner. Je sais compter les jours d'absence.",
  },
  {
    mots: /^(?:a quelle heure|quand)(?: est ce qu(?:e|il))? (?:part|partent|s en vont?|quittent?) (?:le |les )derniers? clients?$|^(?:le |les )derniers? clients? (?:part|partent|s en vont?) (?:quand|a quelle heure)$/,
    titre: "Départ du dernier client",
    texte:
      "Je ne sais pas à quelle heure partent les clients : la caisse me donne les ventes, pas les départs. Je peux donner les ventes heure par heure, quand votre caisse envoie l'heure.",
  },
  {
    mots: /(?<= |^)(?:metres? carres?|m2|rotation des tables|(?:ca|chiffre|ventes) par (?:places?|chaises?|sieges?)(?: assises?)?|temps (?:\w+ ){0,3}(?:un |les |mes )?clients? (?:\w+ )?restent?|duree (?:moyenne )?(?:d un repas|des repas))(?= |$)/,
    titre: "Surface et durée des repas",
    texte:
      "Je n'ai ni la surface, ni la durée des repas : je ne peux pas faire ce calcul. Je sais donner les couverts, le ticket moyen et l'heure la plus chargée.",
  },
  {
    mots: /^(?:est ce que )?(?:j ai|on a|ai je|a t on|y a t il|il y a) un controle (?:de prevu |sanitaire )?(?:bientot|prevu|demain|cette semaine|ce mois)(?= |$)|^(?:c est )?quand (?:est )?(?:le |mon )?(?:prochain )?controle (?:d )?(?:hygiene|sanitaire)$|^(?:le |mon )?(?:prochain )?controle (?:d )?(?:hygiene|sanitaire) (?:c est |est )?quand$|(?<= |^)quand (?:\w+ ){0,3}(?:l inspecteur|l inspectrice|l inspection|les services veterinaires|la ddpp)(?= |$)(?! derniere)/,
    titre: "Contrôle officiel",
    texte:
      "Un contrôle officiel n'est en général pas annoncé : je ne peux pas donner de date. Demandez-moi « Quels contrôles restent à faire ? » pour être prêt.",
    lien: { href: "/haccp/controle-officiel", label: "Préparer un contrôle" },
  },
  {
    mots: /(?<= |^)(?:clients?|couverts?|tables?) (?:par|pour (?:un|une|chaque)) (?:serveu(?:r|se)s?|personne en salle)(?= |$)/,
    titre: "Clients par serveur",
    texte:
      "Je ne sais pas qui a servi quelle table. Je peux donner les ventes par personne et par heure de travail : demandez « Quelle est ma productivité ? ».",
  },
  {
    mots: /(?<= |^)(?:que|a|aux|contre) (?:ceux des |celui des |celle des |les |des )?autres (?:restaurants?|restos?|brasseries?|bistrots?|cafes?)(?: (?:du quartier|de paris|autour|en france|a cote))?$|(?<= |^)(?:le |les |mon |mes |du |des )?(?:restaurants?|restos?|brasseries?|bistrots?|voisins?|concurrents?) (?:d |du |de )?(?:a cote|en face|du coin|du quartier|voisine?s?)(?= |$)/,
    titre: "Comparer aux autres restaurants",
    texte:
      "Je n'ai pas les chiffres des restaurants qui ne sont pas à vous. Je compare vos ventes à votre passé, et vos coûts à des repères du métier : demandez « Comment être plus rentable ? ».",
  },
  {
    mots: /^(?:est ce que )?(?:la |ma |notre )?(?:compta|comptabilite) (?:est|sont) (?:bien )?(?:a jour|faite|ok|terminee|finie)$|^(?:est ce que )?(?:mon |le |notre )?(?:expert comptable|comptable|cabinet) a (?:bien )?(?:tout|tous (?:les|mes) (?:papiers|documents)|toutes (?:les|mes) factures)(?: recue?s?| ce qu il (?:lui )?faut)?$/,
    titre: "Comptabilité à jour",
    texte:
      "Je ne peux pas le vérifier : votre comptabilité officielle est dans Pennylane. Je peux dire si des achats manquent sans doute dans mes calculs : demandez « Y a-t-il des anomalies ? ».",
  },
  {
    mots: /(?<= |^)si (?:j |je |on |nous )?(?:ouvre|ouvrais|ouvrait|ouvrons|ferme|fermais|reste ouvert)(?: \w+){0,2} (?:une|deux|1|2) heures? (?:de plus|plus (?:tot|tard)|en plus)(?= |$)/,
    titre: "Changer vos horaires",
    texte:
      "Je ne peux pas deviner les ventes d'une heure où vous étiez fermé. Demandez « Ventes par heure » : si votre première ou dernière heure est déjà forte, une heure de plus peut valoir l'essai. Comparez ensuite avec le coût du personnel de cette heure.",
  },
  {
    mots: /(?<= |^)quand (?:est ce que )?(?:je |on )?(?:peux|peut|puis|pourrais|dois|doit) (?:je |on )?(?:\w+ )?(?:prendre|poser|partir|fermer)(?: \w+){0,3} (?:vacances|conges?|fermeture)(?= |$)|(?<= |^)partir en vacances(?= |$)/,
    titre: "Choisir vos dates de vacances",
    texte:
      "Je ne choisis pas vos dates. Pour repérer une période calme, demandez-moi « Quel mois est le plus faible ? » ou « Quel jour est le plus calme ? ».",
  },
  {
    mots: /^(?:quelle quantite (?:de |d )|combien (?:de |d ))(?:(?:bouteilles?|litres?|kilos?|caisses?|cartons?) (?:de |d ))?(?:champagnes?|vins?|huitres?|saumons?|foies? gras|glaces?|fruits?|pains?|baguettes?|viandes?|poissons?|legumes?|oeufs?|boissons?|bieres?|frites|salades?|desserts?|fromages?)(?: \w+){0,2} (?:commander|prevoir|acheter|preparer|pour(?! \d))(?: .+)?$/,
    titre: "Quantité à prévoir",
    texte:
      "Je ne calcule pas la quantité d'un produit pour un jour. Partez des clients : demandez-moi « Combien de couverts prévus samedi prochain ? », puis multipliez par ce que vous servez à une personne. Notez ce qui reste le soir, et corrigez la fois suivante.",
    lien: { href: "/achats/commandes", label: "Préparer une commande" },
  },
  {
    mots: /(?<= |^)salaires? nets?(?= |$)|(?<= |^)(?:masse salariale|paies?|payes?) nettes?(?= |$)|^combien (?:je |on |nous )?(?:verse|paie|paye)\w* (?:\w+ ){0,3}(?:en |de )net(?= |$)/,
    titre: "Salaires nets",
    texte:
      "Je ne connais pas le total des salaires nets : je compte le coût complet, cotisations comprises. Vos bulletins de paie donnent le net de chaque salarié. Demandez « Ma masse salariale » pour le coût complet.",
    lien: { href: "/finance/masse-salariale", label: "Voir la masse salariale" },
  },
  {
    mots: /(?<= |^)derniers? (?:pointages?|a (?:avoir )?pointer?)(?= |$)|^qui (?:a |vient de |est )?(?:pointe|pointer)(?: \w+)? (?:en dernier|le dernier|dernierement)$|^qui (?:a (?:fait la fermeture|ferme(?: le restaurant| la boutique)?)|est partie? (?:le |la |en )?dernie(?:r|re))(?: (?:hier(?: soir)?|ce midi|avant hier))?$/,
    titre: "Dernier pointage",
    texte:
      "Je ne donne pas ici le dernier pointage, ni qui a fermé. La page Pointages montre les arrivées et les départs du jour, dans l'ordre. Je sais dire qui est prévu aujourd'hui, et qui est arrivé en retard.",
    lien: { href: "/pointeuse", label: "Voir les pointages" },
  },
  {
    mots: /(?<= |^)(?:commandes?|ventes?|ca|chiffre) (?:\w+ ){0,2}(?:en ligne|sur internet|sur le site|click and collect|click et collect|click collect)(?= |$)/,
    titre: "Ventes en ligne",
    texte:
      "Je ne sépare pas les ventes en ligne. Si elles passent par votre caisse, elles sont déjà dans vos ventes. Demandez « Mes ventes en livraison » pour les plateformes, si votre caisse les note à part.",
  },
  {
    mots: /(?<= |^)(?:produits?|articles?|choses?)(?= |$).*(?<= )(?:pas|plus|jamais) (?:ete )?(?:re)?(?:commandee?s?|commande|achetee?s?|achete)(?= |$)(?!.*(?<= )combien(?= |$))/,
    titre: "Produits plus commandés",
    texte:
      "Je ne sais pas lister les produits que vous ne commandez plus. Je sais dire quand un produit a été acheté la dernière fois : demandez par exemple « Dernier achat de beurre ». Les anciennes commandes sont dans la page Commandes.",
    lien: { href: "/achats/commandes", label: "Voir les commandes" },
  },
  {
    mots: /(?<= |^)(?:cotisations?(?: (?:sociales?|patronales?|salariales?))?|charges? (?:sociales?|patronales?))(?= |$)/,
    titre: "Cotisations sociales",
    texte:
      "Je compte les salaires et les cotisations ensemble : je ne donne pas les cotisations seules. La page Masse salariale montre le total, vos bulletins de paie le détail.",
    lien: { href: "/finance/masse-salariale", label: "Voir la masse salariale" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:restaurant|resto|fonds|commerce|affaire|etablissement)(?= |$)).*(?<= |^)si (?:je|on) (?:le|la|les) (?:vends?|vendais|vendait|met|mets|supprime|retire|enleve)(?= |$)/,
    titre: "Simulation sur un seul plat",
    texte:
      "Je ne simule pas un changement sur un seul plat. Je sais calculer une hausse ou une baisse de toute la carte, par exemple « si j'augmente mes prix de 5 % ». Pour un plat, ouvrez sa fiche technique : la marge y suit le prix que vous écrivez.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:m2|metres? carres?|au metre|au m)(?= |$)/,
    titre: "Chiffre d'affaires au mètre carré",
    texte:
      "ALTAIR ne connaît pas la surface de votre salle : je ne peux pas calculer un chiffre au mètre carré. Demandez votre CA, puis divisez-le par la surface.",
  },
  {
    mots: /^(?!.*(?<= |^)(?:combien|fournisseurs?|avoirs?|total|montant)(?= |$)).*(?<= |^)client(?:e?s?) .*(?<= )rembours\w+(?= |$)|^(?:comment )?rembourser (?:un|le|la|une) clients?e?(?= |$)/,
    titre: "Rembourser un client",
    texte:
      "Un remboursement se fait sur votre caisse, avec le même moyen de paiement que la note : ALTAIR ne touche jamais aux données de la caisse. Le montant sortira ensuite de vos ventes.",
  },
  {
    mots: /(?<= |^)augmenter (?:tout le monde|toute l equipe|l equipe|mes salaries|tous (?:mes|les) \w+|les salaires)(?= |$).*\d/,
    titre: "Augmenter toute l'équipe",
    texte:
      "Je ne calcule pas les cotisations, qui s'ajoutent au brut : votre cabinet de paie vous donne le coût complet. Avec ce coût par personne et par mois, demandez-moi « est-ce que je peux dépenser … € de plus par mois ? » : je dirai combien de ventes il faut en face.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:taux d |mon |d )?endettement(?= |$)/,
    titre: "Endettement",
    texte:
      "Je ne calcule pas de taux d'endettement : il demande vos fonds propres et tous vos emprunts, tenus par votre comptable. Vos emprunts connus sont dans « Chiffres du comptable ».",
    lien: { href: "/finance/comptable", label: "Chiffres du comptable" },
  },
  {
    mots: /(?<= |^)accidents? (?:(?:d[eu]|au) travail|graves?|benins?)(?= |$)/,
    titre: "Accidents du travail",
    texte:
      "Je ne compte pas les accidents ici. Les accidents bénins se lisent dans le registre de sécurité, les arrêts dans les absences de l'équipe.",
    lien: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  },
  {
    mots: /(?<= |^)(?:retraite|retraites)(?= |$)/,
    titre: "Départs à la retraite",
    texte:
      "Je ne calcule pas qui approche de la retraite : cela dépend de l'âge et de la carrière de chacun, des données personnelles. Voyez-le avec la personne ou votre gestionnaire de paie.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:salaries?|employes?|serveu(?:r|se)s?|cuisiniers?|personnes?|qui) (?:est |sont )?(?:le |la |les )(?:plus|moins|mieux|mal) (?:chere?s?|payee?s?)(?= |$)(?! (?:pour|sur) )|(?<= |^)qui (?:me )?(?:coute|gagne|touche) le (?:plus|moins)(?: d argent)?$/,
    titre: "Salaires par personne",
    texte:
      "Je ne classe pas les salaires : ce sont des données personnelles. Chacun est dans sa fiche, ouverte aux comptes qui en ont le droit. Pour le total, demandez « Quelle est ma masse salariale ? ».",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:il (?:me |nous )?faut )?combien (?:il (?:me |nous )?faut |faut il )?(?:de |d )(?:serveu(?:r|se)s?|cuisiniers?|personnes?|salaries?|employes?|gens|extras?) (?:\w+ ){0,4}pour (?:servir )?\d+ (?:couverts?|clients?|personnes?|reservations?)/,
    titre: "Nombre de personnes pour un service",
    texte:
      "Je ne donne pas un nombre de personnes par couvert : il dépend de votre salle et de votre carte. Je peux proposer un planning à partir des ventes prévues : demandez « Propose-moi un planning pour la semaine prochaine ».",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:un|une|le|mes|les) (?:journee|dimanches?|jours?)(?= |$)(?! (?:ferie|d ouverture|(?:en|de) (?:personnel|salaires?|equipe|masse)))/,
    titre: "Coût d'une journée",
    texte:
      "Je ne donne pas le coût d'une seule journée ici. La page Bénéfice montre, jour par jour, les ventes, les achats, le personnel et les charges.",
    lien: { href: "/finance/benefice", label: "Voir le bénéfice par jour" },
  },
  {
    mots: /(?<= |^)(?:especes?|liquide|cash) (?:\w+ ){0,2}(?:deposer|remettre)(?= |$)|(?<= |^)(?:deposer|remise|remettre) (?:\w+ ){0,3}(?:especes?|liquide|cash)(?= |$)/,
    titre: "Espèces à déposer",
    texte:
      "Je ne sais pas combien d'espèces attendent dans votre coffre. Je peux donner les ventes payées en espèces : demandez « Combien en espèces cette semaine ? ».",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)(?:quand|combien de temps|quel jour) (?:\w+ ){0,8}(?:credite\w*|verse\w*|recois|arrivent?) (?:\w+ ){0,4}(?:cb|cartes?|carte bancaire|tpe|combien)(?= |$)/,
    titre: "Versement des cartes bancaires",
    texte:
      "Le délai dépend du contrat signé avec votre banque : je ne le connais pas. Les versements reçus se voient dans Opérations.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /(?<= |^)(?:tracabilite|tracer|provenance|origine) (?:\w+ ){0,2}lots?(?= |$)|(?<= |^)lots? (?:n |numero )?\w*\d\w*(?= |$)/,
    titre: "Traçabilité d'un lot",
    texte:
      "Je ne cherche pas un lot ni l'origine d'un produit ici. La page Traçabilité retrouve un produit, sa réception et ses photos.",
    lien: { href: "/haccp/tracabilite", label: "Ouvrir la traçabilité" },
  },
  {
    mots: /^(?:la )?(?:tracabilite|provenance|origine) (?:du|de la|de l|des|de) \w+(?: \w+){0,2}$/,
    titre: "Traçabilité d'un produit",
    texte:
      "Je ne cherche pas un lot ni l'origine d'un produit ici. La page Traçabilité retrouve un produit, sa réception et ses photos.",
    lien: { href: "/haccp/tracabilite", label: "Ouvrir la traçabilité" },
  },
  {
    mots: /(?<= |^)(?:vues|clics|appels|itineraires|visites) (?:\w+ ){0,3}(?:fiche|google|maps)(?= |$)/,
    titre: "Fiche Google",
    texte: "Je ne lis pas les vues de votre fiche Google ici. Ce qui est connu est dans Référencement.",
    lien: { href: "/referencement", label: "Ouvrir Référencement" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:cout\w*|revien\w*|prix)(?= |$))(?:\w+ ){0,3}recette (?:du |de la |des |de l |de |d )(?!(?:jour|midi|soir|semaine|mois|annee|hier|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|week|restaurant|service|caisse|\d)\w*(?= |$))[a-z]{3,}|(?<= |^)comment (?:on |je |tu )?(?:faire|fait|fais|prepare\w*|cuisine\w*) (?:un |une |le |la |les |des |du )(?:tiramisu|tarte|sauce|burger|dessert|plat|recette)\w*(?= |$)/,
    titre: "Recette d'un plat",
    texte:
      "Je n'écris pas les recettes ici. Les ingrédients et les quantités de vos plats sont dans leur fiche technique.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?!preavis .*demission|preavis de demission)(?<!demission\w* .*)(?:licencier|virer|renvoyer|preavis|licenciement|ruptures? (?:conventionnelles?|de contrat|anticipee))(?= |$)(?!.*(?<= )(?:argent|virement|euros?|compte|banque)(?= |$))/,
    titre: "Fin de contrat",
    texte:
      "Je ne conseille pas sur un licenciement ou un préavis : cela dépend du contrat, de l'ancienneté et du motif, et une erreur coûte cher. Demandez à votre comptable ou à un avocat avant d'agir.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:ventes?|vendre|(?:de|mon) ca|chiffre|financer|embauch\w*|recrut\w*|prends|prendre|marge|smic|facture\w*)(?= |$)).*(?<= |^)\d{3,5}(?: ?(?:€|euros?))? (?:net|brut)(?= |$).*(?<= )(?:combien|net|brut|patron|employeur|charge)(?= |$)/,
    titre: "Net, brut et coût total",
    texte:
      "Je ne convertis pas un salaire entre net, brut et coût pour l'entreprise : cela dépend des cotisations, des repas et des réductions du mois. Le simulateur officiel de l'Urssaf le fait, sur mon-entreprise.urssaf.fr.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:est ce que )?(?:le |les )?prix (?:du |de la |de l |des |de ).+ (?:va|vont) (?:encore )?(?:augmenter|monter|baisser|descendre|flamber)/,
    titre: "Les prix à venir",
    texte:
      "Je ne peux pas prévoir les prix de demain. Je lis ceux que vous avez payés : demandez « Quels prix ont augmenté ? » ou « Prix du beurre » pour voir l'évolution de vos factures.",
    lien: { href: "/achats/prix/hausses", label: "Voir les hausses de prix" },
  },
  {
    mots: /(?<= |^)combien (?:de |d )(?:portions?|assiettes?) (?:\w+ ){0,5}(?:avec|dans|pour|a partir) (?:\w+ ){0,2}\d/,
    titre: "Nombre de portions",
    texte:
      "Je ne fais pas ce calcul ici : il dépend de la quantité par assiette et des pertes, écrites dans la fiche technique du plat. Donnez-moi le poids par assiette, par exemple « Combien de portions dans 10 kg à 80 grammes ? » : je calcule.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:vegetarien\w*|vegan\w*|vegetalien\w*|halal|casher)(?= |$)/,
    titre: "Plats végétariens, vegan, halal",
    texte:
      "Je ne sais pas quels plats conviennent à un régime : rien ne le garantit dans les fiches. Vérifiez les ingrédients de chaque fiche avant de répondre à un client.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:heures?|travail\w*|majorations?) (?:\w+ )?(?:de |la |en )?nuits?(?= |$)/,
    titre: "Heures de nuit",
    texte:
      "Je ne compte pas les heures de nuit à part. Je sais donner les heures travaillées de l'équipe ou d'une personne : demandez par exemple « Combien d'heures ce mois-ci ? ».",
    lien: { href: "/planning?vue=heures", label: "Ouvrir les heures" },
  },
  {
    mots: /(?<= |^)fonds? de caisse(?= |$)/,
    titre: "Fond de caisse",
    texte:
      "ALTAIR ne gère pas de fond de caisse. Je sais donner les espèces encaissées : demandez « Combien d'espèces hier ? ».",
  },
  {
    mots: /(?<= |^)(?:calori\w*|kcal|nutri ?score|valeurs? nutritionnelles?|glucides|lipides|proteines)(?= |$)/,
    titre: "Calories",
    texte:
      "Je ne donne pas les valeurs nutritionnelles ici. Elles se lisent dans la fiche technique du plat, quand ses ingrédients sont renseignés.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:ebitda|ebe|excedent brut(?: d exploitation)?|capacite d autofinancement|caf)(?= |$)/,
    titre: "EBE, EBITDA et autofinancement",
    texte:
      "Je ne calcule ni l'EBE, ni l'EBITDA, ni la capacité d'autofinancement : ils se lisent dans les comptes de votre expert-comptable. Le plus proche ici est le résultat estimé, avant impôt. Demandez « Quel est mon résultat estimé ? ».",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /(?<= |^)combien (?!(?:d |de )(?:eau|electricite|gaz|courant)(?= ))(?:\w+ ){1,5}(?:consomme|consommons|utilise|utilisons)(?:nt)? (?:\w+ ){0,2}par (?:jour|semaine|mois)(?= |$)/,
    titre: "Consommation d'un produit",
    texte:
      "Je ne mesure pas ce que la cuisine consomme. Je sais donner ce que vous achetez : demandez par exemple « Combien j'ai acheté de beurre ce mois-ci ? ».",
  },
  {
    mots: /(?<= |^)(?:produits?|bacs?|boites?|bouteilles?|etiquettes?|dlc secondaires?)(?: (?:que )?(?:j ai|on a|nous avons|sont|ete|deja))* (?:ouverte?s?|entamee?s?|imprimee?s?)(?= |$)/,
    titre: "Produits ouverts",
    texte:
      "Je ne liste pas ici les produits ouverts. La page Étiquettes montre ceux qui ont une étiquette, avec leur date d'ouverture et leur date limite.",
    lien: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
  },
  {
    mots: /^(?:quelle |quand )?(?:sera |seront )(?:ma |mes |la |les |ma prochaine )?(?:plus (?:mauvaise|faible|calme|grosse|forte|creuse)|meilleure|pire)s? (?:semaines?|journees?)(?= |$)|(?<= |^)semaines? (?:la |les )?plus (?:faibles?|calmes?|fortes?|creuses?) a venir(?= |$)/,
    titre: "La semaine la plus calme à venir",
    texte:
      "Je ne classe pas les semaines à venir. Je prévois les ventes d'une période : demandez « Prévision du CA la semaine prochaine » ou « Prévision du CA en janvier ».",
  },
  {
    mots: /(?<= |^)(?:age moyen|moyenne d age)(?= |$)/,
    titre: "Âge de l'équipe",
    texte: "Je n'utilise pas l'âge des personnes ici : c'est une donnée personnelle, elle reste dans leur fiche.",
  },
  {
    mots: /(?<= |^)delais? moyens? (?:\w+ ){0,2}(?:paiement|reglement)(?= |$)|(?<= |^)(?:paye|payer|regle|regler) (?:\w+ ){0,3}fournisseurs? en combien de (?:temps|jours)(?= |$)/,
    titre: "Délai de paiement des fournisseurs",
    texte:
      "Je ne calcule pas votre délai moyen de paiement. Je sais donner les factures à payer et celles en retard : demandez « Quelles factures dois-je payer ? ».",
  },
  {
    mots: /(?<= |^)coute(?:rait|ra)? (?:un |une )(?:\w+ ){1,3}(?:a |paye |payee )?\d{4} ?(?:€|euros?|net|brut)/,
    titre: "Coût d'un salaire",
    texte:
      "Je ne calcule pas les cotisations ici : elles dépendent du salaire, du contrat et des réductions du moment. La page Simulations part du coût complet, et votre cabinet de paie peut vous le donner.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /(?<= |^)(?:taux d )?absenteisme(?= |$)/,
    titre: "Taux d'absentéisme",
    texte:
      "Le taux du mois (arrêts maladie et accidents) est calculé sur la page RH. Ici, demandez « Combien de jours d'arrêt maladie ce mois-ci ? ».",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /(?<= |^)greves?(?= |$)(?! du personnel)/,
    titre: "Grèves",
    texte:
      "Je ne connais pas les grèves ni les perturbations des transports : je lis vos données, la météo et les événements du quartier.",
  },
  {
    mots: /^(?!.*(?<= |^)(?:tva|urssaf|impots?|cotisations?|cfe|dsn)(?= |$))(?:c est )?(?:quel jour|quand|a quelle date) (?:est |sont |est ce qu |est ce que )?(?:\w+ ){0,3}(?:preleve\w*|debite\w*)(?= |$)/,
    titre: "Date d'un prélèvement",
    texte:
      "Je ne connais pas la date des prélèvements. Les opérations déjà passées sont dans la banque : cherchez-y le loyer, l'assurance ou le fournisseur.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^qui (?:a |ont )?(?:passe|valide|envoye|fait) (?:la |les |ma |mes |cette |une )?(?:dernieres? )?commandes?(?= |$)/,
    titre: "Qui a passé la commande",
    texte: "Je ne dis pas ici qui a passé ou validé une commande. Le détail de chaque commande est dans Achats.",
    lien: { href: "/achats/commandes", label: "Voir les commandes" },
  },
  {
    mots: /^qui (?:a |ont )?(?:\w+ )?(?:offert|annule(?! (?:(?:sa |leur |ma )?(?:reservations?|tables?)|(?:pour )?(?:ce soir|ce midi|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)))|rembourse|fait (?:une |des |la |les )?(?:remises?|annulations?))(?= |$)/,
    titre: "Qui a fait l'opération",
    texte:
      "Je ne sais pas quel membre de l'équipe a fait une remise, un offert ou une annulation. Cette information est dans votre caisse. Demandez « Combien de remises ce mois-ci ? » pour le montant.",
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|quels jours|combien d heures?|a quelle heure|mes heures) (?:\w+ ){0,3}(?:je|me|j) (?:travaille|bosse|commence|finis|termine|reste)(?= |$)(?! (?:a (?:perte|gagner|planifier|donner|mettre|distribuer|placer)|plus|dans|de l|pour))|(?<= |^)combien de (?:jours|heures) (?:est ce que )?(?:j ai|je|ai je) (?:travaille|bosse|fait)(?= |$)(?! a perte)|(?<= |^)mes (?:prochains? )?(?:shifts?|horaires?)(?= |$)(?! d ouverture)|(?<= |^)mon (?:conge|absence|arret) (?:\w+ ){0,3}(?:accepte\w*|valide\w*|refuse\w*)(?= |$)/,
    titre: "Mon planning",
    texte: "Vos propres horaires, vos heures et la réponse à vos demandes sont dans « Mon planning ».",
    lien: { href: "/mon-planning", label: "Ouvrir Mon planning" },
  },
  {
    mots: /(?<= |^)anniversaires? (?:de |des )?(?:mes |les )?clients?(?= |$)/,
    titre: "Anniversaires des clients",
    texte: "Je n'écris pas les dates de naissance ici : ce sont des données personnelles.",
    lien: { href: "/clients", label: "Ouvrir les clients" },
  },
  {
    mots: /(?<= |^)caisse (?:\w+ )?(?:est (?:elle |bien )?|a ete )?(?:juste|bonne|exacte|equilibree?|comptee?)(?= |$)|(?<= |^)(?:ecarts?|erreurs?|manque\w*|trou) (?:\w+ ){0,3}(?:de |dans la |en )caisse(?= |$)/,
    titre: "Compte de la caisse",
    texte:
      "Je ne sais pas si l'argent compté correspond à la caisse : je lis les ventes, pas le tiroir. Les clôtures reçues de Cashpad sont dans la page Caisse.",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)factures? (?:\w+ ){0,3}(?:pas (?:encore )?|non |a )(?:valide\w*|valider|verifie\w*|verifier)(?= |$)|(?<= |^)factures? (?:\w+ ){0,3}(?:en )?attente (?:de |d )(?:validation|verification)(?= |$)/,
    titre: "Factures à valider",
    texte:
      "Une facture d'achat enregistrée compte tout de suite dans vos chiffres : je ne sais pas lesquelles vous avez relues.",
    lien: { href: "/achats/factures", label: "Relire les factures" },
  },
  {
    mots: /^qui (?:a |s est )?(?:\w+ )?(?:fait|note|saisi|pris|valide|signe|occupe|nettoye|controle) (?!.*(?<= )(?:extincteurs?|gaz|electri\w*|alarmes?|defibrillateurs?)(?= |$))(?:\w+ ){0,4}(?:releves?|temperatures?|controles?|nettoyages?|frigos?|hotte|haccp)(?= |$)/,
    titre: "Qui a fait le contrôle",
    texte:
      "Je n'écris pas qui a fait chaque contrôle ici. Le nom est noté à côté de la ligne, dans l'historique HACCP.",
    lien: { href: "/haccp/historique", label: "Ouvrir l'historique HACCP" },
  },
  {
    mots: /^(?:est ce que )?(?:mes|nos) (?:fournisseurs|achats) (?:sont|est) trop chere?s?$/,
    titre: "Prix du marché",
    texte:
      "Je ne connais pas les prix du marché, je ne peux donc pas dire si vous payez trop cher. Je sais dire si vos prix ont monté : demandez « Quels prix fournisseurs ont augmenté ? » ou le prix d'un produit.",
    lien: { href: "/achats", label: "Voir les achats" },
  },
  {
    mots: /^combien (?:j ai|on a|nous avons) (?:depose|remis|verse|mis) (?:\w+ ){0,2}(?:a |en )(?:la )?banque(?= |$)|(?<= |^)(?:remises?|depots?) (?:d especes|en banque|a la banque)(?= |$)/,
    titre: "Dépôts d'espèces",
    texte:
      "Je ne compte pas les dépôts d'espèces à la banque. Vos relevés les montrent, dans Trésorerie. Je peux donner les ventes payées en espèces : demandez « Combien en espèces ce mois-ci ? ».",
    lien: { href: "/banque", label: "Ouvrir la trésorerie" },
  },
  {
    mots: /(?<= |^)(?:numeros?|tel|telephone|contacts?|coordonnees|appeler|joindre) (?:\w+ ){0,3}(?:plombier|electricien|frigoriste|serrurier|depanneur|technicien|proprietaire|comptable|assureur|assurance|banque|medecine du travail)(?= |$)/,
    titre: "Coordonnées utiles",
    texte:
      "Je ne lis pas les numéros de téléphone. Ils sont dans l'annuaire du module Administratif, si vous les y avez notés.",
    lien: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
  },
  {
    mots: /^(?:et )?si (?:je |on |nous )(?:perds?|perd|perdons) (?:un |une |mon |ma )[a-z]+$/,
    titre: "Simuler un départ",
    texte:
      "Je ne calcule pas l'effet d'un départ. Demandez « Combien a coûté le personnel le mois dernier ? », « Combien d'heures a fait Alex ce mois-ci ? » ou une proposition de planning. La page Simulations permet de changer les heures.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /(?<= |^)rtt(?= |$)/,
    titre: "RTT",
    texte:
      "ALTAIR suit les congés, pas les RTT. S'il y en a dans vos contrats, votre cabinet de paie en tient le compte.",
    lien: { href: "/equipe/conges", label: "Voir les congés" },
  },
  {
    mots: /^(?:est ce que |est ce qu )?(?:une |la |ma )?(?:tables?|places?) (?:pour|de) \d{1,2}(?: personnes?| couverts?)? (?:est |c est |serait )?(?:(?:elle |encore )?(?:possible|disponible|libre))(?= |$)/,
    titre: "Table disponible",
    texte:
      "Je ne sais pas s'il reste une table : cela dépend de votre plan de salle. L'agenda des réservations montre les tables prises. Je peux compter les couverts réservés : demandez « Combien de réservations samedi soir ? ».",
    lien: { href: "/reservations-google", label: "Ouvrir les réservations" },
  },
  {
    mots: /(?<= |^)(?:coute|prix|tarif|abonnement|abonne\w*|paye|paie|payer) (?:\w+ ){0,3}altair(?= |$)|(?<= |^)altair (?:\w+ ){0,2}(?:coute|payant|gratuit)(?= |$)/,
    titre: "Votre abonnement ALTAIR",
    // Offre payante masquée : le même message que l'inscription, sans prix ni promesse pour toujours (CA15-249).
    texte: offerShown()
      ? "Je ne connais pas les conditions de votre abonnement ALTAIR. Posez la question à l'équipe ALTAIR."
      : "Vous n'avez rien à payer aujourd'hui pour utiliser ALTAIR, ni d'abonnement à prendre : l'inscription est ouverte à tous les restaurants, sans paiement.",
    lien: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
  },
  {
    mots: /(?<= |^)concurren(?:ts?|ce|tes?)(?= |$)/,
    titre: "Concurrents",
    texte: "Je ne connais pas les chiffres ni les prix de vos concurrents : je lis seulement vos données.",
  },
  {
    mots: /(?<= |^)(?:me |m )(?:verser|payer|faire|sortir|prendre) (?:un |mon |une )?(?:salaire|remuneration|dividendes?)(?= |$)|(?<= |^)dividendes?(?= |$)|(?<= |^)(?:je me|on se) (?:verse|paye|paie)(?= |$)/,
    titre: "Votre rémunération",
    texte:
      "Cela dépend de votre statut et de vos cotisations : voyez-le avec votre expert-comptable. Je peux vous donner la base : demandez « Quel est mon résultat estimé ? » et « Combien ai-je en banque ? ».",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /^(?:et )?a (?:temps (?:partiel|plein)|mi temps)$|(?<= |^)si (?:\w+ ){0,2}(?:embauche\w*|recrute\w*)(?= |$)(?!.* \d{3,5} ?(?:€|euros?))|^combien (?:de |d )(?:ca|chiffre|chiffre d affaires|ventes?) (?:il faut |faut il )?pour (?:embaucher|recruter)(?! .*\d)|(?<= |^)coute(?:rait|ra)? (?:un |une )\w+(?: \w+)? au smic(?= |$)|^combien (?:me |ca )?coute(?:rait)? (?:un |une )(?:stagiaire)$|(?<= |^)coute(?:rait|ra)? (?:un |une )(?:serveu\w*|cuisinier\w*|commis|plongeur|barman|runner|manager|salarie|employe|chef)(?: \w+)? (?:a |en )?(?:temps plein|plein temps|temps partiel|cdi|cdd|35 ?h\w*|39 ?h\w*)(?= |$)/,
    titre: "Simuler une embauche",
    texte:
      "Il me faut le salaire. Demandez par exemple « Combien de ventes pour payer un salarié à 2 000 € ? ». La page Simulations fait le calcul complet, avec les heures.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /^(?!.*(?:ticket|panier)(?: moyen)?$).*(?<= |^)si (?:\w+ ){0,2}(?:augmente|baisse|monte|diminue)\w* (?:\w+ ){1,5}(?:de )?\d+(?:,\d+)? ?(?:€|euros?|centimes?|cts?)(?= |$)(?<!moyen(?: \w+){0,4} \d+(?:,\d+)? ?(?:€|euros?))/,
    titre: "Changer un prix",
    texte:
      "Je sais simuler toute la carte en pourcentage, ou un seul produit en euros : demandez par exemple « Si j'augmente mes prix de 5 % ? » ou « Si je monte le café de 0,50 € ? ». La marge de chaque plat est dans Fiches techniques.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)anniversaires?(?= ).*(?<= )(?:ce soir|ce midi|demain|table|reserv\w*|salle)(?= |$)|(?<= |^)(?:reserv\w*|tables?)(?= ).*(?<= )anniversaires?(?= |$)/,
    titre: "Un anniversaire en salle",
    texte:
      "Je ne lis pas les notes des réservations. Si le client l'a dit en réservant, c'est écrit dans la note de sa table : ouvrez les réservations du jour.",
    lien: { href: "/reservations-google", label: "Voir les réservations" },
  },
  {
    mots: /(?<= |^)(?:anniversaires?|dates? de naissance)(?= |$)/,
    titre: "Anniversaires",
    texte:
      "Je n'écris pas les dates de naissance ici : ce sont des données personnelles. Elles sont dans la fiche de chacun.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:numeros?|tel|telephone|mails?|emails?|adresses?|contacts?|coordonnees|joindre|appeler) (?:\w+ ){0,4}fournisseurs?(?= |$)/,
    titre: "Coordonnées d'un fournisseur",
    texte: "Le téléphone et l'adresse e-mail de chaque fournisseur sont dans sa fiche.",
    lien: { href: "/fournisseurs", label: "Voir mes fournisseurs" },
  },
  {
    mots: /(?<= |^)(?:(?:y a t il|il y a|y a|quels?|quand|prochains?) (?:\w+ ){0,4}matchs?|matchs? (?:de foot|ce soir|demain|ce week end))(?= |$)/,
    titre: "Matchs",
    texte:
      "Je ne connais pas le calendrier des matchs. Je peux vous dire les événements culturels du quartier à Paris : demandez « Y a-t-il un événement dans le quartier ce week-end ? ».",
  },
  {
    mots: /(?<= |^)(?:dpae|declaration (?:prealable|d embauche|a l embauche)|declare (?:\w+ ){0,2}(?:tout le monde|tous (?:mes|les) salaries|(?:mes|les) salaries|(?:mes|les) employes))(?= |$)(?! (?:manqu|pas|non|en retard))/,
    titre: "DPAE",
    texte:
      "La déclaration d'embauche se fait depuis la fiche du salarié, au plus tôt 8 jours avant son arrivée et toujours avant sa première heure de travail. Je ne l'envoie pas d'ici.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:documents?|papiers?|pieces?|demarches?|formalites?|faire|faut il) (?:\w+ ){0,3}(?:pour |avant d |a )(?:embaucher|recruter|l embauche|une embauche)(?= |$)|(?<= |^)(?:embauch\w*|recrut\w*) .*(?:par (?:quoi|ou)|comment|quoi) (?:je |on |il faut )?(?:commence\w*|debut\w*|faire|m y prendre)(?= |$)/,
    titre: "Embaucher quelqu'un",
    texte:
      "Il faut une pièce d'identité (et un titre de travail pour une personne étrangère hors Union européenne), le numéro de sécurité sociale, un contrat signé et la déclaration d'embauche (DPAE) avant la première heure de travail. La fiche du nouveau salarié vous guide.",
    lien: { href: "/equipe/nouveau", label: "Ajouter un salarié" },
  },
  {
    mots: /(?<= |^)repas (?:du |des |de l |(?:\w+ ){0,3}(?:a l |au |aux |pour l |pour le |pour les ))?(?:personnel|equipe|employes?|salaries?)(?= |$)/,
    titre: "Repas du personnel",
    texte: "Je ne compte pas les repas du personnel ici. Ils sont dans leur page, avec leur coût.",
    lien: { href: "/menus/repas-personnel", label: "Repas du personnel" },
  },
  {
    mots: /(?<= |^)(?:produits?|plats?|articles?) (?:\w+ ){0,5}(?:pas|jamais|aucun\w*) (?:\w+ )?(?:vendus?|ventes?)(?= |$)/,
    titre: "Produits non vendus",
    texte: "Votre caisse ne m'envoie que ce qui a été vendu : je ne peux pas dire ce qui ne l'a pas été.",
    lien: { href: "/ventes/analyse", label: "Voir les ventes par produit" },
  },
  {
    mots: /(?<= |^)(?:cout\w*|commissions?|prend|prennent|frais)(?= |$).*(?<= |^)(?:uber|deliveroo|just eat)(?= |$)|(?<= |^)(?:uber|deliveroo|just eat)(?= |$).*(?<= |^)(?:cout\w*|commissions?|prend|prennent|frais)(?= |$)/,
    titre: "Commission des plateformes",
    texte:
      "Je ne donne pas le coût d'une seule plateforme ici. Notez le taux de votre contrat dans Commissions : ALTAIR le retire alors de votre résultat.",
    lien: { href: "/finance/commissions", label: "Ouvrir Commissions" },
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|quelle date|avant quand) (?:\w+ ){0,8}(?:salaires?|payes?|paies?|virements? des salaires)(?= |$)(?! la| le| les| l| mes)/,
    titre: "Date des salaires",
    texte:
      "ALTAIR ne connaît pas la date de vos virements de salaires : c'est vous qui la choisissez, au moins une fois par mois.",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /(?<= |^)(?<!combien de jours (?:\w+ ){0,3})(?:horaires? (?:d ouverture|de fermeture)|quelle heure (?:\w+ ){0,2}(?:ferme|ouvre)(?: t)? (?:on|nous|le restaurant|le resto)|quelle heure (?:on|nous) (?:ferme|ouvre|fermons|ouvrons)|(?:suis je|je suis|on est|sommes nous|est on|restaurant est(?: il)?) (?:ouverts?|fermes?)|(?<!qui a )(?:ouverts?|fermes) (?:demain|aujourd|le|ce))(?= |$)/,
    titre: "Ouvert ou fermé",
    // C07-198 : l'heure d'ouverture n'est pas un réglage d'ALTAIR, les jours fermés si ; la réponse dit où les lire.
    texte:
      "Je ne donne pas vos heures d'ouverture. Vos jours fermés se règlent dans Mes restaurants, « Jours de fermeture ». Pour un jour précis, demandez « Est-ce qu'on ouvre lundi ? ».",
    lien: { href: "/administration/jours", label: "Ouvrir Jours de fermeture" },
  },
  {
    mots: /(?<= |^)(?:combien de|nombre de|faut il des|obligatoire\w* (?:\w+ ){0,2}) ?(?:toilettes?|wc|sanitaires)(?= |$)|(?<= |^)(?:toilettes?|wc) (?:\w+ ){0,3}(?:obligatoires?|clients?|handicapes?|pmr)(?= |$)/,
    titre: "Toilettes du restaurant",
    texte:
      "Je n'ai pas cette règle : elle dépend de votre commune, de votre capacité et de votre bâtiment. Votre mairie, service hygiène ou urbanisme, vous la donne.",
  },
  {
    mots: /(?<= |^)(?:ouvr\w*|lance\w*|cree\w*|achet\w*|repren\w*) (?:un |mon |le )(?:deuxieme|second|2e|2eme|nouveau|autre|troisieme) (?:restaurants?|restos?|etablissements?|local|bar|cafe)(?= |$)/,
    titre: "Ouvrir un autre restaurant",
    texte:
      "Je ne peux pas dire si c'est le bon moment. Regardez d'abord si le premier tient sans vous : demandez « Combien j'ai gagné ce trimestre ? » et « Combien de mois je tiens avec ma trésorerie ? ». Puis chiffrez le projet avec votre comptable. Dans ALTAIR, un nouvel établissement s'ajoute dans Établissements.",
    lien: { href: "/administration", label: "Ouvrir Établissements" },
  },
  {
    mots: /(?<= |^)(?:fermer|ouvrir|commencer|finir|arreter)(?: le service| le restaurant)? (?:a |des )?\d{1,2} ?h(?:eures?)?(?: ?\d{2})? (?:au lieu|plutot|et non)(?= |$)|(?<= |^)(?:fermer|ouvrir) (?:une heure |une demi heure |\d+ (?:h|heures?|minutes?) )?plus (?:tot|tard)(?= |$)/,
    titre: "Changer d'horaires",
    texte:
      "Je ne décide pas de vos horaires. Regardez ce que rapporte l'heure en question : demandez « Mes ventes par heure ce mois-ci ? », puis « Combien coûte une heure de travail ? » pour savoir si elle paie l'équipe présente.",
  },
  {
    mots: /(?<= |^)(?:quelle quantite|combien) (?:de |d )(?:viande|poisson|poulet|legumes?|riz|pates|frites|pain|fromage|vin)s? (?:\w+ ){0,3}par (?:personne|client|couvert|assiette|portion)(?= |$)/,
    titre: "Quantité par portion",
    texte:
      "Je n'ai pas de grammage type. Pesez la portion que vous servez et écrivez-la dans la fiche technique du plat : ALTAIR calcule alors son coût et sa marge.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:quels? fournisseurs?|qui) (?:\w+ ){0,2}livre\w* (?:le plus souvent|le plus|le moins|souvent|toujours en retard)(?= |$)/,
    titre: "Livraisons par fournisseur",
    texte:
      "Je ne compte pas les livraisons de chaque fournisseur. Je sais dire chez qui vous achetez le plus : demandez « Quel est mon plus gros fournisseur ? ».",
    lien: { href: "/achats/receptions", label: "Voir les réceptions" },
  },
  {
    mots: /(?<= |^)(?:quand|combien de (?:temps|jours)) .*(?:argent|paiements?|encaissements?|virements?) (?:\w+ ){0,3}(?:cb|cartes?|tpe|uber|deliveroo)(?= |$)|(?<= |^)(?:cb|cartes? bancaires?|tpe) (?:\w+ ){0,4}(?:sur mon compte|en banque|verse\w*)(?= |$)/,
    titre: "Arrivée des paiements par carte",
    texte:
      "La date exacte dépend de votre contrat avec la banque : souvent le lendemain ouvré, plus tard après un week-end. Pour la prévision, je compte les cartes encaissées le lendemain. La page Banque montre les versements déjà reçus.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^(?:combien (?:coute|vaut)|(?:quel est )?(?:le )?prix) (?:d )?(?:un|une) (?:nouve\w+ )?(?:chambre froide|frigos?|refrigerateur|congelateur|four|friteuse|lave vaisselle|hotte|plancha|machine a cafe|trancheuse|caisse enregistreuse)(?: neu\w+)?(?= |$)/,
    titre: "Prix d'un appareil",
    texte:
      "Je n'ai pas les prix du matériel. Demandez deux ou trois devis, puis demandez-moi « Combien de ventes pour payer 3 000 € ? » avec le montant pour savoir s'il se rembourse vite.",
  },
  {
    mots: /(?<= |^)(?:mois|annee|periode|trimestre) (?:ou |que )?(?:\w+ ){0,4}(?:embauche\w*|recrute\w*)(?= |$)|(?<= |^)(?:embauches|recrutements|departs) (?:par|chaque) (?:mois|an|annee)(?= |$)/,
    titre: "Embauches par mois",
    texte:
      "Je ne compte pas les embauches mois par mois. Demandez-moi « Combien de salariés j'ai ? » pour l'équipe d'aujourd'hui ; les dates d'entrée sont sur les fiches.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:contester|litige|reclamer sur|refuser de payer) (?:\w+ ){0,3}(?:factures?|livraisons?)(?= |$)/,
    titre: "Contester une facture",
    texte:
      "Je ne donne pas de délai légal : il est dans les conditions de vente du fournisseur. Écrivez-lui le plus tôt possible, avec la photo du bon de livraison et la ligne en cause, et demandez un avoir.",
    lien: { href: "/achats/factures", label: "Voir les factures reçues" },
  },
  {
    mots: /(?<= |^)combien d especes (?:\w+ ){0,4}(?:en|dans la|dans ma) caisse(?= |$)|(?<= |^)combien (?:\w+ ){0,4}(?:avoir|rester|y a) (?:\w+ ){0,3}(?:dans (?:la|ma) caisse|dans le tiroir)(?= |$)/,
    titre: "Compte de la caisse",
    texte:
      "Je ne connais pas le contenu du tiroir. La clôture de votre caisse donne les espèces attendues : la page Caisse montre celles reçues de Cashpad. Demandez « Combien d'espèces hier ? » pour ce qui a été encaissé.",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)combien de (?:temps|jours|semaines) (?:pour (?:le |la |les )?|faut il pour )?(?:remplacer|recruter|embaucher|trouver un remplacant)(?= |$)|(?<= |^)combien de (?:temps|jours|semaines) (?:pour|avant de) (?:\w+ ){0,2}(?:remplacer|recruter)(?= |$)/,
    titre: "Remplacer quelqu'un",
    texte:
      "Je ne peux pas estimer ce délai : il dépend du poste et des candidats. Publiez l'offre dès que la date de départ est sûre, et demandez « Est-ce que j'ai assez de monde en février ? » avec votre mois pour voir les jours à couvrir.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)(?:combien de temps|temps|duree) (?:\w+ ){0,5}(?:encaiss\w*|addition|servir|service d une table|attente (?:des clients|en salle|a table)|reste\w* a table)(?= |$)/,
    titre: "Temps passé à table",
    texte:
      "Je ne mesure pas le temps de service, d'attente ou d'encaissement : votre caisse ne me le donne pas. Demandez « Quelle heure est la plus chargée ? » pour voir où il faut du monde.",
  },
  {
    mots: /(?<= |^)factures? (?:\w+ ){0,3}(?:manqu\w*|oubliee?s?)(?= |$)|(?<= |^)manqu\w* (?:\w+ ){0,3}factures?(?= |$)/,
    titre: "Factures manquantes",
    texte:
      "Je ne peux pas voir une facture qui n'est jamais arrivée. Demandez « Quel est mon coût matière ? » : un coût trop bas pour être vrai montre souvent des factures oubliées.",
    lien: { href: "/achats/factures", label: "Voir les factures reçues" },
  },
  {
    mots: /(?<= |^)(?:factures?|paiements?|mouvements?|operations?) (?:\w+ ){0,3}(?:rapproch\w*|justifi\w*|lettre\w*)(?= |$)|^(?:est ce qu |est ce que )?(?:il (?:me |nous )?manque(?: t il)?|manque t il|quels?|j ai|combien de|combien il manque de) (?:\w+ ){0,2}justificatifs?(?: manqu\w*| bancaires?| de banque| de paiement| a fournir)*$/,
    titre: "Rapprochement bancaire",
    texte:
      "Je ne lis pas ici quelles factures sont reliées à un paiement. La page Opérations montre celles qui attendent un justificatif, lues dans Pennylane.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^(?:combien (?:me )?coute|combien je (?:paie|paye|rembourse)|quel est|c est quoi) (?:mon |mes |le |pour mon )(?:credits?|prets?)(?= |$)(?! (?:de |d )?(?:la )?tva)(?!.*\d)|(?<= |^)(?:mensualites?|echeances?) (?:de |du |d )(?:mon |mes )?(?:credits?|prets?)(?= |$)(?!.*\d)|(?<= |^)(?:emprunts?|(?:dois|doit|devons|remboursements?|rembourse\w*) (?:\w+ ){0,3}(?:banque|credits?|prets?)|capital (?:\w+ )?restant)(?= |$)/,
    titre: "Emprunts",
    texte:
      "Je ne lis pas vos emprunts ici. Quand Pennylane est relié, ce qu'il reste à rembourser est dans Chiffres du comptable. L'échéancier exact se demande à votre banque. Je peux calculer une mensualité : demandez « Crédit de 30 000 € sur 5 ans à 4 % ».",
    lien: { href: "/finance/comptable", label: "Ouvrir Chiffres du comptable" },
  },
  {
    mots: /(?<= |^)interets? (?:\w+ ){0,3}(?:emprunts?|credits?|prets?|bancaires?|banque)(?= |$)(?!.*\d{3})|^combien (?:est ce que )?(?:je |on |nous )?(?:paie |paye |payons |verse )?(?:de |d )interets(?= |$)(?!.*\d{3})/,
    titre: "Intérêts d'emprunt",
    texte:
      "Je n'ai pas vos intérêts d'emprunt. Quand Pennylane est relié, ils sont dans Chiffres du comptable, à côté du capital qu'il reste à rembourser.",
    lien: { href: "/finance/comptable", label: "Ouvrir Chiffres du comptable" },
  },
  {
    mots: /(?<= |^)(?:dotations? aux )?amortissements?(?= |$)|^(?:(?:quel est |c est quoi )?(?:le |mon )?(?:montant|total) (?:de |des )(?:mes |nos )?|combien (?:de |d )|quels sont (?:mes |nos )|(?:mes|nos) )(?:investissements?|immobilisations?)(?= |$)/,
    titre: "Investissements et amortissements",
    texte:
      "Je ne calcule pas vos investissements ni leurs amortissements : votre comptable les enregistre, souvent en fin d'année. Quand Pennylane est relié, les écritures passées se lisent dans Écritures.",
    lien: { href: "/finance/comptable/ecritures", label: "Ouvrir les écritures" },
  },
  {
    mots: /(?<= |^)(?:imprim\w* (?:\w+ ){0,3}etiquettes?|etiquettes? (?:\w+ ){0,3}imprim\w*)(?= |$)/,
    titre: "Étiquettes",
    texte: "Je n'imprime rien d'ici. Les étiquettes de vos préparations se créent et s'impriment dans HACCP.",
    lien: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
  },
  {
    mots: /(?<= |^)marges? (?:\w+ )?(?:sur|des|de) (?:les |mes |la |l )?(?:boissons?|alcools?|vins?|bieres?|desserts?|entrees?|plats|cocktails?|nourriture)(?= |$)/,
    titre: "Marge d'une famille",
    texte:
      "Je n'ai pas la marge d'une famille entière. Demandez « Quel est mon coût matière ? », qui sépare la nourriture et les boissons, ou la marge d'un plat précis.",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /(?<= |^)(?:vaut|valeur de|vendre|prix de) (?:mon |ma |notre |le )(?:restaurants?|affaire|fonds|etablissement|brasserie|commerce)(?= |$)/,
    titre: "Valeur du restaurant",
    texte:
      "Je n'estime pas la valeur de votre restaurant : elle dépend du bail, du fonds et du marché. Votre expert-comptable peut la calculer.",
  },
  {
    mots: /^(?:le |la |mon |ma )(?:nouveau|nouvelle)(?: \w+)? (?:commence|arrive|demarre|debute) (?:quand|quel jour|a quelle (?:date|heure))$|^quand (?:est ce que )?(?:commence|arrive|demarre|debute) (?:le |la |mon |ma )(?:nouveau|nouvelle)(?: \w+)?$/,
    titre: "L'arrivée d'un salarié",
    texte:
      "Donnez-moi son prénom, par exemple « Quand commence Camille ? » : je lis la date de son contrat. Ses horaires sont dans le planning.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)(?:combien de )?(?:jours|semaines) de stocks?(?= |$)(?! d[eu] )|(?<= |^)rotation (?:des |de mes |du |de mon |de )?stocks?(?= |$)/,
    titre: "Rotation du stock",
    texte:
      "Je ne calcule pas combien de jours durent vos stocks. Vos inventaires donnent la valeur du stock et ce qui a été consommé entre deux comptages.",
    lien: { href: "/stocks", label: "Voir les stocks" },
  },
  {
    // Les registres HACCP se téléchargent : la réponse envoyait à la comptabilité (C01-547).
    mots: /(?<= |^)(?:exports?|exporte\w*|telecharge\w*|en (?:pdf|excel))(?= |$)(?=.*(?<= |^)(?:temperatures?|releves?|nettoyages?|haccp|hygiene)(?= |$))|(?<= |^)(?:temperatures?|releves?|nettoyages?|haccp|hygiene)(?= |$).*(?<= )(?:exports?|exporte\w*|telecharge\w*|(?:en|sur) (?:pdf|excel))(?= |$)/,
    titre: "Télécharger un registre HACCP",
    texte:
      "Je ne crée pas de fichier ici. Dans l'historique HACCP, choisissez les dates et le registre, puis « Export Excel ». Pour un PDF à remettre à un contrôleur, ouvrez le dossier HACCP et choisissez la période.",
    lien: { href: "/haccp/historique", label: "Ouvrir l'historique" },
  },
  {
    mots: /(?<= |^)(?:exports?|exporte\w*|telecharge\w*|extraire|extraction)(?= |$)/,
    titre: "Exporter des données",
    texte:
      "Je réponds ici, mais je ne crée pas de fichier. Les fichiers pour votre comptable se téléchargent dans Finance.",
    lien: { href: "/finance/comptable/exports", label: "Ouvrir les exports" },
  },
  {
    mots: /^(?:combien (?:est ce que )?)?(?:j ai|on a|nous avons|j) (?:economise|gagne) (?:combien )?(?:sur|avec) (?:mes |les |nos )?(?:achats|fournisseurs|commandes)(?= |$)/,
    titre: "Économies sur les achats",
    texte:
      "Je ne calcule pas ce que vous avez économisé : il faudrait savoir ce que vous auriez payé ailleurs. La page Comparatif montre, produit par produit, le fournisseur le moins cher.",
    lien: { href: "/achats/comparatif", label: "Ouvrir le comparatif" },
  },
  {
    mots: /^comparatif des fournisseurs$/,
    titre: "Comparer les prix des fournisseurs",
    texte:
      "La page Comparatif montre, produit par produit, le fournisseur le moins cher parmi vos tarifs. Pour un seul produit, demandez-moi par exemple « Prix du beurre ».",
    lien: { href: "/achats/comparatif", label: "Ouvrir le comparatif" },
  },
  {
    // « Combien de plats j'ai à la carte ? » : un compte de fiches, et non un classement des ventes.
    mots: /^(?:j ai |on a )?combien (?:de |d )(?:plats?|desserts?|entrees?|boissons?|vins?|recettes?|fiches? techniques?|references?)(?: differentes?| differents?)? (?:(?:j ai|on a|ai je|a t on|il y a|y a t il|avons nous)(?: (?:a|sur|dans|en) (?:la |ma |notre )?(?:carte|menu|tout))?|(?:a|sur|dans) (?:la |ma |notre )?carte)$/,
    titre: "Taille de votre carte",
    texte:
      "Je ne compte pas les plats de votre carte ici. La page des fiches techniques les montre tous, rangés par catégorie. Je peux donner les plats les plus vendus et leur marge.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)clients? (?:qui sont |sont )?(?:etrangere?s?|francais|francaises?|touristes?|jeunes|femmes|hommes|enfants|seniors?|locaux|du quartier)(?= |$)|(?<= |^)clients? (?:\w+ ){0,3}(?:vien\w*|arriv\w*) (?:de |d )(?:l )?(?:etranger|autres? pays|loin|province|quartier)(?= |$)|^(?:est ce que )?(?:(?:j ai|on a|y a t il|il y a) )?(?:combien|beaucoup|plus|quelle part|quel pourcentage) (?:de |d )(?:clients )?(?:americains?|anglais|allemands?|italiens?|espagnols?|chinois|japonais|asiatiques?|europeens?|parisiens?)(?= |$)(?! \w*(?:vin|biere|vendu))|^(?:(?:j ai |il y a )?combien (?:de |d )|(?:y a t il |j ai )?(?:plus|beaucoup) (?:de |d ))(?:touristes?|femmes|hommes|enfants|familles|couples|etrangers|jeunes|seniors|gens du quartier)(?: (?:(?:sont )?(?:viennent|venu\w*|passent?|mangent)(?: (?:manger|ici|chez (?:moi|nous)))?|(?:parmi |dans )?(?:mes|les) clients|que d \w+|j ai|on a|par (?:jour|mois|semaine)))?(?= |$)|(?<= |^)(?:touristes?|nationalites?) (?:dans (?:mes|les) clients|de mes clients|par (?:jour|mois))(?= |$)/,
    titre: "Qui sont vos clients",
    texte:
      "ALTAIR ne connaît ni l'âge, ni le pays, ni le profil de vos clients : la caisse compte des couverts, pas des personnes. Je peux donner les couverts, le ticket moyen et les clients qui ont une fiche de réservation.",
  },
  {
    mots: /(?<= |^)(?:combien|quelle quantite) (?:de |d )(?!tables?|places?|chaises?|couverts?|clients?|personnes?)[a-z]+ (?:\w+ ){0,3}par table(?= |$)|(?<= |^)taux (?:d occupation|de remplissage)(?= |$)|(?<= |^)(?:tourne\w*|rotations?) (?:\w+ ){0,2}(?:tables?|salle)(?= |$)|(?<= |^)rapporte (?:une |chaque |la )table(?= |$)|(?<= |^)(?:combien de|nombre de) (?:tables?|places?|chaises?)(?= (?:j ai|ai je|on a|a t on|nous avons|avons nous|dans|en salle|au total|en tout|y a)|$)|^combien j ai de (?:tables?|places?|chaises?)(?! .*(?:soir|midi|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$))(?: .*)?$|(?<= |^)capacite (?:d accueil|de (?:ma |la |notre )?salle|du (?:restaurant|resto))(?= |$)/,
    titre: "Tables de la salle",
    texte:
      "ALTAIR ne connaît pas le nombre de vos tables ni de vos places : je ne peux pas calculer de taux d'occupation ni ce que rapporte une table. Je sais donner les couverts et le ticket moyen.",
  },
  {
    mots: /^(?:qui|quels? salaries?|lesquels?) .*(?:pas eu|sans|jamais|pas pris|travaille tous) (?:de |un |leur |les |leurs |aucun )?(?:week ends?|samedis?|dimanches?)(?= |$)/,
    titre: "Week-ends de repos par personne",
    texte:
      "Je ne compte pas les week-ends de repos de chacun. Demandez-le pour une personne, par exemple « Combien de jours de repos a Lou ce mois-ci ? » avec un prénom de votre équipe, ou regardez le planning du mois.",
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:un |une |les |mes )?extras?(?= |$)|(?<= |^)(?:cout|prix) (?:d un |des |de mes |de l )extras?(?= |$)|(?<= |^)extras? (?:me |nous )?(?:coute(?:nt)?|reviennent)(?: a)? combien(?= |$)|(?<= |^)combien (?:je |on )?(?:dois |doit |faut il )?(?:payer|paye|paie|verser) (?:un |une |a un |l )extra(?= |$)|(?<= |^)extra (?:.+ )?(?:ca |cela )?(?:coute|revient)(?: a)? combien(?= |$)/,
    titre: "Coût d'un extra",
    texte:
      "Je n'ai pas le coût d'un extra à part : il dépend du taux écrit dans son contrat. Demandez « Combien coûte une heure de travail ? » pour la moyenne de l'équipe.",
    lien: { href: "/rh/masse-salariale", label: "Voir la masse salariale" },
  },
  {
    mots: /(?<= |^)fournisseurs? (?:est |sont )?(?:le |la |les )?(?:plus|moins) chers?(?= |$)(?! (?:pour|sur|en) (?:le |la |les |l |du |de la )?(?!tout|tous|general|moyenne)[a-z]{3,}$)/,
    titre: "Comparer les fournisseurs",
    texte:
      "Aucun fournisseur n'est le plus cher sur tout : les prix se comparent produit par produit. Demandez par exemple « Qui vend le beurre le moins cher ? ».",
    lien: { href: "/achats/comparatif", label: "Ouvrir le comparatif" },
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|avant quand|quelle date|comment) (?:\w+ ){0,6}(?:heures|variables|elements?) (?:\w+ ){0,4}(?:comptable|cabinet|expert)(?= |$)/,
    titre: "Heures pour le comptable",
    texte:
      "La date dépend de votre cabinet : je ne la connais pas. Les heures du mois se vérifient et s'exportent dans RH, à la page Fin de mois.",
    lien: { href: "/rh/fin-de-mois", label: "Ouvrir Fin de mois" },
  },
  {
    mots: /(?<= |^)(?:prochaine?s?|combien de) (?:posts?|publications?|reels?|stor(?:y|ys|ies))(?= |$)|(?<= |^)(?:posts?|publications?|reels?|stor(?:y|ys|ies)) (?:prevue?s?|programmee?s?|a (?:venir|valider|publier))(?= |$)/,
    titre: "Publications prévues",
    texte: "Je ne lis pas votre calendrier de publications ici. Il est dans la page Réseaux sociaux.",
    lien: { href: "/reseaux-sociaux", label: "Voir le calendrier" },
  },
  {
    mots: /(?<!factures? (?:\w+ ){0,2})(?<= |^)(?:clients?|gens|tables?) (?:\w+ ){0,2}(?:restent|reste|restees?|tourne\w*)(?= |$)|(?<= |^)combien de temps (?:\w+ ){0,3}(?:reste\w*|passe\w*|dure\w*) (?:\w+ ){0,3}(?:clients?|gens|tables?|repas)(?= |$)|(?<= |^)rotations? (?:des |de |par )?(?:tables?|salle)(?= |$)/,
    titre: "Rotation des tables",
    texte:
      "Je ne connais pas l'heure d'arrivée et de départ des tables : je ne peux pas dire combien de temps les clients restent, ni combien de fois une table a tourné. Je sais donner les couverts par service.",
  },
  {
    mots: /(?<= |^)(?:livraisons?|receptions?|marchandises?|produits?) (?:\w+ ){0,2}(?:refusee?s?|non conformes?)(?= |$)/,
    titre: "Livraisons refusées",
    texte:
      "Je ne sors pas ici la liste des livraisons refusées ou non conformes. Le détail est sur chaque réception, avec ses photos.",
    lien: { href: "/achats/receptions", label: "Voir les réceptions" },
  },
  {
    // Donnait le meilleur jour de vente (C01-504).
    mots: /^(?:quel(?:s)? jours? |quand )(?:est ce qu |de la semaine )?(?:on a|a t on|j ai|il y a|y a t il|avons nous)(?: eu)? le plus (?:d |de )(?:ecarts?|non conformites?)(?: .*)?$/,
    titre: "Écarts par jour",
    texte:
      "Je ne classe pas vos jours par nombre d'écarts. Je sais les compter sur une période et donner le dernier : demandez « Combien d'écarts ce mois-ci ? » ou « Quel est le dernier écart ? ».",
    lien: { href: "/haccp/actions-correctives", label: "Voir les écarts" },
  },
  {
    // Donnait les couverts (C01-504).
    mots: /^(?:combien de|quels) lots? (?:avons nous|a t on|on a|j ai|ai je)(?: en (?:stock|cuisine))?$/,
    titre: "Vos lots",
    texte:
      "Je ne compte pas tous vos lots d'un coup. Je sais retrouver ceux d'un produit : demandez « Quels lots de saumon a-t-on reçus ? ». Les autres sont dans la traçabilité.",
    lien: { href: "/haccp/tracabilite", label: "Voir la traçabilité" },
  },
  {
    // Donnait le chiffre d'affaires (C01-502).
    mots: /^(?:qu est ce qu |quoi |quels? (?:plats?|produits?|lots?) )?(?:on a|a t on|j ai|ai je|nous avons|est ce qu on a|ont ete|a ete) (?:deja )?(?:congelee?s?|surgelee?s?)(?: quoi)?(?: (?:hier|aujourd hui|ce matin|cette semaine|ce mois(?: ci)?))?$|^(?:les |mes |la liste des )?(?:congelations?|produits? congelee?s?)$|^ou (?:est |sont )?(?:notee?s?|on note) ce qu on (?:congele|a congele)$/,
    titre: "Produits congelés sur place",
    texte:
      "ALTAIR n'a pas de registre de congélation : je ne peux pas dire ce que vous avez congelé. Écrivez sur l'emballage le produit, la date de congélation et la date limite. Les décongélations, elles, se notent dans HACCP.",
    lien: { href: "/haccp/decongelation", label: "Voir les décongélations" },
  },
  {
    // Donnait les avis des clients (C01-444).
    mots: /^(?:quels sont |c est quoi |montre moi )?(?:mes |les |nos )?(?:points? critiques?|ccp)(?: (?:haccp|en cuisine|a maitriser|de la cuisine))?$/,
    titre: "Points critiques HACCP",
    texte:
      "Ce sont les étapes où un danger se maîtrise par une mesure : le froid, la cuisson, le refroidissement, la réception. Les vôtres, avec leurs limites, sont écrits dans votre plan de maîtrise sanitaire.",
    lien: { href: "/haccp/pms", label: "Ouvrir le PMS" },
  },
  {
    // Donnait les contrôles du jour (C01-444).
    mots: /^(?:qui est|c est qui|quel est) (?:le |la |notre |mon )?(?:responsable|referent) (?:de l |du |de |d )?(?:haccp|hygiene|pms|plan de maitrise sanitaire)$/,
    titre: "Responsable HACCP",
    texte:
      "Le nom du responsable est écrit dans votre plan de maîtrise sanitaire, à la partie Établissement. Je ne le redis pas ici.",
    lien: { href: "/haccp/pms#reglages", label: "Voir le responsable" },
  },
  {
    mots: /(?<= |^)(?:clients?|couverts?|gens|personnes?|monde) (?:\w+ ){0,4}(?:sans (?:reserver|reservations?|resa)|a l improviste|de passage)(?= |$)/,
    titre: "Clients sans réservation",
    texte:
      "Je ne sais pas séparer les clients venus sans réserver : la caisse compte les couverts servis, sans dire s'ils avaient réservé. Demandez « Combien de couverts hier ? » et « Combien de réservations hier ? » pour comparer.",
  },
  {
    mots: /^(?!.*(?<= |^)(?:hygiene|haccp)(?= |$).*(?<= )(?:obligatoires?|oblige))(?:.* )?formations?(?= |$)/,
    titre: "Formations de l'équipe",
    texte:
      "Je ne lis pas ici qui a suivi quelle formation. Les formations à l'hygiène et leurs attestations sont dans HACCP, à la page Personnel.",
    lien: { href: "/haccp/personnel", label: "Voir les formations" },
  },
  {
    mots: /(?<= |^)(?:vues|abonnes|followers|likes|portee|publications?) (?:\w+ ){0,3}(?:instagram|insta|facebook|tiktok|reseaux)(?= |$)|^(?:quels?|quelles?|mon|ma|mes|le|la|les) (?:meilleure?s? )?(?:posts?|publications?|reels?|storys?|stories)(?= |$)|(?<= |^)(?:instagram|insta|facebook|tiktok) (?:\w+ ){0,3}(?:vues|abonnes|followers|likes)(?= |$)|^combien (?:de |d )(?:followers|abonnes)(?= |$)(?!.* newsletter)/,
    titre: "Réseaux sociaux",
    texte: "Je ne lis pas encore les chiffres des réseaux sociaux ici. Ils sont dans leur page de statistiques.",
    lien: { href: "/reseaux-sociaux/statistiques", label: "Voir les statistiques" },
  },
  {
    mots: /(?<= |^)(?:paye|payes|regle|regles) par (?:mes |les |nos |des )?clients(?= |$)|factures? (?:de |des |a |aux )?(?:mes |nos )?clients?(?= |$)|(?<= |^)clients? (?:\w+ ){0,3}(?:doivent|doit)(?= |$)|(?<= |^)(?:doivent|doit) (?:mes |les |nos )clients?(?= |$)|(?<= |^)argent (?:\w+ ){0,2}(?:dehors|chez) (?:\w+ ){0,2}clients?(?= |$)|^qui (?:me |nous )doit (?:encore )?(?:de l argent|des sous)$/,
    titre: "Factures de vos clients",
    texte:
      "Je ne donne pas ce montant ici. La page Factures client montre ce que vos clients vous doivent encore, lu dans Pennylane.",
    lien: { href: "/finance/factures/clients", label: "Voir les factures client" },
  },
  {
    mots: /(?<= |^)abonnements?(?= |$)(?!.*(?:instagram|facebook|insta))/,
    titre: "Abonnements",
    texte:
      "La page Abonnements additionne vos logiciels, téléphone et locations, d'après vos factures et vos charges, avec leur prochaine échéance.",
    lien: { href: "/finance/abonnements", label: "Voir mes abonnements" },
  },
];
