/**
 * Règles du quotidien dites par IA.LTAIR (audit 360°, chantier 06, tour 140, C06-334 à C06-338) : jeunes en cuisine, tenue,
 * froid, gaz, registre, taux d'accident. « Grand froid en terrasse » donnait les relevés HACCP. Sources relues le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const PANNES = { href: "/administratif/pannes", label: "Ouvrir pannes et entretien" };
const DUERP = { href: "/rh/duerp", label: "Voir le DUERP" };
/** Une question sur ses propres chiffres ou sur une facture : une autre réponse s'en charge. */
const CHIFFRE = "combien|factures?|devis|budget|depens\\w*|prix|coute\\w*|tarifs?";
const REGLE =
  "obligatoires?|obligation|oblige\\w*|faut|doit|dois|besoin|concerne\\w*|que faire|quoi faire|regles?|loi|droit|tous les combien|c est quoi";

export const REGLES_QUOTIDIENNES: readonly RegleDite[] = [
  {
    si: [
      mots("mineure?s?|apprentie?s?|moins de 18 ans|1[4567] ans|stagiaires?"),
      mots("fours?|friteuses?|plaques?|couteaux?|chambres? froides?"),
    ],
    sauf: mots(
      `${CHIFFRE}|bless\\w*|trancheu\\w*|mixeurs?|hachoirs?|petrins?|machines?|accidents?|brul\\w*|coupee?s?|pannes?`,
    ),
    dit: {
      titre: "Un jeune de moins de 18 ans en cuisine",
      texte:
        "Je n'ai trouvé aucune règle qui nomme le four, la friteuse, le couteau ou la chambre froide. Avant 18 ans, la loi interdit les températures extrêmes dangereuses pour la santé et les machines dont la lame ou les pièces qui bougent restent accessibles. Montrez-lui le geste, donnez-lui des gants adaptés, restez à côté et écrivez ce risque dans votre document unique. En cas de doute, demandez à votre médecin du travail avant de lui confier la tâche.",
      source: {
        label: "INRS, jeunes travailleurs",
        url: "https://www.inrs.fr/demarche/jeunes-travailleurs/reglementation.html",
      },
      page: DUERP,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("tenues?(?: de (?:travail|service|cuisine))?|vetements? de travail|uniformes?|vestes? de cuisine"),
      mots("obligatoires?|qui (?:paie|paye|lave)|lavage|laver|entretien|fournir"),
    ],
    sauf: mots("combien|factures?|devis|budget|impos\\w*|exiger|obliger|caisse|registres?"),
    dit: {
      titre: "La tenue de travail",
      texte:
        "Vous pouvez l'imposer pour l'hygiène, la sécurité ou l'image du restaurant. Si vous l'imposez, son entretien est à votre charge dès qu'il coûte plus que celui de vêtements ordinaires : lavez-la vous-même ou versez une prime. Les protections, comme les gants anti-coupure ou les chaussures de sécurité, sont toujours fournies et entretenues par vous. Écrivez la règle et notez ce que vous remettez à chacun.",
      source: {
        label: "Éditions Tissot, Cour de cassation, 10 avril 2013",
        url: "https://www.editions-tissot.fr/actualite/droit-du-travail/entretien-des-vetements-de-travail-que-doit-payer-l-employeur",
      },
      page: { href: "/administratif/securite#equipements", label: "Ouvrir les équipements remis" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("assurances?|assureurs?"), mots("hottes?|conduits?|ramon\\w*")],
    sauf: mots("combien|devis|budget|prix|tarifs?"),
    dit: {
      titre: "L'assurance et la hotte",
      texte:
        "Regardez dans votre contrat ce qu'il demande : beaucoup d'assureurs veulent une attestation de nettoyage du conduit, au moins une fois par an. Si elle manque, faites venir une société maintenant et envoyez son attestation. Si l'assureur refuse de payer après un feu, demandez-lui par écrit la clause exacte, et faites-la relire par un professionnel avant d'accepter. Déposez l'attestation dans ALTAIR : la date entre toute seule dans le registre.",
      source: {
        label: "MAPA Assurances, ventilation des restaurants",
        url: "https://www.mapa-assurances.fr/restaurant-chr/reglementation-ventilation",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("qui (?:\\w+ ){0,3}(?:rempli\\w*|tient|tenir|ecri\\w*|signe\\w*|complete\\w*|s occupe|responsable)"),
      mots("registres? (?:de )?(?:la )?securite"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Qui remplit le registre de sécurité",
      texte:
        "L'exploitant en est responsable : le gérant ou le chef d'établissement. Il peut confier l'écriture à une personne de confiance, et chaque société qui vérifie ou répare y laisse son passage. Dans ALTAIR, seuls les comptes qui gèrent l'administratif peuvent y écrire. Montrez-le à la commission de sécurité quand elle passe.",
      source: {
        label: "GHR, sécurité incendie des restaurants",
        url: "https://www.ghr.fr/reglementation-fiscalite/securite-et-accessibilite/securite-incendie-dans-les-hcr-rappel-des-regles-points-de-vigilance-check",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots(
        "grands? froids?|(?:travail\\w*|servir|service) (?:\\w+ ){0,3}(?:au|dans le) froid|froid (?:\\w+ ){0,3}terrasse",
      ),
    ],
    sauf: mots(
      `${CHIFFRE}|ventes?|clients?|frigos?|chambres? froides?|couverts?|plats?|buffet|chauff\\w*|parasols?|braseros?|sandwich\\w*`,
    ),
    dit: {
      titre: "Travailler dans le froid",
      texte:
        "La loi ne fixe pas de température minimale, mais vous devez protéger l'équipe du froid et de la pluie autant que possible. Faites tourner le service en terrasse, prévoyez des pauses au chaud, une boisson chaude et une veste. Salez les marches et les passages gelés. À l'intérieur, chauffez les salles et la cuisine. Écrivez ce risque dans votre document unique.",
      source: {
        label: "INRS, travail au froid",
        url: "https://www.inrs.fr/risques/froid/reglementation.html",
      },
      page: DUERP,
    },
  },
  {
    si: [
      mots("bouteilles? (?:de |a )?(?:gaz|butane|propane)"),
      mots(`stock\\w*|rang\\w*|entrepos\\w*|gard\\w*|mettre|ou|cave|sous sol|combien|interdit\\w*|${REGLE}`),
    ],
    sauf: mots("prix|factures?|devis|coute\\w*|fuite|odeur|sent|feu|fournisseurs?|commander"),
    dit: {
      titre: "Ranger les bouteilles de gaz",
      texte:
        "Debout, attachées, robinet fermé, dans un endroit aéré, loin du feu, des prises et du soleil. Jamais en cave ni en sous-sol : ce gaz est plus lourd que l'air et reste au sol. Ne les laissez ni sur un passage de sortie ni à portée des clients, et rendez les vides. Je n'écris pas de nombre maximum, je n'ai pas pu le vérifier : demandez-le à votre installateur gaz ou à la mairie.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [mots("alarmes? (?:anti ?)?(?:intrusions?|vol|cambriolage)|telesurveillance")],
    sauf: mots(`${CHIFFRE}|pannes?|sonne|declench\\w*`),
    dit: {
      titre: "Une alarme contre le vol",
      texte:
        "Je n'ai trouvé aucune règle qui l'impose à un restaurant, mais votre assurance peut la demander : regardez votre contrat. Ce n'est pas l'alarme incendie, qui sert à faire sortir tout le monde. Ajoutez-la dans vos équipements avec le nom de l'installateur, et choisissez qui a le code. Changez-le quand une personne quitte l'équipe.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:taux|indices?) (?:de |d )?(?:frequence|gravite|accidents?)"), mots("accidents?|travail")],
    sauf: mots("cotisation\\w*|urssaf|carsat"),
    dit: {
      titre: "Le taux d'accidents du travail",
      texte:
        "Je ne le calcule pas. L'indice de fréquence, c'est le nombre d'accidents avec soins ou arrêt reconnus, divisé par le nombre de salariés, puis multiplié par 1 000. Dans une petite équipe, un seul accident le fait bondir : lisez plutôt ce qui s'est passé et corrigez la cause. À ne pas confondre avec votre taux de cotisation accidents, envoyé chaque année par l'Assurance Maladie.",
      source: {
        label: "INRS, statistiques des accidents du travail",
        url: "https://www.inrs.fr/demarche/atmp/statistiques-nationales.html",
      },
      page: REGISTRE,
    },
  },
  {
    si: [mots("qui (?:est|sont) (?:\\w+ ){0,2}inapte?s?|(?:liste|salaries?) (?:des )?inaptes?")],
    dit: {
      titre: "Qui est inapte",
      texte:
        "Je ne donne jamais d'information de santé sur une personne. L'avis du médecin du travail est un papier à garder dans le dossier du salarié, réservé aux personnes qui gèrent l'équipe. Demandez-moi plutôt « Que faire si un salarié est inapte ? ».",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("rideaux?|portes?|portails?|stores?"),
      mots("bloque\\w*|coincee?s?|(?:ne |n )?(?:s ouvre|ferme|descend|monte|remonte)\\w* (?:pas|plus)"),
    ],
    sauf: mots(
      `${CHIFFRE}|secours|issues?|sorties?|frigos?|chambres? froides?|congelateurs?|fours?|lave|personne|enferme\\w*|doigts?|mains?|bras|pieds?|jambes?|tete|(?:s est|me suis|s etait) (?:\\w+ )?(?:coince|pince|bloque|ecrase)\\w*`,
    ),
    dit: {
      titre: "Un rideau ou une porte bloqués",
      texte:
        "Coupez le courant du moteur, ne forcez pas et ne passez pas dessous. Si une sortie de secours est fermée à cause de lui, ne laissez pas entrer les clients tant qu'elle ne s'ouvre pas. Beaucoup de rideaux ont une manivelle ou un déblocage manuel : regardez la notice. Signalez la panne dans ALTAIR et appelez la société qui l'a posé ; il doit être vérifié avant de resservir.",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:depannages?|reparations?) (?:en )?(?:urgente?s?|urgence)|urgence depannage")],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Un dépannage urgent",
      texte:
        "Mettez d'abord l'appareil hors tension et l'équipe à l'écart ; en cas d'odeur de gaz ou de feu, sortez et appelez le 18. Signalez ensuite la panne en « bloquante » : la direction est prévenue tout de suite, et la page montre qui appeler. Dites-moi quel appareil est en panne et je cherche son dépanneur, par exemple « Qui appeler pour le four ? ».",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
    },
  },
];
