import { DATE_FINALE, DATE_LONGUE } from "@/lib/ialtair/registres-dates";
/**
 * Questions posées depuis l'appli HACCP sur un registre précis (tour 132) : écarts ouverts, produits entamés à jeter,
 * refroidissements, livraisons refusées, nettoyage du jour, relevés d'une date. Un mot de plus (« bancaire », « comment »)
 * laisse la question aux règles et aux autres sujets.
 */
export type Registre =
  | "ecarts"
  | "clos"
  | "a_relever"
  | "entames"
  | "refroidissements"
  | "refusees"
  | "nettoyage"
  | "nettoyes"
  | "releves"
  | "receptions"
  | "analyses"
  | "personnel"
  | "sondes"
  | "pret"
  | "pms"
  | "thermometres"
  | "listes"
  | "decongelations"
  | "etiquettes"
  | "plats"
  | "malades"
  | "bilan"
  | "oublis"
  | "temoins"
  | "sortis"
  | "a_identifier"
  | "durees"
  | "huiles"
  | "heures"
  | "a_nettoyer"
  | "traces"
  | "groupe";

const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** Une liste, un nombre ou un état demandé, et non un conseil. */
const DEMANDE = mot(
  "quels?|quelles?|combien|liste\\w*|montre\\w*|donne\\w*|affiche\\w*|voir|y a t il|il y a|a t on|on a|avons|ai je|j ai|reste\\w*|est|sont|les|mes|nos|des|le",
);
const CONSEIL = mot(
  "comment|pourquoi|que faire|quoi faire|c est quoi|qu est ce qu(?: une?)?|definition|dois|doit|faut|puis je|peut on|peut|ai je le droit|obligatoires?|combien de temps|quelle duree|quelle temperature|norme|regles?|si|quand|qui|fournisseur (?:qui|le plus)",
);

const REGISTRES: readonly { id: Registre; dit: RegExp; sauf?: RegExp }[] = [
  {
    id: "ecarts",
    dit: mot(
      "actions? correctives?|non conformites?|ecarts? (?:\\w+ ){0,3}(?:ouverte?s?|en cours|en attente|a (?:traiter|cloturer|clore|regler|corriger|valider)|(?:pas|non) (?:\\w+ )?(?:clos|clotures?|traites?|regles?|corriges?))|ecarts? (?:\\w+ ){0,2}(?:haccp|d hygiene|hygiene)|(?:haccp|hygiene) (?:\\w+ ){0,2}ecarts?",
    ),
    sauf: mot(
      "caisses?|prix|stocks?|inventaires?|factures?|ventes?|banque|budgets?|livraisons?|receptions?|fournisseurs?",
    ),
  },
  {
    id: "entames",
    dit: mot(
      "(?:produits?|lots?|preparations?|plats?|etiquettes?|dlc|entames?|entamee?s?|ouverts?) (?:\\w+ ){0,4}(?:perime\\w*|perim\\w*|expir\\w*|a jeter|depassee?s?)|(?:dlc|dates? limites?) (?:\\w+ ){0,3}(?:depassee?s?|aujourd hui|demain|du jour)|(?:produits?|preparations?) (?:\\w+ ){0,2}(?:entamee?s?|ouverte?s?)",
    ),
    sauf: mot(
      "assurances?|contrats?|permis|cartes?|clients?|servir|vendre|manger|utiliser|jette|j ai|congeler|garder|amendes?|risques?",
    ),
  },
  {
    id: "refroidissements",
    dit: mot("refroidissements?"),
    sauf: mot("cellules?|panne|temperatures?|cycles?|methodes?|duree|minutes?|heures?"),
  },
  {
    id: "refusees",
    dit: mot(
      "(?:livraisons?|receptions?|marchandises?|produits?|colis) (?:\\w+ ){0,3}(?:refusee?s?|refuses?|non conformes?|pas conformes?)|(?:refus|refuse) (?:\\w+ ){0,2}(?:livraisons?|receptions?|marchandises?)",
    ),
    sauf: mot("avoirs?|factures?|litiges?|payer|clients?"),
  },
  {
    id: "nettoyage",
    dit: mot(
      "nettoyages? (?:\\w+ ){0,4}(?:faite?s?|finie?s?|terminee?s?|a jour|a faire|en retard|restants?|restent|oublies?|manquants?)|(?:fait|fini|termine) (?:\\w+ ){0,2}nettoyages?|reste\\w* (?:\\w+ ){0,3}nettoyages?|nettoyages? (?:du jour|d aujourd hui|de ce soir)|reste\\w* (?:\\w+ ){0,2}(?:quoi )?(?:a )?nettoyer",
    ),
    sauf: mot("dernier|derniere|depuis|quand|hier|semaine|mois|hottes?|tenues?|tapis|vitres?|prix|coute|societe"),
  },
  {
    id: "releves",
    dit: mot(
      "releves? (?:de |des |du )?(?:temperatures? )?(?:de |d |du |cette |ce |la )*(?:hier|avant hier|semaine\\w*|mois|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\\d+)",
    ),
    sauf: mot(
      "banques?|bancaires?|comptes?|caisses?|heures?|pointages?|compteurs?|eau|gaz|electricite|frigos?|chambres?|congelateurs?|vitrines?|bacs?|manqu\\w*|oubli\\w*|faire|faits?|pas",
    ),
  },
];

/**
 * Tournures de cuisine, entières (tour 135) : « quels produits je dois jeter » a un mot de conseil, mais demande bien une
 * liste. Elles passent avant les autres.
 */
const DATE =
  "(?: (?:aujourd hui|hier|(?:de )?cette annee|(?:de )?l annee(?: derniere| passee)?|en 20\\d\\d|cette semaine|ce mois(?: ci)?|(?:du |le )?mois dernier|(?:de )?la semaine derniere|(?:en |de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)))?";
/** L'appareil froid nommé, puis ce qui lui est arrivé (C01-484). */
const FROID =
  "(?:frigos?|congelateurs?|chambres? froides?|chambres? negatives?|vitrines?|armoires?|appareils?)(?: \\w+){0,3}?";
const HORS_PLAGE = "(?:trop chaude?s?|hors (?:des |de la )?(?:plage|limites?|normes?)|sans froid)";
export const DUREE_FROID = new RegExp(
  `^(?:(?:(?:pendant |depuis )?combien de temps|depuis quand) (?:est ce que )?(?:le |la |l |mon |ma )?(${FROID}) (?:est|a ete|est il|est elle|etait)(?: rest\\w+)? ${HORS_PLAGE}|(?:le |la |l |mon |ma )?(${FROID}) est rest\\w+ (?:combien de temps ${HORS_PLAGE}|${HORS_PLAGE} combien de temps)|(?:en |pendant )?combien de temps a dure la (?:derniere )?(?:panne|coupure) (?:de froid|(?:du |de la )(${FROID}))|la (?:derniere )?(?:panne|coupure) (?:de froid|(?:du |de la )(${FROID})) a dure combien de temps|(?:quand )?(?:le |la |l |mon |ma )?(${FROID}) est (?:il |elle )?revenue? (?:a la bonne temperature|dans (?:sa plage|les limites|la plage)|a la normale)(?: quand)?)(?: (?:hier|avant hier|cette nuit|ce matin|cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier))?$`,
);
const DIRECTES: readonly { id: Registre; dit: RegExp; sauf?: RegExp }[] = [
  {
    // « À quelle heure on relève les températures ? » donnait le dernier relevé (C01-547).
    id: "heures",
    dit: /^(?:a )?quelles? heures? (?:(?:faut il|on doit|je dois|doit on|on|je) )?(?:releve?r?|prendre|prend|faire|fait|sont|pour) (?:les |des |le |la )?(?:releves?(?: de)? ?)?(?:temperatures?|frigos?|releves?)$|^(?:les |mes |nos )?(?:heures?|horaires?) (?:des |de |du |de mes )(?:releves?(?: de)? ?)(?:temperatures?)?$/,
  },
  {
    // « Le plan de nettoyage de demain » donnait les contrôles du jour (C01-547).
    id: "a_nettoyer",
    dit: /^(?:quels? (?:sont )?|combien de |les |le |que |quoi |qu est ce qu(?: (?:il faut|on doit|on|il y a a))? )?(?:(?:plan de |plan du )?nettoyages?|(?:(?:doit on|faut il|on|on doit|a) )?(?:nettoyer|nettoie)(?: quoi)?) (?:(?:sont )?prevus? |a faire |(?:pour|de|d) )?(?:apres )?demain$|^les nettoyages prevus (?:pour )?(?:le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
  },
  {
    // « Fais-moi le bilan HACCP du mois » donnait les ventes, « combien de contrôles aujourd'hui » aussi (C01-428).
    id: "bilan",
    dit: /(?<= |^)(?:bilan|resume|point|recap\w*|synthese|compte rendu) (?:de l |du |de |d |sur l )?(?:haccp|hygiene)(?= |$)|^(?:on a (?:fait|note) )?combien de controles(?: haccp| d hygiene)?(?: (?:a t on|on a|avons nous|ont ete))?(?: (?:faits?|notes?))?(?: haccp| en hygiene)? (?:aujourd hui|hier|ce matin|cette semaine|ce mois(?: ci)?|la semaine derniere|le mois dernier|(?:cette|l) annee(?: derniere)?)$/,
    sauf: mot(
      "comment|exemple|modele|imprimer|envoyer|urssaf|caisse|du lundi|recoi\\w*|recevoir|mails?|notifications?|(?:des|re)?activer|arreter|supprimer",
    ),
  },
  {
    // « Combien de temps le frigo est resté trop chaud ? » : la durée à retenir pour garder ou jeter (C01-484).
    id: "durees",
    dit: DUREE_FROID,
  },
  {
    // « Combien d'étiquettes à identifier ? », « quelles étiquettes n'ont pas de lot ? » : les tâches du jour (C01-478).
    id: "a_identifier",
    dit: /^(?:combien d |quelles? |les |des |il y a des )?etiquettes? (?:(?:sont |restent |reste t il )?(?:a (?:identifier|completer)|incompletes?)|(?:n ont|sont|n a) (?:pas )?(?:de |sans )?(?:numero de )?lot|sans (?:numero de )?lot)$/,
  },
  {
    // « Qu'est-ce qu'on a jeté hier ? » ne lisait que les pertes du stock, jamais les produits notés « Jeté » en cuisine (C01-456).
    id: "sortis",
    dit: new RegExp(
      `^(?:qu est ce qu(?: on|e j|e l equipe)? a(?:i)? jete|quels? produits? (?:a|ont|sont|on a) (?:ete )?(?:jetee?s?|notes? (?:jetes?|finis?)|finis?)|(?:combien de|les) (?:produits?|preparations?|etiquettes?) (?:on a |ont ete |notee?s? )?(?:jetee?s?|finie?s?))(?: en cuisine)?${DATE}$`,
    ),
  },
  {
    // « Notre taux de conformité ? » n'était pas compris, « combien de contrôles non conformes » donnait les documents (C01-453).
    id: "bilan",
    dit: new RegExp(
      `^(?:(?:quel est|c est quoi|donne moi) )?(?:notre |mon |le )?taux de (?:non )?conformites?(?: (?:en |d )?(?:haccp|hygiene))?${DATE}$|^combien de controles (?:haccp |d hygiene )?(?:non |pas )conformes?${DATE}$|^(?:est ce qu )?(?:on est|on fait|sommes nous|c est) (?:mieux|pire|moins bien) (?:que le mois dernier |que la semaine derniere )?en (?:hygiene|haccp)(?: que (?:le mois dernier|la semaine derniere))?$`,
    ),
  },
  {
    // « Quels sont les écarts les plus fréquents ? », « combien d'écarts par mois ? » : les ventes ou leurs anomalies (C01-454).
    id: "ecarts",
    dit: /^(?:quels? (?:sont )?(?:les |est l |est le )?|combien d |les |l )(?:types? d )?(?:ecarts?|problemes? d hygiene|non conformites?)(?: (?:haccp|d hygiene))? (?:\w+ ){0,3}(?:(?:les |le )?plus (?:frequente?s?|souvent|courante?s?)(?: (?:cette annee|ce mois(?: ci)?|cette semaine|(?:de |d |en )?(?:l annee|l an|le mois|mois|la semaine|semaine) derniere?|en \d{4}|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)))?|par mois|chaque mois)$/,
    sauf: mot("caisses?|prix|stocks?|ventes?|factures?|budgets?|heures?"),
  },
  {
    // « Quels jours on a oublié les relevés ? » ne donnait que ce qui reste aujourd'hui (C01-432).
    id: "oublis",
    dit: /^(?=.*(?<= )(?:releves?|controles?|nettoyages?|temperatures?|listes?|haccp|hygiene)(?= |$))quels? jours? (?:\w+ ){0,5}(?:oublie\w*|manque\w*|rate\w*|saute\w*|pas (?:ete )?(?:faits?|releves?|notes?))(?= |$)|^(?:est ce qu )?(?:on a|a t on|avons nous|nous avons) (?:oublie|rate|saute|manque) (?:des |les |combien de )(?:releves?|controles?|nettoyages?|temperatures?)(?: \w+)* (?:hier|semaine|mois(?: ci)?|derniere?|jours?)$/,
    sauf: mot("comment|que faire|pointages?|pointer|caisses?|repos|conges?|shifts?|livraisons?"),
  },
  {
    // « Des malades signalés ? » donnait les arrêts de travail (C01-427).
    id: "malades",
    dit: /^(?:(?:est ce qu )?(?:il )?(?:y a t il|y a|on a|a t on|quels?|quelles?|combien de) )?(?:eu )?(?:des |de |d |les )?(?:clients? )?(?:malades|suspicions? d intoxications?|intoxications?(?: alimentaires?)?|tiac) (?:\w+ ){0,2}(?:signalee?s|notee?s|ouvertes?|en cours|declaree?s)$/,
  },
  {
    // « Le dernier écart, c'était quoi ? » donnait les anomalies de ventes (C01-427).
    id: "ecarts",
    dit: /^(?:(?:c est quoi|c etait quoi|quel est|quel etait|montre(?: moi)?) )?(?:le |l )?dernier ecart(?: (?:c etait quoi|c est quoi|note|haccp|d hygiene|ouvert))?$/,
  },
  {
    // « Quels écarts sur les températures ? », « qui traînent depuis plus d'un mois ? » : les anomalies de ventes (C01-435).
    id: "ecarts",
    dit: /^(?:quels? |les |combien d |liste des |des )ecarts? (?:\w+ ){0,4}(?:frigos?|congelateurs?|chambres? froides?|temperatures?|releves?|sondes?|huiles?|friture|friteuses?|nettoyages?|nuisibles?|refroidissements?|thermometres?|rappels?|labo\w*|checklists?|listes? de controle)(?: (?:ce mois(?: ci)?|cette semaine|hier|aujourd hui|la semaine derniere|le mois dernier))?$|^(?:quels? |les |combien d )ecarts? (?:\w+ ){0,3}depuis plus (?:de |d )(?:une? |deux |trois |\d+ )(?:jours?|semaines?|mois)$/,
    // « Écarts de température » : les relevés hors limites, déjà lus dans leur registre.
    sauf: mot("prix|caisses?|stocks?|ventes?|factures?|budgets?|heures?|comment|pourquoi|si|ecarts? de temperatures?"),
  },
  {
    // « Combien de temps en moyenne pour fermer un écart ? » donnait les couverts (C01-435).
    id: "clos",
    dit: /^(?:en )?combien de temps (?:\w+ ){0,6}(?:fermer|clore|cloturer|regler|traiter|corriger) (?:un |les |nos |mes )?ecarts?(?: en moyenne)?$/,
  },
  {
    // Un classement sans date écrite se lit sur 30 jours de relevés, pas sur le seul jour (C01-436).
    id: "releves",
    dit: /^(?:quels? (?:frigos?|appareils?|congelateurs?|equipements?)|quelle chambre froide|quelle vitrine) (?:\w+ ){0,3}le plus (?:de |souvent )(?:\w+ ){0,3}(?:hors (?:des )?(?:limites?|normes?|plage)|non conformes?|trop chaude?s?|en alerte)(?: (?:(?:en |de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|cette annee|l annee derniere|hier|cette semaine|ce mois(?: ci)?|la semaine derniere|le mois dernier))?$/,
  },
  {
    // « Qui doit repasser sa formation hygiène ? » donnait la règle (C01-437).
    id: "personnel",
    dit: /^(?:qui|quels? (?:salaries?|employes?)) (?:doit|doivent|devrait|va devoir) (?:repasser|refaire|renouveler) (?:sa |la |leur |une )?(?:formation|attestation) (?:a l |d |en )?(?:hygiene|haccp)$/,
  },
  {
    id: "refusees",
    dit: /^(?:quels? |les )ecarts? (?:\w+ ){0,4}(?:livraisons?|receptions?|fournisseurs?)$|^(?:quels? fournisseurs?|qui) (?:\w+ ){0,4}(?:refus|non conformites?)(?: (?:hier|cette semaine|ce mois(?: ci)?|la semaine derniere|le mois dernier|cette annee|l annee derniere))?$/,
    sauf: mot("prix|factures?|commandes?|stocks?"),
  },
  {
    // « Les plats témoins d'hier » donnait la règle de la restauration collective, jamais le registre (C01-433).
    id: "temoins",
    dit: /^(?:quels? |les |mes |combien de )plats? temoins? (?:\w+ )*(?:aujourd hui|hier|ce matin|ce midi|semaine|mois|derniere?s?|gardes?|etiquetes?|notes?|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    sauf: mot("comment|faut|dois|doit|jeter|obligatoires?|combien de temps|pourquoi"),
  },
  {
    id: "huiles",
    dit: /^(?:(?:quel est|c est quoi|donne moi) )?(?:le )?taux (?:de |des |en )?composes polaires(?: (?:de l huile|de la friteuse|aujourd hui))?$/,
  },
  {
    id: "listes",
    dit: /^(?:est ce que )?(?:la |les |ma )?listes? (?:d |de )?(?:ouverture|fermeture) (?:\w+ ){0,4}(?:faites?|remplies?|finies?|cochees?)(?: \w+){0,2}$|^qui a (?:fait|rempli|coche) (?:la |ma )?listes? (?:d |de )?(?:ouverture|fermeture)(?: \w+){0,2}$/,
  },
  {
    id: "thermometres",
    dit: /^(?:quand|la derniere fois) (?:\w+ ){0,4}(?:verifie|etalonne|controle) (?:la |le |les |mes |ma |mon )?(?:sondes?|thermometres?)$/,
  },
  {
    id: "analyses",
    dit: /^(?:la |les |est ce que la )?dernieres? analyses? (?:\w+ ){0,2}(?:conformes?|bonnes?|mauvaises?)$/,
  },
  {
    id: "pret",
    dit: /^qu est ce qu\w* (?:l |un |les )?(?:inspecteurs?|inspectrices?|controleurs?) (?:\w+ ){0,3}(?:demander|regarder|controler|verifier|voir)$/,
    sauf: mot("urssaf|travail|fiscal|impots?"),
  },
  {
    id: "entames",
    dit: /^(?:quels? (?:produits?|trucs?|preparations?)|quoi) (?:\w+ ){0,2}jeter en premier$/,
  },
  {
    // « Qui a relevé les températures ce matin ? » répondait « rien ne reste à faire » (C01-429).
    id: "releves",
    dit: /^qui a (?:releve|pris|note|fait) (?:les |des )?(?:releves?(?: de temperatures?)?|temperatures?)(?: (?:ce matin|aujourd hui|hier|ce soir|ce midi))?$/,
  },
  {
    id: "entames",
    dit: /^(?:quels? (?:produits?|trucs?|preparations?)|qu est ce qu(?:e|i| on| il)?|quoi) (?:est ce que )?(?:(?:je|on|nous|il) )?(?:dois|doit|devons|faut|a) (?:\w+ )?jeter(?: (?:aujourd hui|ce soir|demain|maintenant|ce matin))?$|^quoi jeter(?: (?:aujourd hui|ce soir|maintenant))?$|^(?:qu est ce qui|quoi|ce qui) (?:va )?(?:perimer?|expirer?)(?: (?:aujourd hui|demain|bientot|ce soir|ce week end|cette semaine))?$|^(?:est ce qu )?(?:il )?(?:y a t il |y a |on a |j ai |reste t il )(?:des |du |un )?(?:trucs?|produits?|choses?|preparations?) (?:perimee?s?|a jeter|depassee?s?)(?: (?:dans|au|en|aujourd hui|ce soir)(?: \w+){0,4})?$/,
  },
  {
    id: "plats",
    dit: mot(
      "(?:controles?|temperatures?) (?:de |des |du |de la )(?:plats?|cuissons?|remises? en temperature)|remises? en temperature|plats? (?:\\w+ ){0,2}remis en temperature|(?:cuissons?|temperatures? a coeur) (?:\\w+ ){0,2}(?:d |de )?(?:aujourd hui|hier|ce midi|ce matin|cette semaine)",
    ),
    sauf: mot(
      "comment|pourquoi|quelle|combien de temps|norme|regles?|doit|faut|que faire|minimum|maximum|minutes?|heures?|obligatoires?|noter|c est quoi|temoins?|temperatures? de cuisson (?:d|du|de|des|pour)",
    ),
  },
  {
    // « Qui a fait la réception ce matin ? », « combien de livraisons contrôlées ce mois-ci ? » : les commandes attendues (C01-465).
    id: "receptions",
    dit: /^qui a (?:fait|controle|note|verifie) (?:la |les )?receptions?(?: (?:ce matin|aujourd hui|hier|avant hier|ce midi|cette semaine))?$|^combien de (?:livraisons?|receptions?) (?:(?:on a|a t on|ont ete|avons nous) )?(?:controlee?s?|notee?s?|verifiee?s?)(?: (?:ce matin|aujourd hui|hier|cette semaine|ce mois(?: ci)?|la semaine derniere|le mois dernier))?$/,
  },
  {
    id: "receptions",
    dit: /^(?:qui|quels? fournisseurs?) (?:nous )?(?:a|ont) livre (?:hier|avant hier|aujourd hui|ce matin|cette semaine)$/,
  },
  { id: "refusees", dit: /^quels? fournisseurs? .*(?:non conformes?|pas conformes?|refusee?s?)$/ },
  { id: "ecarts", dit: /^(?:quels? |les |combien d )?ecarts? (?:\w+ ){0,3}valid(?:er|es?)$/ },
  {
    // « L'écart le plus ancien ? » donnait l'ancienneté des salariés, « les écarts du mois » les anomalies de ventes (C01-412).
    id: "ecarts",
    dit: /^(?:(?:quel est|c est quoi|montre(?: moi)?) )?(?:l |le )?ecart (?:le )?plus (?:ancien|vieux)$|^(?:combien d |quels? |les |liste des )ecarts? (?:a t on |on a |avons nous |y a t il )?(?:(?:eus?|notes?) )?(?:(?:d |de )?avant hier|(?:le |du )?\d{1,2} (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|hier|aujourd hui|(?:de )?(?:cette|l) annee(?: derniere)?|ce mois(?: ci)?|cette semaine|du mois|de la semaine|(?:du |le )?mois dernier|(?:de )?la semaine derniere|(?:en |de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))$/,
  },
  {
    id: "clos",
    dit: /^(?:quels? |les |combien d |liste des )?ecarts? (?:\w+ ){0,3}(?:clos|clotures?|regles?|fermes?|resolus?)(?: \w+){0,4}$/,
    sauf: mot("pas|non|reste\\w*|caisses?|prix|stocks?|inventaires?|factures?|ventes?|banque|budgets?|comment|qui"),
  },
  {
    // « Qu'est-ce qui reste à relever ? » donnait la valeur du stock (C01-413).
    id: "a_relever",
    dit: mot(
      "reste\\w* (?:\\w+ ){0,3}a relever|(?:quels? (?:frigos?|appareils?|equipements?)|quelles? temperatures?|quoi) (?:\\w+ ){0,2}a relever",
    ),
    sauf: mot("compteurs?|caisses?|comment|heures?|pointages?"),
  },
  {
    // « Les plats refroidis hier » donnait les meilleures ventes (C01-414).
    id: "refroidissements",
    dit: mot("(?:plats?|produits?|preparations?|sauces?) (?:\\w+ ){0,3}refroidie?s?|^qu est ce qu on a refroidi"),
    sauf: mot("comment|pourquoi|faut|dois|doit|combien de temps|mal|peut|si|norme|regles?"),
  },
  {
    id: "analyses",
    dit: mot(
      "(?:prochaine?s?|derniere?s?|resultats? (?:\\w+ ){0,3}) ?(?:analyses?|prelevements?)$|(?:analyses?|prelevements?) (?:\\w+ ){0,2}(?:labo\\w*|microbio\\w*)|(?:passages?|visites?) (?:du |de )?labo\\w*|resultats? (?:des |d |de l |de la )?(?:analyses?|prelevements?) (?:de |d |du |en )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|cette annee|l annee derniere|ce mois|mois dernier)",
    ),
    sauf: mot("comment|combien coute|prix|pourquoi|obligatoires?|banque|urssaf|impots?|combien de temps"),
  },
  {
    // « Suis-je prêt pour un contrôle ? » ne donnait que les contrôles restants du jour (C01-410).
    id: "pret",
    dit: mot(
      "prete?s? (?:pour|en cas d|si) (?:\\w+ ){0,3}(?:controles?|inspections?|inspecteurs?|inspectrices?)|(?:score|niveau) (?:en |d )?(?:haccp|hygiene)|visite blanche",
    ),
    sauf: mot(
      "comment|c est quoi|qu est ce qu\\w*|urssaf|fiscal\\w*|impots?|travail|caisse|google|clients?|alim confiance|alimconfiance|pourquoi|faire une visite|que faire",
    ),
  },
  {
    // « Le PMS date de quand ? » n'était pas compris (C01-424).
    id: "pms",
    dit: /^(?:le |mon |notre )?(?:pms|plan de maitrise sanitaire) (?:date de quand|a ete valide quand)$|^(?:quand|la derniere fois) (?:\w+ ){0,4}valide (?:le |mon |notre )?(?:pms|plan de maitrise sanitaire)$/,
  },
  {
    // « Le PMS est validé ? » ouvrait le guide de l'aide le plus proche (C01-409).
    id: "pms",
    dit: mot(
      "(?:pms|plan de maitrise sanitaire) (?:\\w+ ){0,3}(?:validee?|a jour|complet|fini|terminee?|signee?|pret|a (?:revoir|valider|completer))",
    ),
    sauf: mot("comment|obligatoires?|doit|dois|faut|c est quoi|pourquoi|contenir|quand|si|qui"),
  },
  {
    // « Qui est formé à l'hygiène ? » donnait le bilan des contrôles du jour (C01-406).
    id: "personnel",
    dit: mot(
      "(?:qui|quels? (?:salaries?|employes?)|combien (?:\\w+ ){0,3}) ?(?:\\w+ ){0,4}formee?s? (?:a l |en |au |aux )?(?:regles d )?(?:hygiene|haccp)|(?:formations?|attestations?) (?:\\w+ ){0,3}(?:hygiene|haccp) (?:\\w+ ){0,5}(?:a jour|faite?s?|a renouveler|a refaire|perimee?s?|expiree?s?|manqu\\w+)|(?:qui|quels? (?:salaries?|employes?)) (?:\\w+ ){0,4}sign\\w+ (?:les |ses )?(?:regles|consignes) d hygiene|(?:qui|quels? (?:salaries?|employes?)) (?:a|ont) (?:la |une |sa |leur |fait |suivi )*(?:formations?|attestations?) (?:a l |d |en )?(?:hygiene|haccp)|expire\\w* (?:\\w+ ){0,2}(?:formations?|attestations?) (?:a l |d |en )?(?:hygiene|haccp)",
    ),
    sauf: mot(
      "comment|combien coute|prix|cout|obligatoires?|oblige\\w*|doit|doivent|faut|pourquoi|peut|combien de temps",
    ),
  },
  {
    // « Les sondes marchent ? » cherchait un plat « sondes » dans les ventes (C01-407).
    id: "sondes",
    dit: mot(
      "sondes? (?:\\w+ ){0,3}(?:marchent?|fonctionnent?|connectee?s?|muettes?|silencieuses?|repondent?|transmettent?|emettent|envoient)",
    ),
    sauf: mot("comment|pourquoi|que faire|acheter|prix|brancher|installer|obligatoires?|ne|n|plus|pas|si|quand"),
  },
  {
    id: "thermometres",
    dit: mot(
      "(?:dernieres?|prochaines?) (?:verifications?|etalonnages?) (?:des |du |de mes )thermometres?|thermometres? (?:\\w+ ){0,4}(?:etalonnee?s?|verifiee?s?|a verifier|a jour|fiables?|justes?)|(?:quand|quels?|les) (?:\\w+ ){0,3}verifi\\w+ (?:\\w+ ){0,2}thermometres?|quels? thermometres? (?:\\w+ ){0,3}(?:faux|non fiables?|pas fiables?)",
    ),
    sauf: mot("comment|pourquoi|frequence|combien|obligatoires?"),
  },
  {
    id: "listes",
    dit: mot("check ?lists?|listes? de controles?"),
    sauf: mot(
      "comment|quoi mettre|contenir|obligatoires?|creer|cree|ajouter|modifier|changer|supprimer|imprimer|pourquoi|exemple|haccp complete",
    ),
  },
  {
    id: "decongelations",
    dit: /^(?:quelles? |les |mes |combien de )?decongelations?(?: (?:sont )?(?:en cours|du jour|aujourd hui|d aujourd hui))?$|^(?:qu est ce qui|quels? produits?|quoi|qu est ce qu on a) (?:\w+ ){0,2}(?:decongele(?:nt)?|en (?:train de decongeler|decongelation))(?: (?:en ce moment|aujourd hui))?$/,
  },
  {
    id: "etiquettes",
    dit: /^(?:combien d |quelles? |les |mes )etiquettes? (?:\w+ ){0,4}(?:aujourd hui|hier|ce matin|cette semaine|imprimee?s?|faites?)$|^(?:combien d |quelles? |les |mes )etiquettes? (?:\w+ ){0,4}(?:ce mois(?: ci)?|(?:du |le )mois(?: dernier)?|la semaine derniere|(?:cette|l) annee(?: derniere)?)$|^les etiquettes faites .+$/,
  },
  {
    id: "receptions",
    dit: mot("receptions?"),
    sauf: mot(
      "comment|pourquoi|que faire|qui|noter|enregistrer|ajouter|controler|faire|creer|annuler|modifier|supprimer|colis|hotel|salles?|banquets?|temperatures?|normes?|regles?|refusee?s?|conformes?|a venir|prevue?s?|demain|mariages?|evenements?|clients?",
    ),
  },
];

/** « Où est le lot L-T33 ? » : le numéro tel qu'il est écrit, ou `null`. « Le lot L-T33 est rappelé » reste une consigne. */
export function lotCherche(ecrit: string, texte: string): string | null {
  // « Le lot L-T33 ? » : le numéro seul suffit (C01-433).
  const seul = /^(?:et )?(?:(?:le|du|mon) )?lot (?:n |numero )?[a-z0-9]+(?: [a-z0-9]+){0,4} ?$/.test(texte);
  if (
    (!seul &&
      !mot(
        "ou|trace|tracer|tracabilite|retrouve\\w*|cherche\\w*|trouve\\w*|vient|provenance|origine|servie?s?|utilisee?s?|recue?s?|livree?s?",
      ).test(texte)) ||
    mot("rappelee?s?|que faire|comment|jeter").test(texte)
  )
    return null;
  return /(?:^|\s)lots?\s+(?:n°\s*|n\s+|num[ée]ro\s+)?([a-z0-9][a-z0-9./-]*\d[a-z0-9./-]*)/i.exec(ecrit)?.[1] ?? null;
}

/** « C'est quand la DLC de la crème ? », « la crème a été ouverte quand » : le produit nommé, ou `null`. */
export function produitEtiquete(texte: string): { nom: string; quoi: "date" | "ouvert" | "lot" } | null {
  // « La date limite des cotisations » : une échéance de bureau, pas une étiquette.
  if (
    mot(
      "tva|cotisations?|impots?|paiements?|payer|factures?|declarations?|contrats?|compte|dossier|inscriptions?|reservations?",
    ).test(texte)
  )
    return null;
  const lu = (re: RegExp) => re.exec(texte)?.[1]?.trim() ?? null;
  const DE = "(?:de la |de l |du |des |de |d )";
  const date = lu(
    new RegExp(
      `^(?:(?:c est |quelle est |donne moi )?(?:quand |quoi )?)(?:la |ma )?(?:dlc|date limite) ${DE}(?:mon |ma |mes )?(.+)$`,
    ),
  );
  if (date) return { nom: date, quoi: "date" };
  const lot = lu(new RegExp(`^(?:c est quoi |quel est |donne moi )?(?:le )?(?:numero de |quel )?lot ${DE}(.+)$`));
  if (lot) return { nom: lot, quoi: "lot" };
  const ouvert =
    lu(/^(?:le |la |l |les )?(.+?) (?:a |ont |est |sont )(?:ete )?ouverte?s? (?:depuis )?quand$/) ??
    lu(/^(?:quand|depuis quand) (?:on a |a t on |est ce qu on a |a ete |est )ouverte?s? (?:le |la |l |les )?(.+)$/);
  return ouvert ? { nom: ouvert, quoi: "ouvert" } : null;
}

/** « Qu'est-ce qu'on a nettoyé hier ? », « le nettoyage d'hier a été fait ? » : une date passée, sans nommer un appareil. */
const NETTOYE_LE = mot(
  "(?:nettoyee?s?|nettoyages?) (?:\\w+ ){0,2}(?:hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|^qu est ce qu on a nettoye .+$",
);

/** « Les nettoyages de ce mois-ci » : ils donnaient le bilan de tous les contrôles, ou les tâches du jour (C01-509). */
const NETTOYAGES_SUR =
  /^(?:(?:combien de|combien il y a eu de|quels?|les|tous les|la liste des|le tableau (?:de|des)|le registre (?:de|des)|l historique (?:du|des)|le) )?(?:taches? de )?nettoyages?(?: (?:(?:ont ete|on a|a t on) )?(?:faite?s?|notee?s?|realisee?s?))?(?: (?:de|du|d|des|sur|pour|en))? (?:la |l |cette |ce |le |les )?(?:semaine(?: derniere)?|annee(?: derniere)?|20\d\d|mois(?: ci| dernier)?|(?:7 |15 |30 )?derniers jours|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/;

/** Le registre demandé, ou `null` : la question suit alors son chemin habituel. */
export function registreDemande(texte: string): Registre | null {
  // « Exporte les relevés de novembre » : le chemin de l'export, pas la liste (C01-565).
  if (/^(?:exporte|telecharge)\w* /.test(texte)) return null;
  const lu = registreNomme(texte);
  // « Nettoyage non enregistré le 22/12 » est le titre d'un écart recopié : on l'explique, on ne liste pas.
  if (lu || !DATE_LONGUE.test(texte) || / non (?:enregistre|fait)/.test(texte)) return lu;
  // « Les écarts entre le 1er et le 10 décembre » se demandent comme « les écarts du mois dernier » (C01-554).
  for (const date of [" du mois dernier", " le mois dernier", " hier"]) {
    const court = registreNomme(texte.replace(DATE_LONGUE, date));
    if (court) return court;
  }
  return null;
}

/** « Les écarts de nettoyage de novembre » : l'origine est dite, la date aussi (C01-564). */
const ECARTS_DE =
  /^(?:les |combien d |quels )?ecarts? (?:(?:de |du |d |des |sur )(?:le |la |les |l )?)(?:nettoyages?|receptions?|livraisons?|refroidissements?|huiles?|friteuses?|rappels?|labo(?:ratoire)?|nuisibles?|thermometres?|sondes?|checklists?|frigos?)$/;

/** « La traçabilité de novembre » donnait le bilan HACCP (C01-557). */
const TRACES =
  /^(?:(?:combien de|les|la|le registre de(?: la)?|l historique de(?: la)?) )?(?:tracabilites?|produits? traces?|photos? d etiquettes?)(?: (?:faites?|prises?|notees?|enregistrees?))?$/;

const PASSE = / (?:hier|cette (?:semaine|annee)|ce mois(?: ci)?|(?:la semaine|le mois|l annee) derniere?)$/;
/** « Quel restaurant a le plus d'écarts ? » donnait le chiffre d'affaires (C01-642). Une date laisse la question au bilan. */
const SITES = "(?:restaurants?|restos?|etablissements?|sites?)";
const HYGIENE =
  "(?:ecarts?(?: d hygiene| haccp| ouverts?)?|releves?(?: de temperatures?)?(?: en retard| manquants?| oublies)?|temperatures|(?:l )?hygiene|(?:le )?haccp|non conformites?|controles haccp)";
const GROUPE = new RegExp(
  `^(?:dans |sur )?(?:quels?|lequel de mes|lesquels de mes) ${SITES} (?!.*(?:score|note|mieux|meilleur|moins|hier|mois|semaine)(?= |$))(?:\\w+ ){1,8}${HYGIENE}(?: aujourd hui| en ce moment)?$|^compare(?:r|z)? (?:l |le |les )?${HYGIENE} (?:de |des |entre )(?:mes |nos |les |tous mes |mes \\w+ )?${SITES}$|^(?:les |l |le )?${HYGIENE} (?:par|de chaque|dans chaque|de tous mes|de tous les) ${SITES}$`,
);

function registreNomme(texte: string): Registre | null {
  if (GROUPE.test(texte)) return "groupe";
  // « … le mois dernier » : les écarts se comptent sur des jours passés, les relevés en retard non.
  if (PASSE.test(texte) && /(?<= |^)ecarts?(?= |$)/.test(texte) && GROUPE.test(texte.replace(PASSE, "")))
    return "groupe";
  if (DATE_LONGUE.test(texte) && /^(?:les|mes|tous les|combien de) controles$/.test(texte.replace(DATE_LONGUE, "")))
    return "bilan";
  if (DATE_FINALE.test(texte) && /^(?:les |mes |nos |combien de |quels )?releves$/.test(texte.replace(DATE_FINALE, "")))
    return "releves";
  if (DATE_FINALE.test(texte) && ECARTS_DE.test(texte.replace(DATE_FINALE, ""))) return "ecarts";
  if (DATE_FINALE.test(texte) && TRACES.test(texte.replace(DATE_FINALE, ""))) return "traces";
  const directe = DIRECTES.find((r) => r.dit.test(texte) && !r.sauf?.test(texte));
  if (directe) return directe.id;
  if (NETTOYAGES_SUR.test(texte)) return "nettoyes";
  if (NETTOYE_LE.test(texte) && !mot("comment|vitres?|prix|coute").test(texte)) return "nettoyes";
  return DEMANDE.test(texte) && !CONSEIL.test(texte)
    ? (REGISTRES.find((r) => r.dit.test(texte) && !r.sauf?.test(texte))?.id ?? null)
    : null;
}
