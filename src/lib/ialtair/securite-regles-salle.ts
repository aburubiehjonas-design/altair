/**
 * Règles de sécurité de la salle et des travaux dites par IA.LTAIR (audit 360°, chantier 06, tours 146 et 148, C06-349 à C06-356) :
 * bougies, flambage, sapin, sol qui glisse, escabeau, toit, entreprise extérieure, permis de feu, travaux, commission. Avant, ces
 * questions donnaient les stocks, les avis clients, le planning ou rien. Sources relues le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const DUERP = { href: "/rh/duerp", label: "Voir le DUERP" };
const DOCUMENTS = { href: "/administratif/documents", label: "Ouvrir les documents" };
/** Une question sur ses propres chiffres, une vente ou un achat : une autre réponse s'en charge. */
const CHIFFRE =
  "combien|factures?|devis|budget|depens\\w*|prix|coute\\w*|tarifs?|vend\\w*|ventes?|vendu\\w*|achet\\w*|stocks?|recettes?|marges?|commander?";
const GHR = {
  label: "GHR, sécurité incendie dans les restaurants",
  url: "https://www.ghr.fr/reglementation-fiscalite/securite-et-accessibilite/securite-incendie-dans-les-hcr-rappel-des-regles-points-de-vigilance-check",
};

export const REGLES_SALLE: readonly RegleDite[] = [
  {
    si: [mots("fausses? (?:alarmes?|alertes?)|alarmes? (?:\\w+ ){0,3}(?:pour rien|toute seule|sans raison)")],
    sauf: mots(`${CHIFFRE}|vol|intrusion|bombe`),
    dit: {
      titre: "Une fausse alarme incendie",
      texte:
        "Traitez-la comme une vraie tant que vous n'avez pas vérifié : tout le monde sort, et une personne regarde l'endroit indiqué par le boîtier, sans entrer s'il y a de la fumée ou de la chaleur. Un doute : appelez le 18 ou le 112. S'il n'y a rien, réarmez l'alarme, puis faites revenir les clients. Ne la laissez jamais coupée. Si cela recommence, appelez la société qui l'entretient, et notez-le dans le registre.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  // « On peut bloquer la porte coupe-feu ouverte ? » donnait le dépannage d'un rideau (C06-355).
  {
    si: [mots("portes? (?:coupe feu|pare flammes?)")],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Une porte coupe-feu",
      texte:
        "Ne la calez jamais ouverte et ne posez rien devant : elle arrête le feu et la fumée le temps de faire sortir tout le monde. S'il faut qu'elle reste ouverte pendant le service, faites poser un système qui la referme tout seul quand l'alarme sonne. Si elle est cassée ou ne se ferme plus, faites-la réparer sans attendre et notez-le dans le registre.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("qui (?:peut|doit|est ce qui|va|fait|s occupe)|par qui|quelle? (?:societe|entreprise|organisme|personne)"),
      mots("electricite|electriques?"),
      mots("control\\w*|verifi\\w*"),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Qui vérifie l'électricité",
      texte:
        "Un organisme accrédité, ou une personne qualifiée qui appartient à l'entreprise. Dans un restaurant, c'est presque toujours un organisme de contrôle. Demandez le rapport écrit, déposez-le dans ALTAIR et faites corriger ce qu'il signale. Source : Code du travail, article R4226-17, repris par l'INRS.",
      source: {
        label: "INRS, la prévention du risque électrique (ED 6187)",
        url: "https://www.inrs.fr/dam/inrs/CataloguePapier/ED/TI-ED-6187.pdf",
      },
      page: DOCUMENTS,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("secouristes?|sst|secourisme"),
      mots("quand|refaire|renouvel\\w*|recycl\\w*|rappel|perimee?s?|expire\\w*|tous les combien|mise a jour"),
    ],
    // « La formation SST de qui expire bientôt ? » : les formations notées, et non la règle (C06-363).
    sauf: mots(`${CHIFFRE}|de qui|qui (?:doit|doivent) (?:re\\w+)`),
    dit: {
      titre: "Refaire la formation de secouriste",
      texte:
        "Avant 24 mois : le certificat ne vaut plus après. Le rappel dure 7 heures et le prolonge de 24 mois. Notez chaque formation dans le registre de sécurité, avec sa date : ALTAIR vous prévient avant la fin. Source : INRS.",
      source: {
        label: "INRS, devenir sauveteur secouriste du travail",
        url: "https://www.inrs.fr/dam/formation/SST-003-devenir-SST.pdf",
      },
      page: { href: "/administratif/securite#formations", label: "Voir les formations à la sécurité" },
    },
  },
  {
    si: [
      mots("refuse\\w*|ne veut pas|veut pas"),
      mots("hopital|urgences|pompiers|samu|ambulance|medecin|soins?|se faire soigner"),
      mots(
        "salariee?s?|serveu\\w+|cuisini\\w+|employee?s?|plongeu\\w+|commis|chef|apprentie?s?|clients?|clientes?|blessee?s?|il|elle",
      ),
    ],
    sauf: mots("arret|visite medicale|medecine du travail|certificat|payer|rembours\\w*"),
    dit: {
      titre: "Une personne blessée refuse les soins",
      texte:
        "Appelez quand même le 15 : le médecin parle à la personne et décide avec elle. Restez à côté d'elle et rappelez si elle devient confuse, pâle, ou si la douleur augmente. Ne la laissez pas conduire ni finir son service. Notez l'heure, son refus et les témoins. Si c'est un salarié, l'accident se déclare quand même.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "bougies?|bougeoirs?|photophores?|flambages?|flamber|flambee?s?|flammes? nues?|cierges?|fontaines? (?:a |d )?etincelles",
      ),
      mots(
        "tables?|salle|clients?|restaurant|terrasse|gateaux?|anniversaires?|droit|interdit\\w*|autoris\\w*|puis je|peut on|peux|obligatoires?|mettre|devant|allumer|led|risques?|danger\\w*",
      ),
    ],
    sauf: mots(`${CHIFFRE}|prend feu|pris feu|brule\\w*|tombee?s?|renverse\\w*|eteindre|sauce|poele|crepes?`),
    dit: {
      titre: "Bougies, flambage et flammes en salle",
      texte:
        "Évitez-les : le GHR, le syndicat des hôtels et restaurants, rappelle l'interdiction des bougies et des flammes nues. Des bougies LED donnent la même ambiance. Un flambage devant les clients est aussi une flamme nue : je n'ai pas trouvé de règle officielle propre à ce service, demandez une réponse écrite à la mairie avant de le faire. Les bougies à étincelles sont dangereuses près d'un plafond ou d'un décor.",
      source: GHR,
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("sapins?|decorations?|decors?|guirlandes?|tentures?|rideaux"),
      mots(
        "salle|noel|restaurant|clients?|securite|incendie|feu|droit|puis je|peut on|peux|normes?|classement|obligatoires?",
      ),
    ],
    sauf: mots(
      `${CHIFFRE}|prend feu|pris feu|brule\\w*|electriques? (?:bloque\\w*|en panne)|metallique|posts?|photos?|instagram|vitrine|cuisine`,
    ),
    dit: {
      titre: "Un sapin et des décorations en salle",
      texte:
        "Oui, avec des décorations peu inflammables : dans un petit restaurant, elles doivent être classées M2 ou C-s3,d0, c'est écrit sur l'emballage ou demandé au vendeur. Placez le sapin loin des sorties, des radiateurs et des flammes, sans cacher un extincteur ni un éclairage de secours. Éteignez les guirlandes à la fermeture, et retirez le sapin dès qu'il sèche.",
      source: {
        label: "Ville de Strasbourg, règles des petits établissements",
        url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("sols?|carrelages?|par terre|cuisine|plonge|escaliers?"),
      mots(
        "(?:ca |qui |se |cuisine |plonge |tout le temps |salle |carrelage |sol )?gliss(?:e|ent|ant|ants|ante|antes)|glissades?|antiderapant\\w*",
      ),
    ],
    sauf: mots(
      `${CHIFFRE}|renverse\\w*|mouillee?|flaque|a glisse|est tombee?|vient de|blesse\\w*|panneaux?|chaussures?`,
    ),
    dit: {
      titre: "Un sol qui glisse",
      texte:
        "Nettoyez le sol souvent, avec un produit qui enlève vraiment la graisse, et signalez la zone tant qu'elle est glissante. Réparez les fuites et dégagez les passages. Si le sol reste gras ou humide, il faut un revêtement antidérapant : les chaussures antidérapantes complètent, elles ne remplacent pas. Notez ce risque et ce que vous faites dans votre document unique. Source : INRS.",
      source: {
        label: "INRS, chutes de plain-pied",
        url: "https://www.inrs.fr/risques/chutes-de-plain-pied/mesures-de-prevention",
      },
      page: DUERP,
    },
  },
  {
    si: [
      mots("escabeaux?|echelles?|marchepieds?|toits?|toitures?|en hauteur|ligne de vie"),
      mots(
        "monter|monte\\w*|grimper|travail\\w*|salariee?s?|equipe|nettoyer|changer|droit|interdit\\w*|faut|obligatoires?|puis je|peut|peux|doit|regles?|risques?|securite",
      ),
    ],
    sauf: mots(`${CHIFFRE}|tombee?s?|tomber|blesse\\w*|fuite|fuit|echelle de|rang\\w*`),
    dit: {
      titre: "Un escabeau, une échelle ou un toit",
      texte:
        "Un escabeau sert à atteindre, pas à travailler dessus : c'est interdit comme poste de travail, sauf pour une tâche courte, rare et peu risquée. Prenez un appareil stable, sur un sol sec et plat, avec une personne à côté, et rangez en bas ce qui sert souvent. Personne de l'équipe ne monte sur un toit ou sur le conduit de la hotte : c'est le travail d'une entreprise équipée contre les chutes. Source : Code du travail, R4323-63.",
      source: { label: "Code du travail, R4323-63", url: "https://code.travail.gouv.fr/code-du-travail/r4323-63" },
      page: DUERP,
      certitude: "partielle",
    },
  },
  {
    si: [mots("permis de feu|soudures?|souder|soudeurs?|chalumeaux?|meul(?:er|age|euse)|points? chauds?|disqueuse")],
    sauf: mots(`${CHIFFRE}|prend feu|pris feu|brulee?|blesse\\w*`),
    dit: {
      titre: "Souder ou meuler dans le restaurant",
      texte:
        "Faites un permis de feu avant de commencer, signé par vous et par l'entreprise. Éloignez à 10 mètres au moins tout ce qui brûle, cartons, chiffons et graisse, et bouchez les ouvertures. Gardez deux extincteurs à portée. Quelqu'un surveille pendant au moins 2 heures après la fin : arrêtez donc les travaux au moins 2 heures avant de fermer. Source : INRS.",
      source: {
        label: "INRS, permis de feu",
        url: "https://www.inrs.fr/dms/inrs/CataloguePapier/ED/TI-ED-6030-2/ed6030.pdf",
      },
      page: DOCUMENTS,
    },
  },
  {
    si: [
      mots(
        "plans? de prevention|(?:entreprises?|societes?|prestataires?) (?:exterieure?s?|de (?:nettoyage|travaux))(?= ).*(?<= )(?:securite|risques?|obligation\\w*|que faire|quoi faire|prevention)",
      ),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Une entreprise qui travaille chez vous",
      texte:
        "Avant le début, faites le tour des lieux avec elle et dites-lui les dangers : gaz, électricité, sols, horaires, sorties. Un plan de prévention écrit est obligatoire si les travaux font 400 heures ou plus sur un an, ou s'ils sont dans la liste des travaux dangereux, quelle que soit leur durée. Pour un simple dépannage, gardez une trace de ce qui a été dit. Source : INRS.",
      source: {
        label: "INRS, avant l'intervention d'une entreprise",
        url: "https://www.inrs.fr/risques/entreprises-exterieures/mesures-prevention-prealables-intervention.html",
      },
      page: DOCUMENTS,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("refai\\w*|refaire|travaux|renov\\w*|agrandi\\w*|cloisons?|amenag\\w*|abattre"),
      mots("cuisine|salle|restaurant|local|cloisons?|murs?|toilettes|interieure?s?"),
      mots(
        "qui prevenir|prevenir|autoris\\w*|declar\\w*|demarches?|mairie|permis|droit|demander|obligation|formulaire|cerfa",
      ),
    ],
    sauf: mots(`${CHIFFRE}|bailleur|proprietaire|terrasse|salariee?s?|equipe`),
    dit: {
      titre: "Des travaux dans le restaurant",
      texte:
        "Demandez l'autorisation à la mairie avant de commencer, même pour l'intérieur : cloison, faux plafond ou installation technique. C'est le formulaire cerfa 13824, il vérifie la sécurité incendie et l'accès des personnes handicapées. À Paris, c'est la préfecture de police. Une façade, une enseigne ou une extension demandent une autre démarche en plus. Attendez la réponse, prévenez votre propriétaire et votre assurance, puis notez les travaux dans le registre de sécurité.",
      source: {
        label: "Justice.fr, travaux dans un établissement recevant du public",
        url: "https://www.justice.fr/fiche/etablissement-recevant-public-erp-procedures-autorisation-travaux",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("commission (?:de |d )?(?:securite|incendie)"),
      mots("regarde\\w*|controle\\w*|verifie\\w*|demande\\w*|prepar\\w*|veut|veulent|voir|montrer|attend\\w*"),
    ],
    sauf: mots(`${CHIFFRE}|quand|prochaine?|dernier\\w*|date`),
    dit: {
      titre: "Ce que regarde la commission de sécurité",
      texte:
        "Les sorties libres et faciles à ouvrir, les extincteurs, l'alarme, l'éclairage de secours, l'électricité, le gaz, la hotte et les décors. Elle demande aussi le registre de sécurité et les rapports de vérification. Faites le tour la veille avec votre téléphone, comme un client qui cherche la sortie. Dans ALTAIR, le dossier « Commission de sécurité » réunit les papiers et montre ce qui manque.",
      source: GHR,
      page: { href: "/administratif/controles", label: "Ouvrir les contrôles" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ou|dans quel endroit) (?:\\w+ ){0,3}(?:ranger|mettre|garder|poser|laisser) (?:\\w+ ){0,2}registres? de securite",
      ),
    ],
    dit: {
      titre: "Où garder le registre de sécurité",
      texte:
        "Au restaurant, à un endroit que toute l'équipe d'encadrement connaît : il se montre dès qu'on le demande, même si vous êtes absent. Tenu dans ALTAIR, il s'ouvre sur le téléphone et s'imprime en PDF. Gardez une version imprimée récente avec les rapports, au cas où Internet serait coupé pendant un contrôle.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "ramoneurs?|electriciens?|frigoristes?|techniciens?|reparateurs?|depanneurs?|hottistes?|chauffagistes?|plombiers?|verificateurs?",
      ),
      mots(
        "ou (?:je |on |est ce que je |dois je |faut il )?(?:le |la |l )?(?:note|noter|ecri\\w*|enregistre\\w*|mets|mettre)|comment (?:je |on )?(?:le |la )?(?:note|noter|enregistrer)",
      ),
    ],
    sauf: mots(`${CHIFFRE}|numero|telephone|avis|annuaire`),
    dit: {
      titre: "Noter le passage d'un technicien",
      texte:
        "Ouvrez la fiche de l'appareil dans « Pannes et entretien », puis « Noter un entretien ou une réparation ». Pour un contrôle de sécurité, comme la hotte, les extincteurs ou le gaz, choisissez aussi le contrôle dans ce formulaire : le registre de sécurité se remplit en même temps, et la prochaine date est rappelée. Un rendez-vous à venir se note sur la même fiche. Déposez ensuite son rapport dans les documents.",
      page: { href: "/administratif/pannes", label: "Ouvrir pannes et entretien" },
    },
  },
];
