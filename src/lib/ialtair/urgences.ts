/**
 * Les urgences dites à IA.LTAIR (audit 360°, CA15-69 à CA15-75) : un geste et un numéro, avant toute autre lecture de la
 * phrase. Le danger est reconnu, et non une tournure précise. Règles pures ; les sources ont été lues le 25/12/2026.
 */
import { constatDit } from "./constats";
import { UNE_PERSONNE } from "./personnes-dites";
import { mots, type RegleDite } from "./regles-dites";
import type { Definition } from "./savoir";
import { urgencesBloquees } from "./urgences-bloquees";
import { avantLeGeste, liquideChaudSur } from "./urgences-gestes";
import { urgencesProduits } from "./urgences-produits";
import {
  PAS_UN_MAL,
  PLUSIEURS_AU_PLUS_MAL,
  S_EST_BLESSE,
  S_EST_BRULE,
  VA_MAL,
  auSingulier,
  personneALaFin,
  personneNommee,
} from "./urgences-nommees";

const CHIMIQUE: Definition = {
  titre: "Un produit chimique avalé, respiré ou reçu",
  texte:
    "Si la personne respire mal ou perd connaissance, appelez le 15. Produit respiré : sortez-la à l'air, sans vous exposer vous-même. Dans l'œil ou sur la peau : rincez 15 minutes à l'eau tiède, sans rien appliquer. Avalé : ne faites pas vomir, ne donnez ni à boire ni à manger. Appelez ensuite le centre antipoison sans attendre les signes, avec le produit sous la main : 01 40 05 48 48 à Paris, jour et nuit. Ne mélangez jamais la javel avec un autre produit. Source : centres antipoison.",
  source: {
    label: "Centres antipoison, premiers secours",
    url: "https://centres-antipoison.net/premiers-secours",
  },
};

const BRULURE: Definition = {
  titre: "Une brûlure à soigner tout de suite",
  texte:
    "Mettez la brûlure sous l'eau tempérée, autour de 20 °C, pendant 20 minutes : pas de glace, pas de crème, pas de beurre. Appelez le 15 ou le 112 si elle touche le visage, le cou ou les mains, si elle est étendue, ou si la peau est blanche, noire ou ne fait pas mal. Ne percez pas les cloques, couvrez d'un linge propre et sec, et faites voir la brûlure par un médecin. La personne ne reprend pas le service avant son avis. Pour un salarié, déclarez ensuite l'accident du travail dans les 48 heures.",
  source: {
    label: "Ameli, brûlures de la peau",
    url: "https://www.ameli.fr/assure/sante/urgence/accidents-domestiques/brulures-peau",
  },
};

const ALLERGIE: Definition = {
  titre: "Une réaction allergique",
  texte:
    "Appelez tout de suite le 15 ou le 112 si le visage, les lèvres ou la gorge gonflent, si la personne respire mal, vomit ou se sent partir. Dites « réaction allergique grave ». Demandez-lui si elle a un stylo d'adrénaline : elle l'utilise sans attendre, sur le côté de la cuisse. Allongez-la, jambes relevées, ou assise si elle respire mal. Ne la laissez jamais seule. Gardez le plat et la liste de ses ingrédients pour les secours. Sources : Assurance Maladie et guide patient publié par l'ANSM.",
  source: {
    label: "ANSM, guide patient de l'adrénaline",
    url: "https://ansm.sante.fr/uploads/2022/04/08/20220408-marr-jext-guide-patient-v3-2022-04.pdf",
  },
};

const ENFERMEE: Definition = {
  titre: "Une personne enfermée",
  texte:
    "Parlez-lui et restez en contact. Dans une chambre froide : ouvrez de l'extérieur, coupez le froid, et appelez le 18 ou le 112 si la porte résiste ou si elle a froid. Si c'est vous qui êtes dedans, poussez le bouton ou la barre d'ouverture à l'intérieur, tapez sur la porte et appelez le 112. Dans des toilettes ou une réserve : cherchez la clé ou le passe, tournez le verrou de l'extérieur avec une pièce, ou démontez la poignée. Dans un ascenseur : appuyez sur le bouton d'alarme ou appelez le numéro affiché, et n'essayez pas de la sortir vous-même. Si elle va mal ou ne répond pas, appelez le 18 ou le 112.",
};

/** Un lieu fermé d'où l'on ne sort plus (tour 260) : « la porte de la chambre froide est fermée sur moi ». */
const LIEU_OU_L_ON_RESTE =
  "(?:chambres? (?:froides?|negatives?|positives?)|congelateur|congel|frigos?|cave|reserve|toilettes|wc|vestiaires?|monte charge|ascenseur)";
/** Ce qui presse plus que la porte ou le produit : le feu, la fumée, une personne qui ne respire plus (contre-audit 3102). */
const PLUS_DE_SOUFFLE =
  "(?:respir\\w*|reagi\\w*|repond\\w*|bouge\\w*) (?:plus|pas)|inconsciente?s?|perdu connaissance|evanoui\\w*";
const PLUS_GRAVE = `${PLUS_DE_SOUFFLE}|feu|flammes?|fumees?|incendie|(?:ca|cela|tout) (?:brule|crame|flambe|fume)|gaz|saigne\\w*|malaise`;
const PAS_UNE_PERSONNE_AU_FROID =
  "combien|produits?|marchandises?|viande|poissons?|cartons?|bacs?|colis|livraison|palette|bouteilles?|sonde|temperature";
/** Là où l'on ne reste jamais exprès ; une réserve ou une cave, si. */
const FROID_CLOS = "(?:chambres? (?:froides?|negatives?|positives?)|congelateur|congel|frigos?|monte charge|ascenseur)";
const COINCE = "(?:coincee?s?|bloquee?s?|enfermee?s?|prisonniere?s?)";
const NE_PEUT_SORTIR =
  "(?:(?:arrive\\w*|peux|peut|peuvent|pouvons|reussi\\w*|sais|sait) (?:pas|plus) (?:a )?|impossible (?:de )?)";

const LIEUX =
  "restos?|restaurants?|etablissement|cuisines?|salle|reserve|cave|bar|comptoir|terrasse|toit|toiture|hotte|local|vestiaires?|bureau|immeuble|batiment|appartement|cage d escalier|escaliers?";

const CLIENT_IVRE: Definition = {
  titre: "Un client ivre",
  texte:
    "Ne lui servez plus d'alcool : la loi l'interdit. Parlez-lui calmement, avec un collègue à côté, et proposez de l'eau et un taxi. Ne le laissez pas conduire. Il refuse de partir, menace ou casse : gardez vos distances et appelez le 17. Il ne répond plus ou respire mal : couchez-le sur le côté et appelez le 15 ou le 112.",
};

/** « Un enfant dans la voiture, il y a de la fumée » : la personne d'abord (relecture de la PR 3117). */
const VEHICULE_EN_FEU: Definition = {
  titre: "Un véhicule qui fume ou brûle",
  texte:
    "Appelez le 18 ou le 112 maintenant et dites s'il y a quelqu'un dedans. Si vous pouvez atteindre cette personne sans danger, sortez-la tout de suite, puis éloignez tout le monde. Si aucune porte ne s'ouvre, dites-le aux secours ; en dernier recours, cassez une vitre loin d'elle. Une fois à l'abri, si elle ne réagit pas et ne respire pas, commencez le massage cardiaque avec le 15 ou le 112 au téléphone. N'ouvrez pas le capot et ne retournez rien chercher.",
  certitude: "partielle",
};

const FEU_EN_CUISINE: Definition = {
  titre: "Un feu en cuisine",
  texte:
    "Jamais d'eau sur de l'huile en feu. Appelez le 18 ou le 112. Si le feu est petit et que vous ne risquez rien, utilisez l'extincteur pour feux de cuisson (classe F). Sinon, faites sortir tout le monde, fermez les portes derrière vous et ne prenez pas l'ascenseur. Ne restez jamais dans la fumée. Source : UFC-Que Choisir.",
  source: {
    label: "UFC-Que Choisir, bien réagir en cas d'incendie",
    url: "https://www.quechoisir.org/conseils-logement-bien-reagir-en-cas-d-incendie-n50848/",
  },
};

/** Le feu d'hier : ce qui reste à faire, et non les gestes d'un feu en cours (C06-449). */
const FEU_PASSE: Definition = {
  titre: "Après un départ de feu",
  texte:
    "S'il reste de la fumée ou de la chaleur, sortez et appelez le 18 ou le 112. Sinon, ne rallumez pas l'appareil touché avant le passage d'un technicien, et faites contrôler la hotte et l'électricité autour. Faites recharger ou remplacer chaque extincteur utilisé, même un peu. Prévenez votre assurance : au moins cinq jours ouvrés pour déclarer, votre contrat dit le délai exact. Gardez les objets abîmés et prenez des photos avant de ranger. Si quelqu'un a été blessé, déclarez l'accident. Notez le feu dans le registre de sécurité et relisez votre document unique.",
  source: {
    label: "Justice.fr, déclarer un incendie à son assurance",
    url: "https://www.justice.fr/fiche/assurance-habitation-risque-incendie-explosion",
  },
  page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  certitude: "partielle",
};

const MUR_BRULANT: Definition = {
  titre: "Un mur brûlant",
  texte:
    "Un feu peut couver derrière le mur ou dans le conduit, même sans flamme. Arrêtez l'appareil et coupez son gaz ou son électricité si vous le pouvez sans danger. Faites sortir tout le monde et appelez le 18 ou le 112. N'ouvrez pas le mur : l'air peut relancer le feu. Ne rallumez pas l'appareil avant le passage d'un technicien.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
  certitude: "partielle",
};

const FEU_DE_POUBELLE: Definition = {
  titre: "Un feu de poubelle",
  texte:
    "Appelez le 18 ou le 112 s'il y a des flammes ou si la fumée continue. Éloignez tout le monde et ne respirez pas la fumée. Si le feu est tout petit et que vous ne risquez rien, éteignez-le avec un extincteur à eau. Pas d'eau s'il y a de l'huile, une prise ou une batterie dans la poubelle. Ne la déplacez pas quand elle brûle, et ne videz pas les cendriers dedans. Même éteint, le feu peut repartir : surveillez-la. S'il gagne le bâtiment, faites sortir tout le monde et fermez les portes.",
  certitude: "partielle",
};

/** « Ne s'éteint pas », « pas encore éteint », « je n'arrive pas à l'éteindre », « le feu a repris » (CA15-194). */
const FEU_QUI_CONTINUE = mots(
  "(?:pas|plus|jamais|toujours|mal|peine|impossible|difficile|arrive|reussi\\w*) (?:encore |toujours |completement |totalement |tout a fait |vraiment |entierement |bien )?(?:reussi |pu |arrive |parvenu )?(?:a |de |d )?(?:l |le |les )?(?:etre )?(?:eteinte?s?|eteindre|maitrise\\w*)|(?:eteint|eteignent|eteindre|eteinte?s?|maitrise\\w*) (?:toujours |encore |vraiment )?(?:pas|plus(?! de)|mal)|(?:a |ont )?(?:repris|reprend|reprennent)|(?:est |sont )?(?:reparti\\w*|repart|repartent|revenue?s?)|continue(?:nt)?|rallumee?s?|se propage\\w*|s etend\\w*|grandit|grossit|avance",
);
/** « La friteuse ne s'éteint plus », « je n'arrive pas à éteindre le four » : l'appareil, avec ou sans flammes (CA15-197). */
const APPAREIL_DE_CUISSON = mots(
  "friteuses?|fours?|plaques?|pianos?|gazinieres?|cuisinieres?|grills?|planchas?|salamandres?|bain marie|huile|poeles?|casseroles?|marmites?|sauteuses?|bruleurs?",
);
const NE_S_ETEINT_PAS = mots(
  "(?:pas|plus|jamais|toujours|mal|peine|impossible|difficile) (?:encore |toujours |completement |vraiment )?(?:reussi |pu |arrive |parvenu )?(?:a |de |d )?(?:l |le |les |la |s )?(?:etre )?(?:eteinte?s?|eteindre|arreter|couper)|(?:s eteint|s eteignent|s eteindre|s arrete|s arretent|eteindre) (?:toujours |encore |vraiment )?(?:pas|plus)",
);
const FEU_QUI_RESISTE: Definition = {
  titre: "Un feu qui ne s'éteint pas",
  texte:
    "N'essayez plus de l'éteindre. Faites sortir tout le monde maintenant, fermez les portes derrière vous sans les verrouiller, et appelez le 18 ou le 112 une fois dehors. Baissez-vous s'il y a de la fumée, et ne prenez pas l'ascenseur. Ne revenez pas à l'intérieur avant l'accord des pompiers. Jamais d'eau sur de l'huile en feu. Source : UFC-Que Choisir.",
  source: FEU_EN_CUISINE.source,
};
const FEU_SANS_ISSUE: Definition = {
  titre: "Un feu et une sortie bloquée",
  texte:
    "Appelez le 18 ou le 112 maintenant et dites que la sortie est bloquée. Ne cherchez pas à réparer. Faites sortir tout le monde par une autre issue, sans ascenseur. S'il n'y en a pas, éloignez-vous du feu, fermez la porte de la pièce, bouchez le bas avec un linge mouillé et montrez-vous à la fenêtre. Baissez-vous et n'entrez jamais dans la fumée. Source : Pompiers de France.",
  source: {
    label: "Pompiers de France, incendies domestiques",
    url: "https://www.pompiers.fr/sites/default/files/publications/file/sqv_incendiedom.pdf",
  },
};
const APPAREIL_QUI_RESISTE: Definition = {
  titre: "Un appareil de cuisson qui ne s'éteint plus",
  texte:
    "Coupez-lui l'énergie : le disjoncteur s'il est électrique, le robinet de gaz s'il est au gaz. Restez à côté tant qu'il est chaud, et ne posez rien dessus. S'il y a des flammes ou de la fumée, faites sortir tout le monde et appelez le 18 ou le 112. Si vous sentez le gaz, ne touchez à aucun interrupteur, sortez et appelez le 0 800 47 33 33. Ne vous en servez plus avant le passage du technicien.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
  certitude: "partielle",
};
/** Des feux qui ne sont pas un incendie. */
const PAS_UN_INCENDIE =
  "pot au feu|combien|extincteurs?|registre|alarmes?|bougies?|bougeoirs?|feux? (?:de cuisson|rouges?|verts?|tricolores?|doux|vif|moyen|d artifice)|cheminee|brasero|barbecue|exercices?|assurances?|formation|recettes?|vend\\w*";

/** « Quel plat cartonne, on est en feu » : une image. Sans mot de vente à côté, « on est en feu » reste un incendie (CA15-266). */
export const feuEnImage = (texte: string): boolean =>
  /(?<= |^)(?:on est|l equipe est) en feu(?= |$)/.test(texte) &&
  /(?<= |^)(?:cartonne\w*|record|quels? plats?|meilleure?s? (?:plats?|ventes?|soirees?))(?= |$)/.test(texte) &&
  !/(?<= |^)(?:fumee|flammes?|brule\w*|pompiers?|evacu\w*|extincteurs?|incendie)(?= |$)/.test(texte);

const PERSONNES = `${UNE_PERSONNE}|il|elle|ils|elles`;
/** Une allergie grave se voit aussi au ventre et au souffle, sans rien sur la peau (CA15-83). */
const SIGNES =
  "vomi\\w*|touss\\w*|suffoqu\\w*|siffle\\w*|(?:respir\\w*|souffle) (?:tres |bien |plus )?(?:mal|plus|fort|vite|difficilement|bizarrement|court)|mal a respirer|(?:tourne|tombe|est tombee?) (?:de l oeil|dans les pommes)|malaise|evanoui\\w*|(?:voix|gorge) (?:\\w+ ){0,2}?(?:change\\w*|enrouee?|rauque|serree?|nouee?)";
const ALLERGENES =
  "cacahuetes?|cacahouetes?|arachides?|noix|noisettes?|amandes?|pistaches?|cajou|pecan|macadamia|pralin\\w*|sesame|tahini|houmous|crevettes?|crustaces?|crabe|homard|langoustines?|moules|huitres?|poissons?|saumon|thon|oeufs?|lait|fromage|soja|moutarde|celeri|lupin|gluten|kiwi|satay|sate|nutella|frangipane";
/** Boutons, plaques, démangeaisons, rougeurs : les signes d'une allergie que l'on voit sur la peau. */
const PEAU = mots(
  "boutons|plaques|urticaire|demang\\w*|(?:se |s est |me )(?:gratt\\w*|mis\\w* a (?:se )?gratter)|(?:gratte|pique|picote|brule) (?:partout|de partout)|rougeurs?|eruptions?|(?:toute? |tres |devenue? |devient |vire (?:au )?)rouges?|rouges? (?:partout|de partout|au visage|comme une? \\w+|ecarlate|vif)|(?:visage|peau|cou|joues?|bras|figure|levres?|corps|yeux) (?:\\w+ ){0,2}?(?:rouges?|qui (?:gratte\\w*|pique\\w*|brule\\w*))",
);
const PAS_LA_PEAU = mots(
  "combien|chemises?|uniformes?|vestes?|tabliers?|pantalons?|recoudre|cousu\\w*|couture|machines?|caisse|tablettes?|ecran|appareils?|appuy\\w*|clique\\w*|page|site|application|four|frigos?|lampe|voyant|interrupteur|boutons? (?:de|du|d) (?!la figure|partout)\\w+|plaques? (?:de|a|du|chauffante?s?|electriques?|vitro\\w*|induction|gaz|en (?:fonte|inox|metal|verre)|pour)|induction|nettoy\\w*|vins?|viandes?|steaks?|sauce (?:est|trop|devient|reste)|fruits? rouges|poivrons?|tomates|pos(?:e|ee|er|ent)|cass\\w*|achet\\w*|rang\\w*|perdu|dans le rouge|compte|tresorerie|chiffres?|en rouge|depuis (?:hier|toujours|longtemps|plusieurs|quelques|\\d+|une? (?:semaine|mois|jours?|ans?)|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine)",
);

const PERSONNE_BLESSEE: Definition = {
  titre: "Une personne blessée ou qui va mal",
  texte:
    "Appelez tout de suite le 15, le 18 ou le 112 si elle saigne beaucoup, respire mal, a très mal, ne peut plus bouger, a reçu un choc à la tête ou ne répond pas normalement. Dans le doute, appelez : c'est le médecin qui décide. En attendant, écartez le danger, ne la laissez pas seule, ne la déplacez pas après une chute et ne retirez pas un objet planté. Pour un salarié, déclarez ensuite l'accident du travail dans les 48 heures. Pour un client, notez l'heure, le lieu et les témoins.",
  page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  certitude: "partielle",
};

/** Une personne suivie ou attendue dehors (tour 261). */
const SUIVIE: Definition = {
  titre: "Une personne est suivie",
  texte:
    "Gardez-la à l'intérieur, avec quelqu'un, loin de la vitre. Appelez le 17 ou le 112 si l'homme insiste, attend dehors ou fait peur : décrivez-le sans aller le voir. Ne la laissez pas rentrer seule : un proche, un collègue ou un taxi la ramène. Notez l'heure et ce que vous avez vu.",
};
const VIOLENTE: Definition = {
  titre: "Une personne violente",
  texte:
    "Appelez le 17 ou le 112 dès que quelqu'un est en danger. Mettez l'équipe et les clients à l'écart, gardez vos distances, et ne cherchez ni à désarmer ni à retenir la personne. Ensuite, notez l'heure, les témoins et les faits, gardez les images et portez plainte. Pour un salarié blessé ou choqué, déclarez l'accident du travail dans les 48 heures.",
};

/** Consigne d'Enedis après une inondation, reprise par les mairies : ne pas s'approcher, même du disjoncteur. */
const EAU_ET_COURANT: Definition = {
  titre: "De l'eau sur l'électricité",
  texte:
    "Éloignez tout le monde et ne touchez à rien : ni le tableau, ni le disjoncteur, ni un appareil mouillé. Appelez Enedis au 09 72 67 50 suivi du numéro de votre département, jour et nuit, pour faire couper le courant. Fumée, étincelles ou personne touchée : sortez et appelez le 18 ou le 112. Fermez l'arrivée d'eau si vous pouvez y aller sans marcher dans l'eau. Ne remettez pas le courant avant le passage d'un électricien.",
  source: {
    label: "Consignes Enedis en cas d'inondation, ville de La Ferté-sous-Jouarre",
    url: "https://la-ferte-sous-jouarre.fr/wp-content/uploads/2024/10/Preconisations-en-cas-de-crue.pdf",
  },
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
};
const PERSONNES_BRULEES = "s est brule\\w*|est brule\\w*|brulures?|main|bras|visage|cheveux";
const FEU_DE_SALLE: Definition = {
  titre: "Un feu dans la salle",
  texte:
    "Éloignez les clients. Si le feu est petit et que vous ne risquez rien, éteignez-le tout de suite avec l'extincteur à eau ou un linge bien mouillé, sauf s'il touche un appareil branché. S'il ne s'éteint pas aussitôt, s'il monte vers un rideau ou le plafond, ou s'il y a de la fumée : faites sortir tout le monde, fermez les portes et appelez le 18 ou le 112 une fois dehors. Une personne brûlée : eau tempérée sur la peau et le 15.",
  page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  certitude: "partielle",
};
const BLESSE_D_AILLEURS: Definition = {
  titre: "Le salarié d'une autre entreprise blessé chez vous",
  texte:
    "Soignez d'abord : appelez le 15, le 18 ou le 112 si c'est grave ou au moindre doute, et ne laissez pas la personne seule. Prévenez tout de suite son employeur : c'est lui qui déclare l'accident du travail, pas vous. Notez l'heure, le lieu, ce qui s'est passé et les témoins, prenez une photo et supprimez le danger. Prévenez aussi votre assurance si votre local ou votre matériel est en cause.",
  page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  certitude: "partielle",
};
const VIOLENCES_AU_FOYER: Definition = {
  titre: "Des violences dans le couple",
  texte:
    "En danger maintenant : appelez le 17 ou le 112, ou envoyez un SMS au 114 si parler est risqué. Pour être écoutée et conseillée, le 3919 est gratuit et anonyme, jour et nuit. Si c'est une personne de votre équipe : écoutez-la, croyez-la, et laissez-la décider de la suite. N'en parlez à personne sans son accord et ne contactez jamais la personne qu'elle craint. Le médecin du travail peut aussi l'aider, en gardant le secret.",
  source: {
    label: "Info.gouv.fr, violences conjugales",
    url: "https://www.info.gouv.fr/actualite/violences-conjugales-les-aides-de-l-etat-pour-sortir-d-une-situation-d-emprise",
  },
};
/** Une seringue ou une aiguille qui a déjà servi (CA17-11) : le délai compte, et rien ne le disait. */
const SERINGUE: Definition = {
  titre: "Une piqûre de seringue ou d'aiguille",
  texte:
    "Ne faites pas saigner la plaie. Lavez-la à l'eau et au savon, rincez, puis désinfectez au moins 5 minutes avec du Dakin. Voyez un médecin dans l'heure, aux urgences : un traitement peut être utile, et il se commence au mieux dans les 4 heures. Appelez le 15 pour savoir où aller. Ne touchez pas l'aiguille à main nue. C'est une agression ? Appelez aussi le 17. Pour un salarié, déclarez l'accident du travail dans les 48 heures. Source : INRS.",
  source: { label: "INRS, accident exposant au sang", url: "https://inrs.fr/dam/inrs/CatalogueAffiche/TI-A-775.pdf" },
};
const PIQURE: Definition = {
  titre: "Une piqûre de guêpe ou d'abeille",
  texte:
    "Appelez le 15 ou le 112 tout de suite si la personne se sait allergique, respire ou avale mal, si son visage, sa langue ou sa gorge gonflent, si elle a des plaques partout ou un malaise, ou si la piqûre est dans la bouche. Si elle a son stylo d'adrénaline, elle l'utilise maintenant. Sinon : ôtez les bagues, lavez à l'eau et au savon, posez de la glace dans un linge et gardez-la au calme 30 minutes. Source : ameli.fr.",
  source: {
    label: "ameli.fr, piqûres de guêpes, abeilles et frelons",
    url: "https://www.ameli.fr/assure/sante/urgence/morsures-griffures-piqures/piqures-guepes-abeilles-frelons-bourdons",
  },
};
const ACCIDENT_MORTEL: Definition = {
  titre: "Un décès au travail",
  texte:
    "Appelez le 15 ou le 112, puis le 17. Ne déplacez rien et mettez l'équipe à l'écart. L'employeur prévient l'inspection du travail tout de suite, au plus tard 12 heures après le décès, par un moyen qui garde la date d'envoi : victime, lieu, heure, circonstances et témoins. L'accident se déclare aussi à l'assurance maladie sous 48 heures. Proposez un soutien à l'équipe avec le médecin du travail. Source : Code du travail, article R4121-5.",
  source: { label: "Code du travail, article R4121-5", url: "https://code.travail.gouv.fr/code-du-travail/r4121-5" },
};
const EXPLOSION: Definition = {
  titre: "Un récipient sous pression a éclaté",
  texte:
    "Regardez d'abord s'il y a un blessé : appelez le 15 ou le 112, même si la blessure paraît petite aux yeux ou à l'oreille. Un début de feu : faites sortir tout le monde et appelez le 18. Sinon, éteignez les flammes, ouvrez pour aérer et éloignez du chaud les autres aérosols et cartouches de gaz. Jetez les aliments restés à côté, il peut y avoir des éclats. Notez l'accident, même sans blessé.",
  page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  certitude: "partielle",
};

const FUMEE: Definition = {
  titre: "De la fumée ou une odeur de brûlé",
  texte:
    "Coupez l'appareil, et le courant au tableau si la fumée vient d'une prise ou d'un branchement. Jamais d'eau sur de l'huile ni sur un appareil branché. S'il y a des flammes, si la fumée épaissit ou si vous ne trouvez pas d'où elle vient : faites sortir tout le monde et appelez le 18 ou le 112. Ne rallumez pas l'appareil avant qu'un professionnel l'ait vu.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
};

/** « Un client m'a touché les fesses » ne donnait rien, « mon chef me touche » donnait la fiche de paie (tour 142). */
const GESTE_SEXUEL: Definition = {
  titre: "Un geste ou un harcèlement sexuel",
  texte:
    "En danger maintenant ? Appelez le 17 ou le 112, ou envoyez un SMS au 114. Toucher quelqu'un sans son accord est interdit, que ce soit un client, un collègue ou un responsable. Éloignez la personne de l'auteur et écoutez-la. Notez la date, les faits et les témoins. Pour en parler : le 3919, gratuit et anonyme, pour les femmes, jour et nuit ; le 116 006 pour toute victime. Le médecin du travail et l'inspection du travail peuvent aider, surtout si l'auteur est l'employeur. L'employeur doit protéger la personne. Source : Service-Public.",
  source: {
    label: "Service-Public, harcèlement sexuel ou sexiste",
    url: "https://www.service-public.gouv.fr/particuliers/actualites/A16518",
  },
};
const TRAVAILLEUR =
  "serveu\\w+|salariee?s?|employee?s?|collegues?|equipe|commis|apprentie?s?|stagiaires?|cuisini\\w+|barmaid";

const MACHINE =
  "trancheu\\w*|hachoirs?|laminoirs?|petrins?|batteu\\w*|melangeu\\w*|mixeu\\w*|robots?|eplucheu\\w*|coupe legumes|broyeurs?|machines?|monte charges?|essoreuses?|extracteurs?|compacteurs?";
/** Un vêtement ou un bijou happé entraîne la personne avec lui. */
const HABITS =
  "manches?|manchettes?|foulards?|echarpes?|tabliers?|vestes?|chemises?|blouses?|pulls?|tee shirts?|cheveux|colliers?|bracelets?|gants?|vetements?";
/** Ce qui blesse en tombant sur quelqu'un. */
const LOURD =
  "etageres?|rayonnages?|palettes?|frigos?|refrigerateurs?|congelateurs?|fours?|armoires?|cartons?|casiers?|caisses? de \\w+|futs?|plafond|faux plafond|meubles?|chariots?|portes?|vitrines?|echelles?|televiseurs?|television|enseigne|poutres?|murs?|machines?|lave vaisselle|bouteilles? de gaz|parasols?|hottes?|tables?|piles? de \\w+";
const MACHINE_QUI_PREND: Definition = {
  titre: "Une personne prise dans une machine",
  texte:
    "Arrêtez la machine et débranchez-la, sans la remettre en marche même un instant. Appelez le 18 ou le 112. Ne tirez pas sur la main ou le bras : attendez les secours, sauf s'ils vous disent autre chose. Si ça saigne, appuyez fort avec un linge propre là où vous le pouvez. Restez avec la personne et parlez-lui. Pour un salarié, déclarez ensuite l'accident dans les 48 heures.",
};
const ECRASEE: Definition = {
  titre: "Une personne écrasée ou coincée sous un objet",
  texte:
    "Appelez tout de suite le 18 ou le 112, en haut-parleur. Dites ce qui l'écrase, quelle partie du corps est prise et depuis combien de temps, et demandez s'il faut la dégager : ne tirez pas sur elle. Si l'objet est tombé sur elle sans la coincer, ne la relevez pas et signalez un choc à la tête. Écartez les autres et empêchez l'objet de bouger ou de tomber encore. Restez avec elle, parlez-lui et ne lui donnez ni à boire ni à manger. Si elle ne répond plus ou respire mal, redites-le aussitôt aux secours. Pour un salarié, déclarez ensuite l'accident dans les 48 heures.",
  certitude: "partielle",
};

const COUPURE_LEGERE = {
  titre: "Une coupure",
  texte:
    "Lavez-vous les mains, rincez la plaie à l'eau et au savon, puis appuyez avec un linge propre jusqu'à l'arrêt du saignement. Pansement et gant avant de retoucher aux aliments. Il faut un médecin dans les 6 heures si les bords s'écartent, si la plaie est profonde ou sale, si le doigt est engourdi, ou si ça saigne après 15 minutes. Ça coule beaucoup ou un bout de doigt est coupé : appelez le 15 ou le 112. Vérifiez le vaccin contre le tétanos. Pour un salarié, déclarez l'accident du travail dans les 48 heures.",
  source: {
    label: "Ameli, coupure de la peau",
    url: "https://www.ameli.fr/assure/sante/urgence/accidents-domestiques/coupure-cutanee",
  },
};
const COUPURE_GRAVE = {
  titre: "Une coupure grave",
  texte:
    "Appuyez fort sur la plaie avec un linge propre, et appelez le 15 ou le 112 si elle est profonde, si un bout de doigt est coupé ou si ça saigne encore beaucoup malgré l'appui. Si les bords s'écartent, si le doigt est engourdi ou bouge mal, ou si ça saigne après 15 minutes, il faut un médecin dans les 6 heures au plus. La personne ne reprend pas le service. Pour un salarié, déclarez ensuite l'accident du travail dans les 48 heures.",
  source: {
    label: "Ameli, coupure de la peau",
    url: "https://www.ameli.fr/assure/sante/urgence/accidents-domestiques/coupure-cutanee",
  },
};

/** Tour 169 (C01-621 à C01-624) : gestes demandés par leur nom, lus chez INRS et à la HAS. */
const GARROT: Definition = {
  titre: "Poser un garrot",
  texte:
    "Appelez d'abord le 15, le 18 ou le 112, et appuyez fort sur la plaie : c'est le premier geste. Le garrot sert si cet appui ne suffit pas ou n'est pas possible, sur un bras ou une jambe. Placez-le à quelques centimètres au-dessus de la plaie, jamais sur une articulation, et serrez jusqu'à l'arrêt du saignement. Notez l'heure de pose de façon visible. Ne le desserrez pas et ne le retirez pas : c'est au médecin de le faire, il n'y a pas de durée à compter.",
  source: {
    label: "INRS, hémorragie externe en entreprise",
    url: "https://inrs.fr/dam/jcr:fab8cc78-9f9f-4e89-8397-e3ed8f4442d9/tp29.pdf",
  },
};
const ENTORSE: Definition = {
  titre: "Une entorse",
  texte:
    "Arrêtez l'activité et ne forcez pas dessus. Appelez le 15 ou le 112 si le membre est déformé ou si la douleur est très forte. Voyez un médecin ou un kinésithérapeute, si possible dans les 24 heures, si la douleur empêche de continuer, si ça gonfle ou si la personne a du mal à marcher. Je ne donne pas de durée pour la glace : demandez-la au professionnel de santé. Pour un salarié, déclarez l'accident du travail dans les 48 heures.",
  source: {
    label: "HAS, entorse de la cheville",
    url: "https://has-sante.fr/upload/docs/application/pdf/2025-05/fu_entorse_cheville_document_usager.pdf",
  },
};

/** Un enfant seul dans une voiture, un mélange avec la javel, une fièvre pendant la grossesse (contre-audit de la 3114). */
const ENFANT_EN_VOITURE: Definition = {
  titre: "Un enfant seul dans une voiture",
  texte:
    "Appelez tout de suite le 18 ou le 112, même s'il semble dormir : dans une voiture fermée, la chaleur peut le tuer en quelques minutes. Essayez les portes et faites chercher les parents pendant l'appel. Dites aux secours où est la voiture et comment va l'enfant, et suivez ce qu'ils disent, même s'il faut casser une vitre. Une fois sorti : à l'ombre, au frais, déshabillez-le un peu. Il ne réagit pas ou respire mal ? Dites-le aussitôt.",
};

const MELANGE_JAVEL: Definition = {
  titre: "De la javel mélangée à un autre produit",
  texte:
    "Sortez tout de suite et faites sortir tout le monde : ce mélange peut dégager un gaz dangereux, même sans odeur forte. Ouvrez les fenêtres seulement si elles sont sur votre chemin. N'ajoutez rien, ne rincez pas et ne revenez pas chercher le seau. Quelqu'un tousse, a les yeux qui piquent ou respire mal ? Appelez le 15 ou le 112. Le gaz se répand ou vous ne pouvez pas aérer : le 18. Le centre antipoison répond jour et nuit : 01 40 05 48 48.",
};

const FIEVRE_ENCEINTE: Definition = {
  titre: "Une femme enceinte a de la fièvre",
  texte:
    "Appelez un médecin aujourd'hui, sans attendre que la fièvre passe. Il n'est pas joignable ? Appelez le 15. Dites depuis combien de mois elle est enceinte, et si elle a mangé du fromage au lait cru, de la charcuterie, de la viande ou du poisson cru ou fumé : une infection venue d'un aliment se soigne, mais vite. Pas de médicament sans l'avis du médecin.",
};

const ODEUR_DE_GAZ: Definition = {
  titre: "Odeur de gaz",
  texte:
    "Éteignez les flammes et les cigarettes. Ne touchez à aucun interrupteur, appareil ni téléphone à l'intérieur. Ouvrez portes et fenêtres, et faites sortir tout le monde. Fermez l'arrivée de gaz si vous le pouvez sans danger. Une fois dehors et loin, appelez le 18 ou le 112, ou Urgence Sécurité Gaz au 0 800 47 33 33. Ne rentrez pas avant l'accord des secours. Source : Pompiers de France.",
  source: {
    label: "Pompiers de France, fuite de gaz",
    url: "https://www.pompiers.fr/grand-public/prevention-des-risques/prevention-des-risques-lies-la-fuite-de-gaz",
  },
};

const ALARME: Definition = {
  titre: "L'alarme incendie sonne",
  texte:
    "Faites sortir tout le monde tout de suite, par les issues de secours et sans ascenseur. Coupez le gaz et les cuissons si c'est sur votre chemin. Dehors, comptez votre équipe. De la fumée, des flammes ou un doute : appelez le 18 ou le 112, et ne rentrez pas. N'arrêtez l'alarme qu'après avoir vérifié qu'il n'y a pas de feu, puis notez l'alerte dans votre registre de sécurité.",
};

const URGENCES: readonly RegleDite[] = [
  {
    si: [
      mots("voitures?|camions?|camionnettes?|vehicules?|fourgons?"),
      mots("feu|flammes?|fumees?|incendie|brule|crame|(?:voitures?|camions?|vehicules?|camionnettes?) (?:qui )?fume"),
      mots(
        `(?:${UNE_PERSONNE}|enfants?|bebe|fils|fille|gamin|quelqu un|il|elle) (?:\\w+ ){0,3}?(?:dans|coincee?|enfermee?|bloquee?|prisonni\\w+|a l interieur|dedans)`,
      ),
    ],
    sauf: mots("combien|assurances?|declar\\w*|hier|cigarettes?|feu rouge|feux"),
    dit: VEHICULE_EN_FEU,
  },
  {
    si: [
      mots(
        "(?:voitures?|camions?|camionnettes?|vehicules?|fourgons?|scooters?)(?: \\w+){0,3} (?:brule(?:nt)?|crame(?:nt)?|(?:est |sont )?en feu|(?:a |ont )?pris feu|prend feu)",
      ),
    ],
    sauf: mots("combien|assurances?|declar\\w*|hier|feu rouge|budget"),
    dit: VEHICULE_EN_FEU,
  },
  {
    si: [
      mots(
        "(?:oublie\\w*|laisse\\w*|enferme\\w*) (?:un |une |l |le |la |son |sa |mon |ma |leur |notre |des |ses |leurs )?(?:petite?s? |jeunes? )?(?:enfants?|bebes?|nourrissons?|fils|filles?|garcons?|gamine?s?|gosses?)(?= ).*(?<= )(?:dans|a) (?:\\w+ )?(?:voitures?|vehicules?|camionnette|auto)|(?:enfants?|bebes?|nourrissons?|fils|fille|petite?|garcon|gamine?|gosse) (?:est |reste |dort |pleure |tout |toute |encore |a ete )*(?:seule?s?|enfermee?s?|coincee?s?|bloquee?s?|oubliee?s?|laissee?s?|dort|pleure)(?= ).*(?<= )(?:dans|a) (?:\\w+ )?(?:voitures?|vehicules?|camionnette|auto)|(?:enfants?|bebes?|nourrissons?) (?:\\w+ ){0,2}?dans (?:une |la |sa |leur |ma )?(?:voiture|auto)(?= ).*(?<= )(?:soleil|chaleur|fermee|parents?|personne)",
      ),
    ],
    sauf: mots(`combien|siege auto|jouets?|doudou|formation|${PLUS_DE_SOUFFLE}|feu|flammes?|fumees?|incendie`),
    dit: ENFANT_EN_VOITURE,
  },
  {
    si: [
      mots(
        "(?:ai|a|as|avons|avez|ont) (?:\\w+ )?(?:mis|mise|verse\\w*|melange\\w*|ajoute\\w*|jete\\w*|utilise\\w*)|melangee?s?|viens de (?:mettre|verser|melanger)",
      ),
      mots("javel"),
      mots("vinaigre|detartrants?|acide|ammoniaque|deboucheurs?|anti ?calcaire"),
    ],
    sauf: mots(
      `combien|formation|bu|avale\\w*|ingere\\w*|yeux|oeil|peau|separement|aerer|${PLUS_DE_SOUFFLE}|respire mal|malaise|hier|la semaine derniere`,
    ),
    dit: MELANGE_JAVEL,
  },
  {
    si: [
      mots("enceintes?|grossesse"),
      mots("fievre|fievreuse|frissons?|(?:38|39|40)(?: \\d)? (?:de )?(?:fievre|temperature)"),
    ],
    sauf: mots(
      `arrets?|conges?|absen\\w*|planning|${PLUS_DE_SOUFFLE}|saigne\\w*|convuls\\w*|perd (?:les eaux|du sang)|mal au ventre|feu|incendie`,
    ),
    dit: FIEVRE_ENCEINTE,
  },
  {
    si: [
      mots(
        `attouchements?|(?:agress\\w*|harcel\\w*|gestes?|violences?) sexuel\\w*|(?:touch|caress|pelot|tripot|pinc)\\w* (?:les |la |le |mes |ses |aux |sur les )(?:fesses?|seins?|poitrine|cuisses?|hanches?|entrejambe)|mains? (?:aux|sur (?:les|mes|ses)) fesses|(?:chef|patron|patronne|responsable|manager|gerant|collegue|clients?|clientes?|il|elle) (?:me touche|m a touchee?|me tripote|m a tripotee?|me pelote|m a pelotee?)|(?:suis|est|se) fait (?:toucher|tripoter|peloter|violer)|(?:embrass\\w*|touch\\w*) (?:de force|sans (?:mon|son) accord)|clients? (?:\\w+ )?harcel\\w* (?:\\w+ ){0,3}(?:${TRAVAILLEUR})`,
      ),
    ],
    sauf: mots(
      "combien|formation|registre|duerp|document unique|(?:deux|un|quelques) mots?|primes?|salaires?|acomptes?|virements?|commissions?|pourboires?|ecran|tablette|bouton|parole",
    ),
    dit: GESTE_SEXUEL,
  },
  // « Un client est bourré et ne veut pas partir » donnait les hausses de prix (tour 142).
  {
    si: [
      mots("ivres?|bourree?s?|saoule?s?|soule?s?|alcoolisee?s?|trop bu"),
      mots("clients?|clientes?|hommes?|types?|mecs?|femmes?|dames?|gens|quelqu un|personne|il|elle|table"),
      mots(
        "(?:veut|veulent|veux) (?:pas|plus)|refuse\\w*|partir|sortir|agressi\\w*|crie\\w*|insulte\\w*|embete\\w*|enerve\\w*|titube|conduire|voiture|insiste\\w*|continue\\w*|que faire|quoi faire|je fais quoi|on fait quoi",
      ),
    ],
    sauf: mots("combien|avis|crabes?|bourree?s? de|formation|affiche\\w*"),
    dit: CLIENT_IVRE,
  },
  {
    si: [
      mots("alarmes? (?:\\w+ )?(?:incendie|feu|fumee)|detecteurs? (?:de fumee|incendie)|alarmes?"),
      mots("sonne\\w*|hurle\\w*|retentit|(?:s est |vient de se |se )?declench\\w*"),
      mots("incendie|feu|fumee"),
    ],
    sauf: mots(
      "piles?|tous les jours|souvent|sans raison|exercices?|registre|controles?|verifi\\w*|tester|essai|combien|hier|frigos?|temperatures?|temps en temps",
    ),
    dit: ALARME,
  },
  // « J'ai laissé le four allumé et l'alarme sonne » : l'alarme du bâtiment, pas le minuteur du four.
  {
    si: [
      mots("alarmes?"),
      mots("sonne\\w*|hurle\\w*|retentit|(?:s est |vient de se |se )?declench\\w*"),
      mots("(?:laisse\\w*|oublie\\w*|reste\\w*)(?= ).*(?<= )(?:allumee?s?|eteindre|feu|gaz)"),
    ],
    sauf: mots(
      "alarme (?:du|de la|de l) (?:four|friteuse|frigo|telephone|voiture)|minuteurs?|minuterie|combien|exercices?|hier",
    ),
    dit: ALARME,
  },
  {
    si: [
      mots(
        "(?:de la|la|une|beaucoup de|plein de|pleine? de) fumee (?:\\w+ ){0,3}(?:reserve|salle|cave|bureau|couloir|vestiaires?|escaliers?|toilettes|local|poubelles?|chambre|etage|sous sol|immeuble|restaurant|resto)",
      ),
    ],
    sauf: mots("combien|fumeurs?|cigarettes?|saumon|jambon|truite|recettes?|terrasse"),
    dit: FUMEE,
  },
  // « Il y a de la fumée », sans dire où, imprimait l'affichage obligatoire (CA15-244).
  {
    si: [
      /^(?:(?:au secours|vite|aidez moi|aide|alerte|urgent|urgence|attention) )*(?:(?:il y a|ya|y a|on a|j ai|je vois|on voit) )(?:beaucoup |plein |trop |un peu )?(?:de |de la |une? )?(?:grosse )?fumee(?: (?:partout|noire|blanche|epaisse|ici|ca pique|que faire))*$/,
    ],
    dit: FUMEE,
  },
  // « Un client a eu un accident dans la salle » donnait les couverts (C06-267).
  {
    si: [
      mots("clients?|clientes?|enfants?|bebe|convives?"),
      mots("(?:a|ont|vient d|viennent d|a l instant) (?:eu |avoir |fait )?(?:un )?(?:petit |gros |grave )?accident"),
    ],
    sauf: mots("combien|quand|dernier|voitures?|scooter|trajet|assurances?|declar\\w*|responsab\\w*"),
    dit: PERSONNE_BLESSEE,
  },
  // Une personne qui veut mourir : quelqu'un à qui parler, avant tout le reste (CA15-75).
  {
    si: [
      mots(
        "suicid\\w*|en finir (?:avec (?:la vie|tout))|(?:veux|veut|vais|envie d|envie de) en finir(?! avec (?!la vie|tout))|(?:mettre fin a|fin a) (?:mes|ses|tes) jours|(?:plus|pas) (?:envie|la force|le courage) de vivre|en (?:peux|peut) plus de (?:vivre|la vie)|marre de (?:vivre|la vie)|(?:veux|voudrais|aimerais|envie de|prefere|m endormir et|dormir et) (?:\\w+ ){0,5}?(?:plus|pas|jamais) (?:jamais )?me reveiller(?! (?:a|si|aussi|tot|tard|le|la|pour|avant|en)(?= |$))|(?:dormir|m endormir) (?:pour toujours|a jamais|pour de bon)|(?:menace|menacee?|parle|pense|songe|dit|dis|voulait|allait|envisage|essaye?|tente|tentee?|veut|veux) (?:\\w+ ){0,4}?(?:se tuer|me tuer|se suicider|se pendre|en finir$|se faire du mal|mettre fin a ses jours)|(?<!en )(?:veut|veux|voulait|voudrait) (?:plus|mourir)(?: vivre)?$|(?:se|me) (?:foutre|fiche|ficher) en l air|(?:veux|veut|envie de|vais|va) (?:mourir|me tuer|se tuer|me pendre|se pendre|me faire du mal|se faire du mal)",
      ),
    ],
    sauf: mots("combien|au travail|a la tache|de rire|de faim|de soif"),
    dit: {
      titre: "Parler à quelqu'un, maintenant",
      texte:
        "Si la vie de quelqu'un est en danger tout de suite, appelez le 15 ou le 112. Sinon, appelez le 3114 : c'est gratuit, jour et nuit, tous les jours, pour la personne elle-même ou pour vous si vous êtes inquiet. Des soignants formés répondent. En attendant, ne laissez pas la personne seule, écoutez-la et prenez ce qu'elle dit au sérieux. Si c'est de vous qu'il s'agit : vous n'avez pas à rester seul avec ça, appelez maintenant.",
      source: {
        label: "Gouvernement, le 3114",
        url: "https://www.info.gouv.fr/actualite/3114-le-numero-national-de-prevention-du-suicide",
      },
    },
  },
  {
    si: [
      mots(
        "monoxyde|detecteur (?:de )?(?:co|gaz)|(?:equipe|tout le monde|plusieurs|tous|cuisiniers|salaries|serveurs|on a|nous avons)(?= ).*(?<= )(?:mal (?:a la tete|au crane)|maux de tete|vertiges?|la tete qui tourne|envie de vomir)|(?:mal (?:a la tete|au crane)|vertiges?|la tete qui tourne|envie de vomir) (?:et |comme )?(?:tout le monde|toute l equipe|toute la cuisine|(?:mes|les) collegues|les autres) (?:\\w+ )?aussi",
      ),
    ],
    sauf: mots("combien|prix|acheter|installer|obligatoire|changer|entretien"),
    dit: {
      titre: "Monoxyde de carbone possible",
      texte:
        "Des maux de tête, des vertiges ou des nausées chez plusieurs personnes dans la même pièce, ou un détecteur qui sonne : pensez au monoxyde, un gaz sans odeur qui peut tuer. Ouvrez portes et fenêtres, arrêtez les appareils à flamme si vous le pouvez, faites sortir tout le monde et appelez le 18, le 15 ou le 112. Ne rentrez pas avant l'avis d'un professionnel. Source : ministère de la Santé.",
      source: {
        label: "Ministère de la Santé, monoxyde de carbone",
        url: "https://sante.gouv.fr/sante-et-environnement/batiments/article/intoxications-au-monoxyde-de-carbone",
      },
    },
  },
  {
    si: [
      mots("(?:diabet\\w*|hypoglyc\\w*)"),
      mots("trembl\\w*|malaise|sueurs?|transpir\\w*|pale|mal|faible|vertiges?|bizarre|tombe\\w*|hypoglyc\\w*|confuse?"),
    ],
    sauf: mots("combien|menu|plats?|desserts?|recettes?|sans sucre"),
    dit: {
      titre: "Un malaise lié au diabète",
      texte:
        "Si la personne est consciente et peut avaler, donnez-lui vite du sucre : 3 morceaux, ou un petit verre (15 cl) de jus de fruits ou de soda non light. Attendez 15 minutes, et recommencez si cela ne va pas mieux. Si elle est inconsciente, ne lui donnez rien à boire ni à manger, et appelez le 15 ou le 112. Appelez aussi si vous avez un doute. Source : Fédération française des diabétiques.",
      source: {
        label: "Fédération française des diabétiques, hypoglycémie",
        url: "https://www.federationdesdiabetiques.org/diabete/glycemie/hypoglycemie",
      },
    },
  },
  {
    si: [
      mots(
        "(?:huile|eau|soupe|sauce|cafe|the|vapeur|friteuse|casserole|bouillante?|bouillantes)(?= ).*(?<= )(?:sur|dans) (?:le |la |les |l |mon |ma |mes |son |sa |ses )?(?:bras|mains?|visage|jambes?|peau|doigts?|pieds?|ventre|dos|figure|cou|yeux|oeil)|(?:renverse\\w*|verse|tomber|tombee?|eclabouss\\w*|lache|jete)(?= ).*(?<= )(?:brulante?s?|bouillante?s?|(?:tres )?chaude?s?|soupe|cafe|the|friture|huile)(?= ).*(?<= )sur (?:un|une|le|la|l|mon|ma|notre|deux|des|les) (?:clients?|clientes?|enfants?|bebe|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|apprentie?|stagiaire|collegue|personne|dame|monsieur|convive)|(?:brulante?s?|bouillante?s?|chaude?s?) (?:\\w+ ){0,3}sur (?:son|sa|ses|le|la|les|mon|ma|mes) (?:bras|avant bras|mains?|visage|jambes?|cuisses?|doigts?|pieds?|ventre|dos|cou)|(?:recue?|pris) (?:de l |de la |du |de )?(?:huile|eau|soupe|sauce|cafe|the|friture|vapeur) (?:bouillante?|brulante?)|(?:enfants?|bebe|cliente?|fils|fille|petite?) (?:\\w+ )?(?:s est|a) renversee? (?:dessus |sur (?:lui|elle|soi) )?(?:du |de la |de l |un |une |son |sa |le |la |l |les )?(?:(?:tasse|bol|casserole|plat|marmite) (?:de |d ))?(?:the|cafe|soupe|huile|friture|bouillon|sauce chaude|eau chaude|chocolat chaud|tisane|veloute)(?! (?:sur|par) (?:la (?:nappe|table|moquette)|terre|le sol))|(?:s est|me suis) renversee? (?:du |de la |de l |un |une |son |sa |mon |ma |le |la |l |les )?(?:the|cafe|soupe|huile|friture|bouillon|sauce|eau chaude|tisane|veloute|casserole|marmite)(?: \\w+){0,3} (?:dessus|sur (?:lui|elle|moi|soi))|(?:me suis|je suis|m a) brulee?|(?:viens|vient) (?:juste )?de (?:me|se) bruler|(?:doigts?|mains?|bras|poignets?|visage|jambes?|pieds?) (?:est|sont) (?:tout |toute |tres |un peu )?brulee?s?|^(?:il|elle|on|quelqu un) (?:s est|vient de se) (?:\\w+ )?(?:brulee?s?|bruler)|(?:a|eu|avec) (?:la |le |une? |sa |son |les |deux )?(?:mains?|doigts?|bras|visage|pieds?|jambes?|poignets?|avant bras|cou|dos) brulee?s?|brulures?|ebouillant\\w*",
      ),
    ],
    sauf: mots(
      "combien|javel|soude|acide|produits?|declar\\w*|demarches?|registre|document unique|duerp|papiers?|estomac|viande|formation|nettoy\\w*",
    ),
    dit: {
      titre: "Une brûlure",
      texte:
        "Refroidissez tout de suite sous l'eau du robinet tempérée, jusqu'à ce que la douleur passe. Retirez les vêtements s'ils ne collent pas. Ne percez pas les cloques et ne mettez rien sur la peau. Si la brûlure est étendue, blanche ou noire, ou si elle touche le visage, le cou, les mains ou une articulation : appelez le 18 ou le 112 et continuez à refroidir comme ils vous le disent. Pour un salarié, déclarez ensuite l'accident dans les 48 heures. Source : Pompiers de France.",
      source: { label: "Pompiers de France, brûlure", url: "https://www.pompiers.fr/brulure/" },
    },
  },
  // Enfermé, et le feu ou la fumée à côté : sortir et appeler (contre-audit 3102).
  {
    si: [
      mots(LIEU_OU_L_ON_RESTE),
      mots("feu|flammes?|fumees?|incendie|(?:ca|cela|tout) (?:brule|crame|flambe|fume)"),
      mots(`${COINCE}|${NE_PEUT_SORTIR}(?:re)?sortir|porte(?= ).*(?<= )(?:re)?(?:fermee?|claquee?) sur (?:\\w+)`),
    ],
    sauf: mots(
      "combien|(?:pot au|au|a) feu|feu vert|saumon|coupe feu|detecteurs?|desenfumage|fumeurs?|si|bouteilles?|cartons?|exercice",
    ),
    dit: FEU_SANS_ISSUE,
  },
  {
    si: [
      mots(LIEU_OU_L_ON_RESTE),
      mots(
        `porte(?= ).*(?<= )(?:re)?(?:fermee?|claquee?|bloquee?|verrouillee?) sur (?:moi|lui|elle|nous|eux|elles)|(?:suis|sommes|on est|(?:${PERSONNES}|livreur|chef|apprentie?|stagiaire) (?:est|sont)) (?:\\w+ )?${COINCE} (?:dans|au|aux|a l interieur) (?:\\w+ ){0,3}?${LIEU_OU_L_ON_RESTE}|^${COINCE} (?:dans|au|aux) (?:\\w+ )?${LIEU_OU_L_ON_RESTE}|${NE_PEUT_SORTIR}(?:re)?sortir (?:du|de|des) (?:la |l )?${LIEU_OU_L_ON_RESTE}`,
      ),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE_AU_FROID}|${PLUS_GRAVE}`),
    dit: ENFERMEE,
  },
  {
    si: [
      mots(FROID_CLOS),
      mots(
        `porte(?= ).*(?<= )(?:re)?(?:fermee?|claquee?|bloquee?|verrouillee?) derriere (?:moi|lui|elle|nous|eux|elles)|(?:${UNE_PERSONNE}|livreur|chef|apprentie?|stagiaire) (?:est|sont) (?:encore |toujours )?restee?s? (?:dans|au|aux) (?:\\w+ )?${FROID_CLOS}|(?:entend\\w*|quelqu un|ca|collegue) (?:\\w+ ){0,2}?(?:tape\\w*|crie\\w*|frappe\\w*|cogne\\w*|appelle\\w*) (?:dans|derriere|depuis|a la porte (?:de|du)) (?:\\w+ ){0,4}?${FROID_CLOS}|(?:tape\\w*|crie\\w*|frappe\\w*|cogne\\w*) a la porte (?:de la |du )?${FROID_CLOS}`,
      ),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE_AU_FROID}|${PLUS_GRAVE}|pour|compter|ranger|nettoyer|inventaire|longtemps|trop`),
    dit: ENFERMEE,
  },
  // « La porte de la chambre froide est fermée et je suis dedans ».
  {
    si: [
      mots(FROID_CLOS),
      mots("fermee?s?|claquee?s?|ouvre (?:plus|pas)|bloquee?s?"),
      mots("(?:suis|sommes|on est|il est|elle est|sont) (?:encore |toujours |restee? )*(?:dedans|a l interieur)"),
    ],
    sauf: mots(`${PAS_UNE_PERSONNE_AU_FROID}|${PLUS_GRAVE}`),
    dit: ENFERMEE,
  },
  // « La poignée intérieure est cassée et je suis dedans » : le lieu n'est pas dit.
  {
    si: [
      mots(
        "(?:porte|poignee)(?= ).*(?<= )(?:cassee?|bloquee?|coincee?|s ouvre (?:plus|pas)|marche (?:plus|pas)|gelee?)(?= ).*(?<= )(?:suis|sommes|on est|il est|elle est) (?:encore |toujours )?(?:dedans|a l interieur)",
      ),
    ],
    sauf: mots(
      `${PAS_UNE_PERSONNE_AU_FROID}|${PLUS_GRAVE}|voiture|camion|fours?|restaurant|resto|a l interieur (?:du|de) .*`,
    ),
    dit: ENFERMEE,
  },
  {
    si: [
      mots(
        "(?:coincee?s?|bloquee?s?|enfermee?s?)(?= ).*(?<= )(?:ascenseur|monte charge|chambre froide|congelateur|chambre negative)|(?:ascenseur|chambre froide)(?= ).*(?<= )(?:coincee?s?|enfermee?s?)|(?:ascenseur|monte charge|monte plats?|chambre (?:froide|negative)|congelateur|reserve|cave|toilettes)(?= ).*(?<= )(?:bloquee?|coincee?|en panne|ferme(?:e|r)?|s ouvre (?:plus|pas))(?= ).*(?<= )(?:quelqu un|personne|salariee?|serveu\\w+|cuisini\\w+|commis|client|cliente|enfant|collegue|livreur)|(?:quelqu un|salariee?|serveu\\w+|cuisini\\w+|commis|client|cliente|enfant|collegue|livreur) (?:est |a l interieur |reste )?dans (?:l |le |la )(?:ascenseur|monte charge|chambre (?:froide|negative)|congelateur|cave|reserve)(?= ).*(?<= )(?:s ouvre (?:plus|pas)|bloquee?|en panne)",
      ),
    ],
    // « Une bouteille est coincée dans le congélateur » : une chose, personne à secourir (tour 260).
    sauf: mots(
      `${PLUS_GRAVE}|combien|produits?|marchandises?|^(?:une?|la|le|l|les|des|mon|ma) (?:bouteilles?|tiroirs?|bacs?|cartons?|caisses?|cles?|clayettes?|plateaux?|plaques?|telephone|bouchon|stock|viande|poissons?|glace|sac)(?= ).*`,
    ),
    dit: ENFERMEE,
  },
  {
    si: [
      mots(
        `(?:${PERSONNES}|livreur|chef|apprentie?|stagiaire) (?:est |reste |restee? |s est )?(?:coincee?s?|enfermee?s?|bloquee?s?)`,
      ),
      mots(
        "(?:dans|aux|au) (?:les |la |le |l )?(?:toilettes|wc|cave|reserve|vestiaires?|monte charge|monte plats?|sous sol|local \\w+)",
      ),
    ],
    sauf: mots(PLUS_GRAVE),
    dit: ENFERMEE,
  },
  {
    si: [
      mots(
        "(?:enfants?|fils|fille|petit garcon|petite fille|bebe|gamine?|gosse)(?= ).*(?<= )(?:disparue?s?|perdue?|introuvable|enlevee?)|(?:perdu|cherche|trouve plus|retrouve (?:plus|pas))(?= ).*(?<= )(?:enfant|fils|fille|petit garcon|petite fille|gamine?)",
      ),
    ],
    // « Mon fils a perdu sa tablette » : un objet perdu, et non l'enfant.
    sauf: mots(
      "combien|menus?|chaise|jouet|doudou|veste|manteau|perd(?:u|re)? (?:connaissance|l equilibre)|(?:perdu|cherche) (?:sa|son|ses|une?|des|le|la|les|l) (?!(?:petite?s? |jeunes? )?(?:enfants?|fils|filles?|garcons?|gamine?s?|gosses?|bebes?|maman|mamans|mere|parents?|papa|pere)(?= |$))\\w+",
    ),
    dit: {
      titre: "Un enfant a disparu",
      texte:
        "Appelez le 17 ou le 112 tout de suite, sans attendre. Gardez une personne à chaque sortie, et cherchez dans les toilettes, la réserve, la cour et la rue. Notez son prénom, son âge, ses vêtements, et l'heure et l'endroit où il a été vu. Gardez les images des caméras.",
    },
  },
  // « Une femme enceinte saigne » : ce n'est pas une plaie, on n'appuie sur rien (CA15-211).
  {
    si: [
      mots("enceintes?|grossesse"),
      mots("saigne\\w*|perd (?:beaucoup de |du |son )sang|hemorragie|du sang|mal au ventre|douleurs? au ventre"),
    ],
    sauf: mots("combien|nez|doigts?|mains?|bras|jambe|genou|couteau|verre|coupee?|coupure"),
    dit: {
      titre: "Une femme enceinte saigne ou a mal au ventre",
      texte:
        "Appelez tout de suite le 15 ou le 112 et dites depuis combien de mois elle est enceinte. Allongez-la au calme, sur le côté si elle le supporte, couvrez-la et n'appuyez jamais sur son ventre. Ne lui donnez ni à manger, ni à boire, ni médicament sans l'avis du médecin. Restez avec elle, et regardez si le sang coule beaucoup : le 15 vous le demandera. Un saignement pendant la grossesse se montre toujours vite à un médecin, même s'il s'arrête. Source : Vidal.",
      source: {
        label: "Vidal, saignements pendant la grossesse",
        url: "https://www.vidal.fr/sante/grossesse/maladies-grossesse/saignements-grossesse.html",
      },
    },
  },
  {
    si: [mots("perd(?:u|re)? les eaux|(?:va |en train d |est en train d )?accouche\\w*|contractions")],
    sauf: mots("combien|conges?|droits?|apres|avant|absente?s?|absence|prime|naissance|papa|pere"),
    dit: {
      titre: "Une femme va accoucher",
      texte:
        "Appelez le 15 ou le 112 maintenant et suivez ce qu'on vous dit. Installez-la au calme, allongée sur le côté, dans une pièce chaude, avec une seule personne près d'elle. Dites aux secours depuis quand elle a mal et si elle attend plus d'un enfant. Envoyez quelqu'un les attendre dehors.",
    },
  },
  // « On nous braque » : le vol avec une arme, en ce moment ; un braquage passé garde la fiche du vol (CA15-223).
  {
    si: [
      mots(
        "braqu\\w*|hold up|vol a main armee|(?:a|ont|sort|sorti|sortent|pointe\\w*|brandi\\w*|tient|menace\\w* (?:\\w+ ){0,3}avec) (?:\\w+ ){0,2}(?:une |des |son |leurs? )armes?|(?:on (?:nous|me)|ils (?:nous|me)) (?:cambriole(?:nt)?|devalise(?:nt)?|vole(?:nt)?(?= la caisse| en ce moment|$))|(?:voleurs?|cambrioleurs?) (?:\\w+ ){0,2}(?:dans|en ce moment|ici|la|arme)",
      ),
    ],
    sauf: mots(
      "(?:m|nous) (?:a|ont) braque|combien|assurances?|assure|formation|affich\\w*|hier|avant hier|cette nuit|apres|derniere?|semaine|mois|annee|plainte|declarer|a ete|avons ete|ont ete|avait|camera|cameras|eviter|risques?|prevenir un|four|chariot",
    ),
    dit: {
      titre: "Un vol ou une personne armée",
      texte:
        "Ne résistez pas : donnez ce qui est demandé, sans geste brusque, et ne poursuivez personne. Appelez le 17 ou le 112 dès que vous pouvez le faire sans danger. Si vous ne pouvez pas parler, écrivez un SMS au 114. Retenez ce que vous voyez : visages, vêtements, voiture, direction de fuite. Après leur départ, fermez, ne touchez à rien, soignez l'équipe et gardez les images. Portez plainte et prévenez l'assurance.",
      certitude: "partielle",
    },
  },
  // « J'ai entendu des coups de feu dans la rue » recevait « Un feu en cuisine » et l'extincteur (C06-462).
  {
    si: [
      mots(
        "alerte a la bombe|colis suspect|sac (?:abandonne|suspect)|engin explosif|attentat|fusillade|(?:quelqu un|on|ca|il|ils) (?:nous )?(?:tire|tirent)(?= (?:dehors|dans la rue|dessus|sur (?:nous|les clients|le restaurant))|$)|entend\\w* (?:\\w+ ){0,2}(?:coups? de feu|tirs?)|coups? de feu (?:dehors|devant(?! (?:le |la |les |l |un |une |mon |notre |nos )?(?:fours?|fourneaux?|pianos?|plaques?|friteuses?|grills?|planchas?|passe|hotte|cuisinieres?|pizzas?))|dans la rue|a l exterieur|a cote)|homme arme|(?:a|avec) (?:un |une )(?:pistolet|fusil|arme a feu)",
      ),
    ],
    // « La cheminée, ça tire » : le conduit aspire bien, personne ne tire.
    sauf: mots(
      "combien|assurances?|formation|affich\\w*|(?:cheminee|hotte|conduit|poele|pompe|tireuse) (?:\\w+ ){0,2}(?:ca|il|elle) tire",
    ),
    dit: {
      titre: "Une menace grave",
      texte:
        "Appelez le 17 ou le 112. Un objet suspect : n'y touchez pas, éloignez tout le monde. Une attaque : partez si vous le pouvez, sinon cachez-vous, éteignez les lumières et coupez le son des téléphones, puis appelez dès que vous êtes à l'abri. Suivez ensuite les consignes de la police.",
    },
  },
  // « J'ai laissé le gaz ouvert » disait de retourner couper, même avec mal à la tête (contre-audit de la 3123).
  {
    si: [
      mots(
        "gaz (?:est |etait |ete |reste |toujours |encore |tout )*ouvert|ouvert le gaz|gaz(?= ).*(?<= )(?:mal (?:a la tete|au crane|au coeur)|vertiges?|nausees?|la tete qui tourne|envie de vomir|vomi\\w*|tousse\\w*|malaise)",
      ),
    ],
    sauf: mots(
      `factures?|prix|combien|contrat|fournisseurs?|consomm\\w*|rouvr\\w*|reouvr\\w*|compteur|four a gaz|robinet|poignee|quand|comment|${PLUS_DE_SOUFFLE}`,
    ),
    dit: ODEUR_DE_GAZ,
  },
  {
    si: [mots("gaz"), mots("sent|sentent|pue|puent|odeurs?|fuites?|fuit|fuient|siffle|echappe\\w*|reste ouvert")],
    sauf: mots("factures?|prix|combien|contrat|fournisseurs?|consomm\\w*|rouvr\\w*|reouvr\\w*"),
    dit: ODEUR_DE_GAZ,
  },
  {
    si: [
      mots("seringues?|aiguilles?"),
      mots("piqu\\w*|plante\\w*|enfonce\\w*|marche|blesse\\w*|coupee?|main|doigt|pied|bras"),
    ],
    sauf: mots(
      "combien|couture|coudre|insuline|diabet\\w*|vaccin\\w*|montre|pendule|horloge|balance|manometre|pression|viande|cuisson",
    ),
    dit: SERINGUE,
  },
  // « Une guêpe a piqué un client allergique » donnait la liste des allergènes de la carte (C06-354).
  {
    si: [
      mots("guepes?|abeilles?|frelons?|bourdons?|insectes?"),
      mots("piqu\\w*|allerg\\w*|gorge|bouche|gonfl\\w*|avale\\w*"),
    ],
    sauf: mots("combien|nids?|evit\\w*|eloign\\w*|attir\\w*|chass\\w*|miel|affich\\w*"),
    dit: PIQURE,
  },
  // Le danger, et non la tournure : une allergie avec un signe sur le corps (CA15-74).
  {
    si: [
      mots(
        "choc (?:allergique|anaphylactique)|anaphyla\\w*|reaction allergique|quincke|allerg\\w*(?= ).*(?<= )(?:gonfl\\w*|enfl\\w*|respir\\w*|etouff\\w*|souffle|plaques|boutons|urticaire|demang\\w*|gratte\\w*|gorge|levres|langue|visage|malaise|vomi\\w*)|(?:gonfl\\w*|enfl\\w*|respir\\w*|etouff\\w*|plaques|boutons|urticaire|demang\\w*|gratte\\w*|malaise|vomi\\w*)(?= ).*(?<= )allerg\\w*|(?:visage|levres?|langue|gorge|yeux|figure) (?:qui |s est |a |ont )?(?:\\w+ )?(?:gonfl\\w*|enfl\\w*)|(?:fait|fais|faire) une (?:grosse |forte )?(?:crise d )?allergie",
      ),
    ],
    sauf: mots("combien|peut (?:elle |il )?manger|quels? plats?|menu|affich\\w*|sans|formation"),
    dit: ALLERGIE,
  },
  // Le mot « allergie » n'est pas dit : une personne qui gonfle ou a des plaques, ou un allergique qui a mangé l'aliment.
  {
    si: [
      mots(
        "clients?|clientes?|enfants?|bebe|fille|garcon|dame|monsieur|femme|homme|personne|quelqu un|il|elle|serveu\\w*|cuisini\\w*|commis|salariee?s?|collegue",
      ),
      mots(
        "gonfle(?:nt)?|enfle(?:nt)?|(?:a|ont) (?:tout )?(?:gonfle|enfle)|plaques (?:rouges|partout|sur)|couverte? de (?:plaques|boutons)|boutons (?:partout|rouges|sur)|urticaire|gorge (?:qui )?(?:se |lui )?(?:serre|ferme|gratte|pique)|allergiques? (?:a|ont|vient de|viennent de) (?:mange|avale|bu|goute|manger|avaler)",
      ),
    ],
    sauf: mots(
      "combien|pneus?|velo|ballons?|pate|pains?|levure|factures?|prix|cuisson|pied|cheville|genou|doigts?|mains?|poignet|a cause d un coup",
    ),
    dit: ALLERGIE,
  },
  // « J'ai servi des noix à un allergique » : l'aliment est parti, les signes peuvent venir (CA15-97).
  {
    si: [
      mots("servi|servie|envoye|donne|mange|mis|goute|apporte"),
      mots("allergiques?"),
      mots("(?:ai|a|as|avons|ont|viens|vient) .*"),
    ],
    sauf: mots(
      "combien|carte|affich\\w*|fiches?|liste|comment|pas (?:encore )?(?:servi|envoye|donne|mange)|peut|peux|quoi (?:servir|donner)",
    ),
    dit: {
      ...ALLERGIE,
      titre: "Un aliment servi à une personne allergique",
      texte: `Reprenez l'assiette, dites-le à la personne tout de suite et restez avec elle : une réaction peut commencer en quelques minutes ou une à deux heures plus tard. ${ALLERGIE.texte}`,
    },
  },
  // Vomir, tousser ou mal respirer juste après un aliment allergène (CA15-83). Plusieurs malades : l'intoxication, plus bas.
  {
    si: [
      mots(
        `(?:${SIGNES})(?= ).*(?<= )(?:apres|depuis|en mangeant|a mange|a cause|suite)(?= ).*(?<= )(?:${ALLERGENES})|(?:${ALLERGENES})(?= ).*(?<= )(?:${SIGNES})`,
      ),
    ],
    sauf: mots(
      "combien|(?:deux|trois|quatre|cinq|plusieurs|des|les|\\d+) (?:clients?|clientes?|enfants?|personnes|salaries|convives)|tout le monde|equipe|intoxication|sauce|pate|cuisson|fournisseur|hier|semaine|avec une?|avale de travers|coincee?",
    ),
    dit: ALLERGIE,
  },
  // Des signes sur la peau (CA15-80) : chez une personne, ou après un aliment, quel que soit le mot employé.
  {
    si: [PEAU, mots(`${PERSONNES}|(?:table|la|le) \\d+|(?:apres|depuis|en mangeant|a cause) .*`)],
    sauf: PAS_LA_PEAU,
    dit: ALLERGIE,
  },
  {
    si: [
      mots(
        "inhal\\w*|respir\\w*|avale\\w*|a bu|ai bu|ingere\\w*|goute|servi (?:du |un |le )(?:produit|liquide)|melang\\w*|gicl\\w*|eclabouss\\w*|projet\\w*|projections?|(?:dans|sur) (?:les |l |le |la |mes |ses )?(?:yeux|oeil|peau|visage|figure|main|mains|bras)|brulee?s? (?:avec|par|au|a)|pique\\w*",
      ),
      mots(
        "detergents?|produits? (?:nettoyants?|menagers?|chimiques?|d entretien|vaisselle|de nettoyage|toxiques?|(?:a |de |du )?(?:four|sols?|vitres?|wc|inox|hotte|plonge)|pour (?:le |la |les )?(?:sol|four|vitres?|vaisselle))|nettoyants?|javel|detartrants?|decapants?|degraissants?|desinfectants?|deboucheurs?|soude|acide|ammoniaque|lessive|chlore|(?:avale|ingere|bu|goute) (?:du |un |le |(?:un )?verre de )(?:liquide|truc|flacon|bidon)(?: (?:bizarre|inconnu|toxique|bleu|vert|rose|jaune|suspect|dangereux))?(?: (?:du|de la|d un|dans le|dans un) (?:bidon|flacon|jerrican|pulverisateur|spray|seau))?$|(?:liquides?|produits?|pastilles?|tablettes?|capsules?|poudre|sel) (?:de |du |pour |a )?(?:le |la |les )?(?:lave (?:verres?|vaisselles?|linge|mains?)|laver|vaisselle|rincage|lave)|(?:avale|bu|goute|respire|recu) (?:du |un |le )produit|(?:bu|avale) (?:un |son |le |dans un )?verre (?:avec|ou il y avait|plein|qui contenait) (?:du |un |de )produit",
      ),
    ],
    sauf: mots(
      `combien|prix|stocks?|commande\\w*|factures?|livr\\w*|par (?:la |le )?(?:machine|lave vaisselle)|il y a le feu|convuls\\w*|${PLUS_DE_SOUFFLE}`,
    ),
    dit: CHIMIQUE,
  },
  // « … et je tousse », « ça me brûle les yeux », « il a mangé une salade lavée à la javel » (contre-audit de la 3123).
  {
    si: [
      mots(
        "javel|ammoniaque|soude|acide|detergents?|degraissants?|detartrants?|decapants?|deboucheurs?|desinfectants?|(?:dosee?|melange\\w*|utilise\\w*) (?:\\w+ ){0,3}?produits?",
      ),
      mots(
        "tousse\\w*|vomi\\w*|(?:mal|brulures?) (?:a|au|aux) (?:la |l )?(?:tete|gorge|ventre|yeux|estomac|poitrine)|(?:brule\\w*|pique\\w*) (?:les|aux|la|a la) (?:yeux|gorge|nez|peau)|(?:yeux|gorge|nez) (?:\\w+ ){0,3}?(?:brule\\w*|pique\\w*|rouges?)|vertiges?|la tete qui tourne|nausees?|(?:a|ai|ont|avons|vient de|viens de) (?:mange\\w*|avale\\w*|bu|goute\\w*|manger|avaler|boire|gouter)",
      ),
    ],
    sauf: mots(
      `combien|prix|stocks?|commande\\w*|factures?|allergi\\w*|citrique|nettoyer (?:le |du )?vomi|nettoyer (?:apres|la ou)|convuls\\w*|malaise|${PLUS_DE_SOUFFLE}|feu|incendie`,
    ),
    dit: CHIMIQUE,
  },
  // « Combien de temps rincer les yeux après de la javel » : la durée du rinçage, pas celle de conservation (contre-audit, tour 165).
  {
    si: [
      mots("rince\\w*|rincage|laver|passer (?:a|sous) l eau|combien de (?:temps|minutes)"),
      mots("yeux|oeil|peau|visage|figure|bras|brulures?"),
      mots(
        "produits?(?! (?:frais|laitiers?|alimentaires?))|nettoyants?|javel|detartrants?|decapants?|degraissants?|desinfectants?|deboucheurs?|soude|acide|ammoniaque|lessive|chlore|liquide|savon noir",
      ),
    ],
    sauf: mots(
      "prix|stocks?|commande\\w*|factures?|livr\\w*|poissons?|poulets?|volailles?|machine|lave (?:vaisselle|verres?)|bras (?:de|du|d)",
    ),
    dit: CHIMIQUE,
  },
  {
    si: [
      mots(
        "(?:s |m |t )?(?:etouff\\w*|etrangl\\w*)|avale de travers|(?:coince\\w*|reste\\w*|bloque\\w*) (?:dans|en travers de) (?:la|sa|ma) gorge|fausse route|(?:arete|os|noyau|bouchon|coquille|morceau)(?= ).*(?<= )(?:coincee?|avalee?|gorge|travers)|(?:coincee?|avale\\w*)(?= ).*(?<= )(?:arete|gorge)",
      ),
    ],
    sauf: mots(
      "combien|sauces?|a l etouffee|etouffee (?:de|d|aux?)|charges?|chiffres?|loyer|dettes?|marges?|prix|tresorerie|impots?|credits?",
    ),
    dit: {
      titre: "Une personne s'étouffe",
      texte:
        "Faites appeler le 15 ou le 112 tout de suite. Si elle ne peut plus parler, respirer ni tousser : penchez-la en avant et donnez jusqu'à 5 claques dans le dos, entre les omoplates. Si cela ne suffit pas, placez-vous derrière elle, le poing entre le nombril et le bas du sternum, et tirez vers vous et vers le haut, jusqu'à 5 fois. Alternez. Si elle perd connaissance, allongez-la et commencez le massage cardiaque, guidé par les secours. Si son visage gonfle ou si elle a des plaques, c'est peut-être une allergie : dites-le au 15. Pour un bébé de moins d'un an, ces gestes changent : suivez le 15. Source : hopital.fr.",
      source: {
        label: "hopital.fr, que faire si une personne s'étouffe",
        url: "https://hopital.fr/Vos-dossiers-sante/Prevention-et-sante-publique/Gestes-de-premier-secours/Etouffement-que-faire-si-une-personne-s-etouffe",
      },
    },
  },
  // « Une personne prise dans une machine », « la trancheuse a pris sa manche » : sans main ni doigt dit (CA15-230).
  {
    si: [
      mots(
        `(?:${PERSONNES}) (?:\\w+ ){0,5}?(?:coincee?|bloquee?|prise?|happee?|attrapee?|aspiree?|entrainee?) (?:dans|par|sous) (?:\\w+ ){0,3}?(?:${MACHINE})|(?:${MACHINE})(?= ).*(?<= )(?:a|ont|vient de|viennent de) (?:\\w+ )?(?:pris|prendre|happe\\w*|attrape\\w*|avale\\w*|aspire\\w*|agrippe\\w*|coince\\w*) (?:(?:la|sa|le|son|ses|les|l|une|un) )?(?:${HABITS}|${UNE_PERSONNE})|(?:${HABITS}) (?:\\w+ ){0,5}?(?:coincee?s?|bloquee?s?|prise?s?|happee?s?|attrapee?s?|aspiree?s?|entrainee?s?) (?:dans|par|sous) (?:\\w+ ){0,3}?(?:${MACHINE})`,
      ),
    ],
    sauf: mots("combien|chiffons?|torchons?|formation|risques?|photos?|(?:lave|seche) linge|machine a laver"),
    dit: MACHINE_QUI_PREND,
  },
  // « Quelqu'un est écrasé sous une étagère », « le frigo est tombé sur un livreur » (CA15-230).
  {
    si: [
      mots(
        `(?:${PERSONNES}|je|j|on|nous) (?:\\w+ ){0,5}?(?:ecraser?|ecrasee?s?|coincee?s?|bloquee?s?|prise?s?|ensevelie?s?|enfouie?s?) (?:par (?:\\w+ )?(?:${LOURD})|(?:sous|contre|entre)(?! (?:pression|controle|contrat|deux (?:services?|feux|clients?|rendez vous)|midi|les charges?|la paperasse)))|(?:${LOURD}) (?:\\w+ ){0,4}?(?:tombee?s?|tombe|ecroulee?s?|effondree?s?|renversee?s?|basculee?s?|bascule) (?:sur|dessus) (?:(?:un|une|le|la|l|mon|ma|notre|des|les|deux) )?(?:\\w+ )?(?:${UNE_PERSONNE}|lui|elle|moi|nous|eux|elles)|(?:${LOURD}) (?:\\w+ ){0,4}?(?:tombee?s?|tombe|ecroulee?s?|effondree?s?|renversee?s?|basculee?s?|bascule) (?:sur|dessus)(?= ).*(?<= )(?:coincee?s?|ecrasee?s?|bloquee?s?|dessous)|(?:${PERSONNES}|je) (?:\\w+ ){0,3}?(?:coincee?s?|ecrasee?s?|bloquee?s?) (?:en )?dessous|(?:${LOURD}) (?:\\w+ ){0,3}?(?:ecrase|coince)e? (?:(?:un|une|le|la|l|mon|ma|notre|des|les|deux) )?(?:${UNE_PERSONNE})`,
      ),
    ],
    sauf: mots("combien|prix|planning|chiffres?|charges? de travail"),
    dit: ECRASEE,
  },
  // « Une caisse de vin est tombée sur le pied de Karim » : une blessure, et non un matériel en panne (CA15-234).
  {
    si: [
      mots(
        "(?:(?:re)?tombee?s?|(?:re)?tombe|ecroulee?s?|effondree?s?|renversee?s?|basculee?s?|bascule|chute|lachee?|cedee?|craquee?|decrochee?|detachee?) (?:sur|contre) (?:le |la |les |l |son |sa |ses |mon |ma |mes |un |une )(?:mains?|doigts?|pouces?|poignets?|bras|coudes?|epaules?|cou|nuque|tete|crane|front|visage|nez|oeil|yeux|dos|ventre|poitrine|hanches?|jambes?|cuisses?|genoux?|tibias?|mollets?|chevilles?|pieds?|orteils?)",
      ),
    ],
    sauf: mots(
      "combien|eau|pluie|gouttes?|nappes?|serviettes?|charges?|impots?|dettes?|ca (?:me |nous )?(?:tombe|est tombe)|tout (?:me |nous )?(?:tombe|est tombe)",
    ),
    dit: PERSONNE_BLESSEE,
  },
  // Des urgences dites sans le mot attendu (tour 261).
  {
    si: [
      mots(
        `(?:${PERSONNES}|je|j) (?:a|ai) (?:encore |toujours )?(?:la|sa|ma|les|ses|mes|un|une|le) (?:mains?|doigts?|bras|pouce|manche|cheveux) (?:dans|sous) (?:le |la |l |un |une )?(?:trancheu\\w*|hachoirs?|laminoir|petrin|batteu\\w*|melangeu\\w*|mixeu\\w*|robot|eplucheu\\w*|broyeur|essoreuse|monte charge)`,
      ),
    ],
    // « Il a les mains dans le pétrin toute la journée » : il travaille.
    sauf: mots(
      "combien|formation|risques?|photos?|mains dans le petrin|pate|farine|toute la (?:journee|matinee)|tous les",
    ),
    dit: MACHINE_QUI_PREND,
  },
  {
    si: [
      mots(
        `(?:homme|type|gars|mec|inconnu|quelqu un|client|ex) (?:\\w+ ){0,3}?(?:suit|poursuit) (?:ma|notre|une|la|mon|un) (?:serveuse|salariee?|collegue|employee?|cuisiniere|barmaid|apprentie?|plongeuse|serveur|commis)(?: (?:dehors|dans la rue|a la sortie|depuis|partout|jusqu).*)?$|(?:homme|type|gars|mec|inconnu|quelqu un|client|ex) (?:\\w+ ){0,3}?attend (?:ma|notre|une|la|mon|un) (?:serveuse|salariee?|collegue|employee?|cuisiniere|barmaid|apprentie?|plongeuse|serveur|commis) (?:\\w+ )?(?:dehors|dans la rue|a la sortie(?! (?:du metro|de l ecole|du train))|sur le parking|pres de sa voiture|devant chez (?:elle|lui)|apres (?:le|son) service)|(?:homme|type|gars|mec|inconnu|quelqu un|client|ex) (?:\\w+ ){0,3}?(?:me suit|m attend) (?:dehors|dans la rue|a la sortie|jusqu|chez moi|partout$)|(?:serveuse|salariee?|collegue|employee?|cuisiniere|barmaid|apprentie?|plongeuse|serveur|commis|elle|il|j) (?:\\w+ )?(?:a|ai) (?:tres )?peur(?= ).*(?<= )(?:homme|type|gars|mec|inconnu|quelqu un|client|ex) (?:\\w+ ){0,3}?(?:attend|suit|guette|rode|traine)(?: (?:\\w+ ){0,2}?(?:dehors|dans la rue|a la sortie|devant|sur le parking))|peur(?= ).*(?<= )(?:il|elle|ils|elles|on) (?:me (?:suit|suivent)|m attend(?:ent)?) (?:dehors|dans la rue|dans le (?:metro|bus|parking)|a la sortie|sur le parking|depuis|jusqu\\w*|chez moi|partout|devant)|peur (?:\\w+ ){0,2}?(?:il|elle|ils|on) me (?:suit|suivent)$|(?:il|elle|ils|elles|on) (?:me (?:suit|suivent)|m attend(?:ent)?) (?:dehors|dans la rue|dans le (?:metro|bus|parking)|a la sortie|sur le parking|depuis|jusqu\\w*|chez moi|partout|devant)(?= ).*(?<= )peur|^(?:(?:un|une|le|la|ce) (?:homme|femme|type|gars|mec|inconnu|client|cliente) )?(?:il |elle |ils |on )?me (?:suit|suivent) (?:et )?j ai (?:tres )?peur$`,
      ),
    ],
    sauf: mots(
      "instagram|facebook|tiktok|reseaux?|page|compte|commande\\w*|table|addition|formation|terrasse|minutes?|payer|e ?mails?|messages?|menage|en cuisine|entretien|livraison|livreurs?|en retard|vire\\w*|me tromper|chiens?|bouche a oreille" +
        `|${PLUS_GRAVE}|${FROID_CLOS}`,
    ),
    dit: SUIVIE,
  },
  // Une partie du corps prise dans une machine (CA15-76) : la machine d'abord.
  {
    si: [
      mots(
        "(?:coince\\w*|bloque\\w*|prise?s?|partie?s?|happe\\w*|passe\\w*|rest(?:e|ee|es|ees)|attrape\\w*)(?= ).*(?<= )(?:trancheu\\w*|hachoirs?|laminoir|petrin|batteu\\w*|melangeu\\w*|mixeu\\w*|robot|eplucheu\\w*|coupe legumes|broyeur|machine|monte charge|essoreuse)|(?:trancheu\\w*|hachoir|laminoir|petrin|batteur|robot|machine|broyeur)(?= ).*(?<= )(?:coince\\w*|happe\\w*|attrape\\w*)",
      ),
      mots("mains?|doigts?|bras|manche|cheveux|pouce|poignet|pied|tablier"),
    ],
    sauf: mots("combien|chiffons?|torchons?|en main|main d oeuvre|formation|risques?"),
    dit: MACHINE_QUI_PREND,
  },
  {
    si: [
      mots(
        "(?:avale\\w*|gobe\\w*|mange) (?:un |une |le |la |des |son |sa |du )?(?:petite? |gros |grosse |bout de |morceau de |eclat de |bouts de |morceaux de )*(?:cure dents?|pailles?|verre|plastique|metal|pieces?|piles?|billes?|jouets?|objets?|capsules?|bouchons?|clous?|vis|agrafes?|epingles?|aimants?|bagues?|punaises?|pics?)",
      ),
    ],
    sauf: mots("combien|verre d\\w* \\w+|formules?|menus?|etouff\\w*|gorge|travers"),
    dit: {
      titre: "Un objet avalé",
      texte:
        "Si la personne respire mal, tousse sans arrêt ou sent l'objet dans sa gorge, appelez tout de suite le 15 ou le 112. Pour un objet pointu, coupant ou gros, appelez aussi le 15 sans attendre : un médecin vous dit quoi faire. Une pile brûle de l'intérieur : direction les urgences de l'hôpital, même sans douleur. Gardez un objet pareil à celui qui a été avalé pour le montrer. Source : VIDAL.",
      source: {
        label: "VIDAL, un enfant a avalé un objet",
        url: "https://www.vidal.fr/sante/enfants/prevention-accidents/ingestion-objet/que-faire.html",
      },
    },
  },
  // « Il respire », après un évanouissement : le tourner sur le côté.
  {
    si: [mots("position laterale(?: de securite)?|pls")],
    sauf: mots("formation|affiche"),
    dit: {
      titre: "Une personne évanouie qui respire",
      texte:
        "Appelez le 15 ou le 112 si ce n'est pas fait. Tournez-la doucement sur le côté, en bloc, la tête en arrière et la bouche ouverte vers le sol pour qu'elle ne s'étouffe pas. Pliez la jambe du dessus pour la caler. Couvrez-la et regardez son ventre se soulever sans la quitter des yeux. Si elle ne respire plus, remettez-la sur le dos et commencez le massage cardiaque, guidé par les secours. Après une chute ou un choc, demandez au 15 avant de la bouger.",
    },
  },
  {
    si: [
      mots(
        "(?:ne |n )?respir\\w* (?:plus|pas)|arret cardiaque|crise cardiaque|attaque cardiaque|inconsciente?|(?:perdu|perd) connaissance|infarctus|coma|(?:s est|s etait|vient de s|est|a fait un) evanoui\\w*|(?:tombee?s?|tourne\\w*) dans les (?:pommes|vapes)|tourne de l oeil|(?:ne |n )?repond\\w* (?:plus|pas) (?:quand (?:je|on) (?:lui|leur) parle|a (?:ma|la) voix|quand (?:je|on) (?:le|la) (?:secoue|touche))|(?<!(?:frigo|four|ecran|tablette|ordinateur|ordi|pc|caisse|telephone|machine|appareil|imprimante|borne) (?:ne )?)(?:ne |n )?se reveille (?:plus|pas)|(?:tombe\\w*|malaise|par terre|au sol|evanoui\\w*|bave|ecume|mousse a la bouche|ronfle)(?= ).*(?<= )(?:repond\\w*|reagi\\w*|bouge\\w*) (?:plus|pas)|(?:clients?|clientes?|salariee?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|apprentie?|enfant|bebe|(?:table \\d+)|quelqu un|personne|collegue|il|elle) (?:ne |n )?(?:reagit|bouge) (?:plus|pas)",
      ),
    ],
    sauf: mots("combien|a l heure|(?:le |chaque )matins?|tous les"),
    dit: {
      titre: "Une personne ne réagit plus",
      texte:
        "Appelez tout de suite le 15, le 18 ou le 112, et mettez le haut-parleur. Si elle ne respire pas, commencez le massage cardiaque : les secours vous guident au téléphone. Envoyez quelqu'un chercher un défibrillateur et une autre personne attendre les secours dehors. Si elle respire, allongez-la sur le côté et surveillez son souffle. Notez les faits après, pas avant. Source : Assurance Maladie.",
      source: {
        label: "Assurance Maladie, perte de connaissance",
        url: "https://www.ameli.fr/index.php/assure/sante/urgence/pathologies/perte-connaissance",
      },
    },
  },
  {
    si: [
      mots(
        "respir\\w* (?:tres )?(?:mal|difficilement|bizarrement|bruyamment)|crises? d asthme|(?:mal|peine|difficultes?) a respirer|(?:mal|douleurs?|serre\\w*) (?:dans |a |au )(?:le |la |son |l )?bras gauche|(?:mal|douleurs?|serre\\w*) (?:a |dans |a la |dans la |au niveau de la )(?:la )?poitrine|avc|convuls\\w*|crise d epilepsie|(?:il|elle|client|cliente|salariee?|collegue|cuisinier|serveu\\w+|commis|chef) (?:a |avait )?(?:un|tout un|le) cote (?:du corps |gauche |droit )?(?:qui )?(?:ne )?(?:bouge|repond|sent) (?:plus|pas)(?! (?:sur|du|de la|au))|(?:bebe|enfant|petite? fille|petit garcon|nourrisson)(?: d une cliente)? (?:est |devient )?toute? (?:mou|molle)|(?:client|cliente|collegue|il|elle) (?:est |devient )(?:devenue? )?(?:toute? (?:mou|molle) d un coup|d un coup toute? (?:mou|molle))|(?:fait|a fait|fais) une crise (?:et |il |elle )*(?:\\w+ )?(?:tremble|bave|secoue|se raidit)|(?:cogne\\w*|tape\\w*|choc|coup|tombee?) (?:\\w+ ){0,3}?(?:tete|crane)(?= ).*(?<= )(?:vomi\\w*|s endort|endormie?|voit (?:double|trouble|flou)|confuse?|dit n importe quoi|se souvient (?:plus|pas))|bouche (?:de travers|tordue)|arrive (?:plus|pas) a (?:parler$|(?:bien )?respirer)|(?:arrive plus a|peut (?:plus|pas)) parler$|(?:peut|peux) (?:\\w+ )?(?:plus|pas) (?:bien )?respirer|(?:salariee?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|quelqu un|barman|apprentie?|equipier|personne) (?:fait un malaise|s evanouit|convulse)",
      ),
    ],
    sauf: mots("combien|formation"),
    dit: {
      titre: "Une personne va très mal",
      texte:
        "Appelez le 15 ou le 112 maintenant, même si vous hésitez : dites ce que vous voyez, l'âge et l'adresse exacte. Ne la laissez pas seule, desserrez ses vêtements, et ne lui donnez ni à boire ni à manger. Notez l'heure du début. En cas de convulsions, ne retenez pas ses gestes, écartez ce qui peut la blesser. Si elle ne réagit plus ou ne respire plus, redites-le aux secours, qui vous guident.",
    },
  },
  // « Il s'est coupé jusqu'à l'os », « ça ne s'arrête pas » : les secours, avant la déclaration d'accident (CA15-240).
  {
    si: [
      mots(
        "(?<!(?:eau|moteur|frigo|four|clim|machine|internet|son|connexion) )(?:s est|me suis|s etait|vient de se) (?:\\w+ )?(?:coupee?|couper|entaillee?|entailler|ouverte?|ouvrir|tranchee?|trancher)",
      ),
      mots(
        "os|tendons?|nerfs?|sutures?|points?|recoudre|recousu\\w*|bout|en deux|phalanges?|profond\\w*|gross\\w*|coule|pisse|gicle|sang|(?:ne )?s arrete (?:pas|plus)|arrete pas de|(?:ne )?sent plus|engourdi\\w*|(?:ne )?bouge (?:pas|plus)|poignet|visage|cou|gorge|oeil|ventre",
      ),
    ],
    sauf: mots("combien|courant|electricite|gaz|robinet|cheveux|ongles?|barbe|bout de (?:pain|viande|fromage|tissu)"),
    dit: COUPURE_GRAVE,
  },
  // « Il faut des points de suture à mon commis » : la même plaie, dite sans « coupé » (CA15-243).
  {
    si: [
      mots(
        "(?:perdu|sectionne|arrache) (?:un|son|le|deux|un bout de|le bout de|le bout du|un bout du) (?:doigts?|pouce|phalange|main)",
      ),
    ],
    sauf: mots("combien|sur le bout"),
    dit: COUPURE_GRAVE,
  },
  {
    si: [
      mots("points? de suture|(?:doit|faut|va falloir) (?:\\w+ ){0,3}(?:recoudre|suturer)"),
      mots("faut|doit|besoin|falloir|necessite|surement|peut etre"),
    ],
    sauf: mots("combien|pantalon|chemise|veste|tablier|nappes?|rideaux?|retirer|enlever"),
    dit: COUPURE_GRAVE,
  },
  // « Je me suis coupé », « il s'est coupé hier » : les gestes, jamais un chiffre (CA15-243).
  // Un apprenti ou un extra aussi : les soins, jamais son salaire ni un planning (CA15-245).
  {
    si: [
      mots(
        "^(?:aie |zut |merde )?(?:je me suis|(?:il|elle|on|quelqu un|(?:mon |ma |un |une |l |le |la |notre |cette? )?(?:\\w+ )?(?:apprentie?|stagiaire|alternante?|extra|saisonni\\w+|interimaire|collegue|jeune)(?: \\w+)?) (?:s est|vient de se)) (?:\\w+ )?(?:coupee?s?|couper|entaillee?|entailler)(?: (?:au|a la|a l|le|la|l|un) (?:doigt|main|pouce|index|bras|jambe|pied|genou|avant bras))?(?: (?:hier|hier soir|ce matin|ce midi|ce soir|tout a l heure|a l instant|maintenant|en cuisine|en travaillant|avec (?:un |une |le |la |du )?\\w+))*$",
      ),
    ],
    dit: COUPURE_LEGERE,
  },
  // « Quel produit pour nettoyer une plaie ? » donnait les contrôles du jour (CA01-12).
  {
    si: [
      mots("nettoyer|nettoie|laver|lave|desinfecter|desinfecte|rincer"),
      mots("plaies?|une (?:petite )?coupure|(?:la|sa|ma) (?:petite )?coupure|entaille"),
    ],
    sauf: mots("combien|courant|electricite|eau|planning|horaires?"),
    dit: COUPURE_LEGERE,
  },
  // « Mon commis s'est brûlé, il a des cloques » : la brûlure d'abord (CA15-240).
  {
    si: [
      mots(
        `(?:s est|me suis|s etait|vient de se) (?:\\w+ )?(?:brulee?|bruler|ebouillantee?|ebouillanter)|a (?:brule|ebouillante) (?:un|une|le|la|mon|ma|notre) (?:${PERSONNES}|plongeu\\w+|chef|commis|barman|apprentie?)`,
      ),
      mots(
        "huile|eau|vapeur|friteuse|four|lave (?:vaisselle|verres?)|plancha|grill|machine|cafe|the|plaque|casserole|poele|soupe|sauce|cloques?|mains?|bras|visage|cou|yeux|oeil|jambes?|pieds?|ventre|dos|profond\\w*|grave\\w*|gross\\w*|beaucoup|fort|peau|apprentie?|stagiaire|alternante?|extra|saisonni\\w+|interimaire|collegue",
      ),
    ],
    sauf: mots("combien|(?:ne )?(?:s est|me suis) pas"),
    dit: BRULURE,
  },
  {
    si: [mots("rince\\w*|rincage"), mots("yeux|oeil")],
    sauf: mots("poissons?|commande\\w*|stocks?|prix|flacons?|rince oeil"),
    dit: CHIMIQUE,
  },
  {
    si: [mots("comprim\\w*|appuy\\w*|compression"), mots("coupures?|plaies?|entailles?")],
    sauf: mots("horaires?|plannings?|temps partiel|paye\\w*"),
    dit: COUPURE_LEGERE,
  },
  {
    si: [
      mots("combien de (?:temps|minutes)"),
      mots("(?:reaction |choc |crise )?(?:allergi\\w*|anaphyla\\w*)"),
      mots("apres|surveiller|declar\\w*|reaction|choc|crise|dure"),
    ],
    sauf: mots("carte|affich\\w*|tableau|formation|registre|gard\\w*|conserv\\w*"),
    dit: ALLERGIE,
  },
  // « Combien de temps rincer une brûlure ? » donnait le registre des accidents du travail (C01-614).
  {
    si: [
      mots("combien de (?:temps|minutes)"),
      mots("brulures?|(?:me suis|s est|s etait) brulee?|(?:mains?|doigts?|bras|visage|pieds?) brulee?s?"),
    ],
    sauf: mots(
      "arrets?|conges?|absen\\w*|declar\\w*|registre|travail|cicatris\\w*|gueri\\w*|estomac|viande|plats?|javel|soude|acide|produits?",
    ),
    dit: BRULURE,
  },
  // « Un feu en cuisine, un serveur est brûlé » : les secours, puis la brûlure (CA15-194).
  {
    si: [
      mots("feu|incendie|flammes?"),
      mots(
        `(?:${PERSONNES}|chef|barman|apprentie?|stagiaire|equipier|je|on) (?:me |m |s |se |a |ai )?(?:est |suis |etait |sont |ete )?(?:gravement |un peu |legerement |aussi )?brulee?s?|(?:me suis|s est|se sont) brulee?s?|brulures?`,
      ),
    ],
    sauf: mots(PAS_UN_INCENDIE),
    dit: {
      titre: "Un feu et une personne brûlée",
      texte:
        "Appelez le 18 ou le 112 et dites qu'une personne est brûlée. Faites sortir tout le monde. Une fois à l'abri, refroidissez la brûlure sous l'eau du robinet tempérée, et continuez comme les secours vous le disent. Retirez les vêtements s'ils ne collent pas, ne percez pas les cloques et ne mettez rien sur la peau. Même éteint, le feu peut repartir : ne retournez pas à l'intérieur s'il reste de la fumée. Source : Pompiers de France.",
      source: { label: "Pompiers de France, brûlure", url: "https://www.pompiers.fr/brulure/" },
    },
  },
  // « Ma langue brûle après avoir goûté le plat », « ma gorge gratte » : peut-être une allergie.
  {
    si: [
      mots("(?:langue|gorge|bouche|levres?|palais)"),
      mots("(?:me |lui |qui )?(?:brule(?:nt)?|pique(?:nt)?|picote(?:nt)?|gratte(?:nt)?|demange(?:nt)?)"),
    ],
    sauf: mots("vin|epice\\w*|piments?|piquante?s?|poivre|combien|recettes?|rhume|angine|langue de"),
    dit: ALLERGIE,
  },
  // « Le resto brûle », « ça brûle en cuisine » : un lieu qui brûle est un incendie (CA15-264).
  {
    si: [
      mots(
        `(?:${LIEUX}) (?:(?:est |sont )?en train de |(?:se met|commence|a commence) a |est |a )?(?:brule(?:nt|r)?|crame(?:nt|r)?|flambe(?:nt|r)?)|(?:ca|cela|tout|quelque chose) (?:est en train de |commence a )?(?:brule|bruler|crame|cramer|flambe|flamber) (?:\\w+ ){0,2}(?:${LIEUX})`,
      ),
    ],
    sauf: mots(
      `${PAS_UN_INCENDIE}|(?:brule|flambe|crame) (?:de |d |du )(?:monde|clients?)|argent|cash|tresorerie|budget|caisse|marge|calories?|lampes?|ampoules?|bougies?|poubelles?|yeux|gorge|langue|bouche|peau|portes?|rideaux?|combien de fois`,
    ),
    dit: FEU_EN_CUISINE,
  },
  // « Le papier brûle dans la poubelle » donnait le tri des biodéchets, « le torchon a pris » rien (contre-audit de la 3123).
  {
    si: [
      mots(
        "(?:papiers?|cartons?|sacs?|serviettes?|torchons?|mouchoirs?|ca|quelque chose) (?:\\w+ ){0,2}?(?:brule(?:nt)?|crame(?:nt)?|flambe(?:nt)?|a pris(?: feu)?) (?:\\w+ ){0,2}?(?:poubelles?|bennes?|containers?|conteneurs?|cendriers?)",
      ),
    ],
    sauf: mots(`${PAS_UN_INCENDIE}|friteuses?|huile|eteinte?s?|eteindre|maitrise\\w*|jeter|trier`),
    dit: FEU_DE_POUBELLE,
  },
  // « Le rideau brûle », « la nappe a pris » : la salle, avec l'eau permise, et non la friteuse (C06-349).
  {
    si: [
      mots(
        "(?:nappes?|rideaux?)(?: (?:\\w+ )?)(?:a|ont|vient de|est en train de|sont en train de) (?:pris|prendre)(?: feu)?$|(?:nappes?|rideaux?) (?:brulent|(?:est|sont) en train de bruler|flambe(?:nt)?|crame(?:nt)?|brule$)",
      ),
    ],
    sauf: mots(`${PAS_UN_INCENDIE}|eteinte?s?|maitrise\\w*|cuisine|huile|friteuses?|hottes?`),
    dit: FEU_DE_SALLE,
  },
  {
    si: [
      mots(
        "(?:torchons?|chiffons?|tabliers?|serviettes?|nappes?|rideaux?|huile|graisse|hotte|cartons?|papiers?|manche)(?: (?:\\w+ )?)(?:a|ont|vient de|est en train de|sont en train de) (?:pris|prendre)(?: feu)?$|(?:torchons?|chiffons?|tabliers?|serviettes?|nappes?|rideaux?) (?:brulent|(?:est|sont) en train de bruler|flambe(?:nt)?|crame(?:nt)?|brule$)",
      ),
    ],
    sauf: mots(`${PAS_UN_INCENDIE}|eteinte?s?|maitrise\\w*`),
    dit: FEU_EN_CUISINE,
  },
  // « La poubelle fume », « un feu de poubelle dehors » : un feu ordinaire, et non celui d'une friteuse (CA15-251).
  {
    si: [
      mots("poubelles?|bennes?|containers?|conteneurs?|cendriers?|cartons?"),
      mots("feu|incendie|flammes?|fume(?:nt)?|fumee|brule(?:nt)?|crame(?:nt)?|flambe(?:nt)?"),
    ],
    sauf: mots(
      `${PAS_UN_INCENDIE}|friteuses?|huile|brulee?s?|bloque\\w*|coincee?s?|eteinte?s?|eteindre|maitrise\\w*|cigarettes?|clients? fument?|interdit|droit|(?:il|elle|serveu\\w+|commis|cuisini\\w+|salariee?s?) fume(?:nt)?|poissons?|saumons?`,
    ),
    dit: FEU_DE_POUBELLE,
  },
  // « La porte est bloquée et il y a le feu » : sortir et appeler, et non réparer la porte (CA15-244).
  {
    si: [
      mots("feu|incendie|flammes?|fumees?|(?:ca|cela|tout) (?:brule|crame|flambe|fume)|(?:brule|brulent|crame|flambe)"),
      mots("rideaux?|portes?|portails?|stores?|issues?|sorties?|couloirs?"),
      mots(
        "bloque\\w*|coincee?s?|fermee?s? a cle|condamnee?s?|verrouillee?s?|encombree?s?|(?:ouvre|ouvrent|ouvrir|sortir|passer|remonte|monte|leve) (?:pas|plus)|(?:pas|plus|impossible) (?:a |de |d |l |les |la )*(?:ouvrir|sortir|passer)",
      ),
    ],
    sauf: mots(
      `${PAS_UN_INCENDIE}|coupe feu|pare flammes?|desenfumage|detecteurs?|si|doit|faut il|peut on|droit|interdit|normes?|fours?|micro ondes?|poeles?|chaudieres?`,
    ),
    dit: FEU_SANS_ISSUE,
  },
  // Un feu qui continue passe avant « c'est éteint » : dire d'aérer serait dangereux (CA15-194).
  { si: [mots("feu|incendie|flammes?"), FEU_QUI_CONTINUE], sauf: mots(PAS_UN_INCENDIE), dit: FEU_QUI_RESISTE },
  {
    si: [APPAREIL_DE_CUISSON, NE_S_ETEINT_PAS, mots("brule(?:nt)?|crame(?:nt)?|flambe(?:nt)?|fume(?:nt)?|fumee")],
    sauf: mots(PAS_UN_INCENDIE),
    dit: FEU_QUI_RESISTE,
  },
  {
    si: [APPAREIL_DE_CUISSON, NE_S_ETEINT_PAS],
    sauf: mots(
      `${PAS_UN_INCENDIE}|minuteur|minuterie|lumiere|oublie\\w*|faut|dois|doit|(?:ai|a|avons|ont) (?:pas|jamais) (?:ete )?eteinte?s?|bip\\w*|sonne\\w*`,
    ),
    dit: APPAREIL_QUI_RESISTE,
  },
  // « Je n'arrive pas à l'éteindre », sans dire quoi : la même prudence.
  {
    si: [
      /^(?:mais |et )?(?:je |j |on )(?:n |ne )?(?:(?:arrive|reussis|reussit) (?:toujours )?(?:pas|plus) a|(?:peux|peut) (?:pas|plus)) l eteindre$/,
    ],
    dit: APPAREIL_QUI_RESISTE,
  },
  {
    si: [
      /^(?:(?:au secours|a l aide|vite|aidez moi|aide|alerte|merde|urgent|urgence) )*(?:au feu$|(?:(?:il y a|ya|y a|on a|j ai) )(?:le |un |du )feu(?= |$)|(?:un |le )?(?:debut de )?feu (?:de |dans (?:la |une |les )?)(?:poubelles?|bennes?|cartons?|papiers?|friteuse|cuisine|hotte)(?= |$)|(?:ca|tout) (?:brule|crame|flambe)(?: (?:en|dans|partout|a la|au|sur|derriere|tout|de partout)(?= |$).*)?$)/,
    ],
    sauf: mots(`${PAS_UN_INCENDIE}|yeux|gorge|langue|bouche|estomac|peau|ventre|mains?|doigts?|bois|salles? de feu`),
    dit: FEU_EN_CUISINE,
  },
  // « La flamme s'éteint toute seule » : un appareil à gaz, et non un incendie.
  {
    si: [
      mots("feux?|flammes?|bruleurs?|veilleuse"),
      mots("s eteint|s eteignent|s eteindre|s etteint"),
      mots(
        "gaziniere|gaz|plaques?|four|piano|bruleurs?|veilleuse|chauffe eau|toute? seule?s?|tout le temps|toujours|flamme",
      ),
    ],
    sauf: mots("combien|bougies?|incendie"),
    dit: {
      titre: "Un brûleur à gaz qui s'éteint",
      texte:
        "Fermez son robinet de gaz et aérez avant de réessayer. Une fois froid, nettoyez le brûleur : il est souvent bouché ou mal posé. S'il s'éteint encore, ne l'utilisez plus et appelez un technicien. Si vous sentez le gaz : ne touchez à aucun interrupteur, faites sortir tout le monde et appelez de dehors Urgence Sécurité Gaz au 0 800 47 33 33.",
      certitude: "partielle",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  // « On a eu un feu hier et ça fume encore » : il n'est pas fini, et la phrase entière compte (C06-449).
  {
    si: [
      mots("(?:depart|debut) (?:de |d )(?:feu|incendie)|feu|incendie"),
      mots("hier|semaine derniere|l autre jour|cette nuit|ce matin"),
      mots(
        "(?:fume(?:nt)?|chaud|brule|fumee) (?:encore|toujours)|(?:encore|toujours) (?:de la |des )?(?:fumee|flammes?|chaud|braises?)|ca fume|(?:ca |il )?(?:re)?fume(?:nt)?(?! (?:hier|avant))|braises?|couve|couvait|(?:est|sont|reste|restent) (?:\\w+ )?(?:tres |tout |encore |toujours )?(?:chaude?s?|brulante?s?|tiedes?)|a repris|reprend",
      ),
    ],
    sauf: mots(`${PAS_UN_INCENDIE}|coups? de feu`),
    dit: FEU_QUI_RESISTE,
  },
  // « Le mur est brûlant derrière le four » n'était pas compris : un feu peut couver sans flamme (C06-466).
  {
    si: [
      mots(
        "(?:murs?|cloisons?|plafonds?|conduits?|faux plafonds?) (?:\\w+ ){0,5}?(?:brulante?s?|bouillante?s?|(?:tres|trop|super|anormalement) chaude?s?)",
      ),
    ],
    sauf: mots("combien|soleil|canicule|ete|peinture|chauffages?|radiateurs?"),
    dit: MUR_BRULANT,
  },
  // « On a eu un départ de feu hier » recevait les gestes d'un feu en cours (C06-449). Le moindre doute garde l'urgence.
  {
    si: [
      mots("(?:depart|debut) (?:de |d )(?:feu|incendie)|feu|incendie"),
      mots("a (?:\\w+ )?eu|y a eu|avons eu|ai eu|a pris feu|a brule|s est declaree?"),
      mots(
        "(?:avant )?hier|(?:la )?semaine derniere|(?:le )?mois dernier|l autre jour|il y a \\w+ (?:jours?|semaines?|mois)",
      ),
    ],
    sauf: mots(
      `encore|toujours|maintenant|en ce moment|(?:re)?fume(?:nt)?|fumee|flammes?|braises?|couve|chaude?s?|brulante?s?|odeur|sent|repris|reprend|coups? de feu|${PAS_UN_INCENDIE}`,
    ),
    dit: FEU_PASSE,
  },
  // « On a eu un départ de feu », puis « c'est éteint » : il peut repartir, et rien ne se rallume avant contrôle.
  {
    si: [mots("feu|incendie|flammes?"), mots("eteinte?s?|(?:a ete |est )?maitrisee?s?|c est fini")],
    sauf: mots(`comment|${PAS_UN_INCENDIE}`),
    dit: {
      titre: "Un feu éteint",
      texte:
        "Il peut repartir : s'il reste de la fumée, de la chaleur ou une odeur, faites sortir tout le monde et appelez le 18 ou le 112. Si quelqu'un a respiré la fumée, appelez le 15. Coupez le gaz et l'électricité de l'appareil, aérez, et ne rallumez rien avant le passage d'un technicien. Jetez les aliments touchés par la fumée ou la poudre. Prenez des photos, prévenez votre assurance vite, faites remplacer l'extincteur utilisé et notez l'incident dans le registre de sécurité.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:prend|pris|prennent|en) feu|enflamm\\w*|embras\\w*|le feu (?:a pris|est|prend)|(?:debut|depart) (?:de |d )(?:feu|incendie)|feu (?:d huile|de friteuse|de cuisine|de poubelles?|dans|sur)|(?:ca|cela) (?:brule|crame|flambe) (?:dans|en|au|a|derriere|sous)|au feu|y a (?:le |du |un )?feu|incendie|explosion|en flammes?|flammes?|(?:hotte|four|friteuse|poubelles?|rideaux?|cuisine|huile|plaques?|torchons?|prise|voiture|terrasse|reserve) (?:brule|brulent|crame|flambe|a explose)",
      ),
      mots(
        "cuisine|friteuses?|huile|poeles?|casseroles?|four|hotte|plaques?|poubelles?|salle|restaurant|reserve|il y a|a|quoi|que faire|feu",
      ),
    ],
    sauf: mots(
      "nappes?|bougies?|sapin|guirlandes?|pot au feu|feux? (?:rouge|vert|tricolore|d artifice)|combien|extincteurs?|exercices?|registre|assurances?|coupe feu|porte|doux|vif|bois|controles?|commission|formation|alarmes?|plan|consignes?|affich\\w*|recettes?|vend\\w*",
    ),
    dit: FEU_EN_CUISINE,
  },
  {
    si: [
      mots(
        "(?:doigts?|main|bras|pied|orteil|pouce)(?= ).*(?<= )(?:tranchee?s?|sectionnee?s?|arrachee?s?|amputee?s?)|(?:tranche\\w*|sectionne\\w*|arrache\\w*)(?= ).*(?<= )(?:doigts?|main|pouce)|saigne\\w*|(?:plante\\w*|enfonce\\w*|poignarde\\w*)(?= ).*(?<= )(?:couteau|lame|fourchette|tesson|verre)(?= ).*(?<= )(?:dans|jambe|cuisse|ventre|bras|main|pied)|coup de couteau|(?:grosse|profonde|vilaine) coupure|coupure (?:profonde|au|a la)|hemorragie|perd (?:beaucoup de |du |son )sang|(?:beaucoup de|plein de|du) sang",
      ),
    ],
    // « Du sang dans la salade », sans blessé : l'aliment à jeter. Dès qu'une personne est dite, la blessure passe avant.
    sauf: mots(
      "combien|viandes?|steaks?|boudins?|cuisson|saignante?s?|nettoy\\w*|taches?|^(?:il )?(?:y a |ya |on a trouve |j ai trouve |on a |une goutte de |des gouttes de )*(?:du |de )?sang (?:dans|sur) (?:le |la |les |l |un |une )(?:soupe|sauce|plats?|bac|preparation|salade|pate|aliments?|nourriture|assiettes?|dessert|riz|puree|plan de travail|planche)$",
    ),
    dit: {
      titre: "Une personne saigne beaucoup",
      texte:
        "Faites appeler le 15, le 18 ou le 112. Demandez à la personne d'appuyer elle-même sur la plaie, ou appuyez fort avec un linge propre et des gants. Allongez-la, et gardez la pression jusqu'aux secours. Si un objet est planté dans la plaie, ne le retirez pas et n'appuyez pas dessus. Lavez-vous les mains après. Source pour les gestes : hopital.fr.",
      source: {
        label: "hopital.fr, que faire si une personne saigne",
        url: "https://www.hopital.fr/Vos-dossiers-sante/Prevention-et-sante-publique/Gestes-de-premier-secours/Saignement-que-faire-si-une-personne-saigne",
      },
    },
  },
  {
    si: [
      mots(
        "electrocut\\w*|electris\\w*|(?:pris|prend|recu|recoit|prendre) (?:une chataigne|le courant|une decharge|le jus|un coup de (?:jus|courant))",
      ),
    ],
    sauf: mots("combien|formation|declar\\w*|demarches?|registre|orange|citron|fruits?"),
    dit: {
      titre: "Une personne électrocutée",
      texte:
        "Ne la touchez pas : coupez d'abord le courant au disjoncteur. Appelez le 18 ou le 112, même si elle semble aller bien. Si elle respire, allongez-la sur le côté. Si elle ne respire plus, commencez le massage cardiaque. Pour un salarié, déclarez ensuite l'accident dans les 48 heures. Source : Pompiers de France.",
      source: {
        label: "Pompiers de France, électrocution et électrisation",
        url: "https://www.pompiers.fr/electrocution-et-electrisation/",
      },
    },
  },
  {
    si: [
      mots(
        "(?:plafond|murs?|plancher|escalier|balcon|enseigne|facade|toit|immeuble|batiment|poutre|mezzanine|lustre|hotte)(?= ).*(?<= )(?:menace|s effondre\\w*|s ecroule\\w*|effondree?|ecroulee?|(?:va|risque de|en train de|commence a|pret a) (?:tomber|ceder|s effondrer|s ecrouler|lacher)|est tombee?|se detach\\w*|se decroch\\w*|decrochee?|craque)",
      ),
    ],
    sauf: mots("combien|en panne|heures?|salaires?|factures?|prix"),
    dit: {
      titre: "Un plafond ou un mur qui menace de tomber",
      texte:
        "Faites sortir tout le monde de la zone et fermez-la. N'essayez pas de le retenir et ne restez pas dessous pour prendre des photos. Si quelque chose est déjà tombé, bouge ou craque, évacuez le restaurant et appelez le 18 ou le 112. Prévenez ensuite la mairie, le propriétaire et votre assurance. Ne rouvrez pas avant l'avis d'un professionnel. Source pour la mairie : Service-Public.",
      source: {
        label: "Service-Public, bâtiment qui menace de s'effondrer",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F301",
      },
    },
  },
  {
    si: [
      mots(
        "violences? (?:conjugales?|au foyer|dans (?:le|son) couple)|(?:battue|frappee|tapee) par (?:son|mon) (?:mari|conjoint|compagnon|copain|ex)|(?:mari|conjoint|compagnon|copain|ex) (?:\\w+ ){0,2}(?:frappe|bat|tape|menace)\\w*",
      ),
    ],
    dit: VIOLENCES_AU_FOYER,
  },
  {
    si: [
      mots(
        "menace(?:nt)?|agress(?:e|ent|if|ifs|ive|ion)|violente?s?|violences? (?:d|de|du|des|envers|contre|sur|en)|bagarre\\w*|se battent|se tapent|(?:frappe|tape|insulte)(?:nt)? (?:un|une|mon|ma|le|la|mes|les|sur)",
      ),
      mots(
        "clients?|clientes?|serveu\\w+|salariee?s?|equipe|quelqu un|personne|homme|barman|commis|en salle|bar|restaurant|table|couteau|arme",
      ),
    ],
    sauf: mots(
      "(?:salariee?s?|serveu\\w+|cuisini\\w+|chef|commis|barman|plongeu\\w+) (?:a |ont )?insulte\\w* (?:un |une |des |les |mon |mes |le |la )(?:clients?|clientes?|tables?)|menace\\w* (?:de |d )(?:demissionner|partir|quitter|arreter|changer|poser|faire greve)|greve|(?:porter |deposer )?plainte|proces|avocat|tribunal|combien|avis|mails?|courrier|banque|fournisseurs?|proprietaire|bailleur|urssaf|prud hommes?|refuser|tape\\w* (?:un|une|la|le|les|des|mes|mon|ma) (?:mauvaise? )?(?:commandes?|notes?|additions?|codes?|bons?|tickets?|plats?|prix|factures?|nom|date)|tape\\w* (?:du poing )?sur (?:la|une|sa) table",
    ),
    dit: VIOLENTE,
  },
  // « On nous braque », « un homme avec un couteau » : ni départ de salarié, ni perte de stock (CA17-05).
  {
    si: [
      mots(
        "(?:nous|me|m|se|on|vient d etre|il|ils|elle) (?:a |ont |est |sont |fait |fais |font |faire |suis |etre )*(?:fait |faire )?(?:braqu\\w*|attaque(?:nt|r)?|agresse\\w*)|braquage|braqueurs?|hold up|(?:vol|attaque) a main armee|(?:avec|a|sort|tient|brandit) (?:un |une |son |le )?(?:gros |grand )?(?:couteau|flingue|pistolet|fusil|revolver|arme|batte|machette|hache)|est armee?|(?:quelqu un|clients?|clientes?|gens|hommes?|types?|mecs?|equipe|ils|elles|serveu\\w+|salariee?s?|cuisini\\w+|deux \\w+|des \\w+|ca) (?:\\w+ )?(?:se bat|se battent|se bagarre\\w*|se tapent? dessus|se frappent?)|(?<!(?:est|sont|a ete) )(?:casse|cassent) tout|(?<!(?:se|s est|me suis|s etre) )(?:cass\\w*|pet(?:e|er|ent)) (?:tout le temps |toujours |souvent )?(?:la |le |les |une |un )(?:gueule|figure|bras|nez|jambes?|dents?|machoire|doigts?) (?:a|au|aux)|(?<!(?:ca|cela|travail|boulot|metier) )(?:me|lui|leur|nous) (?:a |ont )?cass(?:e|er|ent) (?:tout le temps |toujours |souvent )?(?:la |le |les |une |un )(?:gueule|figure|bras|nez|jambes?|dents?|machoire|doigts?)|(?:se fait|se faire|train de) cambriol\\w*|(?:force|forcent) (?:la|une) porte|(?:voleurs?|cambrioleurs?) (?:est|sont|dans|entre\\w*)|(?:il y a|y a) (?:un voleur|des voleurs|un cambrioleur|une (?:grosse )?bagarre)|on (?:est en train de )?se fait voler$|cagoulee?s?|(?<!j ai |on a |nous avons )(?:sorti|sort|pointe\\w*|agite\\w*) (?:un |une |son )(?:gros |grand )?(?:couteau|flingue|pistolet|fusil|revolver|arme|batte|machette|hache|lame)|(?:menace\\w*|attaque\\w*|agresse\\w*) (?:\\w+ ){0,3}avec (?:un |une |son )(?:\\w+ )?(?:lame|bouteille|couteau|barre|cutter|tesson)|(?:m|nous) (?:a|ont) (?:tapee?|frappee?|cogne\\w*)|(?:suis|est|sont|se) fait (?:frapper|taper|cogner|tabasser)|(?:clients?|clientes?|homme|type|mec) (?:\\w+ ){0,3}refuse(?:nt)? de (?:sortir|partir|s en aller)",
      ),
    ],
    sauf: mots(
      "combien|neufs?|nouveaux?|coup(?:e|er|ee|es|ent|ait|ure)|tranche\\w*|epluch\\w*|viande|legumes?|poisson|desosse\\w*|formation|hier|(?:semaine|mois|annee|nuit) derniere?|assurances?|plainte|se (?:bat|battent) (?:pour|contre)|prix|concurren\\w*|avis|comment (?:eviter|se proteger)|en cas de|affiche\\w*|procedure|marges?|tresorerie|chiffre|tape\\w* (?:du poing )?sur (?:la|une|sa) table|attaque (?:le|la|les|l) (?:service|journee|semaine|saison|mois)|on attaque|a l arme|payer|vend\\w*|braquee?s? la caisse|(?:voleurs?|cambrioleurs?|braqueurs?) (?:est|sont) (?:deja )?(?:partis?|enfuis?)|(?:vient|viens|venons) de (?:se |me |nous )faire (?:cambrioler|voler|devaliser)|(?:mon|ma) (?:plongeu\\w+|serveu\\w+|cuisini\\w+|commis|barman|apprentie?) casse tout|en justice|^(?:(?:mon |ma |mes |le |la |les |l |nos |notre )?(?:verres?|assiettes?|tasses?|vaisselle|carafes?|plats|couverts|chaises?|tables?|machine\\w*(?: a \\w+)?|four|frigo|hotte|friteuse|caisse|tablette|imprimante|robot|mixeur|lave \\w+|porte|materiel|appareils?|\\w+ a glacons))(?: se)? casse(?:nt)? tout le temps",
    ),
    dit: VIOLENTE,
  },
  {
    si: [
      mots("fumees?|fume|ca sent le brule|sent le brule|odeurs? de (?:brule|crame|roussi)|etincelles?"),
      mots(
        "sort|sortent|hotte|four|friteuse|cuisine|prise|tableau|compteur|frigo|appareil|plafond|partout|brule|crame|roussi|machine",
      ),
    ],
    sauf: mots(
      "combien|clients?|salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|equipe|quelqu un|qui fume|terrasse|saumon|cigarettes?|fumee?s? (?:maison|a froid)|respir\\w*|inhal\\w*|intoxiqu\\w*|jambon|recettes?",
    ),
    dit: FUMEE,
  },
  {
    si: [
      mots(
        "accidents? (?:du travail |de travail )?mortels?|(?:mort|morte|decedee?|deces|decede)(?= ).*(?<= )(?:au travail|en plein service|pendant (?:le |son )?service|en cuisine|dans (?:le |mon )?(?:restaurant|resto))",
      ),
    ],
    sauf: mots(
      "combien|ennui|rire|mort\\w* de (?:fatigue|rire|faim)|rats?|souris|nuisibles?|cafards?|heures? mortes?|parents?|pere|mere",
    ),
    dit: ACCIDENT_MORTEL,
  },
  // « Une bougie est tombée et la nappe brûle » donnait le chiffre d'affaires (C06-349).
  {
    si: [
      mots("bougies?|bougeoirs?|photophores?|nappes?|serviettes?|rideaux?|guirlandes?|sapin|torchons?|cartons?"),
      mots(
        "(?:ca |cela |qui |se |s )?(?:brul(?:e|ent)|enflamm\\w*|cram(?:e|ent))|en feu|prend feu|(?:a|ont) pris feu|flammes?|au feu|y a (?:le |un )?feu|(?:debut|depart) (?:de |d )(?:feu|incendie)",
      ),
    ],
    sauf: mots(
      `${PERSONNES_BRULEES}|combien|vend\\w*|prix|flammes? nues?|parfumee?s?|led|droit|interdit\\w*|autorise\\w*`,
    ),
    dit: FEU_DE_SALLE,
  },
  // Le salarié d'une autre entreprise : c'est elle qui déclare, et non le restaurant (C06-350).
  {
    si: [
      mots(
        "livreurs?|prestataires?|sous traitants?|ouvriers?|techniciens?|reparateurs?|depanneurs?|(?:salarie|employe)e?s? (?:d une? |de l |du |de la )(?:autre |societe|entreprise|prestataire|fournisseur|livreur)",
      ),
      mots("(?:s est|se sont|a ete|est) (?:\\w+ )?(?:blessee?s?|coupee?s?|brulee?s?|coince\\w*)|accident|blessure"),
    ],
    sauf: mots(
      "combien|scooter|voiture|camion|velo|route|retard|respire (?:mal|plus)|saigne\\w*|inconscient\\w*|assurances?",
    ),
    dit: BLESSE_D_AILLEURS,
  },
  // L'eau touche déjà l'électricité : aller couper au tableau est justement le danger (C06-347).
  {
    si: [
      mots("eau|fuites?|fuit|inondations?|inondee?s?|coule\\w*|goutte\\w*|mouillee?s?|trempee?s?"),
      mots(
        "tableaux? electriques?|compteurs? electriques?|disjoncteurs?|armoires? electriques?|prises?(?: electriques?)?",
      ),
    ],
    sauf: mots(
      "combien|factures?|prix|prises? d eau|compteurs? d eau|electrocute\\w*|reservations?|commandes?|photos?",
    ),
    dit: EAU_ET_COURANT,
  },
  // Une bombe aérosol éclate près d'un feu ou d'un four : rien n'était répondu (C06-348).
  {
    si: [
      mots("bombes?|aerosols?|siphons?|cartouches? de gaz|cocottes?|autocuiseurs?"),
      mots("explose\\w*|explosion|eclate\\w*|saute"),
    ],
    sauf: mots("combien|prix|ventes?|blesse\\w*|alerte a la bombe|glacee?s?"),
    dit: EXPLOSION,
  },
  {
    si: [
      mots(
        "(?:plafond|murs?|tuyaux?|canalisations?|evier|chauffe eau|lave vaisselle|machine)(?: \\w+){0,3} (?:coule\\w*|fuit|fuient|goutte\\w*|deborde\\w*|explose\\w*|lache\\w*|perce\\w*)|eau (?:qui )?(?:coule\\w*|goutte\\w*|tombe\\w*|deborde\\w*|monte\\w*|rentre\\w*|entre)|(?:coule|goutte) (?:du plafond|des murs)|de l eau (?:partout|par terre|au sol)|ca fuit|fuites? d eau|inondations?|inondee?s?|degats? des eaux|canalisation (?:bouchee|cassee|percee)",
      ),
    ],
    sauf: mots("factures?|prix|combien|assurance"),
    dit: {
      titre: "Une fuite d'eau",
      texte:
        "Fermez l'arrivée d'eau. Si l'eau approche des prises ou d'un appareil, coupez le courant au tableau, seulement si le tableau et le sol sont secs. Jetez les produits alimentaires mouillés, prenez des photos, puis appelez le plombier et votre assurance. Rouvrez la zone une fois nettoyée et sèche.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  // « Un livreur est tombé sur le sol mouillé » (CA15-95) : la personne, et non sa livraison. Un client ou un salarié a déjà
  // sa règle, plus précise.
  {
    si: [
      mots(
        "(?:livreurs?|enfants?|quelqu un|dame|monsieur|personne|facteur|passante?|visiteur)(?: \\w+){0,3} (?:(?:est|sont|etait) tombee?s?|(?:vient|viennent) de tomber|a (?:glisse|chute|trebuche|fait une chute)|s est (?:etale|cogne|pris)\\w*)",
      ),
    ],
    sauf: mots(
      "combien|malade|enceinte|internet|informatique|en panne|d accord|amoureu\\w*|sur (?:un |une )?(?:cheveu|insecte|erreur|promo\\w*)|chiffre|ventes?|fievre|planning|clavier",
    ),
    dit: PERSONNE_BLESSEE,
  },
];

const consigne = (titre: string) => URGENCES.find((u) => u.dit.titre === titre)!.dit;
/** Les cas précis d'abord, puis « on n'arrive pas à réveiller quelqu'un », « à couper le gaz » (CA15-201). */
const TOUTES: readonly RegleDite[] = [
  ...urgencesProduits(consigne("Un malaise lié au diabète")),
  ...URGENCES,
  ...urgencesBloquees({
    vaTresMal: consigne("Une personne va très mal"),
    inconsciente: consigne("Une personne ne réagit plus"),
    enfermee: ENFERMEE,
    blessee: PERSONNE_BLESSEE,
    saigne: consigne("Une personne saigne beaucoup"),
    machine: consigne("Une personne prise dans une machine"),
    violente: consigne("Une personne violente"),
  }),
];

const danger = (texte: string) =>
  TOUTES.find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ?? null;

/** Une chose abîmée ou un mal qui n'est pas une blessure : « la machine s'est cassée », « il a mal dormi » (CA15-263). */
const CHOSE_CASSEE =
  /(?<= |^)(?:machine|four|frigo|hotte|friteuse|caisse|assiettes?|verres?|plats?|porte|imprimante|tablette|plonge|lave vaisselle|vitre|chaise|table|robot|mixeur|trancheuse|camion|voiture|livraison|commande|service)s? (?:s est |est |a ete |sont |se sont )?(?:encore )?(?:cassee?s?|coupee?s?|ouverte?s?|tombee?s?|coincee?s?|brulee?s?|ecrasee?s?)(?= |$)|(?<= )mal (?:dormi|mange|organise\w*|fait|range\w*|nettoye\w*|cuit\w*|lu|vu|note\w*|vecu|entendu)(?= |$)/;
/** Un cri, dans tous les sens du mot : seul, il peut dire la colère ; avec une blessure, il dit la douleur (CA15-260). */
const CRI =
  /(?<= |^)(?:hurl|cri|pleur|gemi|gueul|engueul|insult|jur|enerv)(?:e|es|ent|er|ait|aient|t|ssait)?(?: (?:tres |si )?fort)?(?= |$)/;
const APPEL_A_L_AIDE = mots(
  "(?:cri|hurl|appel)\\w* (?:tres fort |fort )?(?:au secours|a l aide|de douleur|sa douleur)|(?:au secours|a l aide) .*(?:cri|hurl)\\w*",
);
const DOULEUR = mots(
  "(?:il |elle |s |se |a |est )(?:\\w+ )?(?:saigne\\w*|coince\\w*|ecrase\\w*|ebouillante\\w*|tombee?|mal)|du sang|(?:main|doigts?|bras|jambe|pied|tete|cheville|genou|poignet|dos) (?:coince\\w*|casse\\w*|coupe\\w*|ouverte?|ecrase\\w*|brule\\w*|en sang)|s est (?:ouverte?|entaille\\w*|casse\\w*|plante\\w*) (?:la |le |l |les |une |un )(?:mains?|doigts?|pouce|bras|avant bras|jambe|genou|tete|crane|front|pied|poignet|cheville|paume)",
);
const TOMBE_SANS_MAL = mots(
  "tombee? (?:en panne|enceinte|amoureu\\w+|d accord|sur (?:un |une )?(?:os|avis|client|erreur))|mal (?:paye|parl|repond|regarde|compris|pris|servi)\\w*|parl\\w* mal",
);

/** « Mon cuisinier hurle, il s'est coupé » : la blessure passe avant la colère, dans les deux ordres. */
function blesseQuiCrie(texte: string): Definition | null {
  if (APPEL_A_L_AIDE.test(texte)) return PERSONNE_BLESSEE;
  if (!CRI.test(texte) || PAS_UN_MAL.test(texte) || TOMBE_SANS_MAL.test(texte)) return null;
  const reste = texte.replace(CHOSE_CASSEE, " ");
  if (S_EST_BRULE.test(reste)) return consigne("Une brûlure");
  return S_EST_BLESSE.test(reste) || DOULEUR.test(reste) ? PERSONNE_BLESSEE : null;
}

/** « La soupe s'est renversée par terre » : la phrase ENTIÈRE parle d'une chose ; un mot de plus garde la consigne (tour 257). */
export const CHOSE_RENVERSEE =
  /^(?:la|le|les|l|un|une|mon|ma) ?(?:soupe|sauce|cafe|the|eau|lait|vin|biere|verre|bol|assiette|plat|plateau|bouteille|seau|poubelle|bac|carafe) (?:s est|est) (?:renversee?|tombee?) (?:par terre|au sol|sur (?:le sol|la table|la nappe))$/;

/** Un danger pour quelqu'un, et rien d'autre ; la personne peut être dite par son seul prénom (CA15-214). */
/**
 * « Combien de temps comprimer une plaie qui saigne », « combien de claques quand il s'étouffe » : la durée d'un geste de
 * secours. « Combien » écartait les consignes, faites pour ne pas répondre à un compte (tour 167, C01-615).
 */
const DUREE_DU_GESTE =
  /(?<= |^)(?:pendant |au bout de |dans |apres )?combien de (?:temps|minutes|claques|tapes|compressions|coups dans le dos)(?: (?:faut il|il faut|doit on|on doit|on peut|je dois|avant (?:de |d )?|apres(?: avoir)?|pour(?= ))(?= |$))*(?= |$)/;
const PLUS_DE_VIE = mots("(?:respire|reagit) (?:plus|pas)|inconscien\\w*|perdu connaissance");
const PAS_UN_GESTE = mots(
  "arrets?|conges?|absen\\w*|declar\\w*|registre|travail\\w*|remplac\\w*|paye\\w*|indemni\\w*|cicatris\\w*|gueri\\w*|revenir|reprend\\w*|revient|gard\\w*|conserv\\w*|stock\\w*|cui[rts]\\w*|cuisson|livr\\w*|assurances?|factures?|repar\\w*|depann\\w*|formation|hier|mois|semaines?|annees?",
);

export function dangerDit(texte: string): Definition | null {
  if (feuEnImage(texte) || CHOSE_RENVERSEE.test(texte)) return null;
  const dit = danger(texte) ?? (PLUSIEURS_AU_PLUS_MAL.test(texte) ? danger(auSingulier(texte)) : null);
  if ((!dit || dit === PERSONNE_BLESSEE) && liquideChaudSur(texte)) return consigne("Une brûlure");
  if (dit) return dit;
  if (DUREE_DU_GESTE.test(texte) && (!PAS_UN_GESTE.test(texte) || PLUS_DE_VIE.test(texte))) {
    const geste = texte.replace(DUREE_DU_GESTE, " ").replace(/ +/g, " ").trim();
    const secours = geste ? dangerDit(geste) : null;
    if (secours) return secours;
  }
  const fin = personneALaFin(texte);
  const ecrasee = fin ? danger(fin) : null;
  if (ecrasee) return ecrasee;
  const crie = blesseQuiCrie(texte);
  if (crie) return crie;
  // « En nettoyant la trancheuse » : la blessure passe avant ce que la personne faisait.
  const tete = avantLeGeste(texte);
  if (tete) return dangerDit(tete) ?? (/ coupee?$/.test(tete) ? COUPURE_LEGERE : PERSONNE_BLESSEE);
  const nommee = personneNommee(texte);
  if (!nommee || PAS_UN_MAL.test(nommee)) return null;
  if (S_EST_BRULE.test(nommee)) return consigne("Une brûlure");
  if (S_EST_BLESSE.test(nommee)) return PERSONNE_BLESSEE;
  return danger(nommee) ?? (VA_MAL.test(nommee) ? PERSONNE_BLESSEE : null);
}

/** Un danger d'abord, puis un problème annoncé : les deux passent avant tout chiffre enregistré. */
export function urgenceDemandee(texte: string): Definition | null {
  return dangerDit(texte) ?? constatDit(texte);
}

const PERSONNE = mots(
  `${UNE_PERSONNE}|^(?!ca|cela|qui|quoi|tout|rien)\\w{3,} a|je|j|on|il|elle|ils|elles|quelqu un|personnes?|clients?|clientes?|enfants?|bebe|fils|fille|dame|monsieur|homme|femme|convive|passante?|cyclistes?|pietons?|motards?|salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|cuistots?|commis|plongeu\\w+|chef|cheffe|second|seconde|barman|barmaid|pizzaiolos?|patissi\\w+|livreurs?|runners?|managers?|apprentie?s?|stagiaires?|extras?|equipiere?s?|collegues?|voisine?|(?:s|m|se|me) (?:est|suis|sont|fait)`,
);
/** Des mots qui ne disent presque jamais autre chose qu'une blessure ou un malaise. */
const MAL = mots(
  "blesse\\w*|(?:fait|a ete|ont ete) renvers(?:er|ee?s?)|(?:s est|vient de se) (?:jete\\w*|jeter) (?:du|de|dans|sous|par)|(?:respir\\w*|inhal\\w*)(?= ).*(?<= )fumees?|assomme\\w*|vomi\\w*|malaises?|vertiges?|nausees?|(?:ne |n )?(?:peut|arrive|peux) (?:plus|pas) (?:a )?(?:se relever|se lever|bouger|marcher|tenir debout)|fievre|entorse|fracture\\w*|foul(?:e|ee)|entaill\\w*|poignard\\w*|mordu\\w*|(?:fait|faire) mordre|douleurs?|tetanis\\w*|(?:se sent|va|vont|sens) (?:tres |vraiment )?mal|mal (?:au|aux|a la|a l|partout)|souffre\\w*|(?:renverse\\w*|percute\\w*|ecrase\\w*)(?= ).*(?<= )(?:scooter|moto|velo|voiture|camion)|tombee? (?:dans (?:l |les )?escaliers?|de (?:l |une )?(?:echelle|escabeau)|sur (?:un |une |le |la |mon |ma )?(?:cliente?|salariee?|serveu\\w+|commis|cuisini\\w+|chef|enfant|tete|dos))",
);
const CORPS = mots(
  "(?:l |la |le |les |sa |son |ses |ma |mon |mes |au |aux |un |une |deux |d )(?:mains?|doigts?|pouces?|paume|poignets?|bras|avant bras|coudes?|epaules?|cou|gorge|tete|crane|front|visage|nez|oreilles?|oeil|yeux|dents?|machoire|dos|ventre|thorax|poitrine|hanches?|jambes?|cuisses?|genoux?|tibia|mollets?|chevilles?|pieds?|orteils?|peau)",
);
/** « La plonge a un doigt coincé » : un corps abîmé suffit, sans que la personne soit nommée. */
const ABIME = mots(
  "(?:doigts?|mains?|bras|pouces?|poignets?|jambes?|chevilles?|genoux?|tete|crane|nez|dents?|visage|peau) (?:\\w+ )?(?:coince\\w*|bloque\\w*|casse\\w*|coupe\\w*|ecrase\\w*|gonfle\\w*|brule\\w*|ouverte?s?|tordue?s?|demis\\w*)",
);
const PAS_UNE_BLESSURE = mots(
  "(?:plonge|vaisselle|pate|pates|pain|service|menage) (?:\\w+ )?a la main|combien|nappes? (?:est |a )?tombee?|eau (?:qui )?(?:tombe|goutte|coule)|quels?|quelles?|piercings?|bijoux?|bagues?|ongles?|tatou\\w*|gants|autorisee?s?|droit|obligatoires?|financ\\w*|loyer|argent|lave\\w*(?= ).*(?<= )mains|chiffres?|ventes?|vendue?s?|recettes?|cuisson|fiche technique|main d oeuvre|(?:en|coup de|donn\\w+ un coup de|prendre en|main) main|mains? (?:lourde|courante|legere)|(?:lave\\w*|laver|lavage)(?: \\w+)? (?:les |des |ses |leurs )?mains|lave mains|mise a pied|sur pied|verres? a pied|pieds? (?:dans le plat|de (?:porc|cochon|veau|table))|bras droit|(?:prend|prise de|casse|en) (?:la )?tete|tete (?:de|d) (?:veau|liste|gondole)|a l oeil|coup d oeil|yeux (?:fermes|plus gros)|dos (?:de|d) \\w+|(?:cuisses?|poitrine|epaule|gorge|jambes?|oreilles?|joue) (?:de|d) (?:poulet|canard|porc|veau|agneau|boeuf|dinde|grenouille|cochon|lapin)|mal (?:au portefeuille|aux finances|a la caisse|a la marge)|(?:budget|marge|caisse|tresorerie|resultat|affaires?|commerce|restaurant|resto|service|cuisine|salle) (?:va|vont|souffre\\w*)|chez le (?:medecin|dentiste)|mal a l aise|mal (?:pointe|paye|note|range|forme)\\w*",
);

/** « Un serveur parle mal aux clients » : un manque de respect, et non une douleur. */
const PARLE_MAL = /(?<= |^)(?:parl\w*|repond\w*|s adresse\w*) (?:tres |si |super )?mal (?=(?:a|au|aux) )/;

/**
 * Une personne et un mal, ou une personne et une partie du corps, sans règle propre plus haut (CA15-76, CA15-77) : la
 * consigne générale, jamais un chiffre. Lue après les définitions, qui connaissent des cas plus précis.
 */
export function blessureDite(ecrit: string, nommee = false): Definition | null {
  const texte = ecrit.replace(PARLE_MAL, "manque de respect ");
  if (PAS_UNE_BLESSURE.test(texte) || (!nommee && !PERSONNE.test(texte) && !ABIME.test(texte))) return null;
  if (!MAL.test(texte) && !CORPS.test(texte)) return null;
  return PERSONNE_BLESSEE;
}

/** Dite quand la question n'est pas comprise : aucune liste ne couvre tous les dangers. */
export const FILET_URGENCE = "Si quelqu'un est en danger, appelez le 15, le 18 ou le 112.";

const PETITS_ACCIDENTS: readonly RegleDite[] = [
  // « Entorse et os qui sort », « cheville tordue et tête cognée » : le plus grave d'abord.
  {
    si: [
      mots(
        "os (?:qui )?(?:sort|sorti|depasse|visible|se voit)|(?:voit|vois) l os|fracture ouverte|tete (?:s est )?(?:cognee?|tapee?|heurtee?)|(?:cogne|tape|heurte)e? la tete",
      ),
    ],
    sauf: mots("combien|viandes?|poulet|poissons?|jambon|gigot|cotes?|plat"),
    dit: PERSONNE_BLESSEE,
  },
  // « Un client sent l'alcool » donnait les couverts (relecture de la PR 3117).
  {
    si: [
      mots(
        "(?:clients?|clientes?|quelqu un|homme|type|mec|dame|monsieur)(?: \\w+){0,3} (?:sent|sentent|pue|puent|empeste) (?:fort )?(?:l |la |le )?(?:alcool|vin|biere)",
      ),
    ],
    sauf: mots("combien|avis|plats?|assiettes?|sauce"),
    dit: CLIENT_IVRE,
  },
  {
    si: [
      mots(
        "os (?:\\w+ ){0,4}(?:sort|sorti|ressort|depasse|visible|apparent)|(?:voit|vois|apercoit) (?:bien )?(?:l |son |un )os",
      ),
    ],
    sauf: mots(
      "gigot|jambon|cotes?|entrecotes?|agneau|veau|boeuf|porc|poulet|volaille|canard|gibier|viandes?|plats?|bouillon|sauce|cuisson",
    ),
    dit: PERSONNE_BLESSEE,
  },
  {
    si: [mots("garrots?")],
    sauf: mots(
      "(?:respire|reagit|repond) (?:plus|pas)|inconscien\\w*|connaissance|enferme\\w*|agneau|veau|boeuf|viandes?|achet\\w*|commander|coute|coutent|prix|trousse|formation",
    ),
    dit: GARROT,
  },
  {
    si: [
      mots(
        "entorses?|foulures?|cheville (?:gonfle\\w*|tordue|foulee)|(?:tordu\\w*|foule\\w*|tord\\w*) (?:la|le|une) (?:cheville|poignet|genou|pied)",
      ),
    ],
    sauf: mots(
      "arret\\w*|absen\\w*|conges?|j ai|declar\\w*|registre|remplac\\w*|paye\\w*|indemni\\w*|reprend\\w*|revien\\w*",
    ),
    dit: ENTORSE,
  },
  {
    si: [
      mots("chute|tombee?"),
      mots("(?:huile|eau|soupe|sauce|friture|friteuse|marmite)(?= ).*(?<= )(?:bouillante?|brulante?|chaude?)|friteuse"),
      mots("dans|sur|avec"),
    ],
    sauf: mots("combien|pannes?|ventes?|chiffre|ca|telephone|panier|torchon|couteau|cuillere|louche"),
    dit: BRULURE,
  },
  {
    si: [
      mots(
        "(?:fait|a fait|fait faire) une (?:\\w+ )?chute|mal (?:de|au|dans le) dos (?:en|apres avoir) (?:port|soulev|lev)\\w*",
      ),
    ],
    sauf: mots(
      "combien|ca|ventes?|chiffre|marge|frequentation|couverts?|absen\\w*|arret|velo|remplac\\w*|hier|semaine",
    ),
    dit: PERSONNE_BLESSEE,
  },
];

/** Avec un accident, un mot suffit à dire l'autre danger : « il a fait une chute, elle ne répond plus » (C01-631). */
const AUSSI_GRAVE: readonly (readonly [RegExp, string])[] = [
  [mots("(?:repond|parle|bouge) (?:plus|pas)"), "Une personne ne réagit plus"],
  [mots("gaz"), "Odeur de gaz"],
  [mots("feu|incendie|flammes?|fumees?"), "Un feu en cuisine"],
];

/** Un os visible, un membre déformé ou insensible, un choc à la tête : ce n'est plus une simple entorse (C01-645). */
const PAS_UNE_ENTORSE = mots(
  "os|casse\\w*|fractur\\w*|deforme\\w*|tete|crane|cou|nuque|saigne\\w*|sang|(?:sent|sens) (?:plus|pas)|insensible|engourdie?s?|(?:pied|main|doigts?|orteils?) (?:\\w+ ){0,2}(?:bleue?s?|froide?s?)|tres mal|hurle|crie",
);

/**
 * Garrot, entorse, chute : à lire seulement quand `dangerDit` et `urgenceDemandee` n'ont rien trouvé, pour qu'un danger
 * plus grave dit dans la même phrase (« il a fait une chute, il ne respire plus ») garde toujours sa consigne.
 */
export const petitAccident = (texte: string): Definition | null => {
  const petit = PETITS_ACCIDENTS.find((u) => u.si.every((x) => x.test(texte)) && !u.sauf?.test(texte))?.dit;
  if (!petit) return null;
  const autre = AUSSI_GRAVE.find(([re]) => re.test(texte))?.[1];
  if (autre) return consigne(autre);
  return petit === ENTORSE && PAS_UNE_ENTORSE.test(texte) ? PERSONNE_BLESSEE : petit;
};
