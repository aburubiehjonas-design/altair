/**
 * Règles de locaux et de santé dites par IA.LTAIR (audit 360°, chantier 06, tour 137, C06-327 à C06-331) : salariée enceinte et
 * charges, légionelle, amiante, inaptitude, fluides des chambres froides, caméras, alcool, canicule, portes automatiques. Avant,
 * ces questions donnaient le chiffre d'affaires, la masse salariale ou rien. Sources relues le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const PANNES = { href: "/administratif/pannes", label: "Ouvrir pannes et entretien" };
const DOCUMENTS = { href: "/administratif/documents", label: "Ouvrir les documents" };
const DUERP = { href: "/rh/duerp", label: "Voir le DUERP" };
/** Une question sur ses propres chiffres ou sur une facture : une autre réponse s'en charge. */
const CHIFFRE = "combien|factures?|devis|budget|depens\\w*|prix|coute\\w*|tarifs?";
const REGLE =
  "obligatoires?|obligation|oblige\\w*|faut|doit|dois|besoin|concerne\\w*|que faire|quoi faire|regles?|loi|droit|tous les combien|c est quoi";

/** À lire avant les autres : la règle générale du port de charges conseille un diable, interdit à une femme enceinte. */
export const REGLES_PRIORITAIRES: readonly RegleDite[] = [
  // « Je n'ai pas de hotte » donnait les factures à payer (C06-343). « Pas de gaz » seul reste une coupure.
  {
    si: [
      mots(
        "(?:pas|sans|aucune?|plus) (?:de |d )?hotte|tout(?:e|es)? electriques?|(?:hottes?|gaz)(?= ).*(?<= )(?:on |j |nous )?n en (?:a|ai|avons) pas|(?:pas de|sans|aucun) (?:installation|compteur) (?:de |d )?gaz",
      ),
    ],
    sauf: mots(
      "combien|prix|devis|acheter|voitures?|factures?|tarifs?|sent|odeur|panne|marche|fonctionne|coupee?|droit|friture|poele",
    ),
    dit: {
      titre: "Un restaurant sans gaz ou sans hotte",
      texte:
        "Dites-le une fois dans « Mon activité », en haut de la page Contrôles : répondez « Non » à Gaz ou à Hotte. Le registre de sécurité et les rappels ne demandent alors plus ce contrôle, et ce qui est déjà noté reste. Sans gaz, les appareils de cuisson restent à faire vérifier : leur rapport est toujours attendu. Si vous ouvrez le gaz ou posez une hotte plus tard, changez simplement la réponse.",
      page: { href: "/administratif/controles", label: "Ouvrir les contrôles" },
    },
  },
  {
    si: [
      mots("enceintes?|grossesse"),
      mots("charges?|porter|porte|port|soulever|poids|lourdes?|diable|manutention|cartons?|futs?"),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Une salariée enceinte et les charges",
      texte:
        "Évitez-lui de porter des charges, et ne lui faites jamais utiliser un diable : le Code du travail l'interdit pendant la grossesse. Demandez au médecin du travail ce qu'elle peut encore faire à son poste. S'il faut changer ses tâches ou son poste, c'est temporaire et sans baisse de salaire. Si aucun poste ne convient, son contrat est suspendu et sa rémunération maintenue.",
      source: {
        label: "INRS, femmes enceintes au travail",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-femmes-enceintes.html",
      },
      page: DUERP,
    },
  },
];

export const REGLES_LOCAUX: readonly RegleDite[] = [
  {
    si: [mots("legionell?es?|legionell?ose")],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "La légionelle",
      texte:
        "La surveillance obligatoire vise les établissements qui ont une douche, une douchette ou un bain à jets accessible au public. Un restaurant sans douche pour les clients n'entre donc pas dans cette règle. Si vous avez une douche pour l'équipe, ce risque se regarde dans votre document unique.",
      source: {
        label: "ARS Grand Est, arrêté du 1er février 2010",
        url: "https://www.grand-est.ars.sante.fr/media/5521/download",
      },
      page: DUERP,
      certitude: "partielle",
    },
  },
  {
    si: [mots("amiante|amiantee?s?|dta")],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "L'amiante dans le local",
      texte:
        "Cela vous concerne si le permis de construire de l'immeuble date d'avant le 1er juillet 1997. Le propriétaire doit alors avoir un dossier technique amiante et vous en donner la fiche récapitulative : si vous louez, demandez-la-lui. Avant de percer ou de casser un mur, un plafond ou un sol, faites faire un repérage et remettez-le à l'entreprise. Rangez la fiche dans vos documents.",
      source: {
        label: "ARS Auvergne-Rhône-Alpes, amiante",
        url: "https://www.auvergne-rhone-alpes.ars.sante.fr/amiante-la-reglementation-appliquer-par-les-gestionnaires-derp",
      },
      page: DOCUMENTS,
    },
  },
  {
    si: [mots("inapte?s?|inaptitudes?")],
    sauf: mots(`${CHIFFRE}|liste|qui est`),
    dit: {
      titre: "Un salarié déclaré inapte",
      texte:
        "Seul le médecin du travail peut le décider. Cherchez d'abord un autre poste compatible avec ce qu'il écrit, sauf si son avis vous en dispense. S'il n'y en a pas, expliquez pourquoi par écrit. Après un mois sans reclassement ni rupture du contrat, vous devez reprendre le versement du salaire. L'avis se conteste dans les 15 jours. Prenez conseil avant tout licenciement : les règles changent si l'inaptitude vient du travail.",
      source: {
        label: "Service-Public, inaptitude",
        url: "https://www.service-public.gouv.fr/associations/vosdroits/F726",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots(
        "fluides? frigorigenes?|frigorigenes?|gaz (?:refrigerants?|frigorifiques?)|etancheite (?:\\w+ ){0,3}(?:chambres? froides?|frigos?|froid|clim\\w*)",
      ),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Le contrôle des fluides de vos appareils froids",
      texte:
        "Une grosse installation, comme une chambre froide avec son groupe, peut devoir passer un contrôle de fuite régulier, tous les 3 à 24 mois. Cela dépend du gaz et de sa quantité, écrits sur la plaque de l'appareil : demandez à votre frigoriste si vous êtes concerné. Lui seul, s'il a l'attestation, peut toucher au gaz. Gardez chaque fiche d'intervention au moins 5 ans.",
      source: {
        label: "DREAL Occitanie, fluides frigorigènes",
        url: "https://www.occitanie.developpement-durable.gouv.fr/IMG/pdf/20250319-presentationfff-da-pluscomplete.pdf",
      },
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("contrats? (?:de |d )?(?:maintenance|entretien)"),
      mots("froid|frigos?|chambres? froides?|clim\\w*|cuisine|materiel|fours?"),
      mots("obligatoires?|obligation|oblige\\w*|faut|besoin"),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Un contrat d'entretien, obligatoire ou non",
      texte:
        "Je n'ai trouvé aucune règle qui impose un contrat pour les frigos ou le matériel de cuisine. Ce qui compte, c'est que les contrôles obligatoires soient faits et que l'appareil marche. Un contrat aide surtout pour le délai de dépannage. Vérifiez votre bail, votre assurance et la garantie de l'appareil : ils peuvent en demander un.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("hottes?|conduits?"),
      mots("(?:nous|vous|moi|soi|lui|eux) memes?|seule?s?|equipe|salaries?"),
      mots("nettoy\\w*|degraiss\\w*|laver|ramon\\w*"),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Nettoyer la hotte vous-mêmes",
      texte:
        "Oui pour ce qui est à portée de main : l'extérieur chaque jour, les filtres au moins une fois par semaine, appareils éteints et froids. Non pour le conduit et l'extraction : faites venir une société au moins une fois par an, et gardez son attestation. Votre assureur peut la demander après un feu. Déposez-la dans ALTAIR : la date entre toute seule dans le registre.",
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
      mots("cameras?|videosurveillance|videoprotection|video surveillance"),
      mots("obligatoires?|obligation|oblige\\w*|autorisation|prefecture"),
    ],
    sauf: mots(`${CHIFFRE}|pannes?|marche`),
    dit: {
      titre: "Des caméras dans le restaurant",
      texte:
        "Elles ne sont pas obligatoires. Pour filmer la salle, le comptoir ou la caisse, demandez l'autorisation de la préfecture. Affichez un panneau visible, prévenez l'équipe avant, et ne gardez pas les images plus d'un mois en principe. Elles ne servent pas à surveiller le travail : filmez la caisse plutôt que la personne, et jamais les toilettes.",
      source: {
        label: "CNIL, vidéosurveillance dans les commerces",
        url: "https://cnil.fr/fr/la-videosurveillance-dans-les-commerces",
      },
      page: DOCUMENTS,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "alcool (?:au|pendant le|sur le lieu de) travail|(?:salaries?|equipe|employes?|serveurs?|cuisiniers?) (?:\\w+ ){0,4}(?:peut|peuvent|droit) (?:\\w+ ){0,2}boire (?:\\w+ ){0,3}(?:alcool|biere|vin|verre|service|travail)",
      ),
    ],
    sauf: mots(`${CHIFFRE}|clients?|ivres?|licence|ventes?`),
    dit: {
      titre: "L'alcool pendant le travail",
      texte:
        "La loi n'autorise que le vin, la bière, le cidre et le poiré sur le lieu de travail, jamais les alcools forts. Vous pouvez les limiter ou les interdire si c'est utile à la sécurité, par exemple aux postes avec couteaux, feu ou trancheuse : écrivez-le dans le règlement intérieur ou une note de service. Si quelqu'un a déjà trop bu, ne le laissez ni travailler ni conduire.",
      source: { label: "Code du travail, art. R4228-20", url: "https://code.travail.gouv.fr/code-du-travail/r4228-20" },
      page: DUERP,
    },
  },
  {
    si: [mots("canicules?|vagues? de chaleur|fortes? chaleurs?|vigilance (?:orange|rouge)")],
    sauf: mots(`${CHIFFRE}|ventes?|clients?|frigos?|chambres? froides?|couverts?`),
    dit: {
      titre: "Une canicule au travail",
      texte:
        "Dès la vigilance jaune de Météo-France, revoyez les risques, et chaque jour en rouge. Donnez de l'eau fraîche à volonté, un endroit frais pour les pauses, et décalez les travaux durs aux heures fraîches. Surveillez surtout la cuisine, la plonge et une salariée enceinte. Propos confus, peau brûlante, malaise : appelez le 15. Écrivez ce risque dans votre document unique.",
      source: {
        label: "Entreprendre.Service-Public, vagues de chaleur",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F39752",
      },
      page: DUERP,
    },
  },
  {
    si: [
      mots("portes?|portails?|rideaux?"),
      mots("automatiques?|electriques?|motorisee?s?"),
      mots(`controle\\w*|verif\\w*|entretien|${REGLE}`),
    ],
    sauf: mots(`${CHIFFRE}|pannes?|bloque\\w*|secours|dernier\\w*|prochaine?s?`),
    dit: {
      titre: "Une porte ou un rideau automatique",
      texte:
        "Il se vérifie au moins tous les six mois, et après chaque défaillance. Faites-le faire par la société qui l'a posé ou un professionnel, et gardez son rapport. Dans le registre de sécurité, notez-le en « Autre contrôle » avec son nom et la prochaine date : ALTAIR vous prévient avant.",
      source: {
        label: "Arrêté du 21 décembre 1993, art. 9",
        url: "https://content.preventionbtp.fr/pdf/droit_de_la_prevention/article-9-de-l-arrete-du-21-decembre-1993-relatif-aux-portes-et-portails-automatiques-et-semi-automatiques-sur-les-lieux-de-travail.pdf",
      },
      page: REGISTRE,
    },
  },
  {
    si: [mots("monte (?:charges?|plats?)|ascenseurs?"), mots(`controle\\w*|verif\\w*|entretien|${REGLE}`)],
    sauf: mots(`${CHIFFRE}|pannes?|bloque\\w*|dernier\\w*|prochaine?s?|coincee?s?`),
    dit: {
      titre: "Un monte-charge ou un ascenseur",
      texte:
        "L'employeur doit le faire vérifier régulièrement par une personne compétente. Je n'écris pas de délai : demandez-le à la société qui l'entretient, il dépend de l'appareil. Dans le registre de sécurité, notez la visite en « Autre contrôle » avec son nom et la prochaine date : ALTAIR vous prévient avant.",
      source: {
        label: "Arrêté du 29 décembre 2010, vérifications",
        url: "https://content.preventionbtp.fr/legal_prevention/9bYxWXwnkEwjuNaReUABjD",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("medecine? du travail|sante au travail"),
      mots("obligatoires?|obligation|oblige\\w*|faut|adher\\w*|inscri\\w*|besoin"),
    ],
    sauf: mots(`${CHIFFRE}|visites?|duerp|documents? uniques?|affich\\w*|envoy\\w*|numero|joindre|cotisation`),
    dit: {
      titre: "S'inscrire à la médecine du travail",
      texte:
        "Oui, dès que vous avez un salarié : l'employeur doit adhérer à un service de prévention et de santé au travail. Pour un restaurant, c'est un service partagé entre plusieurs entreprises, près de chez vous. Il suit les salariés et peut vous aider sur le document unique. Écrivez ses coordonnées sur l'affiche obligatoire.",
      source: {
        label: "Service-Public, médecine du travail",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2211?lang=fr",
      },
      page: { href: "/administratif/affichage", label: "Ouvrir l'affichage" },
    },
  },
  {
    si: [
      mots("salariee?s?|employee?s?|lui meme|elle meme"),
      mots("(?:peut|peuvent|droit) (?:\\w+ ){0,3}declarer|declarer (?:lui|elle) meme|declare (?:lui|elle) meme"),
      mots("accidents?"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Quand le salarié déclare lui-même l'accident",
      texte:
        "C'est à vous de le déclarer, dans les 48 heures hors dimanches et jours fériés. Si vous ne le faites pas, le salarié ou sa famille peut le déclarer lui-même à l'Assurance Maladie pendant deux ans. Cela ne vous dispense de rien : faites votre déclaration dès que vous l'apprenez, même en retard, et remettez la feuille d'accident.",
      source: {
        label: "Entreprendre.Service-Public, accident du travail",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F39640",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("(?:attestations?|obligation) (?:de )?vigilance|vigilance (?:urssaf|attestations?)|attestations? urssaf"),
      mots("c est quoi|qu est ce|definition|obligatoires?|sert|pourquoi|a qui|quand|tous les combien|faut"),
    ],
    sauf: mots(`${CHIFFRE}|manqu\\w*|a jour|expiree?s?|en retard`),
    dit: {
      titre: "L'attestation de vigilance",
      texte:
        "C'est le papier de l'Urssaf qui montre qu'une entreprise déclare ses salariés et paie ses cotisations. Demandez-la à un prestataire, comme le nettoyage ou les travaux, dès que le contrat atteint 5 000 € hors taxes en tout, puis tous les six mois tant qu'il travaille pour vous. Son numéro se vérifie sur le site de l'Urssaf. ALTAIR vous rappelle celles à redemander.",
      source: {
        label: "Entreprendre.Service-Public, attestation de vigilance",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F31422",
      },
      page: { href: "/administratif/securite#vigilance", label: "Ouvrir les attestations" },
    },
  },
  {
    si: [
      mots("combien de temps|jusqu a quand|quelle duree|duree"),
      mots("gard(?:e|er|ons|ez)|conserv\\w*"),
      mots("registres?"),
    ],
    sauf: mots("accidents?|personnel|caisse|temperatures?|haccp|hygiene|pointages?|heures"),
    dit: {
      titre: "Combien de temps garder le registre de sécurité",
      texte:
        "Gardez le registre tant que le restaurant existe. Pour les rapports de vérification, la loi demande 5 ans, et toujours les deux derniers même plus anciens. Les copies des déclarations d'accident du travail se gardent aussi 5 ans. Dans ALTAIR, rien ne s'efface : une ligne corrigée reste visible, annulée.",
      source: { label: "Code du travail, art. D4711-3", url: "https://code.travail.gouv.fr/code-du-travail/d4711-3" },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
];
