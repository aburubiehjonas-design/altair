/**
 * Questions sur la tenue du registre de sécurité posées à IA.LTAIR (audit 360°, chantier 06, tour 157, C06-363) : rapport non
 * conforme, date mal notée, durée de garde des accidents, contrôle du gaz sans gaz, largeur des sorties. Avant, elles donnaient
 * le compte rendu des ventes, la conservation des aliments ou une coupure de gaz. Règles pures ; source relue le 28/12/2026.
 */
import { mots, type RegleDite } from "./regles-dites";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const HYGIENE =
  "haccp|hygiene|temperatures?|frigos?|livraisons?|receptions?|huiles?|nettoyages?|etiquet\\w*|fournisseurs?|caisse|salaires?|factures?|devis";

export const REGLES_REGISTRE: readonly RegleDite[] = [
  {
    // « J'ai mal noté la date du contrôle des frigos » : un relevé d'hygiène, et non une ligne du registre de sécurité.
    si: [
      mots(
        "(?:mal|pas bien) (?:note|ecrit|mis|saisi|tape|rempli)|trompee? (?:de|d|dans|sur)|erreur (?:de|sur|dans)|mauvaise? (?:date|jour|heure)",
      ),
      mots("date|jour|heure"),
      mots("frigos?|temperatures?|chambres? froides?|congelateurs?"),
    ],
    sauf: mots("livr\\w*|commande\\w*|fournisseurs?|pannes?|pointe\\w*"),
    dit: {
      titre: "Corriger un relevé de température",
      texte:
        "Un relevé garde l'heure où il a été noté : sa date ne se change pas. S'il est faux, ouvrez l'historique des températures, touchez « Annuler » à côté du relevé et écrivez le motif, puis notez la bonne température dans les relevés du jour. Le relevé annulé reste visible.",
      page: { href: "/haccp/temperatures", label: "Ouvrir l'historique des températures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:rapports?|electriciens?|controleurs?|techniciens?|verificateurs?|commission|bureau de controle) (?:\\w+ ){0,7}(?:non conformes?|pas conformes?|non conformites?|reserves?|avis defavorable)",
      ),
    ],
    sauf: mots(
      "combien|quels?|quelles?|liste|quand|factures?|devis|comptables?|banques?|hygiene|sanitaires?|haccp|reservations?|tables?|reserve (?:pour|une)",
    ),
    dit: {
      titre: "Un rapport non conforme",
      texte:
        "Lisez ce que le rapport signale et arrêtez tout de suite ce qui est dit dangereux. Faites réparer par un professionnel, puis demandez une nouvelle visite ou une attestation écrite. Dans le registre de sécurité, notez le contrôle avec son résultat, « Non conforme » ou « Avec réserves » : il reste signalé jusqu'à ce que vous notiez un contrôle « Conforme ». Déposez aussi le rapport dans Documents.",
      page: REGISTRE,
    },
  },
  {
    si: [
      mots(
        "mauvaise? (?:date|resultat|organisme|jour)|(?:trompe\\w*|erreur) (?:\\w+ ){0,3}(?:date|jour|resultat)|(?:corriger|modifier|changer|rectifier) (?:\\w+ ){0,3}(?:date|jour|resultat)|date (?:\\w+ ){0,3}(?:fausse|pas la bonne)",
      ),
      mots("controles?|verifications?|exercices?|registre de securite"),
    ],
    sauf: mots(HYGIENE),
    dit: {
      titre: "Corriger un contrôle ou un exercice",
      texte:
        "Pour un contrôle de sécurité ou un exercice, ouvrez le registre de sécurité, trouvez la ligne et touchez « Corriger » : changez la date, puis enregistrez. L'ancienne ligne reste au registre, annulée, comme il se doit. Si la ligne vient d'un rapport déposé, corrigez la date sur le document. Pour un relevé d'hygiène, passez par sa page dans HACCP.",
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("combien de temps|combien d annees|duree|jusqu a quand|jusque quand"),
      mots("gard\\w*|conserv\\w*|archiv\\w*"),
      mots("accidents?|accidents? (?:benins?|du travail)"),
    ],
    dit: {
      titre: "Garder les accidents notés",
      texte:
        "Chaque année du registre des accidents bénins se garde 5 ans après sa fin. Les copies des déclarations d'accident du travail se gardent aussi 5 ans. ALTAIR n'efface rien tout seul : quand un accident dépasse ce délai, le registre vous propose de l'effacer.",
      source: {
        label: "INRS, registre des accidents du travail bénins",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-registre-accidents-travail-benins.html",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("(?:pas|sans|aucune?|plus) (?:de |d )?(?:gaz|hottes?)"),
      mots(
        "enlever|retirer|supprimer|cacher|masquer|desactiver|controles?|verifications?|registre|rappels?|demande\\w*|concernee?s?",
      ),
    ],
    sauf: mots("quand|fuites?|odeur|coupee?|coupure|bouteille\\w*|arrive\\w*|service|soir|midi|appeler"),
    dit: {
      titre: "Pas de gaz ou pas de hotte ici",
      texte:
        "Dites-le une fois dans « Mon activité », en haut des Contrôles : répondez non au gaz ou à la hotte. ALTAIR ne vous demande alors plus ces contrôles, ni dans le registre, ni à l'accueil. Les lignes déjà notées restent au registre. Si vous installez le gaz plus tard, changez la réponse au même endroit.",
      page: { href: "/administratif/controles?activite=1", label: "Ouvrir « Mon activité »" },
    },
  },
  {
    si: [
      mots("largeurs?|larges?|unites? de passage|combien d (?:issues?|sorties?)|nombre d (?:issues?|sorties?)"),
      mots("issues?|sorties?|portes?|degagements?|couloirs?|evacuation|unites? de passage"),
    ],
    sauf: mots(`d argent|caisse|banque|stocks?|frigos?|fours?|toilettes?|handicap\\w*|fauteuils?|pmr|ascenseurs?`),
    dit: {
      titre: "La largeur des sorties",
      texte:
        "Cela dépend du nombre de personnes, équipe comprise. Moins de 20 : une sortie de 0,90 m. De 20 à 50 : une de 1,40 m donnant dehors, à 25 m au plus, ou deux, de 0,90 m et 0,60 m. De 51 à 100 : deux de 0,90 m, ou une de 1,40 m et une de 0,60 m. De 101 à 200 : une de 1,40 m et une de 0,90 m. Au-delà de 50 personnes, les portes s'ouvrent vers l'extérieur. Ne réduisez jamais une sortie sans demander à la mairie.",
      source: {
        label: "Ville de Strasbourg, règles des petits établissements",
        url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
      },
      page: REGISTRE,
      certitude: "partielle",
    },
  },
];
