/**
 * Une question ramenée à une tournure connue d'après ses mots, et non d'après une phrase apprise (audit 360°, CA15-38) :
 * « un frigo a dépassé la limite », « des soucis de froid », « quel frigo est trop chaud » parlent tous des relevés.
 */
import { seulementPeriode } from "./periode";
const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const FROID = mot("frigos?|refrigerateurs?|congelateurs?|chambres? froides?|chaine du froid|(?:de |du )froid");
/** Un autre sujet qui cite un frigo : la panne, l'achat, le ménage, la règle, un contrôle à faire. */
const PAS_LES_DEGRES = mot(
  "releves?|controles?|nettoy\\w*|lave\\w*|laver|degivr\\w*|combien|degres?|oubli\\w*|manqu\\w*|pannes?|marche(?:nt)? (?:pas|plus)|casse\\w*|repar\\w*|entretien|revision|maintenance|prix|coute\\w*|achet\\w*|garder|conserver|stocker|ranger|legale?|doit|dois|obligatoire|dehors|repas|plats?|que faire|quoi faire|temperatures?|menage|vide\\w*|reste\\w*|(?:a |de )?moins \\d+|(?:est|affiche|indique|monte)(?: a)? \\d+",
);

/** « Combien de fois un frigo a dépassé la limite » : encore les degrés relevés. */
const HORS_LIMITES = mot("(?:depasse\\w*|hors|au dessus) (?:de )?(?:la |les |des |du |le )?(?:limites?|normes?|seuil)");

const PRODUIT =
  "(?:cafes?|vins?|bieres?|cocktails?|desserts?|entrees?|formules?(?: midi| soir)?|menus?|boissons?|pizzas?|burgers?|plats?(?: du (?:jour|soir|midi))?|tiramisus?|softs?|glaces?|salades?|entrecotes?)";
const MOIS = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";
const QUAND = mot(
  `(?:en |de |d )?(?:${MOIS})(?: 20\\d\\d)?|ce mois(?: ci)?|le mois dernier|cette annee|l annee derniere|l an dernier|en 20\\d\\d|cette semaine|la semaine derniere`,
);
const quand = (texte: string) => (QUAND.exec(texte)?.[0] ?? "").replace(/^(?:de|d) /, "en ");
const avec = (question: string, texte: string) => `${question} ${quand(texte)}`.trim();

const APPAREIL_DE_CUISINE =
  /(?<= |^)(?:fours?|frigos?|congelateurs?|chambre froide|lave vaisselle|lave verres?|machines?(?: a (?:cafe|glacons?|laver))?|hotte|friteuse|plaques?|micro ondes?|cellule|climatisation|clim|chaudiere|caisse|tpe|vitrine)(?= |$)/;

/** « Le frigo du bar » : cet appareil ; « quel frigo », « la chaîne du froid » : tous. */
const appareil = (texte: string) => {
  const m =
    /(?<= |^)(?:le|la|mon|ma|du) ((?:frigo|refrigerateur|congelateur|chambre froide)(?: (?:du|de la|de l|des) \w+| \d+)?)(?= |$)/.exec(
      texte,
    );
  return m ? `temperature du ${m[1]}` : "temperatures relevees";
};
const jours = (texte: string) =>
  /(?<= |^)(?:ces|les) derniers jours(?= |$)/.test(texte)
    ? "des 7 derniers jours"
    : /(?<= |^)(?:ce|le) week end(?: dernier| passe)?(?= |$)(?! prochain)/.test(texte)
      ? "le week end dernier"
      : (/(?<= |^)(?:hier|avant hier|(?:lun|mar|mercre|jeu|vendre|same)di(?: dernier)?|dimanche(?: dernier)?)(?= |$)/.exec(
          texte,
        )?.[0] ?? "");
/** « Samedi soir », « ce soir », « demain midi ». */
const JOUR_DIT =
  "(?:(?:ce|demain|aujourd hui|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|le 31|le \\d{1,2})(?: prochain)?(?: (?:soir|midi|matin))?)";
const FAIBLE = mot("moins|pire|mal|plus (?:calme|faible)");

const METIER =
  "(?:serveurs?|serveuses?|cuisiniers?|cuisinieres?|commis|chefs?(?: de (?:cuisine|rang|partie))?|plongeurs?|plongeuses?|plonge|barmans?|barmaids?|runners?|managers?|extras?|apprentis?)";
/** Les charges que l'on demande si on a payées : le montant se lit, le paiement non. */
const A_PAYER =
  "(?:loyers?|assurances?|electricite|gaz|eau|energie|internet|telephone|honoraires|comptable|abonnements?|salaires?)";
const ARTICLE = "(?:le |la |les |l |mon |ma |mes |nos |notre |un |une |du |de la |d |des )?";

const FROID_SUJET =
  /^(?:est ce qu(?:e)? )?(?:quels? |une? |mon |ma |mes |le |la |les )?(frigos?|refrigerateurs?|congelateurs?|chambres? (?:froides?|negatives?|positives?)) (.+)$/;
const FROID_QUAND =
  /(?:^| )(cette (?:nuit|semaine)|ce (?:matin|mois(?: ci)?|week end)|hier(?: soir| matin)?|aujourd hui|la semaine derniere|le mois dernier|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?)$/;
const FROID_PARLE =
  /(?<= |^)(?:froide?s?|frais|temperatures?|chaude?s?|chauffe\w*|rechauffe\w*|hors (?:norme|limite)s?)(?= |$)/;
/** Mots qui ne disent que « le froid a-t-il tenu ? » : un seul autre mot, et la question demande autre chose. */
const FROID_MOTS =
  /^(?:(?:froide?s?|frais|temperatures?|chaude?s?|re?chauffe\w*|hors|normes?|limites?|a|ont|est|sont|etait|etaient|ete|t|il|elle|ils|elles|bien|toujours|trop|assez|pas|reste\w*|tenu|tient|tiennent|garde\w*|monte\w*|au|en|la|leur|sa|de|bonne)(?: |$))+$/;
/** « La chambre froide est restée au froid cette semaine ? » : ses relevés, et non le bilan de tous les contrôles. */
function relireFroid(texte: string): string | null {
  const lu = FROID_SUJET.exec(texte);
  if (!lu) return null;
  const quand = FROID_QUAND.exec(lu[2]!)?.[1] ?? "";
  const reste = quand ? lu[2]!.slice(0, -quand.length).trim() : lu[2]!;
  if (!FROID_PARLE.test(reste) || !FROID_MOTS.test(reste)) return null;
  // La nuit, c'est le relevé le plus récent qui parle.
  const dit = quand && quand !== "cette nuit" ? ` ${quand}` : "";
  return `${/^(?:frigo|refrig)/.test(lu[1]!) ? "temperatures des frigos" : `temperature ${lu[1]!.startsWith("cong") ? "du" : "de la"} ${lu[1]}`}${dit}`;
}

const LIVREE_PAR =
  /(?<= |^)(livraisons?|receptions?|commandes?) (?:de|d|du) (metro|transgourmet|promocash|pomona|passionfroid|terreazur|episaveurs|sysco|brake|davigel|france boissons|carniato|rungis)(?= |$)/;

const AUTREMENT_DIT: readonly (readonly [RegExp, string])[] = [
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
    /^combien (?:d |de )(?:electricite|courant)(?: (?:par mois|je paie|on paie|je consomme|on consomme))*(?= |$)/,
    "combien coute l electricite",
  ],
  [/^combien (?:d |de )gaz(?: (?:par mois|je paie|on paie|je consomme|on consomme))*(?= |$)/, "combien coute le gaz"],
  [
    /^(?:est ce que )?(?:je|on|nous|mon equipe|l equipe|les salaries|mes salaries|ils) (?:respecte(?:nt)?|respectons|suit|suivent) (?:bien )?(?:le |les |leurs? )(?:planning|horaires?)$/,
    "qui est en retard",
  ],
  [
    /^combien (?:il )?(?:me |nous )?(?:il )?reste (?:t il )?(?:apres (?:avoir paye )?|une fois )(?:les |mes )?(?:salaires|paies|charges)(?: payee?s| versee?s)?$/,
    "resultat",
  ],
];
/** « Quand passe le technicien pour la hotte ? » : la date d'entretien de cet appareil. */
const TECHNICIEN =
  /^(?:c est )?quand (?:est ce que |est ce qu il )?(?:passe|vient|revient|doit (?:passer|venir)|repasse) (?:le |la |l |un )?(?:technicien\w*|entreprise|societe|prestataire|reparateur|ramoneur|frigoriste)(?: (?:pour|de|du) (?:(?:la |le |les |l |mon |ma )?))(.+)$/;
/** « Combien d'heures sont prévues la semaine prochaine ? » : celles du planning, et non les ventes. */
const HEURES_PREVUES =
  /^(?:est ce que )?combien (?:d |de )heures? (?:sont |est |il y a de |on a )?(?:de )?(?:prevues?|planifiees?|posees?|programmees?)(?: (?:de travail|au planning|pour l equipe))?(?= |$)/;

/** Ce qu'ALTAIR compte déjà : « les ventes combien » n'est pas le prix d'un article. */
const SUJETS_CHIFFRES = new RegExp(
  `(?<= |^)(?:ventes?|chiffre|recettes?|caisse|marges?|benefices?|resultat|gagne\\w*|gain|rapport\\w*|march\\w*|perd\\w*|serv\\w*|consomm\\w*|loyers?|charges?|salaires?|paies?|paye\\w*|smic|personnel|equipe|serveu\\w+|cuisini\\w+|employe\\w*|salarie\\w*|extras?|couverts?|clients?|tables?|tickets?|panier|reservations?|commandes?|livraisons?|factures?|impayes?|dettes?|dois|doit|tresorerie|banque|solde|compte|stocks?|inventaire|pertes?|heures?|retards?|absen\\w*|conges?|avis|notes?|energie|electricite|eau|impots?|taxes?|assurance|tva|couts?|coute(?:nt|r|s)?|coeff\\w*|ratio|prime|menus?|plats?|desserts?|formules?|carte|vend\\w*|vendu\\w*|fait\\w*|reste\\w*|manque\\w*|temps|jours?|hier|demain|midi|soir|semaine|mois|annee|trimestre|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|noel|total|moyenne?|degres?|temperatures?|objectif|budget|depens\\w*|achats?|remises?|uber|deliveroo|livraison|terrasse|emporter|sur place|${MOIS})(?= |$)`,
);
/** « Combien j'ai jeté », « commande en attente », « combien coûte la plonge », « le loyer est payé ? » : CA15-42 à CA15-45. */
function relireQuotidien(texte: string): string | null {
  // Un verbe seul : ce qui est jeté ou perdu en stock est une perte notée, et non un résultat.
  if (
    /^(?:combien |qu est ce qu |qu est ce que |ce qu |quoi )?(?:de \w+ )?(?:est ce qu )?(?:j ai|on a|on|je|nous avons) (?:jett?e\w*|gaspille\w*|balance)(?= |$)(?! combien de)/.test(
      texte,
    ) ||
    /^combien (?:j ai|on a|je|on|nous avons) (?:de )?(?:perdu\w*|perds?|perd) (?:en|de|dans le|sur le) (?:stocks?|nourriture|marchandises?|produits?)(?= |$)/.test(
      texte,
    ) ||
    /^(?:on a|j ai|on|je) (?:perdu|perds?) combien (?:en|de|dans le|sur le) (?:stocks?|nourriture|marchandises?|produits?)(?= |$)/.test(
      texte,
    ) ||
    /^(?:je|on|nous) (?:jett?e\w*|jetons|gaspill\w*) (?:trop|beaucoup|encore|autant)(?= |$)/.test(texte) ||
    /(?<= |^)(?:perds?|perd|perdu|coute|perdons|part) (?:combien )?(?:en|dans le|le) (?:gaspillage|gachis|poubelle)(?= |$)/.test(
      texte,
    ) ||
    /^combien (?:j ai|on a|nous avons) casse (?:d |de |des )/.test(texte) ||
    /^(?:mes |les )?pertes (?:notees|saisies|declarees|enregistrees)(?= |$)/.test(texte)
  )
    return `gaspillage ${jours(texte) || quand(texte)}`.trim();

  // Tournures de tous les jours (C15-325) : chacune a déjà sa réponse, sous un autre nom.
  const passage = TECHNICIEN.exec(texte)?.[1];
  if (passage) return `quand est le prochain entretien de ${passage}`;
  if (HEURES_PREVUES.test(texte)) return texte.replace(HEURES_PREVUES, "combien d heures au planning");
  const heuresDuJour =
    /^(?:(?:montre|donne)(?: moi)? )?(?:les |mes )?ventes (?:par heures?|heure par heure) (?:(?:le|du|de|des|les) )?((?:lun|mar|mercre|jeu|vendre|same)di|dimanche)s?|^(?:(?:montre|donne)(?: moi)? )?(?:les |mes )?ventes (?:de |du |d )((?:lun|mar|mercre|jeu|vendre|same)di|dimanche)s? (?:par heures?|heure par heure)$/.exec(
      texte,
    );
  // « Quelle est la température du frigo 1 maintenant ? »
  const aLInstant = /^(.*(?<= |^)temperatures?(?= |$).*) (?:la )?(?:maintenant|en ce moment|actuellement)$/.exec(
    texte,
  )?.[1];
  if (aLInstant) return aLInstant;
  if (
    /^(?:quels? |que |qu est ce que )(?:produits? )?(?:je dois|dois je|il faut|faut il|on doit) (?:utiliser|consommer|passer|sortir) (?:en premier|d abord|vite|rapidement)$/.test(
      texte,
    )
  )
    return "quels produits periment bientot";
  if (
    /^(?:mon |le )?(?:ca|chiffre(?: d affaires)?) (?:de |d |a la fin de |en fin d )?(?:l annee|annee|cette annee) (?:sera|va etre|finira|devrait etre) (?:de |a )?(?:combien|quel)$/.test(
      texte,
    )
  )
    return "prevision du ca de l annee";
  // « Mes heures d'hier ? » : les heures de l'équipe, et non leur coût.
  const heuresHier =
    /^(?:combien d |les |mes |nos )heures (?:de travail )?(?:d |de )?(hier|la semaine derniere|cette semaine|ce mois ci|avant hier)$/.exec(
      texte,
    )?.[1];
  if (heuresHier) return `heures travaillees ${heuresHier}`;
  // « Les heures de l'équipe avant-hier » : le même cas, l'équipe nommée. « Heures sup » et « coût » gardent leur réponse.
  const heuresEquipe =
    /^(?!.*(?<= )(?:sup\w*|cout\w*|euros?|prevues?|planning)(?= |$))(?:combien d |les |mes |nos |l )?heures (?:de travail |travaillees )?(?:de l equipe|du personnel|de mes salaries|des salaries)(?: (.+))?$/.exec(
      texte,
    );
  if (heuresEquipe) return `heures travaillees ${heuresEquipe[1] ?? ""}`.trim();
  // « Mon beurre coûte combien au kilo ? »
  const prixAu =
    /^(?:mon |ma |mes |le |la |les |l )([a-z]{3,}(?: [a-z]{4,})?) (?:me )?coute(?:nt)? combien (?:au |le |du |la |a la |a l )(?:kilo|kg|litre|piece|unite|bouteille)$/.exec(
      texte,
    )?.[1];
  if (prixAu) return `prix du ${prixAu}`;
  // « Couteau à huîtres combien », « le saumon combien ? » : un article et son prix, jamais un sujet du tableau de bord.
  const articleCombien =
    /^(?:le |la |les |l |un |une |des |mon |ma |mes )?((?!(?:et|on|je|il|ca|ce|ils|en|au|a|pour|avec|du|de|depuis)(?= ))[a-z]{4,}(?: [a-z]+){0,3}) (?:ca (?:coute|vaut|fait) |c est |ca fait )?combien$/.exec(
      texte,
    )?.[1];
  if (articleCombien && !SUJETS_CHIFFRES.test(articleCombien))
    return `prix du ${articleCombien.replace(/^(?:bouteilles?|litres?|kilos?|barquettes?|cartons?|sacs?|futs?|bidons?) (?:de |d )/, "")}`;
  if (heuresDuJour) return `quelles heures marchent le ${heuresDuJour[1] ?? heuresDuJour[2]}`;
  const moinsCher = /^(?:c est )?qui (?:est|vend) (?:le |la )?moins chere? (?:pour|sur) (.+)$/.exec(texte)?.[1];
  if (moinsCher) return `quel fournisseur est le moins cher pour ${moinsCher}`;
  // « La dernière livraison de Metro » : une enseigne se lit comme « chez Metro », même absente de la liste.
  if (LIVREE_PAR.test(texte)) return texte.replace(LIVREE_PAR, "$1 chez $2");
  // « Chez qui le saumon est le moins cher ? »
  const chezQui =
    /^(?:chez (?:qui|quel fournisseur)|ou) (?:est ce que )?(?:le |la |les |l )(.+) (?:est|sont) (?:le |la |les )?moins cher(?:e?s?)$/.exec(
      texte,
    )?.[1];
  if (chezQui) return `prix du ${chezQui}`;
  const connue = AUTREMENT_DIT.find(([dit]) => dit.test(texte));
  if (connue) return avec(connue[1], texte);
  const paieDe = new RegExp(
    `^(?:combien (?:je |on |nous )?(?:vais|va|allons|devrai|devra) (?:payer|verser|sortir)(?: de| en)? (?:salaires?|paies?)|(?:ma |la )?masse salariale (?:prevue|estimee)) ((?:en |de |pour )?(?:${MOIS})|(?:le |du )?mois prochain)$`,
  ).exec(texte)?.[1];
  if (paieDe) return `combien vont me couter les salaires ${paieDe}`;
  // « Je gagne plus qu'en novembre ? » : les deux résultats, comparés.
  const gagnePlus = new RegExp(
    `^(?:est ce que )?(?:je |on |nous )(?:gagne|gagnons|ai gagne|a gagne) (?:plus|moins|autant|mieux) (?:d argent )?(?:qu|que) (?:en )?(${MOIS}|le mois dernier|l an dernier|l annee derniere)$`,
  ).exec(texte)?.[1];
  if (gagnePlus) return `resultat par rapport a ${gagnePlus}`;
  // « Pourquoi mon chiffre baisse ? » : le sens est d'abord vérifié, comme pour « pourquoi mon CA baisse ».
  const baisse =
    /^pourquoi (?:est ce que )?(?:le |mon |mes |les |notre )?(?:chiffre(?: d affaires)?|recettes?) (baisse|chute|recule|diminue|monte|augmente)(?:nt)?(?= |$)/.exec(
      texte,
    )?.[1];
  if (baisse) return avec(`pourquoi mon ca ${baisse}`, texte);
  // « J'ai trop de monde ? » : le planning du jour face aux ventes prévues, et non la masse salariale du mois.
  const effectifJuge =
    /^(?:est ce que |est ce qu )?(?:j ai|on a|nous avons) (trop|assez) de monde(?: au travail| en equipe)?(?: (aujourd hui|ce soir|ce midi|demain(?: soir| midi)?))?$/.exec(
      texte,
    );
  if (effectifJuge) return `${effectifJuge[1]} de monde ${effectifJuge[2] ?? "aujourd hui"}`;
  // « Commande minimum chez Métro ? » : une condition du fournisseur, et non l'ordre de commander.
  const minimum =
    /^(?:la |quelle? (?:est la )?)?(?:commande (?:minimum|minimale|mini)|franco)( (?:chez|de|du|pour) .+)?$/.exec(
      texte,
    );
  if (minimum) return `minimum de commande${minimum[1] ?? " chez mes fournisseurs"}`;
  const hausseDe = new RegExp(
    `^(?:le |la |les |l )?([a-z]{3,}(?: [a-z]{4,})?) (?:a|ont) (?:(?:pris|augmente|monte|baisse) (?:de )?combien|combien (?:augmente|monte|baisse))$`,
  ).exec(texte)?.[1];
  if (
    hausseDe &&
    !/^(?:ventes?|chiffre|clients?|couverts?|ticket|equipe|salaires?|charges?|achats?|depenses?|marge|resultat|benefice|masse|loyer|energie|electricite|gaz|assurances?)(?= |$)/.test(
      hausseDe,
    )
  )
    return `evolution du prix du ${hausseDe}`;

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

  // « Combien d'heures on ouvre par semaine » : vos horaires, et non la durée légale du travail.
  if (
    /^combien d heures? (?:est ce qu )?(?:on|je|nous) (?:est |sommes |suis )?(?:ouvre|ouvert|ouvrons|ouverts?)(?: par (?:jour|semaine|mois))?$/.test(
      texte,
    )
  )
    return "nos horaires d ouverture";

  // « Quel est mon produit phare »
  if (
    /^(?:quel(?:le)? est |c est quoi )?(?:mon |ma |le |la |notre )?(?:produit|plat|vente) (?:phare|vedette|star|numero (?:1|un))$/.test(
      texte,
    )
  )
    return "produit le plus vendu";

  // « Combien de personnes en cuisine samedi soir ? » : l'équipe prévue. « … prévues samedi soir » : les clients réservés.
  const poste = new RegExp(
    `^combien (?:de |d )?(?:personnes?|monde|gens|cuisiniers?|serveurs?) (?:il y a |j ai |on a |sont )?(?:prevue?s? )?en (cuisine|salle) (${JOUR_DIT})$`,
  ).exec(texte);
  if (poste) return `qui travaille ${poste[2]} en ${poste[1]}`;
  const attendus = new RegExp(
    `^combien (?:de |d )?(?:personnes?|monde|clients?|gens) (?:(?:sont|est|j ai|on a|de) )*(?:prevue?s?|attendue?s?) (${JOUR_DIT})$`,
  ).exec(texte);
  if (attendus) return `combien de couverts reserves ${attendus[1]}`;

  // « Le chef dit qu'on jette trop, combien ? »
  if (/(?<= |^)(?:on|je|qu on|que je|equipe|cuisine) jett?e\w* (?:trop|beaucoup)(?= |$)/.test(texte))
    return `gaspillage ${jours(texte) || quand(texte)}`.trim();

  // « Si j'embauche un commis à 2 000 € brut, ça me coûte quoi ? », « … il faut vendre combien ? »
  const embauche =
    /^si (?:je |j |on |nous )(?:embauche|recrute|prends|prend)\w* (?:un |une )[a-z]+(?: [a-z]+)? (?:a |paye a |payee a )(\d{3,5}) ?(?:€|euros?)(?: (brut|net))?( .*)?$/.exec(
      texte,
    );
  if (embauche)
    return / (?:coute\w*|revient|cout)(?= |$)/.test(embauche[3] ?? "")
      ? `un salarie a ${embauche[1]} € ${embauche[2] ?? "brut"} me coute combien`
      : `combien de ventes pour payer un salarie a ${embauche[1]} €`;

  // « Quel objectif me fixer pour janvier ? » : aucun n'est écrit, la prévision en donne la base.
  const viserMois = new RegExp(
    `^(?:quel |c est quoi le bon |un bon )objectif (?:de ca |de chiffre d affaires )?(?:(?:je|on|devrais|devrait|dois|doit|peux|peut|me|se|nous|faut|il) )*(?:fixer|viser|mettre|choisir|prendre|donner|proposer)(?: (?:pour|en) (${MOIS}|le mois prochain|l annee prochaine))?$`,
  ).exec(texte);
  if (viserMois)
    return `prevision du chiffre d affaires ${(viserMois[1] ?? "le mois prochain").replace(/^(?=[jfmasond][a-z]+$)/, "de ")}`;

  // « Si je perds 10 % de clients, je suis dans le rouge ? » : la simulation, qui dit déjà ce qui reste à payer.
  const perduTant =
    /^(si (?:je|on|nous) (?:perds?|perd|perdons|gagne|gagnons) \d{1,2}(?:,\d+)? ?% (?:de |des )?(?:mes )?(?:clients?|couverts?|ventes?|ca|chiffre)) (?:est ce que |alors )?(?!.*(?:combien de temps|tiens|tenir))(?:je|on|c est|ca|nous) .*$/.exec(
      texte,
    );
  if (perduTant) return perduTant[1]!;

  // « Si mes prix montent de 3 %, je gagne combien ? »
  const montent =
    /^si (?:mes |les |nos |tous mes )prix (montent|augmentent|baissent|diminuent) de (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?))(?= |$)/.exec(
      texte,
    );
  if (montent) return `si j ${/^(?:mon|aug)/.test(montent[1]!) ? "augmente" : "baisse"} mes prix de ${montent[2]}`;

  // « Combien je dépense par jour ? » : vos charges, et non ce que dépense un client.
  if (
    /^(?:combien )?(?:je |on |nous )(?:depenses?|depensons) (?:combien )?par (jour|mois|semaine)(?: en moyenne)?$/.test(
      texte,
    )
  )
    return `charges par ${/par (jour|mois|semaine)/.exec(texte)![1]}`;

  // « Combien j'ai payé Boucherie Martin cette année ? » : le nom vient juste après le verbe.
  const payeA =
    /^combien (?:j ai|on a|nous avons) (?:paye|regle|verse) (?:a )?(?:la |le |l )?(?=[a-z]{4,})(?!(?:en|de|d|pour|mes|mon|ma|les|le|la|un|une|chaque|cette|ce|hier|sur|charges?|salaires?|loyer|factures?|impots?|tva|electricite|gaz|assurances?|fournisseurs?)(?= |$))(.+)$/.exec(
      texte,
    )?.[1];
  if (payeA) return `combien j ai achete chez ${payeA}`;

  // « La crèmerie m'a livré quand la dernière fois ? »
  const livre =
    /^(?:quand (?:est ce que )?)?(?:la |le |l )?([a-z]{4,}(?: [a-z]{4,})?) (?:m |nous )(?:a|avait) livree?s? (?:quand|la derniere fois)(?: la derniere fois| pour la derniere fois)?$/.exec(
      texte,
    )?.[1];
  if (livre) return `derniere livraison recue chez ${livre}`;

  // « C'est férié quand ? », « on est rentable depuis quand ? », « explique-moi ce que veut dire la marge »
  if (
    /^(?:c est |il y a )?(?:un )?(?:jour )?ferie (?:c est )?quand(?: la prochaine fois| le prochain)?$|^quand (?:est|sera) le prochain ferie$|^quand est ce (?:que c est |qu il y a un jour )?ferie$/.test(
      texte,
    )
  )
    return "prochain jour ferie";
  if (
    /^(?:je suis|on est|nous sommes) (?:rentables?|dans le vert|beneficiaires?) depuis quand$|^depuis quand (?:je suis|on est|nous sommes) (?:rentables?|dans le vert)$/.test(
      texte,
    )
  )
    return "seuil de rentabilite";
  const mot1 =
    /^(?:explique(?:r)?(?: moi)?|dis moi|tu peux m expliquer) (?:ce que (?:veut dire|signifie|c est que)|c est quoi|le mot) (.+)$/.exec(
      texte,
    )?.[1];
  if (mot1) return `que veut dire ${mot1}`;

  // « L'inspecteur arrive, je montre quoi ? »
  if (
    /(?<= |^)(?:inspect\w*|ddpp|controle (?:d |de l )?(?:hygiene|sanitaire))(?= |$)/.test(texte) &&
    /(?<= |^)(?:montrer?|presenter?|preparer?|sortir|sors|documents?|papiers?)(?= |$)/.test(texte) &&
    // Le travail, l'URSSAF, la commission de sécurité demandent d'autres papiers.
    !/(?<= |^)(?:quand|note|resultat|travail|urssaf|commission|securite|fisc\w*|impots?|douanes?)(?= |$)/.test(texte)
  )
    return "que faut il montrer a l inspecteur";

  // « Est-ce que j'achète trop cher mes légumes ? » : leur prix, faute de prix du marché.
  const cher =
    /^(?:est ce que )?(?:j achete|on achete|je paye?|je paie|on paye|on paie|nous payons) (?:pas )?trop chere?s? (?:mes |les |le |la |l |nos |mon |ma )?([a-z]{3,})$/.exec(
      texte,
    )?.[1];
  if (
    cher &&
    !/^(?:loyer|electricite|gaz|eau|assurances?|energie|charges?|salaires?|equipe|personnel|impots?)$/.test(cher)
  )
    return `prix ${cher.endsWith("s") ? "des" : "du"} ${cher}`;

  // « On m'a contrôlé quand la dernière fois ? », « prépare-moi la réunion de lundi »
  if (
    /^(?:(?:on|l inspect\w*|la ddpp) (?:m a|nous a|est|s est) (?:controle\w*|passee?|venue?) (?:quand|la derniere fois)(?: la derniere fois)?|quand (?:a eu lieu |etait |est ce qu on a eu )?(?:mon |le |notre )?dernier controle)$/.test(
      texte,
    )
  )
    return "dernier controle d hygiene";
  if (
    /^(?:prepare\w*|organise\w*)(?: moi)? (?:la |une |ma |notre )?(?:reunion|brief\w*)(?= |$)(?!.* comptable)/.test(
      texte,
    )
  )
    return "compte rendu de la semaine derniere";

  // « Maël a commencé quand ? » : la date de son contrat.
  const debut =
    /^(?:quand (?:est ce que |est ce qu )?)?([a-z]{3,}) (?:a (?:commence|demarre|ete embauchee?|debute)|est (?:arrivee?|entree?))(?: (?:quand|depuis quand|chez nous|a travailler|ici))*$/.exec(
      texte,
    )?.[1];
  if (
    debut &&
    /quand/.test(texte) &&
    !/^(?:elle|baisse|hausse|service|chantier|travaux|semaine|mois|equipe)$/.test(debut)
  )
    return `quand ${debut} a commence`;

  // « Yanis peut faire 50 heures cette semaine ? », « combien de repos entre deux services ? » : la règle.
  if (
    /^(?:est ce que |est ce qu )?(?:\w+ ){1,3}(?:peut|a le droit de) (?:faire|travailler) \d{2} ?h(?:eures?)?(?: (?:par|cette|la|en une|dans la) semaine(?: prochaine)?)?$/.test(
      texte,
    )
  )
    return "heures max par semaine";
  if (/(?<= |^)repos entre (?:deux|2) (?:services|jours|journees|shifts)(?= |$)/.test(texte))
    return "repos entre deux journees";
  if (
    /^combien (?:est ce que )?(?:je|on|nous) (?:paye?|paie|payons|dois payer|doit payer) (?:pour )?(?:un |les )?jours? feries?$/.test(
      texte,
    )
  )
    return "combien payer un extra un jour ferie";

  // « Le personnel me coûte combien par couvert ? »
  if (
    /(?<= |^)(?:personnel|equipe|salaires?|masse salariale)(?= |$)/.test(texte) &&
    /(?<= |^)(?:par (?:couvert|client)|coute (?:un |chaque )(?:couvert|client)|(?:un |chaque )(?:couvert|client) (?:me |nous )?coute)(?= |$)/.test(
      texte,
    )
  )
    return `cout du personnel par couvert ${quand(texte)}`.trim();

  // « Combien de jours d'ouverture ce mois-ci ? »
  if (/^(?:combien de|nombre de) jours (?:d ouverture|de vente|de service|ouvres du restaurant)(?= |$)/.test(texte))
    return `combien de jours ouverts ${quand(texte) || "ce mois ci"}`;

  // « Je gagne combien sur 100 € de vente ? » : la part qui reste, sur un mois fini.
  if (/(?<= |^)(?:gagne|reste|garde|touche)\w* (?:\w+ ){0,2}(?:sur|pour) (?:100|cent) ?(?:€|euros?)(?= |$)/.test(texte))
    return "resultat du mois dernier";

  // « Il y a combien de personnes au total ce soir ? »
  if (
    /^(?:il y a |on a |on aura |y aura t il |il y aura )?combien de (?:personnes|clients|couverts|monde) (?:au total |en tout )?(?:ce soir|ce midi|demain(?: soir| midi)?)(?: au total| en tout)?$/.test(
      texte,
    )
  )
    return `combien de couverts reserves ${/(?:ce soir|ce midi|demain(?: soir| midi)?)/.exec(texte)![0]}`;

  // « Mes ventes sont à jour ? », « quelle appli est connectée ? », « pourquoi tu ne vois pas mes factures ? »
  if (/^(?:est ce que )?(?:mes|les) (?:ventes|chiffres) sont (?:bien |toutes )?(?:a jour|completes?|la)$/.test(texte))
    return "est ce que la caisse est connectee";
  if (
    /^quel(?:le)?s? (?:applis?|applications?|logiciels?|outils?|services?|comptes?) (?:est|sont) (?:connectee?s?|reliee?s?|branchee?s?)$/.test(
      texte,
    ) ||
    /^pourquoi (?:est ce que )?(?:tu |vous |on )?(?:ne |n )?(?:vois|voyez|voit|as|avez|trouves?|connais|lis) (?:pas|rien)(?: (?:mes|les|de|d|a|dans|ma|mon|la|le) ?\w*){1,3}$/.test(
      texte,
    )
  )
    return "quels services sont relies";

  // « Mon attestation hygiène est valable jusqu'à quand ? »
  if (
    /(?<= |^)(?:attestation|formation|certificat|diplome) (?:d |de |a |l |haccp )*(?:hygiene|haccp)(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:valable|valide|expire\w*|renouvel\w*|perime\w*|a jour|jusqu)(?= |$)/.test(texte)
  )
    return "attestation de formation hygiene valable jusqu a quand".replace("valable jusqu a quand", "expire quand");

  // « D'où tu sors ce chiffre », « tes sources ? » : l'explication du calcul.
  if (
    /^(?:d ou (?:tu )?(?:sors|sort|prends|tiens|viennent|vient|tires)(?: tu)? (?:ce|ces|tes|les|ca)(?: chiffres?| montants?)?|(?:quelles sont )?(?:tes|vos|les) sources|c est quoi (?:tes|la|ta) sources?)$/.test(
      texte,
    )
  )
    return "d ou vient ce chiffre";

  // « La chambre froide est restée au froid cette semaine ? » : ses relevés, et non le bilan de tous les contrôles.
  // « Je suis trop staffé demain midi ? » : le planning, et non les ventes prévues.
  const trop =
    /^(?:est ce qu(?:e)? )?(?:je |on |nous )?(?:suis|est|sommes)(?: je| on| nous)? (?:(?:trop |sur |sous |assez |bien )?staffe\w*|en (?:sur|sous) ?effectif|en surnombre|trop nombreux)((?: \w+)*)$/.exec(
      texte,
    );
  if (trop) return `est ce que j ai ${/sous|assez|bien/.test(texte) ? "assez" : "trop"} de monde au planning${trop[1]}`;

  // « Qu'est-ce qui m'a coûté le plus cher en novembre ? » : vos charges, et non les hausses de prix.
  const coute =
    /^(?:qu est ce qui |ce qui )(?:m |me |nous )?(?:a |ont )?coute(?:nt)? le plus(?: cher)?((?: (?:en|ce|cette|le|la|l|sur|hier|depuis) ?.*)?)$/.exec(
      texte,
    );
  if (coute) return `plus grosses charges${coute[1]}`;

  // « Je veux fermer une semaine en août, ça me coûte combien ? » : la fermeture chiffrée, et non les salaires d'août.
  const fermeture =
    /^(?:je veux |on veut |je voudrais |je pense |je vais |on va )?(?:fermer|si (?:je|on) ferme) (.+?) (?:ca |cela )?(?:me |nous )?(?:coute|couterait|ferait perdre|fait perdre|coutera) combien$/.exec(
      texte,
    )?.[1];
  if (fermeture) return `si je ferme ${fermeture} je perds combien`;
  // « Combien on a gagné hier après les salaires ? » : ce qu'il reste, et non ce que l'équipe a coûté.
  const apresSalaires =
    /^combien (?:(?:on|j|nous) (?:a |ai |avons )?|il (?:nous |me )?)(?:gagne\w*|reste\w*|fait)(?: (.+?))? apres (?:avoir paye )?(?:les |mes |nos )?(?:salaires|paies|charges|frais)$/.exec(
      texte,
    );
  if (apresSalaires && !/(?<= )(?:banque|compte|tresorerie)(?= |$)/.test(texte))
    return `resultat ${apresSalaires[1] ?? ""}`.trim();
  // « Il faut commander quoi pour demain ? », « mon équipe fait trop d'heures ? », « je perds de l'argent sur Deliveroo ? ».
  if (
    /^(?:il faut |je dois |on doit |faut il )?(?:commander |racheter )(?:quoi|quels? produits?)(?: (?:pour )?(?:demain|cette semaine|la semaine prochaine|aujourd hui|ce week end|le week end))?$|^(?:qu est ce que |que |quoi )(?:je dois|on doit|il faut|dois je|faut il) (?:commander|racheter)(?: (?:pour )?(?:demain|cette semaine|la semaine prochaine|aujourd hui|ce week end|le week end))?$/.test(
      texte,
    )
  )
    return "quels produits je dois commander";
  if (
    /^(?:est ce que )?(?:mon |l |toute l )equipe (?:fait|travaille|a fait) (?:trop(?: d heures)?|beaucoup d heures(?: sup\w*)?)$/.test(
      texte,
    )
  )
    return "heures supplementaires de l equipe ce mois ci";
  const surPlateforme =
    /^(?:est ce que )?(?:je |on |nous )(?:perds?|perdons|gagne|gagnons) (?:de l argent|trop|quelque chose) (?:sur|avec|chez) (deliveroo|uber(?: eats)?|just eat|les plateformes)$/.exec(
      texte,
    )?.[1];
  if (surPlateforme) return `combien me coute ${surPlateforme}`;
  // « Quels sont mes points faibles ? », « les mois les plus calmes », « combien de personnes pour le réveillon ? ».
  if (
    /^(?:quels? (?:est|sont) )?(?:mes|nos|les|mon|le) (?:points? (?:faibles?|negatifs?|noirs?)|faiblesses?|defauts?)(?: du restaurant| du resto)?$/.test(
      texte,
    )
  )
    return "points a surveiller";
  if (
    /^(?:quels? (?:est |sont )?)?(?:mon |mes |le |les )?mois (?:est |sont |ou je suis |ou on est )?(?:le |les )(?:plus |moins )(?:calmes?|creux|faibles?|forts?|charges?|bons?)$|^quel est le (?:meilleur|bon) moment pour (?:prendre (?:des |mes )?(?:vacances|conges)|fermer(?: pour les vacances)?)$/.test(
      texte,
    )
  )
    return "ventes mois par mois";
  if (
    /^(?:(?:combien (?:de |d )|les |mes |des |nos )?(?:personnes|clients|couverts|monde|gens|reservations?|tables?) (?:(?:sont |est )?(?:prevue?s?|attendue?s?|reservee?s?) )?|(?:j ai|on a) (?:combien de |des )(?:reservations|tables) )(?:pour |a |au )(?:le |la )?(?:soir du |soir de )?(?:reveillon(?: du (?:nouvel an|31|31 decembre))?|31|31 decembre|nouvel an|saint sylvestre)$/.test(
      texte,
    )
  )
    return "combien de reservations le 31 decembre";
  if (
    /^(?:quelle? est |c est quoi )?(?:la |les )?(?:dates? (?:de peremption|limites?)|dlc) (?:du |de la |des |de l |de )(?!(?:documents?|contrats?|assurances?|extincteurs?)(?= |$))[a-z]{3,}(?: (?!(?:est|sont|a|depass\w*|je|on|passee?)(?= |$))[a-z]+){0,2}$/.test(
      texte,
    )
  )
    return "quels produits periment bientot";

  // « Dates limites dans le frigo » : ce qui va périmer, et non la température.
  if (/^(?:les |mes |quelles )?(?:dates? limites?|dlc|ddm)(?: (?:dans|du|de|au|des|a) .*)?$/.test(texte))
    return "quels produits periment bientot";

  if (
    /^(?:quand est |c est quand |date (?:de |du ))?(?:mon |le |ma |la )?prochaine? (?:controle|inspection|visite) (?:d |de |des |de l )?(?:hygiene|sanitaires?|ddpp|services? veterinaires?|inspecteur)$/.test(
      texte,
    )
  )
    return "quand passe l inspecteur";

  // « Gagner 1 000 € de plus », « rembourser un four à 8 000 € » : les ventes en plus qu'il faut.
  const viser =
    /^(?:de combien |combien )(?:est ce que )?(?:je |on |il )?(?:dois |doit |faut )?(?:je )?(?:augmenter|monter|vendre|faire)? ?(?:de |mes |mon |le |les |en )*(?:ventes?|ca|chiffre(?: d affaires)?|plus)? ?(?:de plus )?pour gagner (\d{2,6}) ?(?:€|euros?)(?: de plus| en plus)?$/.exec(
      texte,
    );
  if (viser) return `combien de ventes pour payer une depense de ${viser[1]} euros`;
  const rembourse =
    /^(?:en )?combien de (?:temps|mois) pour (?:rembourser|amortir|rentabiliser) (?!.*(?<= )(?:prets?|emprunts?|credits?|dettes?)(?= ))(?:un |une |mon |ma |le |la )?(\w+(?: \w+)?) (?:a|de) (\d{2,6}) ?(?:€|euros?)$/.exec(
      texte,
    );
  if (rembourse) return `combien de ventes pour payer un ${rembourse[1]} a ${rembourse[2]} euros`;

  // « Qui était en salle samedi soir ? » : samedi passé, et non le prochain.
  const passe =
    /^(qui (?:etait|etaient|travaillait|travaillaient|bossait|bossaient)(?: \w+){0,3}?) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?! dernier)((?: au)? (?:midi|soir|matin))?$/.exec(
      texte,
    );
  if (passe) return `${passe[1]} ${passe[2]} dernier${passe[3] ? ` au ${passe[3].trim().replace("au ", "")}` : ""}`;

  // « Combien Lou a travaillé la semaine dernière ? » : ses heures.
  const heuresDe =
    /^combien (?:de temps |d heures )?(?:est ce que )?(?!(?:je|on|nous|vous|ils?|elles?|ca|tu|equipe|qui|de|les|des|mes|mon|nos|notre|ma|chaque|jours?|heures?|tout|toute|sup\w*|creuses?|reelles?|perdues?)(?= ))([a-z]{3,}(?: [a-z]{2,}){0,2}) (?:a|ont) (?:travaille|bosse|fait d heures)(?: d heures)?( .+)?$/.exec(
      // « Combien d'heures Marie Martin a fait hier ? » : le même verbe, une fois les heures nommées.
      texte.replace(/^(combien d heures .* (?:a|ont)) (?:fait|faites?|effectue)(?= |$)/, "$1 travaille"),
    );
  if (heuresDe) return `combien d heures a fait ${heuresDe[1]}${heuresDe[2] ?? ""}`;

  // « Quel plat pour un intolérant au gluten ? », « client allergique aux arachides, quels plats éviter ? » : les fiches.
  const allergene =
    /(?<= )(gluten|lactose|lait|oeufs?|arachides?|cacahuetes?|crustaces?|crevettes?|soja|sesame|noix|noisettes?|amandes?|pistaches?|fruits a coque|celeri|moutarde|poissons?|mollusques?|sulfites?|lupin)(?= |$)/.exec(
      texte,
    )?.[1] ?? (/(?<= |^)c(?:o)?eliaques?(?= |$)/.test(texte) ? "gluten" : null);
  if (
    allergene &&
    /(?<= |^)(?:allergi\w*|intoleran\w*|coeliaques?|celiaques?|supporte\w* pas|digere\w* pas)(?= |$)/.test(texte) &&
    /(?<= |^)(?:plats?|desserts?|entrees?|menus?|carte|manger|mange|(?:proposer|servir|sers|propose|donner|conseiller) quoi|quoi (?:proposer|servir|donner|conseiller))(?= |$)/.test(
      texte,
    )
  )
    return /(?<= |^)(?:evit\w*|contien\w*|interdits?|pas (?:servir|proposer|donner))(?= |$)/.test(texte)
      ? `quels plats contiennent ${allergene}`
      : `quels plats sans ${allergene}`;

  // « Yanis a bossé combien de temps la semaine dernière ? » : la même question, le verbe devant.
  const tempsDe =
    /^(?!(?:je|on|nous|vous|ils?|elles?|ca|tu|les?|la|un|une|mon|mes|qui)(?= ))([a-z]{3,}(?: [a-z]{2,}){0,2}) (?:a|ont) (?:travaille|bosse) combien(?: de temps| d heures)?( .+)?$/.exec(
      texte,
    );
  if (tempsDe) return `combien d heures a fait ${tempsDe[1]}${tempsDe[2] ?? ""}`;

  // « Combien ai-je de contrats en CDD ? » : les personnes, et non les documents à vérifier.
  const contrats =
    /^combien (?:ai je |on a |j ai |y a t il |avons nous )?de contrats? (?:en |de )?(cdd|cdi|extras?|apprentis?|apprentissage)(?: (?:ai je|on a|j ai|avons nous))?$/.exec(
      texte,
    );
  if (contrats) return `combien de salaries en ${contrats[1]}`;

  // « Est-ce que Lou peut travailler dimanche ? » : ce qui est prévu pour Lou ce jour-là.
  const dispo =
    /^(?:est ce que )?(?!(?:je|on|nous|tu|il|elle|un|une|mineur|apprenti|stagiaire|salarie|quelqu|qui)(?= ))([a-z]{3,}) (?:peut|pourrait)(?: il| elle)? (?:venir )?travailler ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|ce soir|aujourd hui)(?: (?:midi|soir|matin))?)$/.exec(
      texte,
    );
  if (dispo) return `planning de ${dispo[1]} ${dispo[2]}`;

  if (/^(?:combien (?:de |d ))?(?:jours? de )?repos (?:sont )?obligatoires? par semaine$/.test(texte))
    return "repos hebdomadaire obligatoire";
  if (/^combien de (?:temps|heures?|repos|pause) entre (?:deux|2) (?:services|shifts)$/.test(texte))
    return "coupure entre deux services";

  // « Après avoir tout payé » : le verbe, et non un avoir de fournisseur.
  if (/(?<= )apres avoir (?:tout )?(?:paye|regle)(?= |$)/.test(texte))
    return texte.replace(/apres avoir (?:tout )?(?:paye|regle)/, "une fois tout paye");

  // « Quel sera mon solde fin janvier ? » : la banque à cette date, et non les ventes prévues.
  const solde =
    /^(?:quel (?:sera|serait) |combien (?:il )?(?:y )?aura(?: t il)? (?:sur |en )?|j aurai combien (?:sur |en )?)(?:mon |le |notre )?(?:solde(?: (?:bancaire|en banque|de compte))?|compte(?: en banque| bancaire)?|banque|tresorerie)((?: .+)?)$/.exec(
      texte,
    );
  if (solde) return `combien il me restera en banque${solde[1]}`;

  // « Combien va sortir de mon compte la semaine prochaine ? » : les paiements à venir.
  const sortie =
    /^combien (?:va|vont|doit|devrait) (?:il )?sortir (?:de |du )(?:mon |ma |la |notre )?(?:compte(?: en banque| bancaire)?|banque|tresorerie)((?: .+)?)$/.exec(
      texte,
    );
  if (sortie) return `combien d argent va sortir${sortie[1]}`;

  // « Combien d'argent je dois encore recevoir ? » : ce que les clients doivent, et non vos factures à payer.
  if (
    /^(?:combien (?:d argent )?(?:est ce que )?(?:je |on |il )?(?:dois|doit|me reste|nous reste)(?: a)?|qu est ce que (?:je|on) (?:dois|doit)|quel argent (?:je |on )?(?:dois|doit)) (?:encore )?(?:a )?(?:recevoir|encaisser|toucher|recuperer)$|^qui (?:me|nous) doit (?:encore )?(?:de l argent|combien|des sous)$/.test(
      texte,
    )
  )
    return "factures de mes clients";

  // « À combien j'achète le saumon ? » : le prix de ce produit, et non le total des achats.
  const achete =
    /^(?:a )?(?:combien|quel prix) (?:est ce que )?(?:je |j |on |nous )(?:achetes?|achetons|paie|paye|paies) (?:le |la |les |l |mon |ma |mes )(?!equipe|personnel|loyer|salaires?|charges?|tva|impots?|facture|fournisseurs?|electricite|assurance)([a-z]{3,}(?: [a-z]+)?)$/.exec(
      texte,
    );
  if (achete && /^(?:a |quel prix)/.test(texte)) return `prix du ${achete[1]}`;

  // « Quelle est ma note d'hygiène ? » : les contrôles, et non les avis des clients.
  if (
    /^(?:quelle est |c est quoi |quel est )?(?:ma |mon |notre |la |le )?(?:note|score) (?:d |de l |en |de )hygiene$/.test(
      texte,
    )
  )
    return "score hygiene";

  // « Qu'est-ce qui me coûte trop cher ? » : toutes les charges, et non les seuls salaires.
  if (
    /^(?:qu est ce qui|quoi|qu est ce qu il y a qui) (?:me |nous )?coute(?: le)?(?: plus| trop)?(?: cher)?$/.test(texte)
  )
    return "mes plus grosses charges";

  // « Quand passe le dératiseur ? », « contrat nuisibles » : le registre des nuisibles.
  if (
    /(?<= |^)(?:nuisibles?|derat\w*|desinsect\w*|souris|rats?|cafards?|blattes?)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:avis|achats?|factures?|ventes?|depens\w*|coute\w*)(?= |$)/.test(texte) &&
    // « Il y a une souris dans la réserve » : un fait qui demande un geste, et non la date du dernier passage.
    !/^(?:il y a|(?:j ai|on a|nous avons|j|on)(?: \w+)?) (?:une?|des|deux|plusieurs) /.test(texte)
  )
    return /(?<= |^)haccp nuisibles/.test(texte) ? texte : "controles haccp nuisibles";

  // « Prochaine révision de la hotte » : son document et son échéance.
  const revision =
    /^(?:(?:quand|a quelle date) (?:est|a lieu|faut il faire|se fait|aura lieu) )?(?:la |le )?(?:prochaine?|derniere?)? ?(?:revision|controle|entretien|verification|ramonage|maintenance) (?:de la |du |de l |des |de )(hotte|extincteurs?|chaudiere|gaz|electricite|ascenseur|alarme|climatisation|clim)$/.exec(
      texte,
    );
  if (revision && !texte.startsWith("prochain entretien")) return `prochain entretien de la ${revision[1]}`;

  // « Combien on a encaissé en liquide cette semaine » : un moyen de paiement, et non tout le chiffre.
  const moyen =
    /^(?:combien )?(?:est ce qu |est ce que )?(?:on |j |nous )?(?:a |ai |avons |a t on |ai je )?(?:combien )?(?:encaisse|recu|vendu|rentre|fait|pris)(?: combien)? (?:en |par )(liquide|especes|cash|cb|carte(?: bancaire)?|cheques?|tickets? resto|tickets? restaurants?|titres? restaurants?)((?: .*)?)$/.exec(
      texte,
    );
  if (moyen) return `combien en ${moyen[1]}${moyen[2]}`;

  // « Un groupe de 20 veut venir samedi », « j'ai un groupe de 40, que prévoir ? » : comment le recevoir.
  if (
    /(?<= |^)groupe de \d+(?= )/.test(texte) &&
    /(?<= |^)(?:veut|veulent|voudrait|vient|arrive|prevoir|je prevois|je fais quoi|comment)(?= |$)/.test(texte)
  )
    return `j ai une demande pour ${/groupe de (\d+)/.exec(texte)![1]} personnes`;
  // « Il y a des gros groupes ce week-end ? », « des groupes de plus de 10 samedi » : les grandes tables réservées (CA15-49).
  const groupe =
    /^(?:est ce qu )?(?:il y a |y a t il |j ai |on a )?(?:des |de |un |une |combien de |les )?(?:(?:tres )?(?:gros|grands?|grosses|grandes) )?(?:groupes?|tables?(?= de plus de))(?: reservee?s?)?(?: de (plus de \d{1,3})(?: personnes?| couverts?)?)?(?: (?:de )?(?:prevus?|reservee?s?|attendus?))?((?: .*)?)$/.exec(
      texte,
    );
  if (groupe && !/(?<= |^)(?:whatsapp|sites?|ventes?|ca|chiffre)(?= |$)/.test(texte))
    return `grandes tables reservees${groupe[1] ? ` de ${groupe[1]}` : ""}${groupe[2]}`;

  // « Qui est en retard dans mes fournisseurs », « un fournisseur n'a pas livré » : les livraisons (CA15-49).
  if (
    /(?<= |^)fournisseurs?(?= |$)/.test(texte) &&
    /(?<= |^)(?:en retard|pas (?:encore )?livre\w*|retards?)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:factures?|pay\w*|regl\w*|dois|doit)(?= |$)/.test(texte)
  )
    return "livraisons en retard";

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
  if (manque) return `est ce que j ai assez de monde au planning${manque[1]}`;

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
    !/(?<= |^)(?:combien|quels?|quelles?|qui|liste|ddm|preference|documents?|contrats?|titres?|cartes?|permis|passeport|assurances?|extincteurs?|visites?|attestations?|certificats?|factures?|licences?|sejour|paiement|delais?|budget|objectifs?|temperatures?|seuils?|heures?|horaires?|demain|bientot|quand|j ai|a t on|y a t il)(?= |$)/.test(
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
  // « Quel plat je vends jamais ? » : les moins vendus, et non leur marge.
  if (
    /^(?:quels? |quelles? |les )(?:plats?|produits?|desserts?|boissons?|vins?) (?:\w+ ){0,3}?(?:jamais|presque pas|presque jamais|personne ne (?:prend|commande|mange))(?= |$)/.test(
      texte,
    )
  )
    return `${/(?:plats?|produits?|desserts?|boissons?|vins?)/.exec(texte)![0].replace(/s?$/, "s")} les moins vendus ${quand(texte)}`.trim();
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
  // « Mon chef veut une avance de 300 euros » : la règle ; « un salarié veut un acompte » garde son guide.
  if (
    /(?<= |^)(?:veu[tx]|demande\w*|voudrait|reclame|besoin d)(?= ).*(?<= )avance(?= |$)/.test(texte) &&
    /(?<= |^)(?:chef|cuisini\w*|serveu\w*|commis|plongeu\w*|salariee?|employee?|equipier|quelqu un|apprentie?)(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:fournisseur|client|clients)(?= |$)/.test(texte)
  )
    return "regle de l acompte sur salaire";
  // « Je fais quoi du bon de livraison ? » : la réserve à écrire, et non les livraisons attendues.
  if (
    /^(?:et )?(?:je|on) (?:fais|fait|mets|met|ecris|ecrit|note) quoi (?:du|sur le|avec le|pour le) (?:bon(?: de livraison)?|bl)$/.test(
      texte,
    )
  )
    return "reserve sur le bon de livraison que faire";
  // « Combien on a mis de côté cette année ? » : ce qu'il reste une fois tout payé.
  const cote =
    /^combien (?:de sous |d argent |de tresorerie )?(?:(?:on|j|nous) )?(?:ai |a |avons )?(?:mis|mettre|met|mets) de cote(.*)$/.exec(
      texte,
    );
  if (cote) return `combien j ai gagne${cote[1]}`;
  // « Quel serveur fait le plus d'heures ? » : des heures par personne, le nom d'abord.
  const heures =
    /^quel(?:le)? (?:serveu\w*|cuisini\w*|salariee?|employee?|personne|commis) (?:fait|a fait|travaille|a travaille|bosse) le (plus|moins)(?: d heures?)?(.*)$/.exec(
      texte,
    );
  if (heures) return `qui a fait le ${heures[1]} d heures${heures[2]}`;
  // « Combien je paye mes salariés en moyenne ? » : pas un produit du catalogue.
  if (
    /^combien (?:je |on |nous )?(?:paye?s?|payons|donne|gagnent?|coutent?|touchent?) (?:a )?(?:mes |les |nos |un )?(?:salariee?s?|employee?s?|serveurs?|cuisiniers?|equipe) en moyenne$|^(?:quel est (?:le |mon )?)?salaire moyen(?= |$)/.test(
      texte,
    )
  )
    return avec("cout d une heure de travail", texte);
  // « Coût moyen d'une heure en novembre » : l'heure de travail, et non toute la masse salariale.
  if (/^(?:quel est )?(?:le |mon )?cout moyen d une heure(?: en \w+| ce mois(?: ci)?| le mois dernier)?$/.test(texte))
    return avec("cout d une heure de travail", texte);
  // « Bonne année », « joyeux Noël » : des vœux, et non une période.
  if (
    /^(?:(?:et )?(?:bonne (?:annee|fetes?)|bonnes fetes|joyeux noel|joyeuses (?:fetes|paques)|meilleurs voeux|bon (?:noel|reveillon|appetit|week end|dimanche))(?: (?:a (?:toi|vous|tous)|\d{4}|ialtair|ia ltair))*)$/.test(
      texte,
    )
  )
    return "bonne journee";
  // « Combien j'ai fait à midi ? » : le midi d'aujourd'hui.
  if (/^combien (?:j ai|on a|nous avons) (?:fait|vendu|encaisse) (?:a|le) midi$/.test(texte))
    return "combien j ai fait ce midi";
  // « Combien de clients viennent le lundi ? » : un lundi habituel, et non le dernier.
  const habituel =
    /^(?:il y a |on a |j ai )?(combien de (?:clients|couverts|monde|personnes)) (?:(?:viennent|vient|passent|j ai|on a|on fait|je fais|en general|d habitude) )+(?:le|les|chaque) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: en general| d habitude)?$/.exec(
      texte,
    );
  if (habituel) return `combien de clients le ${habituel[2]} en moyenne`;
  // « Les horaires de pointe » : les ventes par heure, et non les horaires de l'équipe.
  if (
    /(?<= |^)(?:heures?|horaires?) (?:de pointe|d affluence|de rush|les plus (?:charges|chargees|fortes))(?= |$)/.test(
      texte,
    )
  )
    return "a quelle heure j ai le plus de monde";
  // « La date limite de paiement est dépassée » : les factures en retard, et non les moyens de paiement.
  if (
    /(?<= |^)(?:dates?(?: limites?)?|delais?|echeances?) (?:de |du |des )?(?:paiements?|reglements?|factures?) (?:est|sont) (?:\w+ )?(?:depassee?s?|passee?s?)$/.test(
      texte,
    )
  )
    return "quelles factures sont en retard";
  // « Mon four affiche E12 » : un code d'erreur, et non une affiche.
  if (
    /(?<= |^)(?:affich\w*|marqu\w*|indiqu\w*|code|message) (?:\w+ ){0,2}?(?:[a-z]{1,3} ?\d{1,3}|err\w*(?: \d{1,3})?)$/.test(
      texte,
    ) &&
    APPAREIL_DE_CUISINE.test(texte)
  )
    return `${APPAREIL_DE_CUISINE.exec(texte)![0]} affiche un code erreur`;
  // « La crème a dépassé sa date » : la date limite du produit.
  if (
    /^(?!.*(?<= |^)(?:factures?|contrats?|paiements?|declarations?|visites?|combien|quels?|quelles?)(?= |$)).*(?<= )(?:a|ont) (?:largement |deja )?depasse (?:sa|la|leur) (?:date|dlc)(?= |$)/.test(
      texte,
    )
  )
    return "dlc depassee je peux servir";
  // « Qui a annulé pour demain ? » : les réservations. « Qui a annulé un ticket ? » reste une affaire de caisse.
  const annule =
    /^(?:qui a annulee?|combien (?:de tables?|de clients?|de reservations?)? ?(?:ont |a )?annulee?s?|(?:combien d |des |les |il y a des )?annulations?) (?:de |pour )?(ce soir|ce midi|demain(?: soir| midi)?)$/.exec(
      texte,
    );
  if (annule) return `combien de reservations annulees ${annule[1]}`;
  // « Le gaz par rapport à l'an dernier » : la dépense d'énergie, et non le CA.
  if (
    /^(?:le |la |mon |ma |l )?(?:gaz|electricite|eau|energie) (?:(?:par rapport|compare\w*) a |contre )(?:l an(?:nee)? (?:derniere?|passee?)|l annee d avant)$/.test(
      texte,
    )
  )
    return "energie sur un an par rapport a l an dernier";
  // « Un contrôleur est là, je lui montre quoi ? »
  if (
    /(?<= |^)(?:controleu\w*|inspect\w*|services? veterinaires?|hygiene)(?= ).*(?<= )(?:montr\w*|donn\w*|present\w*|prepar\w*|fais quoi|faire quoi)(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:est la|arrive\w*|debarque|devant|vient|passe)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:travail|urssaf|impots?|fiscal|douanes?)(?= |$)/.test(texte)
  )
    return "l inspecteur est arrive que montrer";
  // « Est-ce que je gagne assez pour embaucher un cuisinier ? »
  if (
    /(?<= |^)(?:gagne|ai|a|avons|rentre) (?:assez|les moyens)(?= ).*(?<= )(?:embauch\w*|recrut\w*|prendre quelqu un)(?= |$)/.test(
      texte,
    )
  )
    return "est ce que je peux embaucher quelqu un";
  // « Combien d'heures de ménage par semaine ? » : une tâche, et non la durée légale du travail.
  if (/^combien d heures de (?:menage|nettoyage|plonge|mise en place|preparation|vaisselle)(?= |$)/.test(texte))
    return "heures passees par tache";
  // « Quel pourcentage de TVA sur la bière ? » : le taux, et non la TVA encaissée.
  const taux =
    /^(?:c est quoi |quel(?:le)? (?:est |pourcentage de |pourcentage |taux de |taux )?|combien (?:de |en )?)(?:la |le )?(?:taux de )?tva (?:pour|sur) (?:la |le |les |l |un |une |du |des )?(\w+(?: \w+)?)$/.exec(
      texte,
    )?.[1];
  if (taux && !/(?<= |^)(?:mois|semaine|ventes?|achats?|factures?|jour|annee|an)(?= |$)/.test(taux))
    return `tva sur ${/^(?:bieres?|vins?|cocktails?|champagne|whisky|rhum|digestifs?|aperitifs?|spiritueux|alcools?)(?= |$)/.test(taux) ? "l alcool" : taux}`;
  // « Qui travaille le plus le week-end ? » : les heures faites, et non les horaires à venir.
  if (/^qui (?:travaille|bosse) le (plus|moins)(?= |$)/.test(texte))
    return `qui a fait le ${/^qui \w+ le (plus|moins)/.exec(texte)![1]} d heures ${texte.replace(/^qui \w+ le (?:plus|moins) ?/, "")}`.trim();
  // « Le client de 20 h vient avec combien de personnes ? » : la réservation de ce soir.
  if (
    /(?<= |^)(?:clients?|table|reservation|resa) (?:de |d |a )(\d{1,2}) ?h(?:\d\d|eures?)?(?= |$)/.test(texte) &&
    /(?<= |^)combien(?= |$)/.test(texte) &&
    !/(?<= |^)(?:addition|depense\w*|paye\w*|ca|ventes?)(?= |$)/.test(texte)
  )
    return `reservations ${/(?<= )(?:hier|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))(?= |$)/.exec(texte)?.[0] ?? "ce soir"}`;
  // « Imprime le planning » : ALTAIR n'imprime pas à votre place, il montre comment faire.
  if (/^(?:imprime\w*|sors|sort) (?:moi )?(?:le |mon |les )?plannings?(?= |$)/.test(texte))
    return "comment imprimer le planning";
  // « Un avis négatif est arrivé cette semaine ? » : des avis, et non des livraisons.
  if (/(?<= |^)(?:avis|commentaires?) (?:\w+ ){0,2}?(?:est|sont) (?:arrivee?s?|tombee?s?)(?= |$)/.test(texte))
    return texte.replace(/(?<= |^)(?:est|sont) (?:arrivee?s?|tombee?s?)(?= |$)/, "recu");
  // « Combien de cafés j'ai offerts ? », « on perd combien avec les gratuits ? » : les offerts de la caisse.
  if (
    /(?<= |^)(?:offerts?|offertes?|gratuits?|gratuites?|on offre|j offre)(?= |$)/.test(texte) &&
    /(?<= |^)(?:combien|les produits|les plats|perd|coute\w*)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:livraison|altair|abonnement|clients?|remise)(?= |$)/.test(texte)
  )
    return `combien d offerts ${quand(texte)}`.trim();
  // « Y a-t-il des shifts sans personne la semaine prochaine ? »
  const vacant =
    /(?<= |^)(?:shifts?|horaires?|services?|postes?|creneaux?) (?:(?:sont|encore) )?(?:sans personne|non attribuee?s?|pas attribuee?s?|vides?|libres?)(?: (.+))?$/.exec(
      texte,
    );
  if (vacant) return `shifts a pourvoir ${vacant[1] ?? ""}`.trim();
  // « Qui peut faire l'ouverture samedi ? » : ceux qui commencent ce jour-là, et non la liste des tâches.
  const ouverture =
    /^qui (?:est ce qui )?(?:peut |va |doit )?(?:faire|fait|assure|assurer|s occupe de|prend) (?:l |la )(ouverture|fermeture)(?: (.+))?$/.exec(
      texte,
    );
  if (ouverture)
    return `qui ${ouverture[1] === "ouverture" ? "commence en premier" : "finit en dernier"} ${ouverture[2] ?? "aujourd hui"}`;
  // « Le resto est plein vendredi ? » : les tables réservées ce jour-là, et non les couverts du vendredi passé.
  const plein =
    /^(?:est ce que |est ce qu )?(?:le |mon |notre )?(?:resto|restaurant|service|on|la salle)(?: du (?:midi|soir))? est (?:deja |presque )?(?:pleine?|complete?|remplie?) (?:pour |ce )?(?!(?:de|d|a|en|le|comme|quand|chaque|tous) )(\w+(?: (?:prochain|soir|midi|matin|prochaine)){0,2})$/.exec(
      texte,
    )?.[1];
  if (plein && seulementPeriode(plein.replace(/(?<= |^)(?:soir|midi|matin)(?= |$)/g, "").trim()))
    return `reservations ${plein}`;
  // « Je peux donner sa semaine à Yanis en janvier ? » : qui est déjà absent, avant de dire oui.
  const conge =
    /^(?:est ce que )?(?:je peux|on peut|puis je) (?:donner|accorder|accepter|valider) (?:sa |une |la |ses |les |des )(?:semaine|conges|vacances|jours)(?: de (?:conges|vacances))? (?:a|de|d) \w+ (?:en |pour |du |la |le )?(.+)$/.exec(
      texte,
    )?.[1];
  if (conge) return `qui est en conges ${conge}`;

  // « Est-ce que le midi marche mieux que le soir en ce moment ? », « que disent les clients en ce moment ? » : une
  // tendance, et non la journée qui commence.
  if (
    / (?:en ce moment|ces temps ci)$/.test(texte) &&
    /(?<= |^)(?:mieux|bien|mal|disent|pensent|avis|plus|moins)(?= |$)/.test(texte) &&
    /(?<= |^)(?:midis?|soirs?|clients|avis|vend\w*|marche\w*|part(?:ent)?)(?= |$)/.test(texte)
  )
    return texte.replace(/ (?:en ce moment|ces temps ci)$/, "");

  const froid = relireFroid(texte);
  if (froid) return froid;

  // « Et si je perds 10 % de mes ventes »
  const perte =
    /^(?:et )?si (?:je |on |nous )(perds?|perd|gagne) (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?)) (?:de |d )(?:mes |mon )?(?:ventes?|clients?|ca|chiffre(?: d affaires)?|couverts?)$/.exec(
      texte,
    );
  if (perte) return `si je vends ${perte[2]} de ${perte[1]!.startsWith("perd") ? "moins" : "plus"}`;

  // « Commande en attente de livraison » : une liste demandée, et non l'ordre de commander.
  if (
    /^(?:mes |les |quelles? )?(?:commandes?|livraisons?) (?:sont )?(?:en attente|en cours|attendues?|pas arrivees?)(?: de livraison| de reception)?$/.test(
      texte,
    )
  )
    return "mes commandes pas encore recues";

  // « Nettoyage fait hier soir ? », « le ménage a été fait ? »
  if (
    /^(?:est ce que )?(?:le |mon )?(?:nettoyage|menage) (?:(?:d hier(?: soir)?|du jour|du matin|du soir) )?(?:(?:a|a bien|est|est bien) (?:ete )?)?(?:bien )?(?:fait|ok|valide|termine)(?= |$)/.test(
      texte,
    )
  )
    return `la cuisine a ete nettoyee ${jours(texte)}`.trim();

  // « Combien je paie Metro », « combien je paie la boucherie par mois » : un fournisseur, et non les salaires.
  const paie =
    /^combien (?:je |on |nous )(?:paie|paye|payons|verse|donne)s? (?:a |chez |au )?(?:la |le |l |mon |ma )?(metro|transgourmet|sysco|pomona|passion froid|brake|promocash|episaveurs|terreazur|boucherie|boucher|poissonnerie|poissonnier|primeur|maraicher|boulangerie|boulanger|cremerie|brasseur|caviste)(?= |$)/.exec(
      texte,
    )?.[1];
  if (paie)
    return `combien j ai depense chez ${paie} ${/par mois|chaque mois/.test(texte) ? "le mois dernier" : quand(texte)}`.trim();

  // « J'ai besoin de combien de cuisiniers demain »
  const besoin =
    /^(?:j ai|on a) besoin de combien de (cuisiniers?|serveurs?|serveuses?|personnes?|monde)(?= |$)(.*)$/.exec(texte);
  if (besoin) return `combien de ${besoin[1]} il faut${besoin[2]}`;

  // « Combien je paie mon cuisinier », « combien coûte le barman par mois » : un poste, et non un produit acheté.
  const cout = new RegExp(
    `^(?:combien (?:me |nous |ca me )?(?:coute(?:nt)?|revien(?:t|nent)) |combien (?:je |on |nous )(?:paie|paye|payons|depense)(?:s|nt)? (?:pour |en )?|(?:ca |cela )?(?:me |nous )?coute(?:nt)? combien )${ARTICLE}(${METIER})(?= |$)(?!.* (?:smic|heures?|jour|jours)(?= |$))`,
  ).exec(texte)?.[1];
  // « Combien je paie mon cuisinier » : une seule personne, dont la paie n'est jamais donnée ici.
  if (cout && /s$|^plonge$/.test(cout) === false && /(?<= |^)(?:mon|ma|notre) /.test(texte))
    return `combien gagne mon ${cout}`;
  if (cout)
    return /s$|^plonge$/.test(cout) && cout !== "commis"
      ? avec("masse salariale", texte)
      : "combien coute un serveur par mois";
  if (
    new RegExp(`^${ARTICLE}(?:cout|salaires?|paies?) ${ARTICLE}(?:de |de l )?${METIER}(?= |$)`).test(texte) &&
    /s(?= |$)/.test(texte.split(" ").find((m) => new RegExp(`^${METIER}$`).test(m)) ?? "")
  )
    return avec("masse salariale", texte);

  // « Combien me coûte ma cuisine en personnel »
  const lieu =
    /^combien (?:me |nous )?coute (?:la |ma |le |mon )?(cuisine|salle|bar) en (?:personnel|salaires?)(?= |$)/.exec(
      texte,
    )?.[1];
  if (lieu) return avec(`cout du personnel en ${lieu}`, texte);

  // « Mon assurance est payée ce mois-ci ? » : la charge, avec la limite dite (`direPaiement`).
  const paye = chargePayee(texte);
  if (paye)
    return paye.startsWith("salaire")
      ? avec("masse salariale", texte)
      : `charge ${paye} ${quand(texte) || "le mois dernier"}`;

  // « Les fiches de paie sont prêtes ? »
  if (/^(?:est ce que )?(?:les |mes )?(?:fiches?|bulletins?) de paies? (?:sont|est|ont ete) \w+$/.test(texte))
    return "bulletins de paie";

  // « Le chiffre baisse pourquoi » : la même question que « pourquoi le chiffre baisse ».
  const pourquoi =
    /^((?:le |mon |mes |les )?(?:ca|chiffre(?: d affaires)?|ventes) (?:baisse|chute|recule|diminue|monte|augmente)(?:nt)?) pourquoi$/.exec(
      texte,
    )?.[1];
  return pourquoi ? `pourquoi ${pourquoi}` : null;
}

const PAYEE = "(?:payee?s?|reglee?s?|passee?s?|prelevee?s?|viree?s?|versee?s?)";

/** La charge dont on demande si elle est payée, ou rien. « J'ai payé combien d'électricité » demande un montant. */
export function chargePayee(texte: string): string | null {
  if (/(?<= |^)(?:(?<!le )combien|montant|prix|qui)(?= |$)/.test(texte)) return null;
  return (
    new RegExp(
      `^(?:est ce que )?(?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?: (?:de |d |du mois de )?(?:${MOIS}))? (?:est|sont|a|ont)(?: t il| t elle)? (?:bien |deja |ete )*${PAYEE}(?= |$)`,
    ).exec(texte)?.[1] ??
    // « Quand est payé le loyer »
    new RegExp(
      `^quand (?:est|sont|a ete|ont ete)(?: ce que)? (?:${PAYEE} )?(?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?: (?:est|sont) ${PAYEE})?$`,
    ).exec(texte)?.[1] ??
    new RegExp(
      `^(?:est ce que |est ce qu )?(?:j ai|on a|ai je|a t on|nous avons) (?:bien |deja )*(?:paye|regle|verse|vire) (?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?= |$)`,
    ).exec(texte)?.[1] ??
    null
  );
}

/** « Je vends plus de vin que de bière ? », « compare le vin et la bière » : les deux produits, chacun avec ses ventes. */
export function deuxProduits(texte: string): [string, string, string] | null {
  const m =
    new RegExp(
      `^(?:est ce que |est ce qu )?(?:je |on |nous )(?:vends?|vendons|fais|fait|sers|sert) (?:plus|moins|autant) (?:de |d )?(${PRODUIT}) (?:que|qu|ou) (?:de |d |les? |la |des )?(${PRODUIT})(?= |$)`,
    ).exec(texte) ??
    new RegExp(
      `^(?:compare|comparer|comparaison|difference)(?: moi)?(?: (?:entre|ventes?|de|des|d))* (?:le |la |les |l )?(${PRODUIT}) (?:et|avec|a|contre|ou) (?:de |d |le |la |les |l |des )?(${PRODUIT})(?= |$)`,
    ).exec(texte);
  return m && m[1] !== m[2] ? [m[1]!, m[2]!, quand(texte)] : null;
}

/** « Je voudrais savoir si… », « dis-moi si… » : la question vient après. */
const POLITESSE =
  /^(?:(?:je|on) (?:voudrais|voudrait|veux|voulais|aimerais|aimerait|souhaite) savoir|dis moi|tu peux me dire|peux tu me dire|j aimerais bien savoir) (?:si |s )(?=\w)/;
/** « Décembre est meilleur que novembre ? » : les ventes des deux mois. */
const MOIS_CONTRE_MOIS = new RegExp(
  `^(?:est ce que )?(?:le mois de )?((?:${MOIS})(?: 20\\d\\d)?) (?:est|a ete|etait|marche|a marche|fait|a fait)(?: t)?(?: il)? (?:meilleur|mieux|plus fort|moins bon|pire|plus calme|moins fort) (?:que|qu) (?:le mois de )?((?:${MOIS})(?: 20\\d\\d)?)$`,
);
/** « Lequel est le meilleur entre novembre et décembre ? », « quel mois a le mieux marché, novembre ou décembre ? » */
const LEQUEL_DES_MOIS = new RegExp(
  `^(?:lequel|quel mois) (?:est |a ete |etait |a |marche )?(?:le )?(?:plus |moins )?(?:meilleur|mieux|bon|fort|pire|calme)(?: marche)? (?:entre )?((?:${MOIS})(?: 20\\d\\d)?) (?:et|ou) ((?:${MOIS})(?: 20\\d\\d)?)$`,
);

export function relireFamille(ecrit: string): string {
  const texte = ecrit
    .replace(POLITESSE, "")
    // « Un client demande si le tiramisu contient des noix » : la question du client est celle à lire.
    .replace(
      /^(?:j ai |il y a )?(?:un|une|des|mon|ma) clien(?:ts?|tes?) (?:qui )?(?:me |nous )?demande(?:nt)? (?=(?:si|s|quels?|quelles?) )(?:si |s )?/,
      "",
    );
  const mois = MOIS_CONTRE_MOIS.exec(texte);
  if (mois) return `compare ${mois[1]} et ${mois[2]}`;
  const lequel = LEQUEL_DES_MOIS.exec(texte);
  if (lequel) return `compare ${lequel[1]} et ${lequel[2]}`;
  const quotidien = relireQuotidien(texte);
  if (quotidien) return quotidien;

  if (FROID.test(texte) && (!PAS_LES_DEGRES.test(texte) || HORS_LIMITES.test(texte)))
    return `${appareil(texte)} ${jours(texte) || quand(texte) || (mot("problemes?|soucis?|alertes?").test(texte) ? "des 7 derniers jours" : "")}`.trim();

  // « Le vin se vend mieux quel jour ? », « quel jour de la semaine marche le mieux pour les formules ? »
  const jour = new RegExp(
    `^(?=.*(?<= |^)quels? jours?(?= |$))(?=.*(?<= |^)(?:mieux|meilleure?|plus|moins|pire)(?= |$)).*(?<= |^)(?:le |la |les |l |mes |mon |de |des |du |d )(${PRODUIT})(?= |$)`,
  ).exec(texte)?.[1];
  if (jour && !mot("commander|livr\\w*|rentables?|marge|gagne|prix").test(texte))
    return avec(`quel jour on vend le ${FAIBLE.test(texte) ? "moins" : "plus"} de ${jour}`, texte);

  // « Quelle part de mon chiffre vient du café ? », « les desserts pèsent combien dans mes ventes ? »
  const part =
    new RegExp(
      `^(?:quelle part|quel pourcentage|combien|quelle proportion) .*(?:ca|chiffre(?: d affaires)?|ventes) .*?(?:vien(?:t|nent)|provien(?:t|nent)|represente(?:nt)?|est fait(?:e)?|c est) (?:par |avec )?(?:du |des |de la |de l |de |le |la |les |l )?(${PRODUIT})(?= |$)`,
    ).exec(texte)?.[1] ??
    new RegExp(
      `^(?:le |la |les |l )?(${PRODUIT}) (?:c est |ca )?(?:pese(?:nt)?|represente(?:nt)?|fait|font) (?:combien|quelle part|quel pourcentage) (?:dans |de |du |sur )(?:mes |mon |le |les )?(?:ca|chiffre|ventes|recettes)`,
    ).exec(texte)?.[1];
  // « Combien pèse le vin dans mes ventes ? »
  const poids = new RegExp(
    `^combien (?:pese(?:nt)?|represente(?:nt)?|font|fait) (?:le |la |les |l )?(${PRODUIT}) (?:dans|sur|de) (?:mes |mon |le |les )?(?:ca|chiffre|ventes|recettes)`,
  ).exec(texte)?.[1];
  if (poids) return avec(`part de ${poids} dans le ca`, texte);
  if (part) return avec(`part de ${part} dans le ca`, texte);

  // « Compare le café entre novembre et octobre » : les ventes de ce produit.
  const compare = new RegExp(
    `^(?:compare|comparer|comparaison)(?: moi)? (?:le |la |les |l |du |des |de )(${PRODUIT}) (.+)$`,
  ).exec(texte);
  const deuxMois =
    compare &&
    new RegExp(
      `^(?:de |d |en )?((?:${MOIS})(?: 20\\d\\d)?) (?:et|avec|a) (?:de |d |en )?((?:${MOIS})(?: 20\\d\\d)?)$`,
    ).exec(compare[2]!);
  if (deuxMois) return `difference ventes de ${compare[1]} entre ${deuxMois[1]} et ${deuxMois[2]}`;
  if (compare) return `difference ventes de ${compare[1]} ${compare[2]}`;

  return (
    texte
      // « Si je sers 8 formules de plus », « 8 cafés de plus par jour, ça rapporte combien ? »
      .replace(
        /^((?:et )?si (?:je |on |nous )?)(?:sers|sert|servais|servait|servions|sors|sort|fais|ajoute|passe a) (?=\d+ [a-z]{3,})/,
        "$1vends ",
      )
      .replace(
        /^(?:combien (?:me |ca |nous )?(?:rapporte\w*|fer(?:ait|aient)|fait|font) )?(\d+ (?!euros?|couverts?|clients?|personnes?|heures?|jours?|pour|tickets?|points?)[a-z]{3,}(?: [a-z]+){0,2} (?:de|en) (?:plus|moins)(?: (?:par|chaque) (?:jour|semaine|mois))?)(?: (?:ca |cela )?(?:me |nous )?(?:rapporte\w*|fait|ferait|donne) (?:combien|quoi))?$/,
        "si je vends $1",
      )
      // « Si j'ajoute 5 cocktails par soir »
      .replace(
        /^((?:et )?si (?:je |j |on |nous )?)(?:ajout\w*|rajout\w*|vends? encore) (\d+ [a-z]{3,}(?: [a-z]+){0,2}?)(?: (?:de|en) plus)? (?:par|chaque) (jour|soir|midi|service|semaine|mois)$/,
        (_, d: string, x: string, p: string) =>
          `${d.replace(/(?<= )j $/, "je ")}vends ${x} de plus par ${/semaine|mois/.test(p) ? p : "jour"}`,
      )
      // « Je veux m'acheter un piano à 12 000 € » : ce qu'il resterait en banque.
      .replace(
        /^(?:est ce que )?(?:je |on |nous )(?:veux|veut|voudrais|voudrait|aimerais|pense|compte) (?:m |nous )?(?:acheter|investir|depenser|changer|payer) ((?:\w+ ){0,6}\d{3,7})(?: ?(?:€|euros?))?(?: .*)?$/,
        "est ce que je peux acheter $1 euros",
      )
      // « Est-ce qu'on ouvre le 1er janvier ? », « quels jours on ferme en janvier ? »
      .replace(
        /^(?:est ce que |est ce qu )?(?:on |je |nous )(?:ouvre|ferme|ouvrons|fermons|travaille)s? (?=(?:le \d{1,2}(?:er)?(?: [a-z]{3,})?|demain|a noel|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)(?: prochain)?$)/,
        "prevision fermeture ",
      )
      .replace(
        /^quels? jours? (?:est ce qu )?(?:on |je |nous )(?:est |sera |serons |sommes )?(?:ferme|fermes|fermons)(?: (en \w+|cette semaine|la semaine prochaine|le mois prochain|ce mois(?: ci)?))?$/,
        (_, q?: string) => `prevision fermeture ${q ?? "des 30 prochains jours"}`,
      )
      // « Mes achats alimentaires » : la nourriture, et non un fournisseur de ce nom.
      .replace(
        /^(?:quels? (?:sont )?)?(?:mes |les |nos )?(?:achats?|depenses?|factures?) alimentaires?( (?:de|d)(?= ))?(?= |$)/,
        (_, de?: string) => `combien j ai depense en nourriture${de ? " en" : ""}`,
      )
      // « Couverts de novembre 2025 » : ceux qui ont été servis, et non une prévision.
      .replace(
        new RegExp(`^(?:les |mes |nos )?couverts (?:de |d |en |du mois de |du mois d )(?=(?:${MOIS})(?= |$))`),
        "combien de couverts en ",
      )
      // « Quelle charge a le plus baissé ? »
      .replace(
        /^(?:quelles?|la|les) (?:est la |sont les )?(charges?|depenses?|frais) (?:qui )?(?:a|ont|est|sont) (?:le )?(?:plus )?(baisse|diminue|recule|augmente|monte|grimpe|explose|derape|flambe)\w*(?= |$)/,
        (_, __, v: string) => `quelles charges ont ${/^(?:explose|derape|flambe)/.test(v) ? "augmente" : v}`,
      )
      .replace(
        /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:montent|augmentent)|en hausse)(?= |$)/,
        "quelles charges ont augmente",
      )
      .replace(
        /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:baissent|diminuent)|en baisse)(?= |$)/,
        "quelles charges ont baisse",
      )
      // « Quelles pannes sont ouvertes ? », « il y a des pannes ? »
      .replace(
        /^(?:est ce qu |est ce que )?(?:quelles?|combien de|il y a (?:des|une)|y a t il (?:des|une)|j ai (?:des|une)) pannes?(?: (?:sont|est|reste\w*|encore|toujours|ouvertes?|en cours|non reparees?|actuellement|en ce moment))*$/,
        "materiel en panne",
      )
      // « Quel plat me rapporte le plus d'argent ? » : la marge des plats, et non l'argent en banque.
      .replace(
        /^(?:quels? (?:est le |sont les )?|le |les )plats? (?:qui )?(?:me |nous )?rapporte(?:nt)? le plus(?: d argent)?$/,
        "quel plat rapporte le plus",
      )
      // « Les ventes de décembre par semaine »
      .replace(
        new RegExp(`^(?:les |mes |nos )?(?:ventes?|ca|chiffre d affaires) (?:de |d |en )(${MOIS}) par semaine$`),
        "ventes par semaine en $1",
      )
      .replace(
        /^(?:a partir de|a) quelle heure (?:est ce que )?(?:je suis|on est|je deviens|on devient) rentable(?: (?:le|la|dans la) (?:jour|journee))?$/,
        "seuil de rentabilite par jour",
      )
      // « Coût des réparations » : la charge d'entretien, et non le coût des marchandises.
      .replace(
        /^(?:le |mon |mes |quel est le )?(?:cout|depenses?|montant|budget) (?:des |de |de la |d |en )(?:mes |nos )?(?:reparations?|depannages?)(?= |$)|^combien (?:j ai |on a )?(?:depense|paye|mis) (?:en|pour|dans) (?:les |des |mes )?(?:reparations?|depannages?)(?= |$)/,
        "combien m ont coute les reparations",
      )
      // « On a fermé trois jours en août, on a perdu combien ? » : la même estimation, pour une fermeture passée.
      .replace(
        /^(?:on a|j ai|nous avons) ferme (.*(?:jours?|semaines?|mois)(?: .+)?) (?:on a|j ai|nous avons|ca (?:m |nous )?a) (?:perdu|coute) combien$/,
        "si je ferme $1 je perds combien",
      )
      // « Le midi en semaine, ça tourne comment ? » : les ventes de chaque midi, et non le compte rendu.
      .replace(
        /^(?:et )?(?:le |les |ce )?(midi|soir)s? (?:en semaine |de (?:la )?semaine )(?:ca )?(?:tourne|marche|donne|se passe|fait)(?:nt)? (?:comment|combien|quoi|bien)$|^comment (?:ca )?(?:tourne|marche|se passe) (?:le |les )?(midi|soir)s? (?:en|de la|la) semaine$/,
        (_, a?: string, b?: string) => `quel ${a ?? b} marche le mieux`,
      )
      // « J'ai combien de sous de côté ? » : le solde en banque.
      .replace(
        /^(?:j ai |on a |il (?:me |nous )?reste |il y a )?combien (?:de sous|de tresorerie|de cash|d argent)(?: (?:j ai|on a|il (?:me |nous )?reste))?(?: (?:de cote|en reserve|d avance|devant (?:moi|nous)))?$/,
        "combien j ai en banque",
      )
      // « Le beurre a augmenté depuis quand ? » : le suivi de son prix.
      .replace(
        /^(?:depuis quand )(?:le |la |les |l )([a-z]{3,}) (?:coute|a augmente|est|a pris)(?: .+)?$|^(?:le |la |les |l )([a-z]{3,}) (?:coute(?:nt)? plus cher|a augmente|ont augmente) depuis quand$/,
        (_, a?: string, b?: string) => `prix du ${a ?? b}`,
      )
      // « Combien j'ai facturé de traiteur ? » : ce que l'on vend, et non les factures reçues.
      .replace(
        /^combien (j ai|on a|nous avons) factures? (?=(?:de |d |en )(?!fournisseurs?|achats?))/,
        "combien $1 vendu ",
      )
      // « On a fait combien à Halloween ? » : une date.
      .replace(/(?<= |^)(?:a|pour|pendant|le soir d|la nuit d) halloween(?= |$)/, "le 31 octobre")
      // « CA de la fête nationale », « ventes d'halloween » : une date, et non le nom d'un produit.
      .replace(
        /(?<=^(?:mon |mes |le |les |quel (?:est|etait) le )?(?:ca|chiffre(?: d affaires)?|ventes?|recettes?|couverts) )(?:de |d |a |pour )?(?:la |l )?(fete nationale|fete du travail|fete de la musique|halloween)(?= |$)/,
        (_, nom: string) =>
          `du ${{ "fete nationale": "14 juillet", "fete du travail": "1er mai", "fete de la musique": "21 juin", halloween: "31 octobre" }[nom]}`,
      )
      // « Prévois-moi le chiffre du 31 » : une prévision, donc le 31 à venir et non le dernier passé.
      .replace(
        /^(?:prevois|prevoyez|anticipe|estime)(?: moi| nous)? (?:le |les |mon |mes |la |ma )?(?:chiffre(?: d affaires)?|ca|ventes|recettes?) (?!d hier|du mois dernier|de la semaine derniere)/,
        "prevision du ca ",
      )
      // « Mon plat qui me coûte le plus cher à faire » : une recette, et non un salaire.
      .replace(
        /^(?:c est quoi |quel est |quels sont )?(?:le |mon |les |mes )?(plats?|recettes?|desserts?|entrees?) (?:qui )?(?:me |nous )?coute(?:nt)? le plus(?: cher)?(?: a (?:faire|produire|preparer))?$/,
        "mon $1 le plus cher a faire",
      )
      // « Quand commence Camille ? » : la date de son contrat.
      .replace(
        /^quand (?:est ce que )?(?:commence|demarre|debute) (?!le |la |les |l |mon |ma |mes |un |une )([a-z]{3,})$/,
        "quand $1 a commence",
      )
      // « Ça sert à quoi le prime cost ? » : ce que le mot veut dire, et non son montant.
      .replace(
        /^(?:(?:et )?(?:ca|il|elle) )?(?:sert|servent) a quoi (?:le |la |les |l |un |une )?(.+)$/,
        "c est quoi $1",
      )
      // « Je suis dans les clous sur le personnel ? » : ce coût face au repère.
      .replace(
        /^(?:est ce que )?(?:je suis|on est|suis je|sommes nous) (?:dans les (?:clous|normes?)|bon|bien|au bon niveau) (?:sur|pour|cote) (?:le |la |les |mon |ma |mes )?(personnel|salaires|masse salariale|equipe|loyer|matieres?|marchandises|food cost|energie)$/,
        "part de $1 dans le ca",
      )
      // « Pourquoi le bénéfice est si bas ? » : où part l'argent, et non la liste des anomalies.
      .replace(
        /^pourquoi (?:le |mon |ma |la |notre |est ce que je fais (?:si |aussi )peu de )?(?:benefices?|resultat|marge|rentabilite) (?:est |sont )?(?:si |aussi |trop |tres )?(?:bas|basse|faible|petite?|mauvaise?|nulle?)$/,
        "comment ameliorer ma rentabilite",
      )
      .replace(
        /^(?:fais |faire |fais moi )?(?:le |un )?(?:point|bilan|resume) (?:sur |de |des )(?:mes |les |nos )?fournisseurs$/,
        "combien ai je achete ce mois ci et chez qui",
      )
      // « Qui remplace Camille si elle est malade ? » : la même recherche que « qui peut remplacer Camille ? ».
      .replace(
        /^qui (?:remplace|remplacerait|remplacera) (?!le |la |les |un |une )([a-z]{3,}) (?:si|quand) .+$/,
        "qui peut remplacer $1",
      )
      // « Je n'arrive pas à me connecter à ma caisse » : la liaison de la caisse, et non le mot de passe.
      .replace(
        /^(?:je n arrive (?:pas|plus) a |impossible de |on n arrive (?:pas|plus) a )(?:me |se )?(?:connecter|relier|brancher) (?:a |avec )?(?:ma |la |notre )caisse$/,
        "ma caisse est bien reliee",
      )
      .replace(
        /^quand (?:a eu lieu|a ete|etait|est arrivee?|date) (?:la |ma )?derniere livraison(?= |$)/,
        "derniere livraison",
      )
      // « Combien de couverts je dois prévoir le 31 ? » : ceux à venir, et non ceux du mois passé.
      .replace(
        /^(?:(?:je|on) (?:dois|doit) prevoir )?combien de (?:couverts|clients) (?:est ce que )?(?:(?:je|on) (?:dois|doit|peux|peut) |dois je |faut il |il faut )?(?:prevoir|attendre) /,
        "combien de couverts prevus ",
      )
      .replace(
        /^(?:je|on) (?:dois|doit) (?:prevoir|attendre) combien de (?:couverts|clients) /,
        "combien de couverts prevus ",
      )
      .replace(
        /^(?:la |une )?(?:prevision|estimation) (?:du nombre )?de (?:couverts|clients) /,
        "combien de couverts prevus ",
      )
      // « Combien de jours de vacances reste-t-il à Marie ? » : ses congés.
      .replace(
        /^(combien (?:de jours )?de|solde de) vacances (?=(?:est ce qu il |il )?(?:me |lui )?(?:reste|restants?)(?= |$))/,
        "$1 conges ",
      )
      // « Combien de repas offerts ? » : ce que la caisse a compté en offerts, et non tous les couverts.
      .replace(
        /^combien (?:de |d )(?:repas|plats?|cafes?|boissons?|desserts?|verres?|articles?|produits?|tables?) offerts?(?= |$)/,
        "remises et offerts",
      )
      // Tour 44 : l'électricité n'est pas un fournisseur, « 200 000 € ce mois-ci » compte ce qui est déjà fait.
      .replace(
        /^(?:est ce que |est ce qu )?(?:je |on )(?:depense|consomme|paie|paye) trop (?:en |d |de |pour (?:le |la |l )?)(electricite|energie|gaz|loyer|assurances?|abonnements?|publicite)(?= |$)/,
        "charges de $1",
      )
      .replace(
        /^(?:(?:quelle|quelles) (?:est |sont )?(?:la |les )?)?differences? entre (?:mes|les|nos) (?:deux |2 |trois )?(?:restaurants?|etablissements?|sites|adresses)$/,
        "quel restaurant vend le plus",
      )
      .replace(
        /^((?:mes |les |nos )?ventes baissent|(?:mon |le )?(?:ca|chiffre) baisse) (?:je fais quoi|que faire|quoi faire|on fait quoi|comment faire|qu est ce que je fais)$/,
        "pourquoi $1",
      )
      .replace(
        /^(?:dans )?combien de (?:temps|jours) (?:il (?:me )?faut )?(?:pour|avant de?|avant d) (?:atteindre|arriver a|faire) (\d[\d ]*)(?: ?(?:€|euros?))? (?=(?:ce|cette) (?:mois|semaine|annee))/,
        "il me manque combien pour faire $1 euros ",
      )
      .replace(
        /^(?:il (?:me |nous )?(?:faut|faudrait)|(?:j ai|on a) besoin de|(?:je|on) (?:dois|doit) (?:mettre|prevoir)) combien de (?:serveu\w+|cuisini\w+|plongeu\w+) (?=(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|demain|ce |cette |la semaine|le |pour )/,
        "il me faut combien de monde ",
      )
      .replace(
        /^(?:ma |la |le |mon )?(?:prochaine? )?(?:commission|visite|inspection) (?:d |de l )?hygiene (?:c est |est |passe )?quand$|^quand (?:a lieu|est|passe) (?:le |la |mon |ma )?(?:prochaine? )?(?:controle|commission|visite|inspection) (?:d |de l )?hygiene$/,
        "controle hygiene quand",
      )
      // Tour 45 : « couteau » n'est pas un coût, « commande … en retard » n'est pas un ordre.
      .replace(
        /^(?:la |ma |mes |les |une )?commandes? (?:de |d |du |chez )?(?:\w+ ){1,3}(?:est |sont |toujours |encore )*en retard$/,
        "quelles commandes sont en retard",
      )
      .replace(
        /^ou en (?:est|sont) (?:ma |la |mes |les )?(?:commandes?|livraisons?)(?: (?:de|du|d|des|chez) .+)?$/,
        "quelles livraisons sont attendues",
      )
      .replace(
        /^(?:est ce que )?(?:le |la |l |mon |ma )?(gaz|electricite|energie|loyer|assurance) (?:a|est|ont) (?:encore |beaucoup )?(?:augmente|monte|baisse)$/,
        "charges de $1",
      )
      .replace(
        /^(?:est ce que |est ce qu )?(?:je suis|on est|nous sommes) (?:plus |trop |moins )?chere?s? (?:que|qu|par rapport a) (?:mes |les |mon |le |la )?(?:voisins?|concurren\w*|autres?(?: restaurants?| restos?)?|quartier)$/,
        "prix de mes concurrents",
      )
      .replace(
        /^qui (?:a |est ce qui a )?(?:fait )?(?:le )?(plus|moins) (?:travaille|bosse)(?= |$)/,
        "qui a fait le $1 d heures",
      )
      .replace(/^qui a (?:travaille|bosse) le (plus|moins)(?= |$)/, "qui a fait le $1 d heures")
      .replace(
        /^combien de (?:jours de )?(?:vacances|conges)(?: payes)? (?:pour|a) (?:un |une )(?:nouveau |nouvelle )?(?:salariee?|serveu\w*|cuisini\w*|employee?|embauchee?)$/,
        "combien de jours de conges par an",
      )
      // « Badger » est le mot de beaucoup de restaurants pour « pointer ».
      .replace(/(?<= |^)badg(e|er|es|ent)(?= |$)(?<!(?:mon|ma|mes|le|la|les|un|son|ses|des|de) badges?)/g, "point$1")
      // « Quel frigo est en retard de relevé ? » : les contrôles à faire, et non les retards de l'équipe.
      .replace(
        /^(?=.*(?<= |^)(?:frigos?|congelateurs?|releves?|temperatures?)(?= |$))(?=.*(?<= )en retard(?= |$))(?!.*(?<= |^)(?:salarie\w*|equipe|serveu\w*|livraison|facture)(?= |$)).*$/,
        "quels controles haccp restent a faire",
      )
      // « Un cuisinier au smic me coûte combien ? »
      .replace(
        /^(?:un |une )(\w+)(?: \w+)? (?:au|paye au|payee au) smic (?:ca )?(?:me |nous |m )?(?:coute\w*|revient a) combien(?: par mois| en tout)?$/,
        "combien coute un $1 au smic",
      )
      .replace(
        /^combien (?:me |ca |ca me )?coute(?:rait|ra)? (?:un |une )(?:cuisinier\w*|commis|plongeu\w*|barman|barmaid|runner|manager)$/,
        "combien coute un serveur par mois",
      )
      // « Le café gourmand marche ? »
      .replace(
        /^((?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )[a-z]{4,}(?: [a-z]{4,}){0,2} (?:marche|marchent|se vend|se vendent))$/,
        "$1 bien",
      )
      // « On est fermés quand ? », « le café est ouvert le 31 ? » : les fermetures notées.
      .replace(
        /^(?:on est|nous sommes|je suis|sommes nous) fermee?s? quand$|^quand (?:est ce qu )?(?:on est|nous sommes|je suis|sommes nous|est on) fermee?s?$|^(?:mes |les |nos )?(?:prochaines? )?fermetures?(?: prevues?| notees?)?$/,
        "prevision fermeture des 30 prochains jours",
      )
  );
}
