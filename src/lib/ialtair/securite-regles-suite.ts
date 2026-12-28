/**
 * Suite des règles de sécurité dites par IA.LTAIR (audit 360°, chantier 06, tour 131, C06-313 à C06-316) : réserves d'un
 * rapport, formation incendie, habilitation, aération, registre, accident contesté, tenue non rendue. Avant, ces questions
 * donnaient le stock, le planning ou « je ne lis pas ici ». Règles pures ; sources relues le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const FORMATIONS = { href: "/administratif/securite#formations", label: "Voir les formations à la sécurité" };
const FORMATION_INCENDIE = {
  label: "INRS, formation au risque incendie",
  url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-juridique-formation-risque-incendie-obligations-pour-employeur.html",
};
const ERP_5E = {
  label: "Ville de Strasbourg, règles des petits établissements",
  url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
};
/** Un chiffre du restaurant, une facture ou un geste dans ALTAIR : d'autres réponses s'en chargent. */
const CHIFFRE = "combien|factures?|devis|budget|depens\\w*";

export const REGLES_SUITE: readonly RegleDite[] = [
  {
    si: [
      mots("reserves?|non conformites?"),
      // « Ma réserve est pleine, que faire ? » parle du local : il faut un mot du contrôle.
      mots("rapports?|controle\\w*|verificat\\w*|commission|lever|levees?|non conformites?"),
      mots("c est quoi|qu est ce qu(?:e|une?)?|definition|veut dire|signifie|comment|que faire"),
    ],
    sauf: mots(
      `${CHIFFRE}|stocks?|produits?|livraisons?|reservations?|banques?|accident\\w*|sont|quelles|legales?|pleines?|vides?|rangee?s?|froides?|sales?|fuites?`,
    ),
    dit: {
      titre: "Une réserve dans un rapport de contrôle",
      texte:
        "C'est un défaut que le contrôleur a relevé : il reste à corriger. Faites faire la réparation, gardez la facture ou l'attestation, puis faites revenir la société si le rapport le demande. Dans le registre de sécurité, notez ensuite un nouveau contrôle « conforme » : le contrôle avec réserves reste signalé à reprendre jusque-là.",
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("formations?|former|formee?s?|manipul\\w*"),
      mots("incendies?|feu|extincteurs?|evacuation"),
      mots("faut|obligatoires?|obligation|oblige\\w*|doit|doivent|besoin"),
    ],
    sauf: mots(
      `${CHIFFRE}|a (?:suivi|fait|eu)|ont|dernier\\w*|quand|coute\\w*|prix|tarifs?|hygiene|evacu(?:e|er)|repass\\w*|renouvel\\w*|refaire|recycl\\w*|manque\\w*`,
    ),
    dit: {
      titre: "La formation incendie",
      texte:
        "Toute l'équipe est concernée : chaque salarié doit savoir donner l'alerte, se servir d'un extincteur et évacuer. L'INRS conseille un exercice d'évacuation au moins tous les 6 mois, et de reprendre en main les extincteurs tous les 6 mois à 3 ans selon les risques. Au-dessus de 50 personnes, ou avec des produits inflammables, une consigne écrite est obligatoire. Notez chaque formation dans le registre de sécurité.",
      source: FORMATION_INCENDIE,
      page: FORMATIONS,
    },
  },
  {
    si: [
      mots("sst|secouristes?|formations? (?:\\w+ ){0,2}(?:incendie|securite|secours)"),
      mots("coute\\w*|prix|tarifs?"),
    ],
    sauf: mots("factures?|(?:j ai|on a|avons) \\w+|depens\\w*|mois|annee"),
    dit: {
      titre: "Le prix d'une formation à la sécurité",
      texte:
        "Je n'ai pas de tarif : il change selon l'organisme, la ville et le nombre de personnes. Demandez deux ou trois devis, et appelez d'abord votre opérateur de compétences et la Carsat, qui peuvent vous dire si une aide existe. Dans le registre, chaque formation se note avec son organisme et sa date de fin.",
      page: FORMATIONS,
      certitude: "partielle",
    },
  },
  {
    si: [mots("habilitations? (?:electriques?|electricite)|habilitee?s? (?:\\w+ ){0,2}(?:electri\\w*)")],
    sauf: mots(`${CHIFFRE}|qui a|a t on`),
    dit: {
      titre: "L'habilitation électrique",
      texte:
        "Elle est obligatoire pour un salarié qui intervient sur une installation électrique ou juste à côté : ouvrir le tableau ou réparer une prise, par exemple. C'est l'employeur qui la donne, après une formation. Se servir des appareils de cuisine n'est pas une intervention de ce genre. Le plus simple est de laisser ces travaux à un électricien et de l'écrire dans votre document unique.",
      source: {
        label: "INRS, prévention du risque électrique",
        url: "https://www.inrs.fr/risques/electriques/reglementation-prevention-risque-electrique.html",
      },
      page: FORMATIONS,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vmc|ventilation|aeration|extraction"),
      mots("faut|obligatoires?|obligation|oblige\\w*|besoin d(?:e|une?)?|necessaires?"),
    ],
    sauf: mots(`${CHIFFRE}|prix|pannes?|marche|repar\\w*|nettoy\\w*|changer|remplac\\w*|tous les|toutes les`),
    dit: {
      titre: "L'aération de la cuisine",
      texte:
        "L'air d'un lieu de travail doit être renouvelé, par une ventilation mécanique ou par des ouvertures vers l'extérieur si le volume par personne est suffisant. En cuisine, les fumées, les graisses et la vapeur se captent au plus près des appareils, en général avec une hotte. Ce qu'il faut exactement dépend de vos appareils et du local : demandez-le à l'installateur ou à la mairie. La hotte et ses conduits se dégraissent aussi souvent que nécessaire.",
      source: {
        label: "INRS, aération et assainissement (TJ 5)",
        url: "https://inrs.fr/dam/jcr:da4cd4d5-c6b8-4385-91e8-b503bfada24f/tj5.pdf",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [mots("registre de securite"), mots("faut|obligatoires?|obligation|oblige\\w*|besoin d(?:e|un)?|necessaires?")],
    sauf: mots("(?:que|quoi) (?:\\w+ ){0,4}(?:mettre|noter|contenir)"),
    dit: {
      titre: "Faut-il un registre de sécurité ?",
      texte:
        "Gardez-en un. Il est obligatoire pour les établissements recevant du public des catégories 1 à 4. Pour la 5e catégorie, celle de la plupart des petits restaurants, les fiches officielles ne disent pas toutes la même chose : le ministère de la Culture parle de bonne pratique, la Ville de Strasbourg le demande à tous. Dans tous les cas, l'inspection du travail peut vouloir voir vos rapports de contrôle. ALTAIR le tient pour vous et le sort en PDF.",
      source: {
        label: "Ministère de la Culture, registre de sécurité",
        url: "https://www.culture.gouv.fr/Media/Thematiques/Securite-Surete/Fichiers/securite-incendie/fiche-n-3-tenir-a-jour-le-registre-de-securite-dans-les-erp-2022",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("accidents?"),
      mots(
        "contest\\w*|reserves?|pas (?:arrive|eu lieu|passe) (?:au|pendant le|sur le lieu de) (?:travail|restaurant)|(?:faux|douteux|invente)|doute\\w*",
      ),
    ],
    sauf: mots("combien|factures?|assurances?|amendes?|livraisons?"),
    dit: {
      titre: "Un accident du travail que vous contestez",
      texte:
        "Déclarez-le quand même dans les 48 heures, hors dimanches et jours fériés : ne pas déclarer vous expose à une amende. Écrivez vos réserves motivées, c'est-à-dire des faits précis sur l'heure, le lieu ou la cause, dans la déclaration, ou par lettre recommandée dans les 10 jours qui suivent. La caisse d'assurance maladie décide ensuite, pas vous ni ALTAIR.",
      source: {
        label: "Entreprendre.Service-Public, accident du travail",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F39640",
      },
      page: { href: "/administratif/securite#accidents", label: "Ouvrir les accidents" },
    },
  },
  {
    si: [
      mots("tenues?|uniformes?|vetements? de travail|badges?|cles?|chaussures? de securite|materiel"),
      mots("(?:rend|rends|rendu|rendue|rendre|rendent|restitue\\w*|ramene\\w*|rapporte\\w*)"),
      mots("pas|jamais|refus\\w*|toujours|que faire"),
    ],
    sauf: mots("compte rendu|fournisseurs?|location|loueur|combien"),
    dit: {
      titre: "Du matériel non rendu",
      texte:
        "Demandez-le d'abord par écrit, avec une date, puis par lettre recommandée. Ne retenez rien vous-même sur la paie : une retenue mal faite peut se retourner contre vous, voyez-la avec votre cabinet de paie. La liste de ce qui a été remis, signée par le salarié, est votre meilleure preuve : la carte des protections et tenues du registre de sécurité la garde.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("portes?|issues?|sorties?"),
      mots("secours|evacuation"),
      mots("fermer|verrouiller|cadenasser|barrer|cle|clef|verrous?|cadenas"),
    ],
    sauf: mots("perdue?s?|combien"),
    dit: {
      titre: "Fermer une porte de secours",
      texte:
        "Pas pendant que des clients ou l'équipe sont là, sauf si elle s'ouvre de l'intérieur d'un seul geste simple et rapide, sans clé : une barre ou un bouton. Une porte fermée à clé piège les gens en cas de feu. Contre le vol, demandez à un serrurier une serrure qui bloque seulement de l'extérieur.",
      source: ERP_5E,
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("extincteurs?"),
      mots(
        "(?:verifier|controler|regarder) (?:\\w+ ){0,3}(?:moi|soi|vous|nous) memes?|seule?|amendes?|risque\\w*|sans extincteurs?",
      ),
    ],
    sauf: mots("combien|factures?|prix|utiliser|servir"),
    dit: {
      titre: "Des extincteurs présents et vérifiés",
      texte:
        "Regardez-les vous-même chaque mois : visibles, accessibles, goupille et plombage en place, aiguille dans le vert, pas de choc. Ce coup d'œil ne remplace pas la vérification de chaque année par une personne compétente. Sans extincteur ou sans vérification, la commission de sécurité peut donner un avis défavorable et votre assureur peut discuter l'indemnisation. Je n'écris pas de montant d'amende : aucune fiche officielle que j'ai lue n'en donne un pour ce cas.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "produits? (?:dangereux|chimiques?|toxiques?|d entretien|menagers?|de nettoyage|nettoyants?)|risques? chimiques?",
      ),
      mots("dangers?|dangereux|risques?|precautions?|protections?"),
    ],
    sauf: mots(
      "combien|commande\\w*|prix|inventaire|factures?|avale\\w*|respir\\w*|melang\\w*|yeux|rang\\w*|stock\\w*|fiches?",
    ),
    dit: {
      titre: "Se servir des produits d'entretien",
      texte:
        "Lisez l'étiquette et suivez la dose. Portez des gants, et des lunettes pour les décapants. Ne mélangez jamais deux produits, surtout la javel et un détartrant : le gaz est toxique. Aérez, gardez l'emballage d'origine et rangez loin des aliments. En cas de malaise ou de projection, appelez le 15 ou le 112. Notez ce risque dans votre document unique.",
      source: {
        label: "INRS, stockage des produits chimiques",
        url: "https://www.inrs.fr/risques/chimiques/stockage-produits-chimiques.html",
      },
      page: { href: "/rh/duerp", label: "Voir le DUERP" },
    },
  },
];
