/**
 * Règles de sécurité telles qu'on les demande en cuisine (audit 360°, chantier 06, tours 249 et 250) : un extincteur à
 * changer, une ampoule grillée, et trois questions sur le registre lui-même : le remplir, le signer, le lire. Avant, elles
 * restaient sans réponse ou donnaient la liste des documents. Règles pures ; sources relues le 29/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const LE_REGISTRE = "registre(?: de (?:la )?securite)?(?! (?:du personnel|unique|des accidents|rgpd|des traitements))";

export const REGLES_CUISINE: readonly RegleDite[] = [
  {
    si: [
      mots("extincteurs?"),
      mots(
        "(?:changer|remplacer|renouveler|jeter)|duree de vie|perimee?s?|perime(?:nt)?|trop vieux|quel age|(?:\\d+|dix|quinze|vingt) ans",
      ),
    ],
    sauf: mots("combien (?:coute\\w*|d extincteurs?|en faut)|prix|devis|factures?|budget|qui (?:peut|doit|appeler)|ou"),
    dit: {
      titre: "Quand changer un extincteur",
      texte:
        "Faites-le recharger dès qu'il a servi, même un peu. Faites-le vérifier chaque année par une personne compétente, et réviser en atelier au plus tard tous les dix ans : c'est souvent là qu'on préfère le remplacer. La durée de vie prévue est de 20 ans pour un extincteur à eau ou à poudre. Changez-le sans attendre s'il est rouillé, cogné, ou si le technicien le refuse. Écrivez sa date d'installation dans le registre : ALTAIR vous prévient au bout de dix ans.",
      source: {
        label: "INRS, les extincteurs d'incendie (ED 6054)",
        url: "https://www.inrs.fr/dms/inrs/CataloguePapier/ED/TI-ED-6054/ed6054.pdf",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("ampoules?|neons?|spots?|lampes?|lumieres?|eclairages?|plafonniers?"),
      mots(
        "grillee?s?|morte?s?|claquee?s?|cassee?s?|clignote(?:nt)?|(?:marche|marchent|fonctionne|fonctionnent|s allume|s allument|eclaire) (?:pas|plus)|en panne|hs",
      ),
    ],
    sauf: mots(
      "combien|qui appeler|frigos?|fours?|hottes?|chambre froide|verre|tombee?|assiette|plat|insectes?|uv|chauffantes?|voiture",
    ),
    dit: {
      titre: "Une lumière qui ne marche plus",
      texte:
        "Signalez-la dans ALTAIR en choisissant « Locaux (porte, éclairage, eau) » : la direction est prévenue et la panne reste suivie. Pour changer une ampoule, coupez d'abord le courant et laissez-la refroidir. Si c'est un bloc de sortie de secours, faites-le réparer sans attendre : il doit guider tout le monde dehors en cas de coupure. Si toute une zone est éteinte ou si ça sent le brûlé, ne touchez à rien et appelez un électricien.",
      page: { href: "/maintenance/panne", label: "Signaler une panne" },
      certitude: "partielle",
    },
  },
  {
    si: [mots(LE_REGISTRE), mots("sign(?:e|er|ee?|ent|ature|atures)|cachet|tampon\\w*")],
    sauf: mots("personnel|combien|heures|contrats?"),
    dit: {
      titre: "Qui signe le registre de sécurité",
      texte:
        "La personne qui fait le contrôle. Chaque contrôle doit porter sa date, le nom de la société ou de la personne chargée du contrôle, et le nom de celle qui l'a fait. Le plus simple : demandez un rapport daté et signé à chaque passage, notez le contrôle dans ALTAIR avec ces noms, puis rangez le rapport dans Documents. ALTAIR ne fait pas signer le registre à l'écran.",
      source: {
        label: "Code du travail, article D4711-2",
        url: "https://code.travail.gouv.fr/code-du-travail/d4711-2",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:comment|ou) (?:\\w+ ){0,3}(?:noter|note|ajouter|ajoute|enregistrer|enregistre|saisir|inscrire|ecrire|remplir)",
      ),
      mots(`controles?|verifications?|visite de securite|exercices? (?:d evacuation|incendie)|${LE_REGISTRE}`),
    ],
    sauf: mots(
      "caisse|qualite|temperatures?|haccp|hygiene|receptions?|livraisons?|factures?|clients?|stock|personnel|accidents?|reserves?",
    ),
    dit: {
      titre: "Noter un contrôle dans le registre",
      texte:
        "Ouvrez le registre de sécurité, puis « Noter un contrôle ou une visite ». Choisissez le contrôle, sa date, la société et le résultat, puis enregistrez : ALTAIR calcule la date du suivant et vous prévient avant. Vous avez le rapport en PDF ? Rangez-le dans Documents : la ligne du registre s'écrit avec sa date.",
      page: REGISTRE,
    },
  },
  {
    si: [mots(LE_REGISTRE), mots("qui (?:\\w+ ){0,3}(?:acces|voir|voit|lire|lit|consulter|consulte|ouvrir)|acces")],
    sauf: mots("personnel|combien|caisse"),
    dit: {
      titre: "Qui peut ouvrir le registre de sécurité",
      texte:
        "Dans ALTAIR, les personnes qui ont le droit « Voir la conformité » : la direction, et celles à qui vous l'avez donné. Pour le remplir, il faut le droit « Gérer la conformité et ses justificatifs ». Les blessures légères ne se voient qu'avec ce second droit. La commission de sécurité et l'inspection du travail peuvent aussi demander à voir le registre : téléchargez-le en PDF.",
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("(?:comment|ou) (?:\\w+ ){0,3}(?:noter|note|ajouter|enregistrer|saisir|inscrire|ecrire)"),
      mots("accidents?|blessures?|coupures?|brulures?"),
    ],
    sauf: mots("declarer|cpam|courant|electricite|trajet|voiture|livraisons?|eau|gaz|internet"),
    dit: {
      titre: "Noter un accident",
      texte:
        "Soignez d'abord la personne. Pour une petite blessure sans arrêt ni soins payés par l'Assurance Maladie : registre de sécurité, « Noter un accident bénin », avec la date, le lieu et les circonstances. S'il y a un arrêt ou un passage chez le médecin, déclarez l'accident dans les 48 heures sur net-entreprises.fr. L'arrêt se note ensuite dans les absences.",
      source: {
        label: "INRS, registre des accidents du travail bénins",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-registre-accidents-travail-benins.html",
      },
      page: { href: "/administratif/securite#accidents", label: "Ouvrir les accidents bénins" },
    },
  },
  {
    si: [
      mots("controles?|verifications?|rapports?|visites? de securite|commission"),
      mots("(?:non|pas|pas ete|n est pas) conformes?|non conformites?"),
      mots("que faire|quoi faire|je fais quoi|on fait quoi|qu est ce qu on fait|quoi|comment|si"),
    ],
    sauf: mots("temperatures?|haccp|hygiene|livraisons?|receptions?|combien|quels?|liste"),
    dit: {
      titre: "Un contrôle non conforme",
      texte:
        "Si le rapport parle d'un danger immédiat, arrêtez l'appareil ou fermez la zone tout de suite. Lisez ensuite chaque point du rapport, faites réparer, et gardez les factures. Notez le contrôle « Non conforme » dans le registre : ALTAIR le rappelle jusqu'au prochain contrôle conforme. Après un avis défavorable de la commission, la mairie décide de la suite : répondez-lui par écrit avec vos dates de travaux.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:imprime\w*|telecharge\w*|exporte\w*|comment (?:imprimer|telecharger|exporter)|(?:je veux|je peux|on peut|peux tu) (?:imprimer|telecharger|exporter)) /,
      mots(LE_REGISTRE),
    ],
    sauf: mots("personnel|caisse|accidents?|haccp|hygiene|temperatures?|releves?|nettoyages?"),
    dit: {
      titre: "Le registre de sécurité en PDF",
      texte:
        "Je ne lance pas l'impression à votre place. Ouvrez le registre de sécurité et touchez « Registre en PDF » en haut de la page : il contient vos équipements, les contrôles notés et leurs dates. Imprimez-le ou envoyez-le depuis votre appareil.",
      page: REGISTRE,
    },
  },
  {
    // « On peut stocker des cartons dans le couloir ? » restait sans réponse (C06-463).
    si: [
      mots("stock\\w*|rang\\w*|pos(?:er|e|ees?)|laiss\\w*|mettre|entrepos\\w*|encombr\\w*"),
      mots("couloirs?|degagements?|escaliers?|passages?|cages? d escalier"),
    ],
    sauf: mots("combien|vestiaires?|congelateurs?|frigos?|tombee?s?|affich\\w*|passage (?:du|de la|en)"),
    dit: {
      titre: "Ranger dans un couloir ou un escalier",
      texte:
        "Non : gardez libres les couloirs, les escaliers et tout ce qui mène dehors. Des cartons y brûlent vite, font de la fumée et bloquent la sortie. Rangez-les dans la réserve, loin des appareils qui chauffent et du tableau électrique, et sortez les emballages vides chaque jour. Pendant une livraison, videz le passage avant d'ouvrir aux clients.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [mots("monte charges?|monte plats?|ascenseurs?"), mots("bloquee?s?|coincee?s?|arretee?s?")],
    sauf: mots("quelqu un|personne|client\\w*|salarie\\w*|dedans|dans (?:le|l)|enfermee?s?|combien|factures?"),
    dit: {
      titre: "Un monte-charge ou un ascenseur bloqué",
      texte:
        "Si quelqu'un est dedans, parlez-lui et appelez le numéro d'urgence affiché dans la cabine, ou le 18. N'essayez pas de l'ouvrir. Sinon, coupez-le, mettez un mot « Ne pas utiliser » à chaque étage et appelez la société qui l'entretient. Ne passez jamais la tête ou les bras dans la gaine. Signalez la panne dans ALTAIR pour la suivre.",
      page: { href: "/maintenance/panne", label: "Signaler une panne" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("extincteurs?"),
      mots("qui (?:doit|peut|va|fait|controle|verifie|s occupe)"),
      mots("verifi\\w*|control\\w*|entretien|occupe"),
    ],
    sauf: mots("combien|a (?:verifie|controle)|dernier\\w*|numero|appeler"),
    dit: {
      titre: "Qui vérifie les extincteurs",
      texte:
        "Chaque année, une personne compétente : le plus souvent une société d'entretien d'extincteurs, qui pose une étiquette datée et vous laisse un rapport. Entre deux passages, regardez-les vous-même chaque mois : à leur place, faciles à prendre, aiguille dans le vert. Notez la visite dans le registre de sécurité et rangez le rapport dans Documents.",
      source: {
        label: "INRS, les extincteurs d'incendie (ED 6054)",
        url: "https://www.inrs.fr/dms/inrs/CataloguePapier/ED/TI-ED-6054/ed6054.pdf",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots(
        "(?:ai|a|avons) (?:deja |bien )?declaree? (?:l |un |cet |mon |son )accident|accident (?:\\w+ ){0,2}(?:deja |bien )declaree?",
      ),
    ],
    sauf: mots("pas|comment|combien|quand|qui|oublie\\w*|faut"),
    dit: {
      titre: "Un accident déjà déclaré",
      texte:
        "Dites-le dans ALTAIR pour arrêter le rappel : registre de sécurité, en haut de la page, « C'est déclaré ». Gardez l'accusé de réception de net-entreprises.fr avec le dossier du salarié. Pensez aussi à relire votre document unique : l'accident peut montrer un risque oublié.",
      page: REGISTRE,
    },
  },
];
