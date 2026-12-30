/**
 * Un corps qui a reçu trop de quelque chose (tour 253) : « j'ai fait une overdose », « il a pris trop de médicaments » ne
 * donnaient aucun numéro. Règles pures ; les sources ont été lues le 30/12/2026.
 */
import { UNE_PERSONNE } from "./personnes-dites";
import { mots, type RegleDite } from "./regles-dites";
import type { Definition } from "./savoir";

const SURDOSE: Definition = {
  titre: "Une surdose, ou trop de médicaments",
  texte:
    "Appelez tout de suite le 15 ou le 112, même si la personne paraît aller bien. Dites ce qui a été pris, combien et à quelle heure : vous ne serez pas jugé. Ne la faites pas vomir, ne lui donnez ni à boire ni à manger, et gardez les boîtes. Elle dort mais respire : couchez-la sur le côté et ne la quittez pas. Elle ne respire plus : commencez le massage cardiaque, le 15 vous guide. C'était pour mourir ? Le 3114 écoute aussi, jour et nuit.",
  source: {
    label: "ARS Île-de-France, que faire en cas d'intoxication",
    url: "https://www.iledefrance.ars.sante.fr/que-faire-en-cas-dintoxication-contacter-le-centre-antipoison-dile-de-france",
  },
};

const DROGUEE: Definition = {
  titre: "Une personne droguée à son insu",
  texte:
    "Elle est somnolente, confuse, vomit ou tient mal debout : appelez le 15. Appelez aussi le 17. Mettez-la à l'abri avec quelqu'un de confiance, et ne la laissez partir ni seule, ni avec un inconnu. Gardez son verre et les images des caméras. Il faut aller vite aux urgences : les traces disparaissent en quelques heures. Pour être conseillé ensuite : 01 40 05 42 70.",
  source: {
    label: "Info.gouv.fr, soumission chimique",
    url: "https://www.info.gouv.fr/actualite/piqures-suspectes-que-faire",
  },
};

/** alcool-info-service.fr, « Comment prendre soin de vos amis en soirée », lu le 30/12/2026. */
const TROP_BU: Definition = {
  titre: "Une personne qui a trop bu",
  texte:
    "Parlez-lui fort et touchez-lui l'épaule. Elle ne réagit pas, respire mal, transpire ou est froide : appelez tout de suite le 15 ou le 112, c'est peut-être un coma. Elle dort mais réagit : couchez-la sur le côté au calme, couvrez-la, et vérifiez souvent son souffle. Ne la laissez pas seule, ne lui servez plus d'alcool, et ne la laissez pas conduire. Appelez un proche ou un taxi.",
  source: {
    label: "Alcool info service, prendre soin de quelqu'un qui a bu",
    url: "https://alcool-info-service.fr/sinformer-et-evaluer-sa-consommation/alcool-et-fetes/comment-prendre-soin-de-vos-amis-en-soiree",
  },
};

/** INRS, « Travail à la chaleur, accidents et effets sur la santé », lu le 30/12/2026 (tour 257). */
const COUP_DE_CHALEUR: Definition = {
  titre: "Un coup de chaleur",
  texte:
    "Appelez tout de suite le 15 ou le 112 : c'est grave. En attendant, emmenez la personne dans un endroit frais et aéré, enlevez des vêtements et faites couler de l'eau froide sur son corps. Elle est bien réveillée : donnez-lui de l'eau fraîche, par petites gorgées. Elle s'endort ou perd connaissance : rien à boire, couchez-la sur le côté et surveillez son souffle. Ne la laissez pas seule. Les signes : peau rouge, sèche et très chaude, mal de tête, vomissements, propos confus.",
  source: {
    label: "INRS, travail à la chaleur, accidents et effets sur la santé",
    url: "https://www.inrs.fr/risques/chaleur/accidents-effets-sante.html",
  },
};

const MEDICAMENTS =
  "medicaments?|medocs?|cachets?|comprimes?|gelules?|pilules?|somniferes?|antidepresseurs?|anxiolytiques?|calmants?|antidouleurs?|dolipranes?|paracetamol|efferalgan|dafalgan|ibuprofene|xanax|valium|lexomil|tramadol|codeine|morphine|methadone|subutex";
const DROGUES = "drogues?|cocaine|coke|heroine|crack|ecsta\\w*|mdma|ketamine|amphetamines?|lsd|ghb|cannabis|shit|beuh";
const PRIS = "pris\\w*|avale\\w*|absorbe\\w*|ingere\\w*|gobe\\w*|bouffe\\w*|consomme\\w*";
/** « Combien », « où ranger », « registre » : une question, pas un corps en danger. */
const UNE_QUESTION =
  "combien|ranger|stocks?|(?:dans|pour) la trousse|registre|formation|droit de|interdit\\w*|tests?|depist\\w*";

export const urgencesProduits = (diabete: Definition): readonly RegleDite[] => [
  // Trop d'insuline : du sucre, et non « rien à boire ni à manger ».
  {
    si: [mots("insuline"), mots("trop|deux|double|trompee?s?|plantee?s?|surdose|overdose|erreur")],
    sauf: mots("combien|ranger|frigos?"),
    dit: diabete,
  },
  // « Coup de chaleur » ne donnait aucun numéro ; un frigo, un plat ou un achat n'en ont pas.
  {
    si: [mots("coups? de (?:chaleur|chaud)|insolations?|hyperthermie")],
    sauf: mots(
      "frigos?|congelateurs?|chambre froide|vitrine|fours?|friteuse|moteur|machine|tablette|ordinateur|telephone|appareil|viandes?|poissons?|produits?|plats?|stocks?|vins?|fromages?|legumes?|livraisons?|affichage|affiche|afficher|prevenir|eviter|registre|duerp|document unique|prevention|risques?",
    ),
    dit: COUP_DE_CHALEUR,
  },
  {
    si: [
      mots("(?:trop|tres|hyper|super|tellement) chaud|brulante?|fievre|canicule|chaleur"),
      mots(
        "delir\\w*|confuse?s?|convuls\\w*|(?:ne |n )?transpire plus|dit n importe quoi|parle bizarrement|vomit|titube",
      ),
    ],
    sauf: mots("frigos?|congelateurs?|chambre froide"),
    dit: COUP_DE_CHALEUR,
  },
  // « Il a trop bu et il dort » ouvrait le guide du stock qui dort (tour 255).
  {
    si: [
      mots(
        "ivres?|bourree?s?|saoule?s?|soule?s?|alcoolisee?s?|(?:trop|beaucoup|tellement) (?:\\w+ )?bu|bu (?:trop|beaucoup)",
      ),
      mots(`${UNE_PERSONNE}|il|elle|j ai`),
      mots(
        "dort|dorment|endormie?s?|allongee?s?|par terre|au sol|ronfle|tombee?|vomi\\w*|froid|froide|tient (?:plus|pas) debout|ivre mort|ivre morte|somnole\\w*|tremble\\w*",
      ),
    ],
    // Sans réaction ni souffle : la consigne du coma, plus bas, passe avant.
    sauf: mots(
      "combien|avis|cafe|the|eau|coca|soda|sirop|(?:repond|reagit|respire|bouge|reveille) (?:plus|pas|mal)|coma|stocks?|frigos?",
    ),
    dit: TROP_BU,
  },
  // « Overdose de travail », « une surdose de sel » : une image, ou la cuisine.
  {
    si: [
      mots(
        `(?:overdoses?|over dose|surdoses?)(?! (?:de|d|des|du|en) (?!(?:la |l )?(?:${MEDICAMENTS}|${DROGUES}|opio\\w*|alcool)(?= |$)))`,
      ),
    ],
    sauf: mots("formation|affiche\\w*|registre|menus?|plats?|recettes?|sauce"),
    dit: SURDOSE,
  },
  {
    si: [
      mots(
        `(?:${PRIS}) (?:\\w+ ){0,3}?(?:trop|plein|beaucoup|tout|tous|toutes?|une (?:boite|plaquette)|la boite|deux fois|double dose|(?:des|vingt|trente|\\d{2}))(?: \\w+){0,3}? (?:${MEDICAMENTS})|melang\\w* (?:\\w+ ){0,3}?(?:(?:${MEDICAMENTS}) (?:et|avec|a) (?:\\w+ ){0,3}?alcool|alcool (?:et|avec|a) (?:\\w+ ){0,3}?(?:${MEDICAMENTS}))|(?:avale\\w*|gobe\\w*) (?:toute (?:la|une|sa)|une) (?:boite|plaquette)|(?:${PRIS}) (?:\\w+ ){0,3}?(?:${MEDICAMENTS}) (?:pour (?:mourir|en finir)|avec (?:de l |de la |du |l )?(?:alcool|vodka|whisky|vin))`,
      ),
    ],
    // « J'ai pris des cachets pour la tête » : un mal de tête soigné. « Avalé des cachets » reste une alerte.
    sauf: mots(`${UNE_QUESTION}|(?:pris|prend) des (?:${MEDICAMENTS})(?! (?:pour (?:mourir|en finir)|avec))`),
    dit: SURDOSE,
  },
  // Une drogue, et un corps qui va mal.
  {
    si: [
      mots(`${DROGUES}|fume (?:un|des) joints?|sniffe\\w*|droguee?s?|defoncee?s?`),
      mots(`${UNE_PERSONNE}|il|elle|je|j|on`),
      mots(
        "trembl\\w*|bizarre\\w*|convuls\\w*|transpire\\w*|delir\\w*|evanoui\\w*|vomi\\w*|somnole\\w*|endormie?|malaise|coeur|(?:va|vais|sent|sens) (?:\\w+ )?mal|va pas bien|sens pas bien|(?:tient|tiens) (?:plus|pas) debout|(?:repond|reagit|respire|bouge) (?:plus|pas|mal)|tombee?|(?:tres|trop) (?:chaud|froid)|voit (?:trouble|des choses)|hallucin\\w*",
      ),
    ],
    sauf: mots(`${UNE_QUESTION}|dans (?:le |son |mon |un )?verre|coup de coeur`),
    dit: SURDOSE,
  },
  {
    si: [
      mots(
        "(?:mis\\w*|verse\\w*|gliss\\w*|jete\\w*) (?:\\w+ ){0,4}?(?:drogue|ghb|medicaments?|poudre|cachets?|quelque chose|un truc)(?: \\w+){0,2}? dans (?:son|mon|sa|ma|leurs?) (?:verre|boisson|cocktail)|(?:a ete|ai ete|ete|s est fait|me suis fait|m a|l a|m ont|l ont) droguer?(?:ee?s?)?|soumission chimique|ghb|verres? drogues?|piquee? a (?:son|mon) insu",
      ),
    ],
    sauf: mots(`${UNE_QUESTION}|affiche\\w*|capuchons?|acheter`),
    dit: DROGUEE,
  },
];
