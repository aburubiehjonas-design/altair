/**
 * Les questions dictées ou tapées d'une main en cuisine (tour 139) : « ya quoi a jeter », « dlc creme », « combien decart ».
 * Chaque tournure est réécrite en question entière, que les registres HACCP savent lire. Rien d'autre n'est touché.
 */
import { DATE_FINALE } from "@/lib/ialtair/registres-dates";
const JOUR = "(aujourd hui|d aujourd hui|hier|d hier|ce matin|ce midi|ce soir|cette semaine)";
const QUAND =
  "(aujourd hui|hier|avant hier|ce matin|ce midi|ce soir|cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const PASSE = "(hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine derniere)";
const TOURNURES: readonly [RegExp, (m: RegExpExecArray) => string][] = [
  // Tour 143 (C01-540) : une réception notée, et non une livraison attendue.
  [
    /^(?:les |mes |nos )?receptions? (?:de |d )(la semaine|cette semaine|ce matin|la journee|aujourd hui|ce mois(?: ci)?)$/,
    (m) =>
      `combien de receptions controlees ${m[1]!.replace("la semaine", "cette semaine").replace("la journee", "aujourd hui")}`,
  ],
  [
    /^(?:les |la derniere )receptions? (?:du |de mon |de notre )fournisseur ([a-z]+(?: [a-z]+)?)$/,
    (m) => `les receptions de ${m[1]}`,
  ],
  // Tour 144 (C01-544) : « les analyses de novembre » donnait le chiffre d'affaires.
  [
    /^(?:les |mes |quelles )?analyses? (?:de |d |en |du mois de |du mois d )((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?)$/,
    (m) => `les analyses du labo de ${m[1]}`,
  ],
  [
    /^(?:les |mes |quelles |combien d )?etiquettes? (?:imprimees? |faites? )?(?:de |d |en |du mois de |du mois d )((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?)$/,
    (m) => `les etiquettes faites en ${m[1]}`,
  ],
  [
    /^(?!.* a \d)(?:les |mes )?releves? (?:de temperatures? )?(?:du |de la |de l )((?:frigo|congelateur|chambre|vitrine|armoire|cave)(?: [a-z0-9]+){1,5})$/,
    (m) => `les temperatures du ${m[1]}`,
  ],
  // Tour 146 (C01-548) : un germe trouvé renvoyait au formulaire, sans dire quoi faire du produit.
  [
    /^(?!.*(?:sang|urine|salariee?|combien|prix|covid)(?= |$))(?=.*(?<= |^)(?:analyses?|prelevements?|resultats?|labo|laboratoire)(?= |$))(?:.*(?<= |^)(?:listeria|salmonell\w+|e coli|staphylocoques?|positi(?:f|fs|ve|ves))(?= |$).*|.*(?<= )(?:non conformes?|mauvaise?s?|pas bonne?s?) (?:que faire|je fais quoi|on fait quoi)|(?:que faire|on fait quoi|je fais quoi) (?:si|quand|avec) .*(?<= )(?:non conformes?|mauvaise?s?|pas bonne?s?))$/,
    () => "que faire apres un resultat non conforme",
  ],
  // Tour 146 (C01-547)
  [
    /^(?:quand |comment |il faut |on doit |je dois )?(?:etalonner|calibrer) (?:le |la |les |un |une |mes |ma |mon )?(?:sondes?|thermometres?)$|^(?:la |ma |une )?sonde (?:n est |est )?(?:pas |plus )(?:etalonnee|calibree|juste)$/,
    () => "comment verifier qu un thermometre est juste",
  ],
  [
    /^(?:quel est )?(?:le |mon |notre )?taux de conformite(?: (?:haccp|hygiene))?((?: (?:du mois(?: dernier)?|de la semaine(?: derniere)?|de l annee|ce mois ci|cette semaine)))$/,
    (m) => `notre taux de conformite haccp${m[1]}`,
  ],
  [
    /^(?:a )?quelle temperature pour (?:frire|la friture|la friteuse|les frites)$|^a combien (?:je |on )?(?:chauffer|chauffe|regler|regle|mettre|mets|met) (?:la friteuse|l huile)$/,
    () => "temperature de l huile de friture",
  ],
  [
    /^(?:les )?temperatures? (?:de |a la )reception (?:hors (?:limites?|plage|norme)|trop (?:hautes?|elevees?))$/,
    () => "quelles livraisons ont ete refusees",
  ],
  // Tour 145 (C01-546)
  [
    /^(?:le |les |mon )?produits? (?:de nettoyage|d entretien|vaisselle) (?:est |sont )(?:finis?|vides?|termines?)$|^(?:on (?:n )?a |il (?:n )?y a |je (?:n )?ai )plus de produit pour (?:la vaisselle|nettoyer|le nettoyage)$/,
    () => "plus de produit de nettoyage",
  ],
  [
    /^(?:un |une |des |le |la |les |l |mes |on a (?:des |un |une )|il y a (?:des |un |une ))?(?!(?:murs?|plafonds?|joints?|frigos?|chambres?|placards?|sols?|caves?|reserves?|toilettes|cuisines?|vestiaires?) )[a-z]+ (?:(?:est|sont) (?:toute?s? )?|(?:a|ont) (?:des |de la |du |un peu de )?)?moisi(?:e|s|es|ssures?)?$/,
    () => "un produit moisi",
  ],
  [
    /^(?:est ce que )?(?:on peut |je peux |peut on )?remettre (?:du |de la |des |le |la |les |un |une )([a-z]+) au chaud$/,
    (m) => `rechauffer du ${m[1]}`,
  ],
  [
    /^(?:comment |on peut |je peux |peut on )?garder (?:du |de la |des |le |la |les |un |une )[a-z]+ (?:bien )?au chaud$|^combien de temps (?:on peut |je peux |peut on )?garder (?:(?:du |de la |des |le |la |les |un |une )[a-z]+ )?au chaud$/,
    () => "a quelle temperature servir un plat chaud",
  ],
  [
    /^(?:que faire |on fait quoi |je fais quoi )?(?:quand |si )?(?:le |un |une |la |l )(?:controleu(?:r|se)|inspect(?:eur|rice)) (?:arrive|est la|debarque|est arrivee?|vient d arriver)(?: (?:on fait quoi|je fais quoi|que faire))?$/,
    () => "le controleur d hygiene est la",
  ],
  [
    /^(?:montre(?: moi)? |voir |donne(?: moi)? )?les controles (?:de |du |d )?((?:hier|avant hier|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?|la semaine derniere|mois dernier))$|^qu est ce qu on a controle ((?:hier|avant hier|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?|la semaine derniere|le mois dernier))$/,
    (m) => `le bilan haccp de ${m[1] ?? m[2]}`,
  ],
  [
    /^(?:est ce que )?le nettoyage (de la |du |des |de l )([a-z]+(?: [a-z]+){0,2}) (?:est |a ete )fait ((?:hier|avant hier|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?))$/,
    (m) => `les nettoyages ${m[1]}${m[2]} ${m[3]}`,
  ],
  // Tour 148 (C01-551) : la question de tous les jours, là où une autre réponse sortait.
  [
    /^(?:est ce que )?tout (?:a ete|est|a t il ete) (?:bien )?fait(?: en (?:haccp|hygiene|cuisine))?(?: (?:ce matin|ce soir|aujourd hui|hier))?$|^(?:il |qu est ce qu il )?(?:me |nous )?manque(?: quoi)? (?:pour )?(?:finir|terminer|boucler) (?:la journee|le haccp|l hygiene)$/,
    () => "que reste t il a faire en haccp",
  ],
  [
    new RegExp(
      `^(?:est ce que )?(?:la |les |ma |mes )?(?:livraisons?|receptions?) (?:de |du |d )?${QUAND} (?:etait|etaient|est|sont|est arrivee?|est arrivees?|sont arrivees?) a (?:quelles?|combien)(?: temperatures?)?(?: de temperature)?$`,
    ),
    (m) => `combien de receptions controlees ${m[1]}`,
  ],
  [
    /^(?:quelles? |les )(?:sondes?|thermometres?) (?:sont |est )?(?:a |faut il |il faut |dois je |on doit )(?:etalonner|calibrer|verifier|controler)$/,
    () => "quand verifier les thermometres",
  ],
  [
    /^(?:la |le |l |ma |mon )?((?:frigo|congelateur|chambre froide|chambre negative|vitrine|armoire froide)(?: (?!est |a |etait )[a-z0-9]+){0,3}) (?:est |a )(?:montee?|descendue?) (?:a |jusqu a )?(?:combien|quelle temperature)(?: de degres)? (?:cette nuit|la nuit derniere|hier(?: soir)?)$/,
    (m) => `les temperatures du ${m[1]} depuis hier`,
  ],
  [
    /^depuis quand (?:la |le |l |ma |mon )?((?:frigo|congelateur|chambre froide|chambre negative|vitrine|armoire froide)(?: (?!est )[a-z0-9]+){0,3}) est hors (?:temperature|limites?|normes?)$/,
    (m) => `depuis quand le ${m[1]} est trop chaud`,
  ],
  [
    /^(?:quel|quelle|c est quoi|c etait quoi) (?:(?:est|etait) )?(?:le |la )?(?:releve|temperature) (?:du |de la |de l )((?:frigo|congelateur|chambre froide|chambre negative|vitrine|armoire froide)(?: (?!hier |avant )[a-z0-9]+){0,3}) (hier|avant hier)(?: matin| soir| midi)?$/,
    (m) => `temperature du ${m[1]} ${m[2]}`,
  ],
  [
    /^(?:la |le |l |ma |mon )?((?:frigo|congelateur|chambre froide|chambre negative|vitrine|armoire froide)(?: (?!a )[a-z0-9]+){0,3}) a (?:depasse|ete hors (?:limites?|temperature)) combien de fois(?: (cette semaine|ce mois(?: ci)?|le mois dernier|cette annee))?$/,
    (m) => `combien de releves hors limites du ${m[1]}${m[2] ? ` ${m[2]}` : ""}`,
  ],
  [
    /^(?:est ce que )?(?:le )?nettoyage (?:du |de la |de l |des )(?!(?:planning|comptes?|fichiers?|donnees|base|menu|stock)(?= ))([a-z]+(?: [a-z]+){0,2}) a (?:t il )?(?:bien )?ete (?:bien )?fait$/,
    (m) => `le nettoyage de la ${m[1]} est fait`,
  ],
  [
    /^quels? (?:plats?|preparations?) (?:a|ont) (?:mis )?(?:trop de temps|trop longtemps|trop tarde) a refroidir$|^quels? (?:plats?|preparations?) (?:a|ont) (?:mal|trop lentement) refroidi$/,
    () => "quels refroidissements ont ete rates",
  ],
  [
    /^combien de (?:temps|jours) (?:il |me |nous )?(?:reste|reste t il) (?:avant de jeter (?:le |la |l |les |ma |mon )?(?=[a-z])|(?:pour|a) (?:le |la |l |les |ma |mon )?(?=(?:jambon|lait|creme|poulet|beurre|fromages?|saumon|mayonnaise|yaourts?|viande|poissons?|steaks?|oeufs?|sauces?|bouillon|puree|soupe|crevettes|boeuf|veau|agneau|porc|canard|thon|charcuterie|legumes|salade|dessert|mousse|houmous|tiramisu)(?= |$)))([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `c est quand la dlc de la ${m[1]}`,
  ],
  [
    /^(?:les |le |quels? sont les |quel est le |donne moi les )?(?:derniers? )?resultats? (?:du |de )(?:dernier )?labo(?:ratoire)?$/,
    () => "derniers resultats d analyse",
  ],
  [
    /^(?:quel est |quels sont |c est quoi )?(?:notre |nos |mon |mes |le |les )?points? faibles? (?:en |pour (?:le |l )?|du |de l )(?:haccp|hygiene)$/,
    () => "quels ecarts reviennent le plus souvent",
  ],
  [
    /^(?:est ce qu(?:e)? )?(?:on |nous |je )(?:s |nous |m )?(?:ameliore|ameliorons|progresse|progressons)(?: t on)? (?:en |sur l )(?:haccp|hygiene)$/,
    () => "combien d ecarts par mois",
  ],
  [
    /^(?:ou |comment )?(?:est ce que )?(?:j |je |on )?(?:imprime|sors|sort|trouve) (?:le |les |un )?registres? (?:haccp |d hygiene )?pour (?:l |le |un )(?:inspecteur|controleur|controle)$/,
    () => "telecharger les releves haccp en pdf",
  ],
  [
    /^qui (?:oublie|rate|saute)(?: (?:le plus(?: souvent)?|toujours|souvent))? (?:les |ses |des )?(?:releves|temperatures|controles)$/,
    () => "on a oublie les releves ce mois ci",
  ],
  [
    new RegExp(`^(?!on |qui |il |elle |quel)((?:[a-z]+ ){0,2}?[a-z]+)(?: nous| m| t)? a livre quoi ${QUAND}$`),
    (m) => `les receptions de ${m[1]} ${m[2]}`,
  ],
  // Tour 149 (C01-553)
  [
    new RegExp(
      `^(?:le |la |les |l )(poissons?|viandes?|poulets?|saumon|creme|lait|fromages?|surgeles?|frais|legumes) (?:est |sont |a ete |ont ete )?(?:arrivee?s?|recue?s?|livree?s?) (?:${QUAND} )?a (?:quelle temperature|combien(?: de degres)?)$`,
    ),
    (m) => `les receptions de ${m[1]}${m[2] ? ` ${m[2]}` : ""}`,
  ],
  [
    /^a quelle temperature (?:est|sont|a ete|ont ete) (?:arrivee?s?|recue?s?|livree?s?) (?:le |la |les |l )(poissons?|viandes?|poulets?|saumon|creme|lait|fromages?|surgeles?|frais|legumes)$/,
    (m) => `les receptions de ${m[1]}`,
  ],
  [
    /^quels? refroidissements? (?:je dois |on doit |il faut |faut il |dois je )(?:finir|terminer|arreter)$|^(?:le |la |les |l )[a-z]+(?: [a-z]+){0,2} refroidi(?:t|ssent) depuis (?:quand|combien de temps)$/,
    () => "quels refroidissements sont en cours",
  ],
  [
    /^(?:l )?huile (?:est a |a |contient )(?:combien|quel taux) de (?:composes?|compose) polaires?$/,
    () => "dernier controle d huile",
  ],
  [
    /^pourquoi (?:mon |notre |le |ma |la )?(?:score|note) (?:haccp|d hygiene) (?:a baisse|baisse|est (?:bas|basse|mauvaise?))$/,
    () => "suis je pret pour un controle",
  ],
  [
    /^a quelle heure (?:il )?(?:faut|on doit|je dois|dois je|doit on)(?: il)? (?:relever|prendre|faire) (?:les |la )?(?:frigos?|temperatures?|releves?)(?: des frigos)?$/,
    () => "a quelle heure sont les releves",
  ],
  [
    new RegExp(
      `^(?:les |combien de )?(?:pertes|produits jetes) (?:d |de )?${QUAND} (?:pour |a cause d une |a cause de )(?:dlc|date) (?:depassee?s?|perimee?s?)$`,
    ),
    (m) => `combien de produits jetes ${m[1]}`,
  ],
  [
    /^(?:c est quoi |quelle est )?la date (?:du |de la |des )(jambon|lait|creme|poulet|beurre|fromage|saumon|mayonnaise|yaourts?|viande|poisson|steaks?)$/,
    (m) => `c est quand la dlc de la ${m[1]}`,
  ],
  [/^(?:comment )?reimprimer (?:une |l |cette )?etiquettes?$/, () => "comment refaire une etiquette"],
  [
    /^(?:qu est ce qu |quoi |qu )(?:on |il faut |on doit |il y a a )?(?:nettoie|nettoyer|laver?) (?:le |ce )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `les nettoyages prevus ${m[1]}`,
  ],
  [
    new RegExp(
      `^(?:la )?moyenne (?:du |de la |de l )((?:frigo|congelateur|chambre froide|chambre negative|vitrine|armoire froide)(?: [a-z0-9]+){0,3}?) ${QUAND}$`,
    ),
    (m) => `la moyenne des temperatures du ${m[1]} ${m[2]}`,
  ],
  // Tour 150 (C01-555)
  [
    /^(?:montre(?: moi)? )?(?:l |la derniere |ma derniere )etiquette (?:du |de la |des |de l |de |d )(?!(?:prix|vins?|allergenes?|colis|expedition|tracabilite|fabricant|dlc|ddm|produits?|cuisine|client|vetements?|lot|bouteilles?|hier|aujourd|ce|cette|mon|mes|ma) ?)([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `c est quand la dlc de la ${m[1]}`,
  ],
  [
    /^(?:le |un |mon |donne moi le |fais moi le |fais moi un )?(?:rapport|compte rendu) (?:haccp|d hygiene|hygiene) (?:du mois )?((?:(?:de |d |du |sur )?(?:la |l |cette |ce |le )?(?:semaine|mois|annee|trimestre)(?: ci| derniere?)?|(?:de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?|d?\s?hier))$/,
    (m) => `bilan haccp ${m[1]}`,
  ],
  [
    /^(?:quelle (?:est|a ete|etait) |c est quoi |c etait quoi )?(?:la )?(?:pire|plus mauvaise) temperature (?:de |du |d )?(l annee|cette annee|la semaine|cette semaine|mois|ce mois(?: ci)?)$/,
    (m) =>
      `combien de releves hors limites ${m[1]!.includes("annee") ? "cette annee" : m[1]!.includes("semaine") ? "cette semaine" : "ce mois ci"}`,
  ],
  [
    /^(?:combien de |les )?(?:temperatures?|cuissons?|mesures?) a coeur (hier|aujourd hui|cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier|cette annee|l annee derniere)$/,
    (m) => `les controles de plats ${m[1]}`,
  ],
  // Tour 161 (C01-592 à C01-596)
  [
    /^(refroidissements?|nettoyages?|ecarts?|etiquettes?|receptions?)(?: (?:du jour|de la journee|faits? aujourd hui))$|^(?:le |les )(refroidissements?|nettoyages?|ecarts?|etiquettes?|receptions?) (?:du jour|de la journee|faits? aujourd hui)$|^quels? (refroidissements?|nettoyages?) (?:aujourd hui|(?:sont )?(?:prevus?|a faire) aujourd hui)$/,
    (m) => `les ${(m[1] ?? m[2] ?? m[3])!.replace(/s$/, "")}s d aujourd hui`,
  ],
  [
    /^(?:le |un |ce )?refroidissement (?:a dure|a pris|dure) combien(?: de temps)? (hier(?: soir| matin| midi)?|aujourd hui|ce (?:matin|midi|soir))$/,
    (m) => `les refroidissements ${m[1] === "aujourd hui" ? "d " : m[1]!.startsWith("hier") ? "d " : "de "}${m[1]}`,
  ],
  [
    /^(?:tous )?(?:les |mes |nos |des )?(?:ecarts?|non conformites?) (?:a (?:traiter|regler|fermer|corriger|cloturer)|en attente|en cours|non (?:traitee?s?|reglee?s?))$/,
    () => "quels ecarts sont ouverts",
  ],
  [
    /^(?:les |mes |nos |combien d |quels? )?ecarts? (?:hygiene |haccp )?(?:ont ete |a ete |on a )?traites? (.+)$/,
    (m) => `les ecarts clos ${m[1]}`,
  ],
  [
    /^(?:quels? (?:est |sont )?)?(?:le |les )?resultats? (?:de |des |d |du )?(?:l |la )?(?:analyses?(?: de)?|prelevements?) (?:de )?(?:labo(?:ratoire)?|surfaces?|microbio\w*)$|^resultats des (?:analyses|prelevements)$|^(?:est ce que )?(?:les|mes|nos) (?:prelevements|analyses)(?: de surface| du labo(?:ratoire)?)? (?:sont|etaient) (?:ils |elles )?(?:bonnes?|bons?|ok|conformes?)$/,
    () => "derniere analyse de labo",
  ],
  [
    /^(?:quelle |a quelle )?temperature (?:pour|de|du) (?:rincer|laver|lavage|rincage)(?: de)?(?: la)? vaisselle$/,
    () => "la temperature du lave vaisselle",
  ],
  [/^(?:la |une |ma )(hotte|friteuse) (?:coule|goutte|fuit|perd de l huile)$/, (m) => `la ${m[1]} est en panne`],
  [
    /^(?:est ce que )?(?:je peux|on peut|peut on) (?:encore )?(?:faire|noter|rattraper) (?:le |un )(?:releve|controle) (?:de ce matin|du matin|d hier|de ce midi|oublie) ?(?:maintenant|apres coup|ce soir|en retard)?$/,
    () => "un releve oublie",
  ],
  [
    /^(?:les |la |le )?(huitres?|moules?|coquillages?|crustaces?|poissons?|viandes?|volailles?) (?:doi(?:t|vent) (?:arriver|etre livree?s?)|arrivent?) a combien$/,
    (m) => `temperature maximum du ${m[1]} a la livraison`,
  ],
  [
    /^dans (?:quels?|quelle) (?:plats?|recettes?|preparations?) (?:est (?:passe|parti|alle)|a ete (?:utilise|mis)|on a mis|j ai mis) (?:le |ce |mon )lot$/,
    () => "comment retrouver les plats faits avec un lot",
  ],
  [
    /^(?:les |quelles )?etiquettes? (?:a jeter|perimees?|depassees?)(?: aujourd hui| ce soir)?$/,
    () => "quels produits je dois jeter",
  ],
  [/^(?:l )?huile (?:a ete )?changee? combien de fois (.+)$/, (m) => `combien de changements d huile ${m[1]}`],
  [
    /^(?:quelle )?temperature (?:du |d un |au )bain marie(?: (?:doit|a respecter).*)?$/,
    () => "temperature de maintien au chaud",
  ],
  [
    /^combien de temps (?:on |je |il faut |peut on |on peut )?(?:garder?|conserver?) (?:les |des |mes |nos )?(?:videos?|enregistrements?)(?: (?:de |des |du ).+)?$/,
    () => "combien de temps on garde les images de la camera",
  ],
  // Tour 175 (C01-648, C01-650)
  [
    /^(?:la |une |les )?dlc secondaires?(?: (?:du|de la|de l|des|d un|d une|de) .+)?$/,
    () => "c est quoi la dlc secondaire",
  ],
  [
    /^(?:le |la |un |une |mon |ma )?(?:bar|cafe|salon de the|snack|boulangerie|glacier|traiteur) (?:doit|est oblige de|a besoin de) (?:faire |avoir |suivre )?(?:le |la |l |un |du |d un )?haccp$/,
    () => "haccp obligatoire",
  ],
  // Tour 174 (C01-646) : acheter un garrot n'est pas une urgence, ni une question de charges.
  [
    /^(?:(?:ou |on doit |il faut )?(?:acheter|commander|trouver)|combien coute(?:nt)?|prix d) (?:un |des |le )?garrots?$/,
    () => "il faut un garrot dans la trousse de secours",
  ],
  // Tour 173 (C01-644) : plusieurs restaurants, registres dits en deux mots.
  [
    /^(?:quel|lequel de mes) (?:restaurants?|etablissements?|sites?) a (?:la |le )?(?:meilleure?|pire|plus mauvaise?|moins bonne?) (?:note|niveau|resultat) (?:d |en )hygiene$/,
    () => "quel est notre niveau alim confiance",
  ],
  [/^ecarts? (?:ouverts?|en cours|a traiter)$/, () => "quels ecarts sont ouverts"],
  [/^(?:le |mon |ouvrir le )?dossier haccp(?: (?:du|de la|de l|de) .+)?$/, () => "comment preparer le dossier haccp"],
  [/^le nettoyage(?: du jour)?$/, () => "le nettoyage est fait"],
  [
    /^(?:copier|mettre|reprendre|dupliquer|recopier) (?:le |les |mon |mes |la )(?:memes? )?(?:plan de nettoyage|frigos?|equipements|reglages(?: haccp)?|appareils|taches de nettoyage) (?:dans|sur|vers|pour|de) (?:l |un |mon |le |mes )?autres? (?:restaurants?|etablissements?|sites?)$/,
    () => "comment copier les reglages d un restaurant",
  ],
  // Tour 172 (C01-638, C01-639)
  [
    /^(?:ajouter|creer|rajouter) (?:un |une |mon |ma |le |la )(?:nouveau |nouvelle )?(?:frigo|refrigerateur|congelateur|chambre froide|vitrine)$/,
    () => "comment ajouter un frigo",
  ],
  [
    /^(?:montre(?:r)? (?:moi )?|voir |ouvrir |afficher )?(?:le |mon |notre )(?:pms|plan de maitrise sanitaire)$/,
    () => "le pms est a jour",
  ],
  [
    /^(?:la |ma |notre )?note d hygiene (?:du restaurant|du resto|de l etablissement)$/,
    () => "quel est notre niveau alim confiance",
  ],
  [
    /^(?:j ai |je n ai |on a |on n a )(?:pas|jamais) signe les regles d hygiene$/,
    () => "comment faire signer les regles d hygiene",
  ],
  [
    /^(?:c est quoi |quelles sont |quelle est )?(?:les |la )?regles? (?:pour (?:les |le lavage des )mains|du lavage des mains)$/,
    () => "quand se laver les mains",
  ],
  // Tour 172 (C01-640) : ce qu'un salarié demande pour lui, avec « je ».
  [
    /^(?:(?:je peux|on peut|peut on|j ai le droit de) )?(?:sortir|fumer|aller fumer)(?: dehors)? (?:avec ma|avec la|avec sa|en) tenue(?: de cuisine| de travail)?$|^(?:la |ma )?tenue de cuisine$|^(?:ou (?:je mets|je pose|mettre|poser|ranger|on range|je range) )(?:mes|ses|les|nos) affaires(?: personnelles)?$/,
    () => "la tenue de cuisine et le vestiaire",
  ],
  [
    /^j ai (?:les |des )?cheveux longs(?: (?:je fais quoi|je dois faire quoi|c est grave|comment je fais))?$|^(?:la |une )?(?:coiffe|charlotte|toque)(?: en cuisine)?$/,
    () => "je dois mettre une charlotte",
  ],
  [
    /^(?:(?:je peux|on peut|peut on|comment) )?gouter (?:la |le |les |un |une |mes )(?:sauces?|soupe|plats?|preparations?)$/,
    () => "je peux gouter avec le doigt",
  ],
  [
    /^(?:mon |le |les |son )?telephones?(?: portables?)? en cuisine$|^(?:je peux|on peut|j ai le droit) (?:d )?(?:avoir |garder |utiliser |prendre )?(?:mon|le|son) telephone en cuisine$/,
    () => "ranger le telephone du salarie en cuisine",
  ],
  [
    /^(?:quelles? |une |l )?eponges? (?:pour quoi|en cuisine)$|^(?:code couleur|couleurs?) des (?:torchons|eponges|chiffons)$/,
    () => "changer l eponge",
  ],
  [
    /^comment (?:je |on )?note(?:r)? (?:un |le |les |mes )(?:releves?|temperatures?)$/,
    () => "comment faire les releves",
  ],
  [
    /^(?:je |on )note(?:r)? ou (?:la temperature|les temperatures|le releve)(?: (?:du|des|de la|de) .+)?$/,
    () => "comment faire les releves",
  ],
  [
    /^(?:est ce encore bon|je (?:ne )?sais pas si c est (?:encore |toujours )?bon|c est encore bon)$/,
    () => "comment savoir si un produit est encore bon",
  ],
  [
    /^(?:il me reste quoi|qu est ce qu il me reste|que me reste t il) a faire avant de (?:partir|fermer)$|^je ferme (?:je dois faire quoi|je fais quoi)$/,
    () => "taches de fermeture",
  ],
  // Tour 171 (C01-631 à C01-636)
  [
    /^(?:combien de temps |temps d )(?:un |le |mon )?buffet(?: froid| chaud)?(?: (?:peut|doit))?(?: (?:rester|etre) (?:sorti|dehors|en salle|expose)| tient)?$/,
    () => "combien de temps laisser un plat hors du frigo",
  ],
  [
    /^(?:le |mon |du )?pain (?:a |avec )des (?:points|taches) (?:verts|vertes|bleus|bleues|noirs|noires)$/,
    () => "du pain moisi",
  ],
  [
    /^(?:je peux |on peut |peut on |j ai |on a |il a |elle a )?(?:mettre|mets|mis|range|ranger) (?:une |un |la |le |des |les )?(?:casserole|plat|marmite|sauce|soupe|preparation)s? (?:encore )?chaude?s? (?:au|dans le|dans la) (?:frigo|chambre froide)$/,
    () => "combien de temps pour refroidir",
  ],
  [
    /^(?:je |on )?(?:dois|doit|faut il) noter (?:le |les )?refroidissements? (?:de quoi|quand)$|^refroidir (?:une |un )(?:sauce|soupe|plat|bouillon)(?: de .+)?$/,
    () => "combien de temps pour refroidir",
  ],
  [
    /^(?:re)?mettre en temperature (?:un |des |les )?(?:plats?|produits?|barquettes?)(?: sous vide| froids?)?$|^remise en temperature$/,
    () => "rechauffer un plat",
  ],
  [
    /^(?:le )?rangement (?:du |d un )?(?:frigo|refrigerateur)(?: dans l ordre)?$|^(?:la )?viande en (?:bas|haut)(?: ou en (?:bas|haut))?(?: du frigo)?$/,
    () => "ou ranger la viande dans le frigo",
  ],
  [
    /^(?:un |mon |le )?(?:cuisinier|commis|salarie|chef|plongeur) (?:avec |a )un (?:panaris|abces|furoncle)(?: au doigt)?$|^(?:un )?panaris(?: en cuisine)?$/,
    () => "un cuisinier a une plaie infectee au doigt",
  ],
  [/^(?:un |le |mon )?(?:chien|chat|animal) (?:en|dans la) cuisine$/, () => "un client avec un chien"],
  [
    /^(?:une )?fuite (?:d eau )?(?:sous|derriere|devant) (?:le |la )(?:frigo|congelateur|chambre froide|lave vaisselle)$/,
    () => "une fuite d eau",
  ],
  [
    /^(?:un |une |mon |je suis (?:un |une )?)?(?:food truck|camion restaurant|dark kitchen|traiteur|bar|cave|caviste)s? (?:quelles |les )?(?:regles d hygiene|doit (?:faire|avoir) (?:l |un |une )?haccp)$/,
    () => "haccp obligatoire",
  ],
  [
    /^je (?:vends|fais) (?:que )?(?:du |des |de la )[a-z ]{2,20} (?:faut|il faut|faut il|je dois faire) (?:une |un |l |le )?haccp$/,
    () => "haccp obligatoire",
  ],
  // Tour 170 (C01-626 à C01-630)
  [/^qui a (?:corrige|modifie) (?:un|le|les|des) releves?(?: .+)?$/, () => "qui fait le plus de releves"],
  [/^quel fournisseur a eu le plus de refus$/, () => "quel fournisseur a ete refuse"],
  [
    /^combien de (?:kilos?|kg) (?:de marchandises? )?refuse?e?s?(?: a la livraison| ce mois(?: ci)?| cette semaine)?$/,
    () => "quelles livraisons ont ete refusees",
  ],
  [
    /^(?:qui (?:n a )?(?:rien|pas) (?:fait de )?releve|qui n a pas fait (?:ses|les) releves)(?: .+)?$/,
    () => "qui fait le plus de releves",
  ],
  [
    /^(?:combien de |les |des )?releves? (?:ont ete |a ete |qui ont ete )?(?:corriges?|modifies?)(?: .+)?$/,
    () => "comment corriger un releve",
  ],
  [
    /^(?:les |quels )?ecarts? (?:qui )?(?:reviennent|se repetent)(?: (?:souvent|toujours|le plus))?$/,
    () => "les ecarts les plus frequents",
  ],
  [
    /^(?:quel ecart|quels ecarts) (?:traine(?:nt)?|dure(?:nt)?|attend(?:ent)?) depuis (?:le plus )?longtemps$/,
    () => "quels ecarts sont ouverts",
  ],
  [
    /^on a (?:des |les )?plats temoins (?:de |d )?(?:du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier)$/,
    (m) => `combien de plats temoins ${m[1] ?? ""}`.trim(),
  ],
  [
    /^(?:l )?huile (?:de la friteuse )?a quel age$|^(?:quel age a|quel est l age de) l huile(?: de la friteuse)?$/,
    () => "quand a t on change l huile",
  ],
  [
    /^quels? lots? de ([a-z]+) (?:on a|a t on|est) (?:ouverts?|entames?)$/,
    (m) => `les etiquettes de ${m[1] ?? ""}`.trim(),
  ],
  [
    /^(?:il|elle|l inspect(?:eur|rice)|le controleur|la controleuse) (?:demande|veut(?: voir)?|reclame) (?:les |mes |nos )?temperatures? (.+)$/,
    (m) => `les temperatures ${m[1] ?? ""}`.trim(),
  ],
  [
    /^(?:il|elle|l inspect(?:eur|rice)|le controleur|la controleuse) (?:demande|veut(?: voir)?|reclame) (?:les |mes |nos )?bons de livraisons?$/,
    () => "les livraisons recues",
  ],
  [
    /^(?:mes |les |nos )?(?:salaries|employes|cuisiniers|equipiers) (?:sont |sont ils )?formes? (?:a l )?(?:hygiene|haccp)$/,
    () => "qui est forme a l hygiene",
  ],
  [/^(?:imprimer|exporter|telecharger) (?:le |mon |notre )?plan de nettoyage$/, () => "comment imprimer le pms"],
  [
    /^(?:le |mon |notre )?plan de nettoyage (?:de la semaine|du jour|d aujourd hui|de cette semaine)$/,
    () => "quels nettoyages restent a faire",
  ],
  [
    /^(?:donner?|envoyer?|creer?) (?:un |l )?(?:acces|lien) (?:a |au |pour )(?:l |le |la )?(?:inspect(?:eur|rice)|controleu(?:r|se))$/,
    () => "comment donner un qr code au controleur",
  ],
  [
    /^(?:livraison|livrer|transport|transporter)(?: de| des)?(?: repas| plats)?(?: chauds)?(?: a domicile| chez le client)? (?:quelles? |a quelles? )temperatures?$|^transporter des plats chauds$/,
    () => "temperature de livraison des plats chauds",
  ],
  // Tour 169 (C01-625)
  [
    /^combien de temps (?:attendre |il faut attendre )?avant de servir (?:un |une |le |la )(?:client|cliente|personne) allergique$/,
    () => "comment servir un client allergique",
  ],
  [
    /^(?:les |mes |nos )?(?:dlc|ddm|dates? limites?) (?:de |du |d )?((?:la |cette )?semaine(?: prochaine)?|ce week end|(?:en )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|(?:le )?mois prochain)$/,
    (m) =>
      `quels produits periment ${/^(?:semaine|mois) prochain/.test(m[1]!) ? (m[1]!.startsWith("mois") ? "le " : "la ") : /^(?:en |la |le |ce |cette )/.test(m[1]!) ? "" : "en "}${m[1]}`,
  ],
  [
    /^combien de temps (?:garder |laisser |on garde |il faut garder |porter )(?:un |le |son |mon )pansement$/,
    () => "je me suis coupe le doigt",
  ],
  // Tour 168 (C01-618 à C01-620)
  [
    /^(?:quels? sont )?(?:les |des |mes |nos |quels? )?(?:lots?|produits?|aliments?|denrees?) (?:a |qu il faut |il faut |on doit )(?:consommer|utiliser|finir|passer)(?:(?: en premier| vite| rapidement| en priorite)( (?:(?:avant|d ici) .+|pour (?:ce soir|demain|aujourd hui|ce week end)|aujourd hui|demain|apres demain|ce (?:soir|week end|mois(?: ci)?)|cette semaine|la semaine prochaine|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)))?|( (?:(?:avant|d ici) .+|pour (?:ce soir|demain|aujourd hui|ce week end)|aujourd hui|demain|apres demain|ce (?:soir|week end|mois(?: ci)?)|cette semaine|la semaine prochaine|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))))$/,
    (m) => `quels produits periment${m[1] ?? m[2] ?? ""}`,
  ],
  [
    /^(?:les |des |mes |nos |quels? )?(?:(?:lots?|denrees?) a (?:consommer|utiliser|finir)|(?:produits?|aliments?) a (?:consommer|finir))$/,
    () => "quels produits periment",
  ],
  [
    /^(?:les |mes |nos |montre (?:moi )?les )?releves (?:de |du )?((?:debut|fin|mi|milieu) (?:du mois|(?:de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?: 20\d\d)?)$/,
    (m) => `les temperatures de ${m[1]}`,
  ],
  // Tour 167 (C01-615 à C01-617)
  [
    /^combien de temps (?:on |je |il faut |doit on )?(?:garder?|conserver?) (?:les |mes |nos )?(?:fiches?|tableaux?|informations?) (?:des |d )?allergenes?$/,
    () => "combien de temps garder les releves de temperature",
  ],
  [
    /^(?:le |quel est le )?temps de (?:pose|action) (?:du |d un |des |de la )(?:desinfectants?|javel|produits? desinfectants?)$/,
    () => "combien de temps laisser agir le desinfectant",
  ],
  [
    /^combien de temps (?:avant (?:que |d etre )|apres avoir mange )(?:.* )?(?:intoxication\b.*|malades?)$/,
    () => "un client malade apres avoir mange chez nous",
  ],
  [
    /^combien de temps (?:garder |renvoyer )?(?:un |une |mon |ma )(?:salariee?|employee?|cuisiniere?|serveu(?:r|se)|commis|chef) (?:malade|qui (?:a |est )(?:la gastro|vomi|malade|de la fievre|la diarrhee))(?: .*)?$|^(?:un |une |mon |ma )(?:salariee?|employee?|cuisiniere?|commis|chef) malade (?:revient|peut revenir|reprend) quand$/,
    () => "quand un salarie malade peut revenir en cuisine",
  ],
  [
    /^(?:combien de temps garder )?(?:un |les )?pansements? en cuisine$|^(?:un )?gants? sur une coupure(?: combien de temps)?$/,
    () => "je me suis coupe le doigt",
  ],
  // Tour 165 (C01-607 à C01-610)
  [
    /^(?:il )?reste quoi (?:comme|en|au) (?:menage|nettoyage)$|^(?:il y a |y a )?quoi a faire (?:en|comme|au) (?:menage|nettoyage)(?: .*)?$/,
    () => "quels nettoyages restent a faire",
  ],
  [
    /^(?:il )?(?:y a |ya |y a t il )?quoi a faire en (?:hygiene|haccp)(?: (?:la|maintenant|la maintenant|aujourd hui))?$/,
    () => "que reste t il a faire en haccp",
  ],
  [/^(?:on a |quelqu un a )?fait le menage hier(?: soir)?$/, () => "les nettoyages d hier"],
  [/^nettoyage de la hotte$/, () => "quand on a nettoye la hotte pour la derniere fois"],
  [/^(?:les )?dates? courtes?$|^(?:les )?produits? a date courte$/, () => "quels produits periment bientot"],
  [
    /^(?:la |une |ma )?livraison (?:etait|est|est arrivee|etait trop|est arrivee trop|trop) (?:trop )?chaude$|^le livreur (?:a livre|est arrive) (?:trop )?chaud$/,
    () => "une livraison arrivee trop chaude",
  ],
  [
    /^(?:on a|j ai) refuse quoi (?:(?:comme|en) (?:livraisons?|receptions?|marchandises?) )?((?:hier|aujourd hui|ce matin|cette|ce mois|la semaine|le mois|en |lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|chez ).*|(?:au|du) \d.*)$/,
    (m) => `quelles livraisons refusees ${m[1]}`,
  ],
  [
    /^(?:quel est )?le fournisseur (?:avec|qui a) le plus de (?:refus|livraisons? refusees?)$/,
    () => "quel fournisseur a le plus de livraisons refusees",
  ],
  [
    /^(?:on|je) risque quoi (?:si (?:on|je) (?:ne )?fai(?:t|s) pas (?:les releves|le haccp|le nettoyage)|en (?:hygiene|cas de controle))(?: .*)?$/,
    () => "que risque t on lors d un controle d hygiene",
  ],
  [
    /^(?:un )?steaks? haches? (?:cuisson|cuit)(?: a)?(?: (?:coeur|combien|a coeur))?$/,
    () => "temperature de cuisson du steak hache",
  ],
  [
    /^(?:rechauffer|remettre en temperature) (?:une? |la |le |les |des )?[a-z]+(?: [a-z]+)? a (?:combien|quelle temperature)$/,
    () => "temperature pour rechauffer un plat",
  ],
  [
    /^combien de temps (?:hors|en dehors) du (?:frigo|froid)$/,
    () => "combien de temps un plat peut rester hors du frigo",
  ],
  [
    /^(?:la )?viande crue (?:au dessus|en haut|en bas|en dessous)(?: ou (?:en dessous|en bas|au dessus|en haut))?(?: du frigo)?$/,
    () => "comment ranger la chambre froide",
  ],
  [
    /^(?:(?:un )?torchon ou (?:du )?papier|essuyer les mains|se (?:laver|secher|essuyer) les mains (?:combien de temps|avec quoi)|combien de temps se laver les mains(?: (?:au|avec du) savon)?)$/,
    () => "comment se laver les mains",
  ],
  [
    /^(?:une? |le |la )?cliente? (?:dit|a dit|se plaint|trouve) que (?:c |ce )?(?:etait|est|n est|n etait) pas frais$/,
    () => "un client dit que le plat n est pas frais",
  ],
  [
    /^(?:donne moi |dis moi |quelle est |quelle )?(?:la )?temperature du congelo$|^congelo a combien$/,
    () => "temperature du congelateur",
  ],
  // Tour 164 (C01-603 à C01-606)
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:ajouter|relier|connecter|brancher|installer) (?:une |la |ma )?sonde(?: connectee)?$/,
    () => "comment relier une sonde de temperature",
  ],
  [
    /^(?:la |ma |mes |les )?sondes? connectees? (?:n envoient?|n envoie|ne donnent?|ne remontent?|ne marchent?|ne repond(?:ent)?) (?:plus|pas)(?: rien| de mesures?)?$/,
    () => "comment relier une sonde de temperature",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:importer|reprendre|recuperer) (?:mes |les |nos )?(?:anciens? )?(?:releves?|historique|registres?)(?: haccp)?(?: d un autre logiciel| de mon ancien logiciel)?$|^je viens d un autre logiciel(?: haccp| d hygiene)?$/,
    () => "comment reprendre l historique de votre ancien logiciel",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:modifier|changer) (?:la |une |ma )?(?:liste|check ?list) (?:de |d )(?:fermeture|ouverture|controles?)$/,
    () => "comment changer une liste de controle",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?changer (?:de|le|mon) prenom sur la tablette$|^la tablette demande qui (?:etes vous|je suis)$/,
    () => "comment choisir son prenom sur la tablette d hygiene",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:fermer|noter ferme) (?:un jour|le restaurant|un service) pour (?:le haccp|les vacances(?: haccp)?|les conges haccp|les releves)$|^on est fermes? (?:demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|cette semaine|la semaine prochaine) pour (?:les releves|le haccp)$/,
    () => "comment indiquer les jours de fermeture",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?comparer (?:mes |nos |les )(?:deux |trois |\d )?(?:restaurants|etablissements) (?:en |pour l |sur l )?(?:hygiene|haccp)$|^vue de groupe (?:haccp|hygiene)$/,
    () => "comment voir l hygiene de tous ses restaurants",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:ajouter|mettre) un releve (?:le |a |de )?(?:midi|matin|soir)$/,
    () => "comment regler les heures des releves",
  ],
  [
    /^(?:comment (?:je |on |faire pour )?)?(?:mettre un frigo en pause|arreter un frigo)$/,
    () => "comment ne plus suivre un frigo",
  ],
  [/^renommer (?:un |le |mon )(?:frigo|congelateur)$/, () => "comment renommer un frigo"],
  [
    /^(?:changer|modifier|regler) la duree (?:d une|des|de l) etiquettes?$/,
    () => "comment changer la duree d une etiquette",
  ],
  [
    /^(?:modifier|changer|imprimer|mettre a jour) (?:le |mon |notre )(?:pms|plan de maitrise sanitaire)$/,
    () => "comment modifier le pms",
  ],
  [/^(?:mettre|ajouter|prendre) une photo (?:du|de) nettoyage$/, () => "comment mettre une photo du nettoyage"],
  [
    /^(?:faire )?signer les regles d hygiene$|^faire signer (?:l equipe|les regles)$/,
    () => "comment faire signer les regles d hygiene",
  ],
  [
    /^(?:ajouter|ou mettre|ou je mets|deposer) le rapport du (?:deratiseur|prestataire nuisibles)$/,
    () => "comment ajouter le rapport du deratiseur",
  ],
  [
    /^(?:ajouter|ou mettre|ou je mets|deposer) (?:le rapport|les resultats?|le resultat) (?:du |de )(?:labo(?:ratoire)?|l analyse)$/,
    () => "comment ajouter une analyse de labo",
  ],
  [
    /^(?:ca marche|on peut (?:noter|travailler)|noter|haccp) sans (?:internet|reseau|wi ?fi)$|^(?:j ai|on a) fait (?:des|les) releves sans (?:reseau|internet|wi ?fi)$|^(?:les )?releves hors ligne (?:sont|vont) ou$/,
    () => "comment faire les releves sans reseau",
  ],
  [
    /^(?:recevoir|avoir) une alerte (?:quand|si) (?:le |un |mon )(?:frigo|congelateur) (?:chauffe|monte|lache|est chaud)$/,
    () => "comment recevoir une alerte quand le frigo chauffe",
  ],
  [
    /^(?:c est quoi |faire |lancer )?(?:la |une )visite blanche(?: c est quoi)?$/,
    () => "comment faire une visite blanche",
  ],
  [/^que faire avant (?:un |le )controle(?: d hygiene| sanitaire)?$/, () => "comment se preparer a un controle"],
  [/^imprimer (?:la carte des|les) allergenes$/, () => "comment imprimer les allergenes"],
  [
    /^(?:qui peut|qui doit|qui a le droit de) (?:valider|fermer|clore) (?:un ecart|les ecarts|une action corrective)$/,
    () => "comment traiter une action corrective",
  ],
  [
    /^(?:le |mon )?(?:frigo|congelateur) est vide (?:je|on) (?:fais?|note|releve) (?:quand meme )?(?:le releve|la temperature)$/,
    () => "comment ne plus suivre un frigo",
  ],
  [/^quel restaurant est en retard (?:en |pour l )?(?:hygiene|haccp)$/, () => "quels controles haccp sont en retard"],
  // Tour 162 (C01-597 à C01-600)
  [
    /^(?:combien de |les |mes |nos )?(?:thermometres?|sondes?) (?:ont ete |a ete )?(?:verifiee?s?|controlee?s?|testee?s?) ((?:en|de|d) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?|(?:ce|cette|le|la|l) ?(?:mois|semaine|an|annee)(?: derniere?)?|hier|aujourd hui)$|^(?:combien de |les |mes |nos |la )?(?:verifications?|controles?) (?:de|des|du|de la) (?:thermometres?|sondes?) ((?:en|de|d) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?|(?:ce|cette|le|la|l) ?(?:mois|semaine|an|annee)(?: derniere?)?|hier|aujourd hui)$/,
    (m) => `les verifications de thermometres ${(m[1] ?? m[2])!.replace(/^(?:en|d) /, "de ")}`,
  ],
  [
    /^(?:combien de |les |mes |nos |quels )?(?:lots?|photos? de tracabilite)(?: (?:traces?|enregistres?|notes?|saisis?))? (?:de )?((?:en|de|d) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?|(?:ce|cette|le|la|l) ?(?:mois|semaine|an|annee)(?: derniere?)?|hier|aujourd hui)$/,
    (m) =>
      `la tracabilite ${m[1]!
        .replace(/^(?:en|d) /, "de ")
        .replace(/^hier/, "d hier")
        .replace(/^aujourd/, "d aujourd")}`,
  ],
  [
    /^(?:nos |les |mes |combien de |quels sont nos )(?:derniers )?controles (?:officiels|sanitaires|de la ddpp)(?: .*)?$/,
    () => "quel est notre niveau alim confiance",
  ],
  [
    /^(?:combien de personnes|combien de salaries|qui) (?:ont|a) signe (?:les|le) (?:regles?|reglement)$/,
    () => "qui n a pas signe les regles d hygiene",
  ],
  [
    /^(?:les |combien de |combien d )(?:rappels|alertes sanitaires) (?:de |d |en )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?|cette annee)$/,
    (m) => `combien d ecarts de rappel ${m[1] === "cette annee" ? "" : "en "}${m[1]}`,
  ],
  // Tour 160 (C01-586 à C01-591)
  [/^(?:un |le |des )?nettoyages? en retard$/, () => "quels nettoyages sont en retard"],
  [
    // Sans « combien de fois » ni longue période, c'est un appareil à vérifier : la consigne reste (contre-audit).
    /^(?=combien de fois |.+ (?:cette annee|l an(?:nee)? derniere?|(?:ce|le) mois(?: dernier)?|la semaine derniere|en [a-z]+(?: 20\d\d)?)$)(?:combien de fois )?((?:le |la |mon )?(?:congelateur|congelo|frigo|chambre froide)(?: [a-z]+){0,2}?) (?:est |a ete )?(?:monte|passe)e? (?:au dessus de|a plus de) (.+)$/,
    (m) =>
      `combien de fois ${m[1]} a depasse ${m[2]!.replace(/^((?:moins )?\d+(?:,\d+)?)(?: (?:degres?|c)(?= |$))?/, "$1 degres")}`,
  ],
  [
    // « A dépassé −15 », sans « degrés » ni période : les relevés, pas la tournée du jour.
    /^(combien de fois (?:\w+ )?(?:congelateur|congelo|frigo|chambre froide)(?: [a-z]+){0,2}? a depasse (?:moins )?\d+(?:,\d+)?)((?: (?:hier|depuis|en|cette|ce|les|le|la|l) .+| hier)?)$/,
    (m) => `${m[1]} degres${m[2]}`,
  ],
  [
    /^quels? (?:appareils?|frigos?|congelateurs?) (?:n a|n ont|a|ont) pas ete releves? depuis (?:longtemps|un moment|plusieurs jours|quelques jours)$/,
    () => "les temperatures des frigos",
  ],
  [
    /^(?:a partir de combien|a quelle temperature|a combien) (?:de degres )?(?:je |on |il faut )?(?:refuse|refuser|dois refuser|doit refuser) (?:le |la |les |du |de la |des |un |une )(poissons?|viandes?|volailles?|poulets?|surgeles?|cremes?|lait|fromages?)$/,
    (m) => `temperature maximum du ${m[1]} a la livraison`,
  ],
  [
    /^(?:il faut |on doit faire |faut il |on fait )?combien de tours? de (?:controles?|releves?)(?: (?:il faut|on doit faire))?(?: par jour)?$/,
    () => "combien de releves par jour il faut",
  ],
  [
    /^(?:(?:a quelle heure|quand|c est quand) (?:est )?)?(?:le |mon |notre )?prochain (?:releve|controle de temperatures?)(?: (?:est |c est )?(?:a quelle heure|quand))?$/,
    () => "a quelle heure sont les releves",
  ],
  [
    /^(?:j ai|on a) (?:mis|note|tape|entre|saisi) (?:la |une )(?:mauvaise|fausse) temperature(?! (?:au|a la|de|du|sur)(?= ))(?: .+)?$|^(?:annuler|supprimer|corriger|effacer|modifier) (?:un |le |mon )releve(?: en double)?$/,
    () => "comment corriger un releve",
  ],
  [
    /^(?:combien de jours pour|quelle dlc (?:je mets |on met |mettre )(?:sur|pour)) (?:une? |la |le |les |l |du |de la )((?:cremes?(?! (?:solaire|mains|a))|sauces?|bechamel|soupes?|veloutes?|fonds?|pates?|mousses?|purees?|mayonnaise|vinaigrette|marinades?|blanquette|ragout|roti|quiches?|tartes?|salades?)(?: [a-z]+){0,2})$/,
    (m) => `duree de conservation d une ${m[1]}`,
  ],
  [
    /^(?:un |le |mon )fournisseur (?:m appelle pour (?:me )?rappele?r?|me rappelle|rappelle|a rappele) (?:un |le |des |les |mon )(?:lots?|produits?)$/,
    () => "un produit rappele",
  ],
  [
    /^(?:a qui|ou|comment) (?:on )?(?:declarer?|signaler?) (?:une? |l )?(?:tiac|intoxication(?: alimentaire)?)$/,
    () => "un client a ete malade",
  ],
  [
    /^(?:notre |la |ma )?derniere (?:inspection|visite de l inspecteur)(?: (?:s est|c est|a ete|etait) .+)?$/,
    () => "quel est notre niveau alim confiance",
  ],
  [
    /^(?:est ce que )?(?:le |notre )plan de nettoyage est (?:il )?(?:valide|a jour|complet|bon)$/,
    () => "ou est le plan de nettoyage",
  ],
  [
    /^(?:ajouter|creer|supprimer|modifier|changer) (?:une |la |les |des )?taches? de nettoyage$|^(?:comment )?changer la frequence (?:de |du |des )(?:la |l )?(?:hotte|nettoyages?|friteuse|sols?|frigos?)$/,
    () => "comment changer le plan de nettoyage",
  ],
  [
    /^(?:est ce que )?(?:le |les )nettoyages? du mois (?:est|sont|a ete|ont ete) (?:il |ils )?faits?$/,
    () => "les nettoyages de ce mois",
  ],
  [
    /^(?:faire|preparer|sortir) (?:un |le |mon )dossier (?:haccp|hygiene)(?: (?:de |d |du |pour ).+)?$|^(?:l )?(?:inspecteur|inspectrice|le controleur|controleur) (?:demande|veut|reclame) (?:les |le |la )(?:\w+ ){0,3}(?:mois|semaines|dossier)$/,
    () => "ou est le dossier haccp",
  ],
  [
    /^(?:notre |la |ma )?(?:note|score) (?:globale?|generale?|general) (?:d |de l |en |du )?(?:hygiene|haccp)$/,
    () => "on est pret pour un controle",
  ],
  // Tour 157 (C01-581 à C01-585)
  [
    /^(?:le |mon )?(frigo|congelateur)((?: (?!etait|est|ce|hier|cette)[a-z]+){0,3}?) (?:etait |est )?a combien (ce matin|cette nuit|hier(?: matin| soir)?|ce midi)$/,
    (m) => `les temperatures du ${m[1]}${m[2]} ${m[3]}`,
  ],
  [/^qui (?:doit |devrait )?(?:s occuper|s occupe) des ecarts(?: ouverts)?$/, () => "quels ecarts restent a traiter"],
  [
    /^(?:les )?plats? chauds? (?:de |du |d )(?:ce )?(midi|hier|soir) (?:etaient|etait|sont) a (?:combien|quelle temperature)$/,
    (m) => `les controles de plats ${m[1] === "hier" ? "hier" : `ce ${m[1]}`}`,
  ],
  [
    /^(?:quels? |combien de )(?:produits?|trucs) (?:(?:on a|ont ete|a t on|avons nous) )?decongele?e?s? (cette semaine|hier|aujourd hui|ce mois|la semaine derniere)$/,
    (m) => `les decongelations ${m[1]}`,
  ],
  [
    /^(la decongelation (?:du |de la |de l |des )[a-z]+(?: [a-z]+)?) (?:finit|se termine|est finie|sera finie)(?: quand)?$/,
    (m) => m[1]!,
  ],
  [
    /^(?:on a (?:ouvert|entame) combien|combien on a (?:ouvert|entame)|on a (?:ouvert|entame) quoi) (?:de |comme )?produits?(?: aujourd hui| ce matin| ce soir)?$/,
    () => "les produits ouverts",
  ],
  [
    /^(?:une )?etiquettes? (?:perdue?s?|tombee?s?|partie|arrachee?s?|decollee?s?)(?: .+)?$|^(?:un |le )?(?:bac|pot|produit) (?:qui a )?(?:perdu|perd) son etiquette$/,
    () => "une etiquette illisible",
  ],
  [
    /^(?:quels? (?:sont les )?|les )controles? (?:a faire )?(?:a l |a la |d |de )(ouverture|fermeture)$/,
    (m) => `les listes de controle ${m[1] === "ouverture" ? "d" : "de"} ${m[1]}`,
  ],
  [
    /^(?:quand )?on est fermee? (?:.+ )?(?:faut il|il faut|on doit|doit on|je dois) (?:quand meme )?faire les (?:releves|controles|temperatures)$|^pendant (?:les vacances|la fermeture|les conges) (?:on fait quoi|que faire|je fais quoi) (?:des|pour les|avec les) (?:releves|controles|temperatures)$/,
    () => "comment indiquer un jour de fermeture",
  ],
  [
    /^(?:le |mon )?lave vaisselle (?:est |doit etre |tourne )?a (?:combien|quelle temperature)$/,
    () => "temperature du lave vaisselle",
  ],
  [
    /^comment (?:on )?(?:nettoyer|nettoie|laver|lave|desinfecter|desinfecte) (?:une |la |les |ma )planches?(?: a decouper| de decoupe)?$/,
    () => "desinfecter une planche a decouper",
  ],
  [
    /^combien (?:de |d )(?:personnes?|salaries|employes|gens) (?:ont|a|n ont pas) (?:pas )?signe (?:les |leurs )?regles d hygiene$/,
    () => "qui n a pas signe les regles d hygiene",
  ],
  [
    /^telecharge(?:r|z)? (?:moi )?le dossier (?:pour |du )(?:le |un |l )?(?:controle|inspecteur|controleur)$/,
    () => "ou est le dossier haccp",
  ],
  // Tour 156 (C01-576 à C01-580)
  [
    new RegExp(
      `^(?:combien de |les |quelles )livraisons (?:(?:on a |ont ete )?controlees?|verifiees?)(${DATE_FINALE.source})$`,
    ),
    (m) => `les receptions haccp${m[1]}`,
  ],
  [
    // Seulement une marchandise : une facture, un devis ou une candidature se refusent ailleurs.
    /^(?:j ai |on a )(?:refuse|renvoye) (?:un |une |des |le |la |les |l |du |de la |de l )(?:livraisons?|colis|cartons?|caisses?|cagettes?|palettes?|produits?|marchandises?|viandes?|poissons?|poulets?|volailles?|boeuf|veau|porc|agneau|saumon|thon|crevettes?|moules|huitres|legumes?|salades?|fruits?|cremes?|lait|beurre|fromages?|oeufs?|yaourts?|surgeles?|glaces?|pains?|sauces?)(?: (?!facture|devis|commande)[a-z]+){0,5}? (?:je |on )?(?:le |la |les )?(?:note|ecris|marque|declare)(?:r)? (?:ca |cela )?ou$/,
    () => "comment noter une livraison refusee",
  ],
  [
    /^qui a (?:fait|imprime|colle|cree) (?:l |les |une |cette |la )?etiquettes?(?: .+)?$/,
    () => "qui a fait le nettoyage",
  ],
  [
    /^(?:la |le |l |les )((?:sauce|soupe|creme|pate|mousse|fond|puree|vinaigrette|marinade)(?: [a-z]+){0,3}) (?:a|ont) ete (?:faite?s?|preparee?s?|etiquetee?s?) quand$/,
    (m) => `les etiquettes de ${m[1]}`,
  ],
  [
    /^(?:quand )?(?:est ce qu )?(?:on doit|je dois|il faut|faut il|doit on) (?:re)?faire (?:une |les |des )?(?:nouvelles? )?(?:analyses?|prelevements?)(?: quand)?$|^(?:quand a lieu )?la prochaine analyse(?: c est quand| est quand)?$/,
    () => "quand est la prochaine analyse",
  ],
  [
    new RegExp(
      `^(?:combien d |les |quelles )analyses? (?:(?:non|pas) conformes?|mauvaises?|ratees?)(${DATE_FINALE.source})$`,
    ),
    (m) => `les resultats d analyses${m[1]}`,
  ],
  [
    /^(?:le )?dernier resultat (?:du labo|d analyse|de l analyse) (?:est )?(?:il )?(?:conforme|bon|ok)$/,
    () => "les analyses du laboratoire",
  ],
  [
    /^(?:il manque quoi|qu est ce qu il manque|qu est ce qui manque|que manque t il|il reste quoi a (?:remplir|completer)) (?:dans |a |au |sur )(?:le |mon |notre )?(?:pms|plan de maitrise(?: sanitaire)?)$/,
    () => "le pms est complet",
  ],
  [
    /^(?:qui (?:nettoie|lave|degraisse|doit (?:nettoyer|laver|degraisser))) (?:la |le |l |les )(friteuses?|fours?|plonge|sols?|filtres?|frigos?|chambres? froides?|vitrines?|poubelles?)$/,
    (m) => `quand on a nettoye la ${m[1]}`,
  ],
  [
    /^(quels? (?:produits?|preparations?|lots?)) (perim\w*|expir\w*) dans (?:deux|2) jours$/,
    (m) => `${m[1]} ${m[2]} apres demain`,
  ],
  // Tour 155 (C01-572 à C01-575)
  [
    /^(?:il (?:me |nous )?reste )?combien de controles (?:avant la fermeture|ce soir|a faire(?: avant la fermeture| ce soir)?)$/,
    () => "combien de controles haccp a faire",
  ],
  [
    /^(?:qui a refuse|pourquoi on a refuse) (?:la |une |les )livraisons? (?:de |d )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier|avant hier|ce matin|la semaine derniere)$/,
    (m) => `les receptions refusees ${m[1]}`,
  ],
  [
    /^(?:le |la |l |les )([a-z]{3,}) (?:livree?s?|recue?s?|arrivee?s?) (?:ce matin|hier|aujourd hui) (?:etai(?:t|ent)|est|sont) a (?:combien(?: de degres)?|quelle temperature)$/,
    (m) => `les receptions de ${m[1]}`,
  ],
  [
    /^(?:retrouve(?:r)?|cherche(?:r)?|donne) (?:moi )?(?:le |les )(?:numeros? de )?lots? (?:du |de la |de l |des |de |d )([a-z]{3,}) (?:de |du |d )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier|ce matin)$/,
    (m) => `les etiquettes de ${m[1]} de ${m[2]}`,
  ],
  [
    /^(?:quand )?(?:est ce que )?(?:la |le |l |les )(hottes?|friteuses?|fours?|plonge|sols?|plans? de travail|filtres?) (?:a|ont) ete (?:faite?s?|nettoyee?s?|lavee?s?) (?:quand|c est quand)(?: (?:pour )?la derniere fois)?$/,
    (m) => `quand on a nettoye la ${m[1]}`,
  ],
  [
    new RegExp(`^(?:on a (?:eu )?|il y a eu |j ai eu )combien d ecarts(${DATE_FINALE.source})$`),
    (m) => `les ecarts haccp${m[1]}`,
  ],
  [
    /^(?:quel (?:est le )?mois (?:a (?:eu )?|on a eu |avec )?le plus d ecarts|(?:les )?ecarts mois par mois)$/,
    () => "les ecarts haccp par mois",
  ],
  [
    /^combien (?:on a |a t on |avons nous )refroidi de plats (hier|cette semaine|ce mois)$/,
    (m) => `les refroidissements ${m[1]}`,
  ],
  [
    /^l huile (?:est |de la friteuse est )?a (2\d|3\d)(?: %| pour cent)? (?:je la change|je change|faut (?:il )?(?:la )?changer|c est bon)$/,
    (m) => `l huile a ${m[1]} % je la change`,
  ],
  [/^(?:est ce que )?(?:le |notre )registre des allergenes est (?:il )?a jour$/, () => "les allergenes sont a jour"],
  // Tour 154 (C01-568, C01-569)
  [
    /^comment (?:changer|modifier|regler) (?:les |la |une )?plages? (?:de )?temperatures?$/,
    () => "comment changer la temperature d un frigo",
  ],
  [
    /^comment (?:mettre|noter|declarer|indiquer) (?:le |mon |notre )?(?:restaurant|resto|etablissement) (?:en |comme )?ferme$/,
    () => "comment indiquer un jour de fermeture",
  ],
  [
    /^(?:retirer|supprimer|enlever|archiver|debrancher) une? (sonde|thermometre|frigo|congelateur)$/,
    (m) => `comment supprimer ${m[1] === "sonde" ? "une" : "un"} ${m[1]}`,
  ],
  [
    /^(?:les |quels )?ecarts? (?:(?:qui )?(?:ne sont |n ont )?(?:jamais|pas(?: encore)?|non)(?: ete)?) (?:traitee?s?|clos|fermee?s?|regle?e?s?)$|^qui doit (?:traiter|regler|fermer|clore) les ecarts$/,
    () => "quels ecarts restent a traiter",
  ],
  [
    /^quand (?:est ce qu )?(?:on doit|je dois|il faut|faut il|doit on) (?:re)?verifier (?:les |le |mes |mon )thermometres?$/,
    () => "quels thermometres sont a verifier",
  ],
  [
    /^(?:est ce que )?(?:les )?(?:etiquettes?|produits?) perimee?s? (?:ont |a )(?:bien )?ete jetee?s?$/,
    () => "quels produits sont a jeter",
  ],
  [
    /^(?:a )?quelle heure (?:on |je )releve les (?:frigos|temperatures)(?: en general| d habitude)?$/,
    () => "a quelle heure sont les releves",
  ],
  [
    new RegExp(`^(?:le |mon )?dossier(?: haccp| d hygiene)?(${DATE_FINALE.source})`),
    (m) => `telecharger le dossier haccp${m[1]}`,
  ],
  [
    /^quel(?:le)?s? plats? (?:on a|a t on|ont ete|avons nous) (?:controlee?s?|mesuree?s?|sondee?s?|verifiee?s?) (?!a )(.+)$/,
    (m) => `les controles de plats ${m[1]}`,
  ],
  [
    /^(?:quand|quel jour) (?:est ce qu )?(?:on a|a t on|a ete|avons nous|ai je|j ai) valide (?:le |mon |notre )?(?:pms|plan de maitrise(?: sanitaire)?)$|^(?:le |mon |notre )?(?:pms|plan de maitrise sanitaire) a ete valide quand$/,
    () => "le pms est valide",
  ],
  [/^(?:les |mes )?sondes? (?:sont|est|indiquent?|affichent?) (?:a )?combien$/, () => "les sondes marchent"],
  [
    /^(?:la )?(?:polarite|composes polaires) (?:de l |de la |de mon )?(?:huile|friteuse|friture)$/,
    () => "les controles d huile",
  ],
  [
    /^ou (?:est ce qu )?(?:je |on )?(?:note|noter|dois je noter|on note) (?:les |la |le )?(?:poubelles?|dechets)$/,
    () => "comment noter un nettoyage",
  ],
  [
    /^(?:quel est )?(?:le |mon |notre )?taux de (?:reussite|conformite) des controles$/,
    () => "notre taux de conformite haccp du mois",
  ],
  [/^note (?:mon |notre |l )(?:hygiene|haccp)(?: sur (?:10|20|100))?$/, () => "on est pret pour un controle"],
  // Tour 153 (C01-566) : « aucune panne signalée » alors que trois sondes ne disaient plus rien.
  [
    /^(?:(?:est ce qu )?(?:il )?y a (?:t il )?|on a )?(?:une |des |aucune )?(?:pannes?|problemes?|soucis?) (?:de |sur (?:une |les |la )|avec (?:une |les |la ))(?:sondes?|capteurs?)$/,
    () => "les sondes marchent",
  ],
  [
    /^(?:est ce que )?(?:les |la |une )sondes? (?:ont elles |a t elle |ont |a )(?:sonne|alerte|bipe)( .+)?$/,
    (m) => `les ecarts sur les sondes ${/nuit|hier/.test(m[1] ?? "") ? "depuis hier" : "cette semaine"}`,
  ],
  [
    /^(?:est ce que )?(?:le |notre )?refroidissement (?:de la |de l |du |des |de )(.+?) (?:est|etait|a ete) (?:il )?(?:bon|conforme|reussi|ok|correct)$/,
    (m) => `la ${m[1]} a refroidi`,
  ],
  [
    /^(?:on a |il y a |j ai )?combien de retards? (?:haccp|en hygiene|(?:de |dans les |sur les )controles?)$/,
    () => "combien de controles en retard",
  ],
  [
    /^(?:quelle est |quand est |c est quand )?la prochaine tournee(?: de releves?)?$/,
    () => "a quelle heure sont les releves",
  ],
  [
    /^quel(?:le)?s? taches? de nettoyage (?:pour |de |sur )(?:le |la |l |les )((?!soir|matin|midi|equipe|semaine)[a-z]{3,}(?: [a-z]+)?)$/,
    (m) => `le nettoyage de la ${m[1]} est fait`,
  ],
  // Tour 153 (C01-564, C01-565)
  [
    new RegExp(
      `^quels? (frigos?|appareils?|congelateurs?) (?:a|ont)(?: eu)? le plus d ecarts(${DATE_FINALE.source})?$`,
    ),
    (m) => `quel ${m[1]!.replace(/s$/, "")} a eu le plus de releves hors limites${m[2] ?? ""}`,
  ],
  [
    /^quel(?:le)?s? (?:postes?|surfaces?|zones?) (?:ne sont pas|n ont pas ete|pas) (?:nettoye|lave|fait)e?s?(?: depuis .+)?$/,
    () => "quels nettoyages sont en retard",
  ],
  [
    /^(?:qui|quels? (?:salaries?|employes?)) (?:n a|n ont|a|ont) pas (?:fait |suivi |eu )?(?:sa |la |leur |de )?formations? (?:a l |en |d )?(hygiene|haccp)$/,
    () => "qui doit repasser la formation hygiene",
  ],
  [
    /^imprime(?:r|z|s)? (?:moi )?(?:les |le |mes )((?:registres? (?:de |des |du )?)?(?:releves|temperatures|nettoyages?)(?: .*)?)$/,
    (m) => `exporte les ${m[1]}`,
  ],
  [
    /^(?:quelle |la )?temperature (?:.* )?((?:frigo|congelateur|chambre froide|vitrine)(?: [a-z]+){0,3}?)(?: (hier|avant hier|ce matin|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))? (?:a |vers )\d{1,2} ?h(?:eures?)?(?: ?\d\d)?$/,
    (m) => `les temperatures du ${m[1]} ${m[2] ?? "aujourd hui"}`,
  ],
  // Tour 152 (C01-563)
  // Un relevé de banque ou d'heures, à une date, n'est pas un relevé de température.
  [
    new RegExp(`^(?:mon |le |les |mes )?releves? (bancaires?|de compte|de banque|d heures?)(${DATE_FINALE.source})`),
    (m) => `les ${m[1]!.startsWith("d ") ? "heures travaillees" : "mouvements bancaires"}${m[2]}`,
  ],
  [new RegExp(`^(?:le |les )?menages?(${DATE_FINALE.source})`), (m) => `les nettoyages${m[1]}`],
  [
    /^quels? (?:est le )?jours? (?:(?:de la semaine )?(?:on|ou l on|ou on) (?:recoit|a|est livre) (?:de )?le plus (?:de |d )?(?:livraisons|receptions|marchandises)|avec le plus de (?:livraisons|receptions))$/,
    () => "les receptions par jour de la semaine",
  ],
  [
    /^quels? (?:produits?|marchandises?) (?:est|sont|on a|a ete|ont ete) (?:le |les )?(?:plus (?:souvent )?)?(?:refusee?s?)(?: le plus(?: souvent)?)?$/,
    () => "quelles livraisons ont ete refusees",
  ],
  [
    /^combien (?:de |d )(nettoyages|receptions|refroidissements|etiquettes|decongelations) (?:(?:on fait|faites|faits) )?par (jour|semaine|mois)$/,
    (m) => `les ${m[1]} ${m[2] === "mois" ? "du mois dernier" : "de la semaine derniere"}`,
  ],
  // Tour 143 (C01-538)
  [
    /^(?:quelles? (?:est |sont |etait |etaient )?)?(?:la |les )?temperatures? (?:du |de la |de l |des )((?:frigo|congelateur|chambre|vitrine|armoire|cave)(?: [a-z0-9]+){0,4}) (?:pendant )?(?:cette nuit|la nuit(?: derniere)?|de la nuit)$/,
    (m) => `les temperatures du ${m[1]} depuis hier`,
  ],
  [
    /^(?:le |la |mon )?(frigo|congelateur|chambre froide|vitrine) (?:le |la )plus (?:chaude?|haute?)$/,
    (m) => `quel ${m[1]} est le plus chaud`,
  ],
  [
    /^(?:les |quelles )?etiquettes? (?:de |pour |qui (?:expirent|perimment|periment|finissent) )?demain$/,
    () => "quel produit expire demain",
  ],
  [
    /^combien de (?:kilos?|kg) (?:de |du |d )([a-z]+)(?: (?:on a|j ai|a t on))? ?(?:recue?s?|livree?s?|rentree?s?)( (?:ce mois(?: ci)?|cette semaine|le mois dernier|la semaine derniere|hier|aujourd hui))?$/,
    (m) => `les receptions de ${m[1]}${m[2] ?? ""}`,
  ],
  // Tour 142 (C01-537)
  [
    /^(?:(?:qu est ce qu |c est quoi ce qu )?il (?:me |nous )?reste (?:quoi )?(?:a faire )?(?:en |pour (?:le |l )?|cote )(?:haccp|hygiene)|il (?:me |nous )?reste quoi (?:a faire )?(?:en |pour (?:le |l )?|cote )(?:haccp|hygiene)|qu est ce qu il (?:me |nous )?reste a faire (?:en |pour (?:le |l )?|cote )(?:haccp|hygiene))$/,
    () => "que reste t il a faire en haccp",
  ],
  [
    /^(?:est ce que )?tout (?:va bien|est (?:bon|ok|en ordre|a jour|fait)) (?:en cuisine|cote hygiene|en hygiene|en haccp|pour l hygiene)$/,
    () => "le haccp est a jour",
  ],
  [
    /^(?:combien de fois )(?:le |les |un |mon )(?:frigos?|congelateurs?|chambres? froides?) (?:a|ont) (?:depasse|ete trop chauds?|ete hors limites?)( (?:ce mois(?: ci)?|cette semaine|le mois dernier|la semaine derniere|cette annee))?$/,
    (m) => `quel frigo a eu le plus de releves hors limites${m[1] ?? " ce mois ci"}`,
  ],
  [
    /^(?:quelle est )?(?:la )?temperature moyenne (?:du |de la |des |de l )((?:[a-z]+ ){0,3}[a-z]+?)( (?:ce mois(?: ci)?|cette semaine|le mois dernier|la semaine derniere))?$/,
    (m) => `la moyenne des temperatures du ${m[1]}${m[2] ?? " ce mois ci"}`,
  ],
  [/^(?:les |un |le )?rappels? (?:de |du )?produits? en cours$/, () => "les produits rappeles"],
  // Tour 142 (C01-536)
  [
    /^(?:le |un )?refroidissement (?:(?:de |du |des )(?:la |le |les )?[a-z]+ )?(?:est |etait |a ete )?(?:trop (?:long|lent)|a (?:pris|dure|mis) (?:trop de temps|trop longtemps|[3-9] ?h(?:eures?)?))$|^(?:la |le |les |mon |ma )[a-z]+ (?:a|ont) mis (?:trop de temps|trop longtemps|[3-9] ?h(?:eures?)?) (?:a|pour) refroidir$/,
    () => "le plat n est pas descendu sous 10 en 2 h",
  ],
  [
    /^(?:il y a |on a |j ai )?(?:les |des )?cartons? (?:sales? )?(?:dans (?:la |le )|en |au )(?:chambre froide|frigo)$|^(?:ranger |mettre |il y a |on a )?(?:la |de la |du |le )?(?:viande|poisson|poulet|volaille) crue? (?:est )?(?:au dessus|avec|a cote) (?:des|du|de la|les|le|la) (?:desserts?|plats? cuits?|charcuterie|salades?|patisseries?|gateaux?|legumes?)$|^(?:la |le |de la |du )?(?:viande|poisson|poulet|volaille) (?:est |etait )?(?:rangee? |posee? |stockee? )?au dessus (?:des|du|de la) (?:desserts?|plats? cuits?|charcuterie|salades?|patisseries?|gateaux?|legumes?)$/,
    () => "comment ranger la chambre froide",
  ],
  [
    /^(?:la |ma |une |les |mes )?planches?(?: a decouper)? (?:est |sont )?(?:toutes? |tres |trop )?(?:abimee?s?|rayee?s?|usee?s?|fendue?s?|creusee?s?)$/,
    () => "changer les planches a decouper",
  ],
  [/^(?:la |une )?livraison (?:est )?(?:arrivee |recue )?sans etiquettes?$/, () => "un produit livre sans etiquette"],
  // Tour 142 (C01-535)
  [
    /^(?:(?:je |on )?(?:peux|peut)(?: on| je)? )?(?:antidater|remplir|saisir|noter|faire|rattraper|completer) (?:un |les |le |mes |des )releves? (?:d hier|d avant hier|en retard|oublies?|de la veille|apres coup|manquants?)$|^(?:(?:je |on )?(?:peux|peut)(?: on)? )?antidater (?:un |les |le |mes |des )releves?$/,
    () => "comment rattraper un releve oublie",
  ],
  [
    /^(?:la |ma |le |mon )(?:sonde|thermometre) (?:est |a )(?:tombee?|ete lavee?|pris (?:un choc|l eau))(?: (?:par terre|dans l eau|au sol))?$/,
    () => "comment verifier qu un thermometre est juste",
  ],
  [
    /^quand (?:est ce qu |a t )?on a (?:nettoye|lave|desinfecte|fait) (?:la |le |les |l )(machine a (?:glace|glacons|chantilly))$/,
    (m) => `quand a ete nettoyee la ${m[1]}`,
  ],
  [
    /^(?:c est )?(?:quel|le) lot (?:de |du |d )([a-z]+) (?:qu )?on utilise(?: en ce moment)?$/,
    (m) => `le lot de la ${m[1]}`,
  ],
  // Tour 142 (C01-534)
  [
    /^(?:j ai|on a) (?:sorti|laisse) (?:le |la |les |du |de la )(beurre|creme|lait|viande|poisson|poulet|jambon|fromage|mayonnaise|steaks?|saumon)(?: dehors)? (?:ce matin|ce midi|hier|hier soir|cette nuit|il y a \d+ ?(?:h|heures?))$/,
    (m) => `la ${m[1]} est restee dehors`,
  ],
  [
    /^(?:le )?buffet(?: du (?:brunch|matin|midi|petit dejeuner))? combien de temps$|^combien de temps (?:pour |dure )?(?:un |le )buffet$/,
    () => "combien de temps laisser un plat dehors",
  ],
  [
    /^((?:le |la |les |mon |ma |mes )(?:riz|soupe|sauce|puree|gratin|pates|plats?|blanquette|ragout|legumes|frites)(?: [a-z]+)? (?:est|sont) a [23]\d)( depuis .*)?$/,
    (m) => `${m[1]} degres${m[2] ?? ""}`,
  ],
  [
    /^(?:la |le |les |du |de la )((?:viande hachee|viande|poisson|volaille|poulet|saumon|lait|creme|surgele)s?) (?:est |sont |etait |etaient )?a ((?:moins )?\d{1,2}(?:,\d)?)(?: degres?)? a (?:la livraison|la reception|l arrivee)$/,
    (m) => `${m[1]} a ${m[2]} degres a la livraison`,
  ],
  [
    /^(?:la |le |les |l )([a-z]+(?: [a-z]+)?) (?:est |sont )?(?:restee?s?|oubliee?s?|laissee?s?) dans (?:le |la )(?:camion|camionnette|voiture|coffre)$/,
    (m) => `la ${m[1]} est restee dehors`,
  ],
  [
    /^(?:le |les |mes |l )(?:plats?|assiettes?|frites|soupe) (?:est |sont |arrive |arrivent )(?:tiedes?|froides?|froids?)$/,
    () => "a quelle temperature servir un plat chaud",
  ],
  [
    /^(?:le |les )poissons? a(?:vait)? (?:des |les )?yeux (?:ternes?|enfonces?|blancs?|voiles?|creux)$/,
    () => "le poisson sent fort",
  ],
  [
    /^(?:la |le |les |il y a des betes dans (?:la |le |les ))(farine|riz|pates|semoule|sucre)(?: (?:a|ont) des (?:betes?|vers|insectes?))$|^il y a des (?:petites )?betes dans (?:la |le |les )(farine|riz|pates|semoule|sucre)$/,
    (m) => `il y a des insectes dans la ${m[1] ?? m[2]}`,
  ],
  [
    /^(?:la |le |les |l )([a-z]+) (?:est |sont )moisie?s? (?:on |je |faut il |il faut )(?:peut |peux )?(?:enleve|enlever|retire|retirer|coupe|couper|gratte|gratter) (?:le dessus|la partie|le morceau|le bord|juste le dessus)$/,
    (m) => `la ${m[1]} est moisie`,
  ],
  [
    /^(?:on peut |je peux |peut on )garder (?:la |le |les |du |une? )(bouillon|fond|mayo|mayonnaise|sauce|soupe|creme|puree|vinaigrette)(?: maison)? (?:une semaine|\d+ jours?|deux jours|trois jours|plusieurs jours)$|^(?:la |le )(mayo|mayonnaise|sauce|creme|bouillon|vinaigrette) (?:maison )?(?:du matin|du midi) (?:pour le|le) soir$/,
    (m) => `combien de temps se garde une ${(m[1] ?? m[2]!).replace(/^mayo$/, "mayonnaise")} maison`,
  ],
  // Tour 141 (C01-533)
  [
    /^(?:quel est (?:le )?|c est quoi le |combien de )?temps (?:de contact|de pause|d action) (?:du|pour le|d un) (?:desinfectant|produit(?: desinfectant)?)$|^comment (?:je |on |bien )?desinfect\w+ (?:la |une |les |le |un )?(?:planches?|couteaux?|plans? de travail|surfaces?)$|^nettoyer (?:puis|ou|et) desinfecter$/,
    () => "comment utiliser un desinfectant",
  ],
  [
    /^(?:les )?couteaux? de couleurs?$|^(?:la )?couleur des (?:couteaux?|planches?)$/,
    () => "quelle planche pour le poisson",
  ],
  [
    /^(?:est ce que )?(?:je|on) (?:peux|peut|dois|doit) (?:valider|signer) (?:le |mon |notre )?(?:pms|plan de maitrise(?: sanitaire)?)$/,
    () => "comment valider le pms",
  ],
  [/^(?:une )?etiquettes? pour (?:la |le |les |l )[a-z]+(?: [a-z]+){0,2}$/, () => "comment imprimer une etiquette"],
  [
    /^(?:la |l )(?:date|etiquette|dlc) (?:de |du |des )?(?:la |le |les |l )?(?:[a-z]+ ){0,3}(?:est |s est )?(?:effacee?|illisible|decollee?|partie|mouillee)$/,
    () => "la date de l etiquette est effacee",
  ],
  [
    /^(?:on |je )?(?:stocke|range|met|mets) (?:les )?(?:cartons?|bouteilles?(?: d eau)?|packs?(?: d eau)?) (?:ou|par terre|au sol)$|^les (?:bouteilles?|packs?|sacs?|caisses?)(?: d eau| de boissons?| de farine)? (?:par terre|au sol)$/,
    () => "les cartons par terre",
  ],
  [
    /^(?:on a |j ai )(?:eu )?(?:un |le )?controle(?: (?:d )?(?:hygiene|sanitaire))? (?:ce matin|hier|aujourd hui|cette semaine)(?: (?:je|on) fais? quoi)?$/,
    () => "que faire apres un controle d hygiene",
  ],
  [
    /^(?:c est quoi |quelle est )la temperature (?:de |d |du |pour )(?:la |une |un )?(?:salade composee|sandwichs?|quiche froide|plat prepare|entree froide)$/,
    () => "quelle temperature pour un plat prepare",
  ],
  // Tour 140 (C01-531) : « Aucun produit sous son minimum » ou les avis clients répondaient à une alerte sanitaire.
  [
    /^(?:j ai|on a|il (?:me |nous )?reste) (?:du |de la |des |de l |un |une )(?!(?:clients?|clientes?|employee?s?|salariee?s?|serveu\w+|cuisini\w+|fournisseurs?|livreurs?|candidat\w*|extras?|apprentie?s?|plongeu\w+|collegues?|chefs?|equipier\w*|personnes?|gens|messieurs|monsieur|dames?|numeros?) )([a-z]+(?: [a-z]+){0,2}) rappelee?s?$/,
    () => "que faire d un lot rappele",
  ],
  [
    /^(?:verifie|regarde|controle)(?: moi)? (?:les |s il y a (?:des |un )?)rappels?(?: (?:de )?produits?)?$/,
    () => "les produits rappeles",
  ],
  [
    /^(?:on a eu |j ai eu |c etait )?(?:quelle|quel) (?:note|resultat|niveau) (?:au|du|a notre|a mon|pour le) (?:dernier )?controle(?: sanitaire| d hygiene)?$/,
    () => "quel est notre niveau alim confiance",
  ],
  [
    /^(?:qu est ce que je|je|on|que) (?:dis|dit|reponds|repond|montre)(?: quoi)? (?:au|a l|a un) (?:controleur|inspecteur)$/,
    () => "le controleur arrive je fais quoi",
  ],
  [
    /^(?:resume|resumer|bilan|resume moi)(?: de)? (?:la |cette )(semaine|journee) (?:en |d |de |du )?(?:hygiene|haccp)$/,
    (m) => (m[1] === "semaine" ? "le bilan haccp de cette semaine" : "le bilan haccp d aujourd hui"),
  ],
  [
    /^(?:date du |quand est le |c est quand le )?dernier(?:e)? etalonnage (?:du |des |de nos )thermometres?$/,
    () => "quels thermometres sont a verifier",
  ],
  [
    /^(?:combien de fois|quand) (?:le |la |les )(?:frigos?|congelateurs?|chambres? froides?|vitrines?)(?: [a-z]+){0,2} (?:a|ont|est|sont) (?:depasse|ete trop chaude?s?|ete hors limites?)$/,
    () => "quel frigo a eu le plus de releves hors limites ce mois ci",
  ],
  [
    /^combien (?:on a|a t on|j ai) jete (?:de |des )?produits? perimee?s? ((?:cette|ce|la|le|hier|aujourd)(?: [a-z]+){0,2})$/,
    (m) => `qu est ce qu on a jete ${m[1]}`,
  ],
  [
    /^quand (?:refaire|renouveler|repasser) (?:la |les )?formations? (?:a l |d )?hygiene$/,
    () => "qui est forme a l hygiene",
  ],
  // Tour 139 (C01-527)
  [
    /^(?:on fait |il faut faire |faire )(?:les |des |une )analyses? (?:du labo(?:ratoire)? )?(?:tous les combien|combien de fois(?: par an)?|quand)$|^(?:les )?analyses? (?:du labo(?:ratoire)? )?(?:c est )?tous les combien$/,
    () => "quand est la prochaine analyse",
  ],
  [
    /^(?:le |les )?(?:resultats?|analyses?) (?:du |de |d )?(?:labo(?:ratoire)?|analyses?) (?:est|sont) (?:mauvais\w*|pas bons?|pas bonnes?|non conformes?|positifs?|positives?)$|^(?:le )?labo(?:ratoire)? (?:a )?dit (?:que c est )?(?:non conforme|pas bon|pas conforme|mauvais)$/,
    () => "que faire apres un resultat non conforme",
  ],
  [
    /^combien de temps (?:un plat|les plats|la nourriture|on (?:peut )?gard\w+ (?:un plat|les plats)) (?:reste(?:nt)? |peut rester |peuvent rester )?(?:au )?chauds?(?: (?:au|sur le|dans le) buffet)?$/,
    () => "maintien au chaud temperature",
  ],
  [
    /^(?:je|on) (?:remets?|rechauffe|remonte) (?:au chaud |les plats |un plat )?a combien(?: de degres?)?$/,
    () => "comment rechauffer un plat",
  ],
  [
    /^(?:on a |j ai )oublie (?:de |d )(?:noter|enregistrer|controler) (?:une|la) (?:livraison|reception)$/,
    () => "comment noter une livraison",
  ],
  [
    /^(?:(?:l |le |la )?(?:internet|wi ?fi|reseau|box) (?:ne |n )?(?:marche|fonctionne|est) (?:pas|plus|coupe|en panne) )?(?:et )?(?:je|on) (?:peux|peut) (?:faire|noter|continuer) (?:l hygiene|le haccp|les releves|les controles)(?: (?:sans (?:internet|wi ?fi|reseau)|hors ligne))$|^(?:l |le |la )?(?:internet|wi ?fi|reseau|box) (?:ne |n )?(?:marche|fonctionne|est) (?:pas|plus|coupe|en panne) (?:et )?(?:je|on) (?:peux|peut) (?:faire|noter|continuer) (?:l hygiene|le haccp|les releves|les controles)$/,
    () => "comment faire un releve sans reseau",
  ],
  [
    /^(?:montre|affiche|donne)(?: (?:moi|nous))? (?:les |mes |nos )(?:releves|temperatures)$/,
    () => "quelle temperature ce matin",
  ],
  [
    /^combien de (?:releves|temperatures) (?:est ce qu )?(?:on a|a t on|j ai|ont ete) (?:faite?s?|pris\w*|notee?s?|relevee?s?) ((?:hier|aujourd|ce|cette|le|la|en)(?: [a-z0-9]+){0,3})$/,
    (m) => `les releves ${m[1]}`,
  ],
  [
    /^(?:je|on|il|elle) (?:tousse|eternue|ai la creve|a la creve|suis malade|est malade)(?: et)? (?:je|on|il|elle) (?:peux|peut) (?:travailler|cuisiner|venir)$/,
    () => "un cuisinier malade peut il travailler",
  ],
  [
    /^(?:comment )?(?:supprimer|enlever|retirer|effacer) (?:un|le|ce|mon) (?:frigo|congelateur|chambre froide)$/,
    () => "comment retirer un frigo",
  ],
  [
    /^(?:on peut |je peux |peut on )(?:relever les temperatures|faire (?:l hygiene|les releves|le haccp)) (?:sans (?:la )?tablette|sur (?:mon|le|un) telephone)$/,
    () => "comment relever les temperatures",
  ],
  [/^(?:un |une )?client(?:e|s|es)? (?:est |arrive |vient )?avec (?:un |son )chien$/, () => "on peut refuser un chien"],
  [
    /^quelle temperature (?:pour )?(?:l eau (?:de|du) (?:la )?(?:vaisselle|lave vaisselle)|(?:laver|lavage) (?:de )?la vaisselle)$/,
    () => "temperature du lave vaisselle",
  ],
  // « Poisson » est une catégorie de réception, pas le nom d'un article : le fournisseur est dans la liste des réceptions.
  [
    /^(?:(?:le |la |les )(poisson|viande|volaille|fruits de mer|charcuterie|surgeles?|cremerie) (?:vient|viennent|provient|proviennent) (?:de quel fournisseur|de chez qui|d ou)|d ou (?:vient|viennent) (?:le |la |les )(poisson|viande|volaille|fruits de mer|charcuterie|surgeles?|cremerie))$/,
    (m) => `les receptions de ${m[1] ?? m[2]}`,
  ],
  [
    /^(?:le |la |les )(poisson|viande|volaille|charcuterie|surgeles?) (?:de |d )(ce matin|hier|aujourd hui) (?:est |sont |a ete |ont ete )(?:bien )?(?:tracee?s?|enregistree?s?|controlee?s?|notee?s?)$/,
    (m) => `les receptions de ${m[1]} ${m[2]}`,
  ],
  [
    /^(?:quelles? (?:sont |etaient )?)?les temperatures les plus (hautes|basses|elevees|froides|chaudes)(?: (?:de )?((?:ce|cette|hier|aujourd|la|le)(?: [a-z]+){0,2}))?$/,
    (m) => `la temperature la plus ${/^[bf]/.test(m[1]!) ? "basse" : "haute"}${m[2] ? ` ${m[2]}` : ""}`,
  ],
  // La journée HACCP finit à 4 h : la nuit passée est notée sur la veille.
  [
    /^(?:les |quels )?(?:releves|temperatures) (?:de |pendant )?(?:cette nuit|la nuit derniere)$/,
    () => "les releves d hier",
  ],
  // Le plan porte le poste et la date due ; le nom de la personne reste dans l'historique.
  [
    /^c est (?:a|au tour de) qui de (?:nettoyer|laver) (?:le |la |les |l )(?!hottes?$|mains?$|vaisselle$|friteuses?$)([a-z]{3,}(?: [a-z]+)?)$|^(?:le )?nettoyage (?:de |du |des )(?:la |l )?(plonge|cuisine|salle|reserve|bar|chambre froide)$/,
    (m) => `le nettoyage de la ${m[1] ?? m[2]} est fait`,
  ],
  [
    /^(?:c est )?(?:affiche |range |ou est )?(?:ou |quel est )?(?:est )?(?:affiche )?(?:le |notre )?plan de nettoyage(?: (?:est|se trouve))?(?: (?:affiche |range )?ou)?$/,
    () => "quels nettoyages restent a faire",
  ],
  // Tour 138 (C01-526)
  [
    /^(?:est ce qu |on met |il faut mettre |faut il mettre )?(?:les )?oeufs (?:(?:vont|se gardent|se rangent|se mettent) )?(?:au|dans le) (?:frigo|refrigerateur|frais)(?: ou (?:pas|non|dehors|a temperature ambiante))?$/,
    () => "ranger les oeufs",
  ],
  [
    /^combien de (?:temps|jours) apres (?:l )?ouverture (?:pour |de )?(?:la |le |les |une? |du |de la )?([a-z]+)$/,
    (m) => `combien de temps se garde ${m[1]} ouvert`,
  ],
  [
    /^comment (?:on |je |faut il |bien )?(?:range|ranger) (?:le |un |mon |les )?(?:frigos?|chambres? froides?)$/,
    () => "ou ranger la viande dans le frigo",
  ],
  [/^(?:la )?tracabilite (?:de la |des )viandes? bovines?$/, () => "origine de la viande sur la carte"],
  // Tour 136 : ces questions donnaient les avis clients, les ventes, les tâches du jour ou « je n'ai pas compris » (C01-520).
  // La « note d'hygiène » est celle que l'État publie ; le « score HACCP » est l'état de préparation au contrôle.
  [/^(?:quelle est |c est quoi )?(?:la |ma |notre )?note d hygiene$/, () => "quel est notre niveau alim confiance"],
  [
    /^(?:quelle? est |c est quoi )?(?:la |ma |notre |mon |le )?(?:note haccp|score (?:haccp|d hygiene|hygiene))$/,
    () => "on est pret pour un controle",
  ],
  [
    /^(?:la |quelle (?:est|etait) la )?derniere (?:livraison|reception) refusee$/,
    () => "quelles livraisons ont ete refusees",
  ],
  [
    /^(?:quel est )?(?:le )?(?:nombre d |combien d )ecarts (?:par|pour chaque) (?:frigos?|appareils?|congelateurs?)$/,
    () => "quel frigo a eu le plus de releves hors limites",
  ],
  [
    /^quels? jours? (?:est ce qu )?(?:(?:on|j) (?:a|ai) le plus d oublis?|on oublie le plus)(?: en haccp| d hygiene)?$/,
    () => "quels jours on a oublie les releves",
  ],
  [
    /^qui (?:a|ont) (?:acces|droit) (?:au|a la|aux) (?:haccp|cuisine numerique|releves|tablette(?: haccp)?)$/,
    () => "qui a acces a altair",
  ],
  [
    /^qui (?:a |n a pas |doit )(?:signer?|valider?) (?:le |notre )?(?:pms|plan de maitrise(?: sanitaire)?|plan haccp)$/,
    () => "le pms est il valide",
  ],
  [
    /^(?:la |le |les |l )([a-z]{3,}(?: [a-z]+)?) (?:vient|viennent|provient|proviennent) (?:de quel fournisseur|de chez qui|d ou)$/,
    (m) => `quel fournisseur a livre la ${m[1]}`,
  ],
  [
    /^(?:on a |j ai )?(?:perdu |ou est )(?:le |notre )?(?:carnet|cahier|registre|classeur) (?:de |du )(?:nettoyage|haccp|temperatures?)$/,
    () => "ou est le dossier haccp",
  ],
  [
    /^(?:imprimer|exporter|telecharger) (?:le |notre )?(?:carnet|cahier|registre) (?:de |du )nettoyage$/,
    () => "ou est le dossier haccp",
  ],
  [/^(?:le |notre )?(?:carnet|cahier) (?:de |du )nettoyage$/, () => "les nettoyages des 7 derniers jours"],
  [/^(?:on a |j ai )?combien de sondes(?: (?:on a|j ai|connectees?))?$/, () => "combien de sondes sont muettes"],
  [
    /^combien (?:de |d )(frigos?|congelateurs?|chambres? froides?|vitrines?)(?: (?:on a|j ai|a t on|ai je|y a t il))?$/,
    (m) => `on a combien de ${m[1]}`,
  ],
  // Tour 133 : la consigne ou le registre existait, la question donnait les charges, les points de gestion ou rien (C01-513).
  [
    /^(?:j ai |on a |il a )(?:utilise|pris|garde) (?:le |la )?meme (?:couteau|planche|pince) pour (?:le |la |les )(?:poulet|volaille|viande|poisson)(?: crue?)? et (?:le |la |les )(?:salades?|legumes?|crudites?|pain|fromages?|dessert)$/,
    () => "la viande crue a touche la salade",
  ],
  // Retour du contre-audit : le couteau du cru nommé après l'aliment (C01-514).
  [
    /^(?:j ai |on a |il a |elle a )(?:coupe|tranche|prepare|servi) (?:le |la |les |du |de la |des )(?:pain|salades?|legumes?|crudites?|fromages?|fruits?|tomates?|desserts?) (?:avec|sur) (?:le |la )(?:meme )?(?:couteau|planche|pince) (?:du |de la |des |que le |que la |a )(?:poulet|volailles?|viandes?|poissons?)(?: crue?s?)?$/,
    () => "la viande crue a touche la salade",
  ],
  [
    /^(?:a )?(?:quelle )?(?:temperature )?(?:combien de temps en |de |en |pour )?(?:la |le |un |une )?(?:liaison chaude|bain marie)(?: a quelle temperature| combien de degres)?$/,
    () => "a quelle temperature garder un plat chaud",
  ],
  [
    /^(?:combien de (?:jours?|temps) (?:pour |se garde |je garde |garder )(?:la |le |une? )?|quelle (?:date|dlc) (?:je mets?|mettre|on met) (?:sur|pour) (?:la |le |une? |ma )?|quelle dlc pour (?:la |le |une? |ma )?)([a-z]+) maison$/,
    (m) => `combien de temps se garde une ${m[1]} maison`,
  ],
  [
    new RegExp(
      `^(?:(?:montre|donne|affiche)(?: moi)? |liste )?(?:quels |les |des )?ecarts (?:(?:notes?|constates?|releves?) )?(?:de |d )?(${QUAND.slice(1, -1)})$`,
    ),
    (m) => `combien d ecarts ${m[1]}`,
  ],
  [
    /^(?:(?:la |les |quand (?:est |a eu lieu )?(?:la )?)?(derniere?s?|prochaine?) )?(?:l )?analyses? (?:de l eau|d eau|de surfaces?)$/,
    (m) => (m[1]?.startsWith("proch") ? "quand est la prochaine analyse" : "les dernieres analyses"),
  ],
  [
    /^(?:a quelles? heures? (?:faut il |il faut |on doit |je dois |est ce qu on doit )?|qui (?:doit|peut) )(?:faire|prendre|relever|noter) les (?:releves?|temperatures?)(?: de temperatures?)?$/,
    () => "combien de releves par jour",
  ],
  [
    /^(?:le |la |les |l )([a-z]+(?: [a-z]+)?) (?:maison )?(?:ca |cela )?se garde(?:nt)?(?: (?:combien|combien de temps|longtemps))?$|^(?:est ce qu )?on peut garder (?:la |le |les )(vinaigrette|sauce|mayonnaise|creme|mousse|tiramisu|puree|soupe|farce)$/,
    (m) => `combien de temps se garde une ${m[1]?.replace(/ maison$/, "") ?? m[2]} maison`,
  ],
  [
    /^(?:le |la |les |du |de la |des )(riz|pates|puree|legumes?|soupe|viande|poulet|frites)(?: cuite?s?)? d hier$/,
    (m) => `on peut servir le ${m[1]} d hier`,
  ],
  // Le nom de la personne reste dans l'historique : la réponse donne le dernier nettoyage de ce poste.
  [
    /^qui (?:a|avait) (?:nettoye|lave|desinfecte) (?:le |la |les |l )(?!hottes?$|mains?$|friteuses?$|.* (?:hier|aujourd hui|matin|midi|soir|semaine|mois|derniere?|ci|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$)([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `quand on a nettoye les ${m[1]}`,
  ],
  // Tour 132 : ces questions donnaient les ventes, les tâches du jour ou « je n'ai pas compris » (C01-510).
  [
    /^(?:(?:quels? |quelles? |les |combien de )?(?:releves?(?: de temperatures?)?|temperatures?) (?:(?:ont ete|sont|etaient|on a|a t on) )?(?:oubliee?s?|manquee?s?|manquante?s?|ratee?s?|pas (?:ete )?(?:faits?|faites?|prises?|notees?))) (cette semaine|ce mois(?: ci)?|le mois dernier)$/,
    (m) => `on a oublie les releves ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:la |ma |notre |le |mon )?(?:sonde|thermometre) (?:affiche|indique|donne|dit|marque|raconte) (?:n importe quoi|des betises|(?:une |des )?(?:mauvaise|fausse)s? temperatures?)$/,
    () => "la sonde est fausse",
  ],
  [
    /^(?:est ce que )?tout est (?:fait|bon|ok) (?:pour|avant) (?:ce soir|la fermeture|de fermer|aujourd hui)$/,
    () => "que reste t il a faire en haccp aujourd hui",
  ],
  [
    /^(?:quand (?:est ce qu )?(?:on a|a t on) fait (?:les |le )(vitres|sols?|murs|joints|plafonds?)|(?:on a|a t on) fait (?:les |le )(vitres|sols?|murs|joints|plafonds?) (?:quand|la derniere fois))$/,
    (m) => `quand on a nettoye les ${m[1] ?? m[2]}`,
  ],
  [
    /^quand (?:nettoyer|laver) (?:le |la |les |l )(?!mains?$|lave mains?$|frigos?$)([a-z]+(?: [a-z]+){0,2})$|^nettoyage (?:des |du |de la )(?!mains?$|hottes? )([a-z]+(?: [a-z]+)?) a quelle frequence$/,
    (m) => `a quelle frequence nettoyer les ${m[1] ?? m[2]}`,
  ],
  [
    /^(?:le |notre )?(?:ballon(?: d eau chaude)?|cumulus|chauffe eau) (?:est |a ete )?(?:perce|creve|fissure|hs|mort)$/,
    () => "le ballon d eau chaude fuit",
  ],
  [
    /^(?:le |notre |mon )?(?:registre|historique|suivi) (?:de |du |des |d )(?:nettoyages?|menage)$/,
    () => "les nettoyages des 7 derniers jours",
  ],
  [
    /^combien d huile (?:on a|a t on) changee?( cette semaine| ce mois(?: ci)?| le mois dernier)?$/,
    (m) => `combien de fois on a change l huile${m[1] ?? ""}`,
  ],
  [/^(?:je n ai|j ai|on n a|on a) (?:pas|plus) (?:de |d )(?:sonde|thermometre)$/, () => "le thermometre est faux"],
  [
    /^(?:ou (?:est ce qu(?:e|on)? )?(?:je|on) (?:note|rentre|saisis?|mets?|met|ecris?|ecrit) les temperatures?)$/,
    () => "comment noter une temperature",
  ],
  [
    /^quand (?:est ce qu )?(?:on a|a t on) eu (?:un |le |notre )?(?:dernier )?controle(?: (?:pour )?la derniere fois)?$/,
    () => "quel est notre niveau alim confiance",
  ],
  [
    /^(?:il manque quoi|qu est ce qu il manque|que manque t il) (?:dans|au|sur) (?:le |mon |notre )?dossier(?: haccp| d hygiene)?$/,
    () => "on est pret pour un controle",
  ],
  [
    new RegExp(`^combien (?:de photos )?d etiquettes? (?:(?:on a|a t on) )?(?:(?:faites?|imprimees?) )?${QUAND}$`),
    (m) => `les etiquettes faites ${m[1]}`,
  ],
  [
    /^(?:est ce qu )?(?:on a|il y a|y a t il) des allergenes (?:dans|a|sur) (?:le menu|la carte|nos plats|les plats)$/,
    () => "la liste des allergenes",
  ],
  [
    /^(?:le |notre |mon )?plan de nettoyage$|^(?:quels? |les )?nettoyages? (?:restent|restants?|a faire) cette semaine$/,
    () => "quels nettoyages restent a faire",
  ],
  // Tour 130 : ces questions donnaient le stock, le planning, les charges, la rentabilité ou la liste des écarts (C01-507).
  [
    /^(?:si )?(?:on est|je suis|nous sommes) controlee?s? (?:demain|aujourd hui|cette semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:qu est ce qui|quoi|il) (?:me |nous )?manque(?: quoi)?| je suis pret| on est pret)$/,
    () => "on est pret pour un controle",
  ],
  [
    /^(?:quelles? (?:sont les )?|les )?(?:taches?|corvees?) (?:de nettoyages?|de menage) (?:pour |de |d )?(?:ce soir|aujourd hui|ce matin|ce midi)$|^(?:le |quel )?(?:nettoyage|menage) a faire (?:ce soir|aujourd hui)$|^qui est de (?:nettoyage|menage|corvee de nettoyage) (?:ce soir|aujourd hui|ce midi)$/,
    () => "quels nettoyages restent a faire",
  ],
  [
    /^quand (?:est ce qu )?(?:a t on|on a) (?:controle|note|verifie) (?:les |la |une )(?:livraisons?|receptions?)(?: (?:pour )?la derniere fois)?$/,
    () => "les dernieres receptions",
  ],
  [
    /^(?:est ce que )?(?:le |la |les )(poissons?|viandes?|volailles?) (?:de |d )(?:ce matin|aujourd hui|hier) (?:etaient|etait|est|sont) (?:(?:bien|assez) )?(?:frais|fraiche?s?|froide?s?|bon(?:ne)?s?)$/,
    (m) => `les dernieres receptions de ${m[1]}`,
  ],
  [
    /^(?:quels? )?plats? (?:(?:on a|a t on|ont ete) )controlee?s? (?:a |ce )?(?:midi|matin|soir|aujourd hui)$/,
    () => "les controles de plats d aujourd hui",
  ],
  [
    /^(?:il me faut |je veux |montre(?: moi)? |donne(?: moi)? )?(?:l )?historique des (?:releves de )?temperatures?((?: (?:de |d |du |en ))[a-z0-9]+(?: [a-z0-9]+){0,2})$/,
    (m) => `les releves de temperature${m[1]}`,
  ],
  // Sans date, « température minimale du congélateur » demande la limite : la règle répond (CA01-16).
  [
    new RegExp(
      `^(?:quelle (?:est|etait|a ete) )?(?:la )?temperature (?:(la plus (?:haute|elevee|basse|chaude|froide))|(?:la )?(maxim(?:ale|um))|(?:la )?(?:minimale|minimum)) (?:du |de la |des |dans le |dans la )([a-z]+(?: [a-z]+){0,2}?) (hier|avant hier|cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$`,
    ),
    (m) => `temperature ${m[1] ?? (m[2] ? "la plus haute" : "la plus basse")} du ${m[3]} ${m[4]}`,
  ],
  [
    /^quels? lots? (?:de |d )([a-z]+(?: [a-z]+){0,2}?) (?:(?:on a|a t on|j ai|ai je) )(?:utilise|servi|cuisine|consomme)s?(?: (?:hier|aujourd hui|ce matin|ce midi|ce soir|cette semaine))?$/,
    (m) => `quels lots de ${m[1]} a t on recus`,
  ],
  // Le dégraissage de la hotte est un entretien par une entreprise : son échéance répond déjà.
  [
    /^(?:quand )?(?:la |le |les )(friteuses?|plancha|fours?) (?:a|ont) ete (?:degraissee?s?|detartree?s?|recuree?s?)(?: quand)?$/,
    (m) => `quand la ${m[1]} a ete nettoyee`,
  ],
  [
    /^(?:quelles? )?actions? correctives? (?:pour |avec |si )(?:un |une |le |la |mon |ma )(frigo|congelateur|chambre froide|vitrine) (?:est )?a (moins )?(\d+)(?: degres?)?$/,
    (m) => `mon ${m[1]} est a ${m[2] ?? ""}${m[3]} degres`,
  ],
  // Tour 129 : ces questions donnaient les ventes, des pistes de rentabilité, la règle générale ou les tâches du jour (C01-506).
  [
    new RegExp(
      `^(?:(?:on a |j ai )?refroidi combien de (?:plats?|preparations?|sauces?)|combien de (?:plats?|preparations?|sauces?) (?:on a |a t on |ont ete )?refroidie?s?) ${QUAND}$`,
    ),
    (m) => `les refroidissements ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:la |notre )?cellule (?:de refroidissement )?(?:marche|fonctionne|refroidit)(?: (?:bien|encore|toujours))?$/,
    () => "les refroidissements",
  ],
  [
    /^(?:est ce qu |est ce que )?(?:on a|nous avons|j ai|il y a|y a t il|a t on) (?:eu )?des nuisibles(?: (?:en ce moment|ici|en cuisine))?$/,
    () => "les nuisibles",
  ],
  [
    /^(?:il est ou |ou est )?(?:le )?dossier (?:pour |du |de )(?:le |l |la )?(?:controleurs?|controle|inspecteurs?|inspection|ddpp)(?: (?:il )?est ou)?$/,
    () => "ou est le dossier haccp",
  ],
  [
    new RegExp(
      `^(?:combien de |quelles? |les )?non conformites? (?:a la |a l |des |de la |aux? )(?:livraisons?|receptions?|arrivee)(?: ${QUAND})?$`,
    ),
    (m) => `quelles livraisons ont ete refusees${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    new RegExp(
      `^(?:montre(?: moi)? |affiche |liste )?(?:quels? |les )?(?:ecarts?) (?:(?:ont ete|sont) )?(?:fermee?s?|cloturee?s?|regles?)(?: ${QUAND})?$`,
    ),
    (m) => `les ecarts clos${m[1] ? ` ${m[1]}` : ""}`,
  ],
  // Tour 128 : la réception du matin donnait les ventes du matin, les produits du lendemain l'état du stock (C01-503).
  [
    new RegExp(
      `^(?:combien de |est ce qu |les )?(?:(?:on a|a t on) (?:fait|note|controle) (?:la |les |des )?)?receptions? ${QUAND}$`,
    ),
    (m) => `combien de receptions controlees ${m[1] === "ce midi" ? "ce matin" : m[1]}`,
  ],
  [
    /^(?:a )?quelle temperature (?:pour |de |doit avoir |faut il pour )?(?:la |le |les |une )?(?:soupes?|veloutes?|potages?|sauces? chaudes?|purees?) (?:au|en|pendant le|pour le) service$/,
    () => "a quelle temperature servir un plat chaud",
  ],
  [
    /^(?:quand (?:sont |est ce que )?(?:collectees? |ramassees? )?)?(?:l |les )huiles? usagees?(?: (?:sont|est) (?:collectee?s?|ramassee?s?|enlevee?s?|reprises?)(?: quand| par qui)?)?$/,
    () => "que faire des huiles usagees",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:j ai le droit de |on a le droit de |je peux |on peut |peut on |puis je )(?:resservir|reutiliser|remettre) (?:le |du )pain$/,
    () => "on peut resservir le pain des tables",
  ],
  // Tour 127 : ces questions donnaient les ventes, la rentabilité des plats ou les tâches du jour (C01-501).
  [
    new RegExp(
      `^qui (?:a (?:fait|lave|nettoye)|s est occupe de) (?:le nettoyage de )?(?:la )?(plonge|hotte|friteuse|chambre froide)(?: ${QUAND})?$`,
    ),
    (m) => `qui a nettoye la ${m[1]}${m[2] ? ` ${m[2]}` : ""}`,
  ],
  [
    new RegExp(
      `^quels? (?:plats?|produits?|preparations?|sauces?) (?:refroidissent|ont refroidi|a refroidi) (?:(?:trop|pas assez) )?(?:lentement|vite|mal)(?: ${QUAND})?$`,
    ),
    (m) => `quels refroidissements ont ete rates${m[1] ? ` ${m[1]}` : ""}`,
  ],
  // « d'hygiène » a déjà sa réponse : seul « de l'hygiène » manquait.
  [
    /^(?:le |notre |mon |c est quand )?(?:le )?(?:prochain )?(?:controle|inspection|visite) de l hygiene (?:c est |est |sera |passe )?quand$/,
    () => "le controle d hygiene c est quand",
  ],
  [
    /^(?:combien de|quels?) lots? (?:de |d )(?!.*(?:rappel|expir|perim|depass|ouvert|entame|jete|perdu|controle|recu|livre|vend|stock|bientot|proche))([a-z]+(?: [a-z]+){0,2}?)(?: (?:on a|a t on|avons nous|nous avons|j ai|ai je|avez vous))?$/,
    (m) => `quels lots de ${m[1]} a t on recus`,
  ],
  // Tour 125 : ces questions donnaient les pannes de matériel, les couverts, les ventes ou les tâches du jour (C01-493).
  [
    new RegExp(
      `^(?:quelles? |les |des )?(?:sondes?|capteurs?) (?:(?:est|sont|a ete|ont ete) )?(?:tombee?s? )?(?:en panne|hors service|hs|muettes?)(?: ${QUAND})?$`,
    ),
    () => "les sondes marchent",
  ],
  [
    new RegExp(
      `^(?:combien de |les |quelles |on a eu (?:combien de |des ))(?:pannes?|coupures?) (?:de froid|(?:de |des |du )frigos?)(?: ${QUAND})?$`,
    ),
    (m) => `combien de temps a dure la panne de froid${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    /^(?:on a (?:eu )?|il y a (?:eu )?)?(?:combien d |plus d |moins d )ecarts? (?:\w+ ){0,5}(?:par rapport (?:au|a la)|qu(?:e|au)?|compare (?:au|a la)) (?:le |la )?(?:mois|semaine) (?:dernier|derniere|precedente?|d avant)$/,
    () => "combien d ecarts par mois",
  ],
  [
    /^(?:resume|resumer|bilan|recap\w*|fais(?: moi)? (?:le |un )(?:bilan|resume|point)) ?(?:moi )?(?:de |sur )?(?:l hygiene|la haccp|l haccp|le haccp|haccp|d hygiene) (de la semaine|cette semaine|du mois|ce mois ci|de la semaine derniere|du mois dernier)$/,
    (m) => `bilan haccp ${m[1]}`,
  ],
  [
    new RegExp(
      `^quels? (?:fournisseurs?|livreurs?) (?:me |nous )?(?:livrent?|arrivent?|livre) (?:le plus (?:souvent )?|souvent |toujours )?(?:trop chaud|a mauvaise temperature|hors temperature)(?: ${QUAND})?$`,
    ),
    () => "quelles livraisons ont ete refusees",
  ],
  [
    new RegExp(
      `^(?:combien de |quels? |les )releves? (?:(?:de temperatures? )?(?:(?:etaient|sont|ont ete) )?)(?:en retard|oublies?|manquants?|pas faits?|rates?|manques?) ${PASSE}$`,
    ),
    (m) => `on a oublie les releves ${m[1]}`,
  ],
  [
    new RegExp(
      `^(?:(?:quels? |les )?nettoyages? (?:(?:ont ete|sont|etaient) )?(?:oublies?|manques?|pas faits?|rates?)|quel(?:le)?s? (?:postes?|zones?|surfaces?) (?:est |sont |a ete |ont ete )?(?:le plus (?:souvent )?|souvent )?oubliee?s? (?:au|dans le|pour le) (?:nettoyage|menage))(?: ${QUAND})?$`,
    ),
    (m) => `on a oublie des nettoyages ${m[1] ?? "ce mois ci"}`,
  ],
  [
    /^quel(?:le)?s? (?:frigos?|congelateurs?|chambres? froides?|appareils?) (?:chauffe(?:nt)?|monte(?:nt)?|derape(?:nt)?)(?: (?:le plus|trop|souvent|le plus souvent))?$/,
    () => "quel frigo a eu le plus de releves hors limites",
  ],
  // « On a jeté combien de kilos ? » cherchait des kilos dans les ventes (C01-495).
  [
    new RegExp(`^(?:on a|j ai|l equipe a) jete combien de (?:kilos?|kg|produits?|choses|nourriture)(?: ${QUAND})?$`),
    (m) => `qu est ce qu on a jete${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    new RegExp(
      `^(?:montre(?: moi)? |voir |ou sont )?(?:les |des )?photos? (?:d |des |de l )etiquettes?(?: (?:d |de )?${QUAND})?$`,
    ),
    (m) => `les etiquettes faites${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    /^quand (?:est ce que? )?(?:(?:il )?(?:faut(?: il)?|je dois|on doit|dois je|doit on) )?(?:refaire|revoir|mettre a jour|revalider) (?:le |mon |notre )?(?:pms|plan de maitrise sanitaire)$|^(?:le |mon |notre )?(?:pms|plan de maitrise sanitaire) (?:est |il est )?a (?:refaire|revoir|revalider) quand$/,
    () => "le pms est a jour",
  ],
  [/^qu est ce qui est en cours de decongelation$/, () => "quels produits decongelent"],
  [
    /^(?:est ce que )?(?:la |les |ma |mes |le )?(?:sondes?|thermometres?)(?: de cuisson| a coeur| de cuisine)? (?:est |sont )?(?:bien )?(?:etalonnee?s?|calibree?s?|verifiee?s?)$/,
    () => "quels thermometres sont a verifier",
  ],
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
  // Tour 120 : ces questions donnaient les retards de l'équipe, les tâches du jour ou les pannes (C01-468 à C01-472).
  [
    /^(?:qu est ce que? (?:je|on) (?:dois|doit)|(?:je|on) (?:dois|doit)|il faut) (?:nettoyer|laver) (?:quoi )?(?:encore )?(?:ce soir|aujourd hui|maintenant|ce matin)$|^quel(?:le)?s? (?:zones?|postes?|surfaces?) (?:est|sont) en retard$/,
    () => "quels nettoyages restent a faire",
  ],
  [
    new RegExp(
      `^(?:est ce que )?(?:le |les )?nettoyages? (?:de |d |du )?${PASSE} (?:est|sont|etait|etaient|a ete|ont ete) (?:(?:bien|tous?|tout) )*complete?s?$`,
    ),
    (m) => `on a oublie des nettoyages ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:la |ma |les |mes )?(?:sondes?|capteurs?) (?:du |de la |des |de l |de )[a-z ]+ (?:marche(?:nt)?|fonctionne(?:nt)?|repond(?:ent)?|envoie(?:nt)?)(?: (?:bien|encore|toujours))?$|^(?:(?:quelle est|c est quoi) )?(?:la |les )?(?:piles?|batteries?) (?:de la |des |de mes |du )(?:sondes?|capteurs?)(?: (?:est|sont) (?:faibles?|vides?|bonnes?|a changer))?$/,
    () => "les sondes marchent",
  ],
  [
    /^(?:il y a |y a t il |est ce qu il y a |on a )(?:des |une )?(?:alertes?|problemes?) (?:de |du |sur le |sur les )?(?:froid|frigos?|temperatures?)$/,
    () => "quel frigo a eu le plus de releves hors limites",
  ],
  [
    new RegExp(
      `^(?:qui|quand (?:est ce qu )?on) a (?:ferme|clos|cloture|regle|traite) (?:l |les |le |un |des )ecarts?(?: ${QUAND})?$`,
    ),
    (m) => `les ecarts clos${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    /^(?:les |quels? |combien de )?produits? (?:on a |a t on )?ouverts? (hier|ce matin)$/,
    (m) => `les etiquettes faites ${m[1]}`,
  ],
  [
    new RegExp(
      `^(?:combien de |quels? |les )(?:releves?|temperatures?)(?: de temperatures?)? (?:(?:sont|ont ete|etaient) )?(?:non conformes?|pas conformes?|hors (?:des )?(?:limites?|normes?)|mauvaise?s?)(?: ${QUAND})?$`,
    ),
    (m) => `quel frigo a eu le plus de releves hors limites${m[1] ? ` ${m[1]}` : ""}`,
  ],
  // Tour 121 (C01-479 à C01-482) : tournures relevées par le contre-audit et sur les registres remplis.
  [
    /^(?:les |des |quelles? )?(?:livraisons?|receptions?) (?:refusees?|non conformes?) (?:a cause|pour cause|pour) (?:de |d )?(?:la |une )?(?:mauvaise )?temperatures?$/,
    () => "quelles livraisons ont ete refusees",
  ],
  [
    /^(?:quelles? |des |les )?(?:sondes?|capteurs?) (?:(?:est|sont) )?(?:en panne|hors service|eteinte?s?|hs)$/,
    () => "les sondes marchent",
  ],
  [
    /^(?:est ce qu )?(?:on est|nous sommes|sommes nous|je suis|suis je) (?:bien )?en regle (?:en |cote |pour l |sur l )?(?:hygiene|haccp)$|^(?:quels? |les )?(?:documents?|papiers?) (?:haccp|d hygiene) (?:manquent|manquants?|me manquent|a completer)$/,
    () => "on est pret pour un controle",
  ],
  [
    /^(?:qu est ce qu(?:i a ete| on a)|quoi) (?:deja )?(?:controle|releve|verifie) (aujourd hui|ce matin|ce midi|hier)$/,
    (m) => `combien de controles ${m[1] === "ce midi" ? "ce matin" : m[1]}`,
  ],
  [
    new RegExp(
      `^qui a (?:releve|controle|verifie) (?:le |la |les |l )(?:frigos?|congelateurs?|chambres? froides?)(?: ${QUAND})?$`,
    ),
    (m) => `qui a releve les temperatures${m[1] ? ` ${m[1]}` : ""}`,
  ],
  [
    /^(?:telecharger|imprimer|exporter|sortir) (?:le |mon |les |mes )?(?:dossier|registres?|pdf|releves?) (?:haccp|d hygiene|des temperatures?|de temperatures?)$/,
    () => "ou est le dossier haccp",
  ],
  [/^combien de (?:lots?|pots?) (?:ouverts?|entames?)(?: en ce moment)?$/, () => "combien de produits ouverts"],
  [
    /^(?:quelles? |les )?(?:analyses?|prelevements?) (?:(?:etaient|sont|ont ete) )?(?:mauvaise?s?|non conformes?|pas bonn?e?s?)$/,
    () => "les dernieres analyses conformes",
  ],
  // Tour 119 : « quels rappels sont en cours ? » donnait les contrôles du jour, jamais les produits à retirer (C01-458).
  [
    new RegExp(
      `^(?:est ce qu )?(?:il )?(?:quels? |les |des |combien de |y a t il des |y a des |on a (?:eu )?(?:des |combien de )?)rappels?(?: (?:de |des )?produits?)?(?: (?:sont |officiels? |y a t il |il y a |on a |a t on )*(?:en cours|ouverts?|actifs?|a traiter|non traites?|${QUAND}))?( (?:a|au|chez) (?!(?:faire|envoyer|passer|prevoir|regler|payer|relancer|traiter|venir)(?= |$)).+)?$`,
    ),
    (m) => `quels lots sont rappeles${m[2] ?? ""}`,
  ],
  // « Le contrôle officiel, c'était quand ? » donnait les papiers à déposer (C01-459).
  [
    /^(?=.*(?<= |^)(?:dernier|c etait|etait|date de|a eu lieu|remonte a)(?= |$))(?:c est |c etait )?(?:quand (?:etait |a eu lieu |est |c etait )?)?(?:le |notre |mon )?(?:dernier )?controle (?:officiel|sanitaire|de la ddpp|d hygiene)(?: (?:c etait|c est|etait|date de|a eu lieu|remonte a) quand)?$/,
    () => "quel est notre niveau alim confiance",
  ],
  // « Est-ce que les pièges ont été vérifiés ? » donnait les anomalies de gestion (C01-460).
  [
    /^(?:est ce que )?(?:quand )?(?:les |nos |des )?(?:pieges?|appats?)(?: (?:a |contre les )?(?:rats?|souris|rongeurs?|cafards?|insectes?|mouches?|nuisibles?))? (?:ont|sont|a|est) (?:(?:ete|bien|deja|encore) )*(?:verifiee?s?|controlee?s?|releves?|changee?s?|en place)(?: quand)?$/,
    () => "les nuisibles",
  ],
  // « Combien de personnes sont formées ? » donnait les couverts (C01-461).
  [
    /^combien (?:de |d )(?:personnes?|salaries?|employes?|cuisiniers?|gens) (?:sont |on a |ont ete )?(?:formee?s?|a former)(?: (?:a l |en )?(?:hygiene|haccp))?$/,
    () => "qui est forme a l hygiene",
  ],
  // « Combien de contrôles il reste ? » cherchait un produit du stock (C01-462).
  [
    /^combien de controles (?:(?:il )?(?:me |nous )?reste(?:nt)?(?: t il)?|restants?)(?: a faire)?(?: aujourd hui| ce soir| ce matin)?$/,
    () => "que reste t il a faire en haccp aujourd hui",
  ],
  // « Le HACCP d'hier est complet ? » ne disait pas ce qui manque (C01-463).
  [
    new RegExp(
      `^(?:est ce que )?(?:le |l |les )?(?:haccp|hygiene|controles?(?: haccp| d hygiene)?) (?:de |d |du )?${PASSE} (?:est|sont|etait|etaient|a ete|ont ete) (?:(?:bien|tous?|tout) )*(?:complete?s?|faits?|finis?|remplis?)$|^qu est ce qui n a pas ete (?:fait|note|releve|controle) ${PASSE}$`,
    ),
    (m) => `on a oublie des controles ${m[1] ?? m[2]}`,
  ],
  [
    new RegExp(
      `^(?:a )?quelle heure (?:est ce qu )?(?:on a|a t on|ont ete) (?:fait|pris|note|faits|notes|pris) (?:les )?(?:releves?|temperatures?)(?: de temperatures?)? ${QUAND}$`,
    ),
    // Le mot « température » reste : sans lui, « aujourd'hui » et « ce matin » donnaient les tâches du jour.
    (m) => `les releves de temperature de ${m[1]}`,
  ],
  // « Combien de fois la hotte a été nettoyée ? » récitait la règle (C01-464).
  [
    new RegExp(
      `^combien de fois (?:est ce qu )?(?:on a nettoye (?:le |la |les |l )([a-z]+(?: [a-z]+){0,2}?)|(?:le |la |les |l )([a-z]+(?: [a-z]+){0,2}) (?:a|ont) ete nettoyee?s?)(?: ${QUAND})?$`,
    ),
    (m) => `quand la ${m[1] ?? m[2]} a ete nettoyee`,
  ],
  [
    /^(?:quel jour|quels jours|quand) (?:est ce qu )?(?:on|il faut|on doit|doit on) (?:nettoie|nettoyer|lave|laver) (?:le |la |les |l )([a-z]+(?: [a-z]+){0,2})$/,
    (m) => `a quelle frequence nettoyer les ${m[1]}`,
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
