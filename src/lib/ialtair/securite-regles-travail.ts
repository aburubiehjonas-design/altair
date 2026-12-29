/**
 * Règles de santé au travail et de locaux dites par IA.LTAIR (audit 360°, chantier 06, tour 134, C06-318 à C06-321) : droit de
 * retrait, reprise après un accident, port de charges, travail seul, bruit, chaudière et climatisation, évacuation. Avant, ces
 * questions donnaient les charges, la masse salariale, les avis clients ou rien. Sources relues le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const DUERP = { href: "/rh/duerp", label: "Voir le DUERP" };
const PETIT_ERP = {
  label: "Ville de Strasbourg, règles des petits établissements",
  url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
};
/** Une question sur ses propres chiffres, son planning ou une facture. */
const CHIFFRE = "factures?|devis|budget|depens\\w*|prix|coute\\w*|tarifs?";

export const REGLES_TRAVAIL: readonly RegleDite[] = [
  {
    si: [
      mots(
        "droits? de retrait|dangers? graves?(?: et imminents?)?|refuse\\w* (?:\\w+ ){0,8}(?:dangereu\\w*|danger|risque)|(?:dangereu\\w*|danger) (?:\\w+ ){0,5}refuse\\w*",
      ),
    ],
    dit: {
      titre: "Le droit de retrait",
      texte:
        "Un salarié peut arrêter une tâche s'il a une raison sérieuse de croire qu'elle menace sa santé ou sa sécurité tout de suite. Il vous prévient, même à l'oral, et ne doit pas mettre un collègue en danger. Mettez la personne à l'abri, arrêtez l'appareil et réparez la cause avant de reprendre. Si le retrait est justifié, ni sanction ni retenue sur salaire. S'il ne l'est pas, prenez conseil avant toute décision.",
      source: {
        label: "Service-Public, droit de retrait",
        url: "https://www.service-public.gouv.fr/associations/vosdroits/F1136",
      },
      page: DUERP,
    },
  },
  {
    si: [
      mots("repris\\w*|reprendre|reprend|retour|revient|visites? medicales?"),
      mots("apres (?:un |une |son |l |mon |leur )?(?:accidents?|arrets?)(?: \\w+){0,3}|suite a (?:un )?accident"),
    ],
    sauf: mots(`${CHIFFRE}|combien|qui|liste|conges?`),
    dit: {
      titre: "La reprise après un arrêt",
      texte:
        "Une visite de reprise avec le médecin du travail est obligatoire après un accident du travail d'au moins 30 jours d'arrêt, après une maladie ou un accident privé d'au moins 60 jours, et après toute maladie professionnelle ou un congé maternité. C'est à vous de la demander à votre service de santé au travail, et elle a lieu dans les 8 jours qui suivent le retour. Pour un arrêt plus court, elle n'est pas obligatoire.",
      source: {
        label: "Code du travail numérique, visite après un arrêt",
        url: "https://code.travail.gouv.fr/fiche-service-public/un-salarie-doit-il-passer-une-visite-medicale-apres-un-arret-de-travail",
      },
      page: { href: "/rh", label: "Voir les visites médicales" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "port(?:er|e)? (?:de |des |une )?charges?(?: lourdes?)?|charges? lourdes?|poids (?:max\\w*|a porter|autorise)|(?:combien|quel poids) (?:\\w+ ){0,5}porter|troubles? musculo ?squelettiques?|musculosquelettiques?|tms|manutention",
      ),
    ],
    sauf: mots(`${CHIFFRE}|personnel|sociales?|plateaux?|mineure?s?|1[4-7] ans|enceintes?`),
    dit: {
      titre: "Porter des charges",
      texte:
        "Évitez-le d'abord : chariot, diable, sacs plus petits, fûts livrés à leur place. La loi fixe des plafonds : 25 kg pour une femme, 55 kg pour un homme sauf accord du médecin du travail, et jamais plus de 105 kg. Ces plafonds sont très hauts : on se blesse bien avant, surtout en répétant le geste. Portez à deux, dos droit, charge contre soi, et écrivez ce risque dans votre document unique.",
      source: { label: "Code du travail, art. R4541-9", url: "https://code.travail.gouv.fr/code-du-travail/r4541-9" },
      page: DUERP,
    },
  },
  {
    si: [
      mots(
        "travail(?:leurs?)? isolee?s?|(?:salariee?s?|employee?s?|personne|quelqu un|travailler|cuisinier|serveur) (?:\\w+ ){0,3}(?:toute? )?seule?s?",
      ),
    ],
    sauf: mots(
      `${CHIFFRE}|qui|combien|stagiaires?|apprentie?s?|mineure?s?|aujourd hui|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|un seul|une seule|seul jour`,
    ),
    dit: {
      titre: "Une personne seule au travail",
      texte:
        "Ce n'est pas interdit en général, mais vous devez évaluer ce risque et prévoir les secours. Donnez-lui un téléphone sur elle, un appel à heure fixe et une personne à joindre. Évitez-lui les tâches les plus dangereuses pendant ce temps, comme la trancheuse, l'huile chaude ou un travail en hauteur. Écrivez ces mesures dans votre document unique.",
      source: {
        label: "INRS, travail isolé",
        url: "https://www.inrs.fr/risques/travail-isole/reglementation",
      },
      page: DUERP,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("bruit|bruyante?s?|decibels?|db"),
      mots("cuisine|travail|salaries?|equipe|limite|maximum|obligat\\w*|plonge"),
    ],
    sauf: mots(`${CHIFFRE}|voisins?|voisinage|terrasse|hottes?|frigos?|fait (?:du|un) bruit|musique|clients?`),
    dit: {
      titre: "Le bruit au travail",
      texte:
        "À partir de 80 décibels en moyenne sur la journée, vous proposez des protections et vous informez l'équipe. À partir de 85, vous réduisez le bruit et vous vérifiez que les protections sont portées. 87 ne doit jamais être dépassé. Un signe simple : s'il faut crier pour se parler à un mètre, faites mesurer. Votre service de santé au travail peut vous aider.",
      source: { label: "INRS, bruit et réglementation", url: "https://www.inrs.fr/risques/bruit/reglementation" },
      page: DUERP,
    },
  },
  {
    si: [
      mots("chaudieres?|clim|climatisations?|climatiseurs?|pompes? a chaleur"),
      mots("obligatoires?|obligation|faut|tous les combien|frequence|combien de fois|quand (?:faire|doit on|faut il)"),
    ],
    sauf: mots(`${CHIFFRE}|pannes?|marche|dernier\\w*|prochaine?s?|temperature`),
    dit: {
      titre: "Entretenir la chaudière et la climatisation",
      texte:
        "Une chaudière de 4 à 400 kW s'entretient chaque année. Une climatisation ou une pompe à chaleur de 4 à 70 kW, une année sur deux. C'est un professionnel qualifié qui le fait, et il vous remet une attestation à garder. Si vous louez, regardez votre bail : il dit qui s'en charge. Notez ces entretiens sur la fiche de l'appareil : ALTAIR vous prévient avant le suivant.",
      source: {
        label: "Ministère de l'Écologie, chauffage et climatisation",
        url: "https://www.ecologie.gouv.fr/politiques-publiques/entretien-inspection-systemes-chauffage-climatisation",
      },
      page: { href: "/administratif/pannes", label: "Ouvrir pannes et entretien" },
    },
  },
  {
    si: [
      mots(
        "detecteurs? (?:de |d )?(?:fumees?|gaz|incendie|monoxyde)|couvertures? anti ?feu|sprinklers?|extinction automatique",
      ),
      mots("obligatoires?|obligation|faut|dois|doit|devons|besoin|restaurants?|sprinklers?|c est quoi"),
    ],
    sauf: mots(`${CHIFFRE}|sonne|bipe|pannes?|pile`),
    dit: {
      titre: "Détecteur, couverture anti-feu, extinction automatique",
      texte:
        "La fiche officielle que j'ai lue pour un petit restaurant de 5e catégorie ne les demande pas. Elle demande une alarme que tout le monde entend, et des extincteurs adaptés. Une couverture anti-feu près de la friteuse reste un bon réflexe, et votre assureur, votre bail ou votre dossier de sécurité peuvent exiger plus : vérifiez-les, ou demandez à la mairie.",
      source: PETIT_ERP,
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("blocs? (?:de )?secours|baes|eclairages? (?:de )?(?:securite|secours)"),
      mots("allume\\w*|marche\\w*|eteinte?s?|grille\\w*|pannes?|casse\\w*|hs|fonctionne\\w*|clignote\\w*"),
    ],
    sauf: mots(`${CHIFFRE}|dernier\\w*|prochaine?`),
    dit: {
      titre: "Un éclairage de secours en panne",
      texte:
        "Faites-le réparer vite : en cas de coupure, il montre la sortie. Appelez votre électricien ou la société qui le vérifie : souvent, la batterie est à changer. En attendant, gardez une lampe à portée et dites-le à l'équipe. Signalez la panne dans ALTAIR, puis notez la vérification dans le registre de sécurité.",
      source: PETIT_ERP,
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("commission"), mots("defavorables?|(?:a )?refuse\\w*|ferm(?:er|eture)")],
    sauf: mots(`${CHIFFRE}|livraison|uber|deliveroo|cartes?`),
    dit: {
      titre: "Un avis défavorable de la commission de sécurité",
      texte:
        "Lisez le procès-verbal : il donne la liste de ce qui manque. Traitez d'abord ce qui touche aux sorties, à l'alarme, au gaz et à l'électricité, et gardez chaque facture et rapport. Écrivez à la mairie ce que vous faites et quand, puis demandez une nouvelle visite. C'est le maire qui décide si vous pouvez rester ouvert, pas la commission : appelez la mairie aujourd'hui.",
      page: { href: "/administratif/controles", label: "Préparer un contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("evacuation|evacuer"),
      mots("(?:que |quoi |comment )(?:\\w+ ){0,3}(?:faire|evacuer|se passe)|en cas d evacuation|plans?|consignes?"),
    ],
    sauf: mots(`${CHIFFRE}|eaux?|graisses?|fumees?|fauteuils?|handicap\\w*|exercices?|qui`),
    dit: {
      titre: "Évacuer le restaurant",
      texte:
        "Au signal, tout le monde sort par l'issue la plus proche, sans courir ni reprendre ses affaires. Une personne vérifie les toilettes, la cuisine et la réserve, puis ferme les portes. On se retrouve au point de rassemblement, on compte l'équipe, on appelle le 18 ou le 112, et personne ne rentre. Affichez ces consignes, même dans un petit restaurant : la mairie peut aussi vous demander un plan. ALTAIR prépare l'affiche.",
      page: { href: "/administratif/affichage", label: "Ouvrir l'affichage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("affich\\w*|affiches?|qui (?:sont|est)|responsables?"),
      mots("(?:consignes?|responsables?) (?:d |de |en cas d |contre l )?(?:incendie|feu|evacuation)"),
    ],
    sauf: mots(CHIFFRE),
    dit: {
      titre: "Les consignes d'incendie et leurs responsables",
      texte:
        "Ils sont écrits sur l'affiche des consignes : qui dirige l'évacuation, qui appelle les pompiers, qui utilise les extincteurs. Le registre de sécurité, carte « En cas d'incendie », montre ce qui est rempli et ce qui manque.",
      page: { href: "/administratif/affichage", label: "Ouvrir l'affichage" },
    },
  },
  {
    si: [
      mots(
        "(?:numero|telephone|contact|coordonnees|joindre|appeler) (?:\\w+ ){0,3}(?:medecin(?:e)? du travail|sante au travail)",
      ),
    ],
    dit: {
      titre: "Joindre le médecin du travail",
      texte:
        "Son nom et son numéro sont sur l'affiche obligatoire de votre restaurant, si vous l'avez remplie, et sur le contrat ou les factures de votre service de santé au travail. Écrivez-les une fois dans l'affichage ou l'annuaire : toute l'équipe les retrouvera.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
      certitude: "partielle",
    },
  },
];
