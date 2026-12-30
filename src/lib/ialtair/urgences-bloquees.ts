/**
 * « On n'arrive pas à… » dit pendant une urgence (audit 360°, CA15-201 et CA15-202) : le geste qui échoue dit le danger.
 * Règles lues après les cas plus précis d'`urgences.ts`, sur les mots écrits par la personne. Sources lues le 27/12/2026.
 */
import { UNE_PERSONNE } from "./personnes-dites";
import { mots, type RegleDite } from "./regles-dites";
import type { Definition } from "./savoir";

/** Un geste qui échoue : « on n'arrive pas à », « impossible de », « je ne peux plus ». */
const ECHEC =
  "(?:arriv\\w*|parvien\\w*|reussi\\w*) (?:toujours |vraiment |meme )?(?:pas|plus) (?:a|de)|impossible (?:de|d)|(?:peux|peut|pouvons|peuvent) (?:toujours |vraiment )?(?:pas|plus)";
const QUI = UNE_PERSONNE;
const LIEU_CLOS =
  "chambres? (?:froides?|negatives?|positives?)|congelateur|cave|reserve|toilettes|wc|vestiaires?|ascenseur|monte charge|local \\w+|sous sol|bureau|cuisine|placard";
const PAS_UNE_PERSONNE =
  "combien|chiffres?|ventes?|page|reseaux|marque|clientele|interet|terrasse|marketing|tresorerie|charges?|planning|site|instagram|facebook";

const GAZ: Definition = {
  titre: "Le gaz ne se coupe pas",
  texte:
    "Si vous sentez le gaz ou si vous l'entendez s'échapper : ne touchez à aucun interrupteur, faites sortir tout le monde et appelez de dehors Urgence Sécurité Gaz au 0 800 47 33 33, ou le 18. Sinon, éteignez les flammes, aérez et ne forcez pas le robinet qui résiste. Fermez celui d'avant : le robinet général, près du compteur ou à l'entrée du gaz. Il est fermé quand la poignée est en travers du tuyau. S'il résiste aussi, sortez et appelez le même numéro. N'allumez plus rien au gaz avant le passage d'un professionnel.",
  source: {
    label: "Pompiers de France, fuite de gaz",
    url: "https://www.pompiers.fr/grand-public/prevention-des-risques/prevention-des-risques-lies-la-fuite-de-gaz",
  },
  certitude: "partielle",
};

const EAU: Definition = {
  titre: "L'eau ne se coupe pas",
  texte:
    "Cherchez le robinet général, près du compteur d'eau, à la cave ou à l'entrée, et tournez-le sans forcer. S'il résiste, demandez au gardien ou au syndic de couper l'eau de l'immeuble, puis appelez un plombier. Si l'eau approche des prises ou d'un appareil, coupez le courant au tableau, sans marcher dans l'eau. Si un plafond gonfle ou si l'eau touche le tableau électrique, faites sortir tout le monde et appelez le 18 ou le 112.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
  certitude: "partielle",
};

const COURANT: Definition = {
  titre: "Le courant ne se coupe pas",
  texte:
    "Abaissez le disjoncteur général, le plus gros interrupteur du tableau : il coupe tout. N'y touchez pas les mains mouillées ni les pieds dans l'eau. S'il résiste, chauffe ou fait des étincelles, éloignez tout le monde et appelez le 18 ou le 112. Si quelqu'un est en contact avec le courant, ne le touchez pas tant qu'il n'est pas coupé, et appelez le 18 ou le 112. Puis faites venir un électricien : le numéro de dépannage du réseau est sur votre facture d'électricité.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
  certitude: "partielle",
};

const PORTE_FROIDE: Definition = {
  titre: "Une porte de chambre froide bloquée",
  texte:
    "Vérifiez d'abord que personne n'est dedans : frappez, appelez, comptez l'équipe. S'il y a quelqu'un, parlez-lui, coupez le froid et appelez le 18 ou le 112 si la porte ne s'ouvre pas tout de suite. Si c'est vous qui êtes dedans, poussez le bouton ou la barre d'ouverture placé à l'intérieur, tapez sur la porte et appelez le 112. Personne dedans : le joint est souvent pris par la glace, coupez le froid et laissez dégivrer sans casser la poignée. Faites réparer avant de vous en resservir.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
  certitude: "partielle",
};

const RESPIRE_MAL: Definition = {
  titre: "Une personne respire mal",
  texte:
    "Appelez tout de suite le 15 ou le 112 si elle étouffe, si ses lèvres ou ses ongles bleuissent, si elle ne peut pas finir une phrase, transpire ou paraît confuse. Laissez-la dans la position où elle respire le mieux, souvent assise, et empêchez-la de bouger. Restez avec elle et notez l'heure du début. Si elle a avalé de travers et ne peut plus tousser ni parler, donnez jusqu'à 5 claques dans le dos, entre les omoplates. Si elle ne réagit plus, redites-le au 15, qui vous guide. Source : Assurance Maladie.",
  source: {
    label: "Assurance Maladie, essoufflement brutal",
    url: "https://www.ameli.fr/assure/sante/themes/essoufflement-recent/je-suis-brutalement-essouffle-et-j-ai-du-mal-respirer-que-faire",
  },
};

const EVACUER: Definition = {
  titre: "De la fumée et du monde à faire sortir",
  texte:
    "Faites sortir tout le monde maintenant, par toutes les sorties, sans laisser prendre les manteaux. Déclenchez l'alarme et criez « au feu ». Baissez-vous s'il y a de la fumée : l'air est plus respirable près du sol. Fermez les portes derrière vous sans les verrouiller, et ne prenez pas l'ascenseur. Une fois dehors, appelez le 18 ou le 112, comptez les personnes et dites s'il en manque. Ne rentrez pas chercher quelqu'un : dites aux pompiers où il est.",
};

const ENDORMI: Definition = {
  titre: "Une personne endormie",
  texte:
    "Parlez-lui fort et touchez-lui l'épaule. Si elle ne réagit pas ou respire mal, appelez tout de suite le 15 ou le 112. Si elle se réveille mais tient mal debout, parle mal ou a bu : restez avec elle, donnez-lui de l'eau si elle peut boire seule, et ne la laissez ni conduire ni partir seule. Appelez un proche ou un taxi, et le 15 au moindre doute.",
  certitude: "partielle",
};

const ANGOISSE: Definition = {
  titre: "Une crise d'angoisse",
  texte:
    "Emmenez la personne au calme, asseyez-la et restez avec elle. Parlez doucement et respirez lentement avec elle. La crise passe le plus souvent en dix à vingt minutes. Appelez le 15 ou le 112 si elle a mal à la poitrine, respire mal, perd connaissance, si c'est la première fois ou si cela ne passe pas : une crise ressemble parfois à un problème de cœur, et c'est le médecin qui décide. Si elle parle de mourir, appelez le 3114, gratuit, jour et nuit. Ne la remettez pas au service tout de suite.",
  source: { label: "Santé.fr, troubles paniques", url: "https://sante.fr/troubles-paniques" },
  certitude: "partielle",
};

const COINCEE: Definition = {
  titre: "Une personne coincée",
  texte:
    "Parlez-lui et ne tirez pas dessus : vous pourriez la blesser. Écartez ou démontez ce qui la bloque si c'est facile et sans danger. Appelez le 18 ou le 112 si elle ne sort pas tout de suite, a mal, respire mal ou est coincée par la tête, la poitrine ou le ventre.",
  certitude: "partielle",
};

const REANIMER = {
  label: "Assurance Maladie, arrêt cardiaque : comment réagir",
  url: "https://www.ameli.fr/assure/sante/urgence/pathologies/infarctus-myocarde-reagir",
};

const DEFIBRILLATEUR: Definition = {
  titre: "Se servir du défibrillateur",
  texte:
    "Appelez le 15 ou le 112 et continuez le massage cardiaque pendant qu'une autre personne s'en occupe. Allumez l'appareil : il parle et vous guide étape par étape. Collez les électrodes sur la peau nue de la poitrine, comme sur le dessin. Personne ne touche la victime pendant l'analyse ni pendant le choc. Reprenez le massage dès qu'il le demande. Si elle respire de nouveau, laissez les électrodes en place et l'appareil allumé. S'il ne s'allume pas, continuez le massage sans vous arrêter. Source : Assurance Maladie.",
  source: REANIMER,
};

const MASSAGE: Definition = {
  titre: "Faire un massage cardiaque",
  texte:
    "Seulement si la personne ne réagit pas et ne respire pas normalement. Appelez d'abord le 15 ou le 112, en haut-parleur. Allongez-la sur le dos, sur un sol dur, et mettez-vous à genoux contre elle. Posez vos mains l'une sur l'autre au milieu de la poitrine, bras tendus. Appuyez de tout votre poids, de 5 à 6 cm, au rythme de 100 fois par minute, et laissez la poitrine remonter à chaque fois. Relayez-vous toutes les 2 minutes et continuez jusqu'aux secours ou au défibrillateur. Ces gestes sont pour un adulte : pour un enfant ou un bébé, suivez le 15. Source : Assurance Maladie.",
  source: REANIMER,
};

/** Les définitions déjà écrites dans `urgences.ts`, réutilisées ici. */
export interface Connues {
  inconsciente: Definition;
  vaTresMal: Definition;
  enfermee: Definition;
  blessee: Definition;
  saigne: Definition;
  machine: Definition;
  violente: Definition;
}

export const urgencesBloquees = (d: Connues): readonly RegleDite[] => [
  // « Une dame ne répond plus », « une vieille dame ne bouge plus », « un homme est tombé raide » (CA15-204, CA15-205).
  {
    si: [
      mots(
        `(?:${QUI}) (?:\\w+ ){0,6}?(?:ne |n )?(?:repond|reagit|bouge|respire) (?:plus|pas)|(?:il|elle) (?:ne |n )?(?:bouge|reagit) (?:plus|pas)|(?:${QUI}|il|elle) (?:\\w+ ){0,6}?(?:tombee?|ecroulee?|effondree?|etendue?|allongee?) (?:raide|d un coup|comme une masse|sans connaissance)|(?:${QUI}|il|elle) (?:\\w+ ){0,5}?s est (?:ecroule|effondre)e?`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|fournisseurs?|e ?mails?|mails?|telephone|appels?|messages?|sms|texto|relances?|devis|courriers?|reservations?|commandes?|annonces?|factures?|avis|francais|anglais|langue|service apres vente|sav|banque|loyer|proprietaire|bailleur|en larmes|en pleurs|absente?s?|injoignable|pas venue?|planning`,
    ),
    dit: d.inconsciente,
  },
  // Les signes d'un AVC : le visage, la bouche, la parole, un côté du corps (CA15-205).
  {
    si: [
      mots(
        `paralysee?s?|(?:${QUI}|il|elle) (?:\\w+ ){0,4}?(?:ne |n )?parle (?:plus|pas)$|(?:${QUI}|il|elle) (?:\\w+ ){0,4}?(?:ne |n )?(?:arrive|peut|sait) (?:plus|pas) (?:a )?(?:parler|articuler)(?! (?:a|au|aux|avec|de|du|en|francais|anglais|\\w+ langue))|(?:bouche|visage|levre|joue|oeil|paupiere) (?:\\w+ ){0,3}?(?:tombe\\w*|pend|tordue?|deformee?|de travers|affaissee?)|(?:parle|parler|articule|s exprime) (?:\\w+ )?(?:bizarre\\w*|bizarre|de travers|n importe comment|mal d un coup|soudain\\w*|difficilement)|(?:mots|paroles|phrases) (?:incomprehensibles?|qui (?:n ont|ont) (?:pas|aucun) (?:de )?sens)|(?:sent|sens) plus (?:\\w+ )?(?:moitie|cote) (?:du|de son|gauche|droite?)|(?:bras|jambe) (?:\\w+ ){0,2}?(?:mou|molle?|mort|sans force|engourdie?)`,
      ),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE}|service|greve|activite|entreprise|rideau|affiche|tablette|traduction`),
    dit: d.vaTresMal,
  },
  // « Ma collègue fait une crise d'angoisse » (CA15-212).
  {
    si: [
      mots("crises? (?:d angoisses?|de panique|d anxiete|de nerfs?|de larmes)|attaques? de panique|fait une angoisse"),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE}|poitrine|respire (?:plus|pas)`),
    dit: ANGOISSE,
  },
  // « Quelqu'un ne va pas bien du tout », « mamie est tombée et ne se relève pas ».
  {
    si: [
      mots(
        `(?:${QUI}) (?:\\w+ ){0,6}?(?:(?:ne |n )?(?:va|vont|est) (?:pas|plus) (?:bien|tres bien)|(?:va|vont|se sent|se sentent) (?:tres |vraiment |super )?mal|(?:ne |n )?se (?:releve|leve|sent) (?:pas|plus)(?: bien)?|(?:est |a l air )(?:tres |toute? )?(?:pale|livide|confuse?|desorientee?|tremblante?))|(?:${QUI}|il|elle) (?:\\w+ ){0,3}?(?:ne |n )?tien(?:t|nent) (?:plus|pas) (?:debout|sur ses jambes)|(?:${QUI}) (?:\\w+ ){0,3}?tremble\\w* (?:de )?(?:partout|tout le corps|comme une feuille)|(?:${QUI}|il|elle) (?:\\w+ ){0,3}?(?:fait|a fait|a) une crise(?: (?:d epilepsie|de convulsions?|cardiaque|bizarre|de quelque chose))?$|convuls\\w*|epilep\\w*|(?:il|elle) (?:ne |n )?se (?:releve pas|releve plus|sent pas bien|sent mal)|(?:${QUI}|il|elle) (?:\\w+ ){0,3}?(?:tout|toute|tres) (?:blanc|blanche|pale|gris|grise|livide)(?= ).*(?<= )(?:transpir\\w*|sue|sueurs?|trembl\\w*)|(?:j ai|il a|elle a) la tete qui tourne|je (?:ne )?me sens (?:pas (?:tres )?bien|(?:tres |vraiment )?mal)`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|contente?s?|motivee?s?|moral|avec (?:l |le |la |son |sa )\\w+|sa table|son plat|commande`,
    ),
    dit: d.blessee,
  },
  // « On n'arrive pas à réveiller un client » : la personne, et non les couverts.
  {
    si: [
      mots(
        `(?:${ECHEC}|comment) (?:\\w+ ){0,2}?(?:reveiller|ranimer|reanimer)|(?:${ECHEC}|comment) (?:\\w+ ){0,2}?faire (?:reagir|revenir a (?:elle|lui))|(?:${QUI}|il|elle) (?:\\w+ )?(?:ne |n )?(?:se )?reveille (?:pas|plus)|(?:pas|plus|sans|sentir|trouve\\w*|sens) (?:\\w+ ){0,2}pouls|(?:enfant|bebe|fils|fille) (?:ne |n )?(?:repond|reagit) (?:plus|pas)`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|ordinateur|tablette|ecran|caisse|telephone|equipe|a l heure|(?:le |chaque )matins?|tous les`,
    ),
    dit: d.inconsciente,
  },
  {
    si: [mots("defibrillateur|dae"), mots(`${ECHEC}|comment|utiliser|marche|allum\\w*`)],
    sauf: mots("combien|prix|acheter|obligatoire|maintenance|registre|louer|verifi\\w*"),
    dit: DEFIBRILLATEUR,
  },
  {
    si: [
      mots(
        "massages? cardiaques?|masser (?:son |le )?(?:coeur|thorax)|(?:comment|faire|fais|fait)(?= ).*(?<= )massage",
      ),
    ],
    sauf: mots("combien coute|prix|formations?|former|visage|dos|pieds?|institut|spa|client (?:veut|demande)|assise?"),
    dit: MASSAGE,
  },
  // « Une cliente suffoque », « Alex a le souffle coupé », « le bébé est tout bleu » (CA15-202).
  {
    si: [
      mots(
        `suffoqu\\w*|(?:est|sont|etait) (?:\\w+ )?(?:a bout de souffle|(?:tout |toute |tres )?essoufflee?s?)|(?:a|ai|avait) (?:\\w+ )?(?:le |la )?(?:souffle|respiration) (?:coupee?|courte?|bloquee?)|(?:cherche|perd|reprend(?:re)? pas|(?:re)?trouve\\w* (?:pas|plus)|(?:reprendre|retrouver)|manque\\w*) (?:son |sa |d |de |l )(?:souffle|respiration|air)|(?:${QUI}|il|elle) (?:\\w+ ){0,3}?(?:est|devient|vire|tourne|est devenue?) (?:au |tout |toute |un peu )?bleue?|(?:levres?|visage|ongles|bouche|figure) (?:\\w+ ){0,2}?bleue?s?`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|steaks?|viandes?|fromages?|roquefort|vins?|cocktails?|service|salle|resto|commerce|moteur|voiture|frigos?|fours?|machine|appareil|uniformes?|tabliers?|chemises?|vestes?|nappes?|assiettes?|equipe|entreprise|restaurant|affaire|cuisson|rouge a levres`,
    ),
    dit: RESPIRE_MAL,
  },
  // « Le sang ne s'arrête pas. »
  {
    si: [
      mots(
        "(?:arreter|stopper|contenir) (?:le |son |l )?(?:sang|saignement|hemorragie)|(?:sang|saignement) (?:ne |n )?(?:s |se )(?:arrete|calme|tarit) (?:toujours )?(?:pas|plus)|sang (?:\\w+ )?(?:coule|gicle|pisse)|pisse le sang",
      ),
    ],
    sauf: mots("combien|viandes?|steaks?|boudins?|cuisson|taches?|barquettes?|frigo"),
    dit: d.saigne,
  },
  {
    si: [
      mots(
        `(?:${ECHEC}|comment) (?:\\w+ ){0,3}?(?:retirer|sortir|degager|enlever|decoincer|liberer|recuperer) (?:l |la |le |sa |son |ma |mon |ses |une? )(?:mains?|doigts?|bras|pouce|poignet|cheveux|manche)`,
      ),
    ],
    sauf: mots("combien|main d oeuvre"),
    dit: d.machine,
  },
  // « On n'arrive pas à sortir une cliente des toilettes », « quelqu'un est dedans » : une personne enfermée.
  {
    si: [
      mots(LIEU_CLOS),
      mots(
        `(?:${QUI}|\\w+) (?:est|sont|reste\\w*|etait) (?:encore |toujours )?(?:dedans|a l interieur|enfermee?s?)|(?:${ECHEC}) (?:\\w+ ){0,2}?(?:sortir|faire sortir|liberer|degager|ouvrir a) (?:${QUI}|une? (?:${QUI})|(?:le|la|l|mon|ma|notre) (?:${QUI}))(?= ).*`,
      ),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE}|produits?|marchandises?|viande|poisson|livraison|temperature|sonde`),
    dit: d.enfermee,
  },
  {
    si: [
      mots("chambres? (?:froides?|negatives?|positives?)|congelateur"),
      mots(
        `(?:${ECHEC}) (?:\\w+ )?(?:ouvrir|sortir(?! (?:le|la|les|l|une?|des) ))|porte(?= ).*(?<= )(?:bloquee?|coincee?|s ouvre (?:plus|pas)|gelee?)|(?:s ouvre|ouvre) (?:plus|pas)|(?:suis|est|sommes) (?:coincee?s?|bloquee?s?|enfermee?s?)`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|temperature|sonde|releves?|altair|tablette|^une? (?:bouteille|tiroir|bac|carton|caisse|plateau|sac)(?= ).*`,
    ),
    dit: PORTE_FROIDE,
  },
  // « Je n'arrive pas à couper le gaz » : le geste, et non la note d'énergie.
  {
    si: [
      mots("gaz"),
      mots(
        `(?:${ECHEC}) (?:\\w+ )?(?:couper|fermer|arreter|eteindre)|^comment (?:\\w+ ){0,3}?(?:couper|fermer|arreter) (?:le |l )?(?:arrivee (?:de )?|robinet (?:de |du )?)?gaz$|(?:robinet|vanne|arrivee) (?:de |du |d )(?:arrivee (?:de )?)?gaz (?:\\w+ )?(?:bloquee?|coincee?|cassee?|grippee?|resiste|(?:se |ne |n )*(?:ferme|tourne|coupe) (?:plus|pas))|gaz (?:ne )?se (?:coupe|ferme) (?:pas|plus)`,
      ),
    ],
    sauf: mots("combien|factures?|contrat|abonnement|prix|consomm\\w*|fournisseur"),
    dit: GAZ,
  },
  {
    si: [
      mots(
        `(?:${ECHEC}) (?:\\w+ )?(?:couper|fermer|arreter) (?:l |le |la |les )?(?:arrivee (?:d )?|robinet (?:d |de l )?|vanne (?:d )?)?eau|^comment (?:\\w+ ){0,3}?(?:couper|arreter) l (?:arrivee d )?eau$|eau (?:ne |n )?(?:s |se )(?:arrete|coupe) (?:pas|plus)`,
      ),
    ],
    sauf: mots("combien|factures?|contrat|abonnement|chaude"),
    dit: EAU,
  },
  {
    si: [
      mots(
        `(?:${ECHEC}) (?:\\w+ )?(?:couper|arreter) (?:l |le |la )?(?:courant|electricite|disjoncteur)|^comment (?:\\w+ ){0,3}?couper (?:le |l )(?:courant|electricite)$|disjoncteur (?:\\w+ )?(?:bloquee?|coincee?|(?:ne |n )?(?:se )?(?:baisse|coupe|abaisse) (?:pas|plus))`,
      ),
    ],
    sauf: mots("combien|factures?|contrat|abonnement"),
    dit: COURANT,
  },
  // « On n'arrive pas à faire sortir les clients, il y a de la fumée. »
  {
    si: [mots("fumees?|flammes?|feu"), mots("(?:faire )?(?:sortir|evacuer|evacue\\w*)")],
    sauf: mots("combien|exercice|plan|registre|pot au feu|terrasse|fumeurs?|saumon|recettes?"),
    dit: EVACUER,
  },
  {
    si: [
      mots(
        `(?:${ECHEC}) (?:\\w+ ){0,2}?(?:relever|redresser|soulever|porter|deplacer|bouger) (?:${QUI}|\\w+ (?:${QUI}))`,
      ),
    ],
    sauf: mots(PAS_UNE_PERSONNE),
    dit: d.blessee,
  },
  {
    si: [mots(`(?:${ECHEC}) (?:\\w+ ){0,2}?(?:maitriser|calmer|retenir|raisonner|separer) (?:${QUI}|\\w+ (?:${QUI}))`)],
    sauf: mots(PAS_UNE_PERSONNE),
    dit: d.violente,
  },
  {
    si: [mots(`(?:${QUI}) (?:est |a l air |reste )?(?:allongee? |etendue? )?(?:par terre|au sol|sur le sol)`)],
    sauf: mots(`${PAS_UNE_PERSONNE}|jette\\w*|renverse\\w*|assiettes?|verres?|dechets?|plats?`),
    dit: d.blessee,
  },
  {
    si: [
      mots(
        `(?:${QUI}|il|elle) (?:est |reste |restee? |s est )(?:\\w+ )?coincee?s?|(?:${QUI}) (?:\\w+ )?coincee?s? (?:derriere|sous|entre|dans)`,
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE}|bouchons?|embouteillages?|trafic|metro|train|rer|transports?|rendez vous|rdv|travaux|route|dates?|commande|circulation|domicile|aeroport`,
    ),
    dit: COINCEE,
  },
  {
    si: [mots(`(?:${QUI}) (?:s est |est |a )?(?:\\w+ )?(?:dort|endormie?|dorment|endormis)`)],
    sauf: mots(`${PAS_UNE_PERSONNE}|pause|nuit|hotel|logement|poste|travail|service|serveu\\w*|cuisini\\w*|salariee?`),
    dit: ENDORMI,
  },
];

const SUR_QUELQU_UN = mots(
  `(?:${ECHEC}) (?:\\w+ ){0,2}?(?!(?:trouver|recruter|embaucher|joindre|attirer|fideliser|payer|remplacer|garder|former|avoir|voir|ajouter|supprimer|modifier|creer|inviter|servir|facturer|encaisser|placer|rembourser|motiver) )\\w+(?:er|ir|re) (?:une?|mon|ma|le|la|l|notre|ce|cette) (?:${QUI})`,
);
/** « On n'arrive pas à calmer un client » : un geste sur quelqu'un qui échoue ne reçoit jamais un chiffre enregistré. */
export const gesteSurQuelquun = (texte: string) => SUR_QUELQU_UN.test(texte);
