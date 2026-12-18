/**
 * Pages « Solutions » du site public (v0.341, référencement) : une page par besoin que les restaurateurs tapent dans
 * Google (« logiciel HACCP restaurant », « pointeuse restaurant », « planning restaurant gratuit »…).
 *
 * RÈGLES : chaque phrase décrit une fonction déjà décrite dans `catalog.ts` (vérifiée dans l'application) ou un repère
 * réglementaire général dont la référence est citée. Aucun chiffre d'utilisateurs, aucun avis client, aucun nom de
 * restaurant. ALTAIR ne revendique aucune certification. Les modules masqués restent « Bientôt ».
 */
import type { ModuleSlug } from "./catalog";

export interface Guide {
  slug: string;
  /** Lien court (menu, pied de page). */
  label: string;
  /** Balise <title> (sans « · ALTAIR », ajouté par le gabarit) : la requête visée en tête. */
  metaTitle: string;
  metaDescription: string;
  eyebrow: string;
  h1: string;
  lead: string;
  module: ModuleSlug;
  sections: { h2: string; paragraphs: string[]; bullets?: string[] }[];
  faq: { q: string; a: string }[];
}

export const GUIDES: Guide[] = [
  {
    slug: "logiciel-restaurant-gratuit",
    label: "Logiciel de restaurant gratuit",
    module: "haccp",
    metaTitle: "Logiciel de restaurant gratuit : HACCP, planning, pointeuse, commandes",
    metaDescription:
      "ALTAIR est un logiciel de gestion de restaurant gratuit, sans abonnement ni carte bancaire : HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques et avis Google.",
    eyebrow: "Logiciel de restaurant gratuit",
    h1: "Un logiciel de restaurant complet. Gratuit, pour toujours.",
    lead: "ALTAIR réunit l'hygiène, l'équipe, les achats et la communication de votre restaurant dans un seul logiciel, sur ordinateur, tablette et téléphone. Sans abonnement, sans carte bancaire, sans engagement.",
    sections: [
      {
        h2: "Pourquoi un logiciel de restaurant gratuit ?",
        paragraphs: [
          "Un restaurant paie souvent un logiciel pour l'HACCP, un autre pour le planning, un supplément pour la pointeuse, un autre encore pour les commandes et les stocks. Chaque abonnement est facturé chaque mois, souvent par établissement.",
          "ALTAIR a été imaginé par un restaurateur pour que chaque établissement, même le plus petit, ait accès à ces outils sans payer. ALTAIR ne sera jamais payant : les modules ouverts aux membres et toutes les mises à jour sont inclus.",
        ],
      },
      {
        h2: "Ce que contient ALTAIR aujourd'hui",
        paragraphs: [
          "Vous choisissez les modules dont vous avez besoin à l'inscription, et vous en ajoutez d'autres quand vous voulez.",
        ],
        bullets: [
          "HACCP : relevés de température, contrôle à réception, plan de nettoyage, traçabilité par photo d'étiquette, étiquettes de date limite, accès en lecture seule pour l'inspecteur.",
          "RH & Planning : planning de la semaine par glisser-déposer, pointeuse sur tablette avec photo et signature, fiches salariés, contrats, congés, registre unique du personnel, export mensuel pour le comptable.",
          "Achats : commandes fournisseurs avec bon de commande envoyé par e-mail, réception sur tablette, demandes d'avoir, inventaires chiffrés, fiches techniques et coût par portion.",
          "Marketing : avis et fiche Google, Instagram et Facebook, newsletter, carte de fidélité, menus et affiches rangés.",
          "Finance, avec votre compte Pennylane : bénéfice avant et après impôt, factures rapprochées des commandes, échéances et trésorerie.",
          "Plusieurs sociétés et établissements dans un seul compte, avec des rôles par module.",
        ],
      },
      {
        h2: "Ce qu'ALTAIR ne remplace pas",
        paragraphs: [
          "Votre caisse reste votre caisse officielle et votre comptabilité reste dans Pennylane, chez votre expert-comptable. ALTAIR ne fait pas la paie : il prépare un export clair des heures et des absences que vous transmettez à votre comptable. Les seuls frais possibles sont ceux de tiers : votre matériel (tablette, imprimante) et les logiciels que vous choisissez de garder.",
        ],
      },
      {
        h2: "Sur ordinateur, tablette et téléphone",
        paragraphs: [
          "ALTAIR fonctionne dans le navigateur, sans rien installer. Chaque module peut aussi s'ajouter à l'écran d'accueil comme une application : la tablette de la cuisine s'ouvre directement sur l'HACCP, celle de l'entrée sur la pointeuse, et chaque salarié retrouve son planning sur son téléphone.",
        ],
      },
    ],
    faq: [
      {
        q: "Existe-t-il vraiment un logiciel de restaurant gratuit et complet ?",
        a: "Oui : ALTAIR est gratuit, sans abonnement ni carte bancaire, et réunit HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques et avis Google. Il ne sera jamais payant.",
      },
      {
        q: "Puis-je n'utiliser qu'un seul module ?",
        a: "Oui. Vous pouvez n'utiliser que l'HACCP, ou seulement les commandes, et ajouter d'autres modules plus tard.",
      },
      {
        q: "ALTAIR convient-il à un petit restaurant ?",
        a: "Oui. ALTAIR a justement été pensé pour les établissements qui ne peuvent pas payer plusieurs abonnements. Il convient aussi aux groupes de plusieurs restaurants.",
      },
    ],
  },
  {
    slug: "logiciel-haccp-restaurant",
    label: "Logiciel HACCP gratuit",
    module: "haccp",
    metaTitle: "Logiciel HACCP gratuit pour restaurant : relevés, traçabilité, nettoyage",
    metaDescription:
      "Logiciel HACCP gratuit sur tablette pour restaurant : relevés de température, refroidissement rapide, contrôle à réception, plan de nettoyage, traçabilité par photo et dossier prêt pour le contrôle sanitaire.",
    eyebrow: "Logiciel HACCP pour restaurant",
    h1: "Votre plan de maîtrise sanitaire, sans classeur.",
    lead: "Le module HACCP d'ALTAIR remplace les classeurs de la cuisine par une tablette : chaque relevé prend quelques secondes, tout est horodaté, et le jour du contrôle le dossier est déjà prêt. Gratuitement.",
    sections: [
      {
        h2: "Ce que la réglementation vous demande",
        paragraphs: [
          "Tout restaurant doit appliquer des procédures fondées sur les principes HACCP (règlement (CE) n° 852/2004) et pouvoir le démontrer : c'est le plan de maîtrise sanitaire. Concrètement, il faut enregistrer les températures, contrôler les livraisons, suivre le nettoyage et assurer la traçabilité des produits.",
          "Pour les plats cuisinés à l'avance, l'arrêté du 21 décembre 2009 fixe des repères bien connus des cuisines : un refroidissement rapide de +63 °C à moins de +10 °C en moins de deux heures, et une remise en température à +63 °C en moins d'une heure.",
        ],
      },
      {
        h2: "Ce que fait ALTAIR, geste par geste",
        paragraphs: [],
        bullets: [
          "Relevés de température : chaque équipement a sa plage, ALTAIR note l'heure et le nom de la personne et signale tout écart.",
          "Températures produit : refroidissement rapide et remise en température suivis pas à pas.",
          "Contrôle à réception : la livraison attendue vient de votre bon de commande ; vous contrôlez la température, l'état et les quantités.",
          "Plan de nettoyage : les postes du jour selon leur fréquence, à cocher, avec une photo si vous le souhaitez.",
          "Traçabilité : une photo de l'étiquette suffit pour retrouver lot, date limite et allergènes.",
          "Étiquettes : dates limites après ouverture et étiquettes de préparation, prêtes à imprimer.",
          "Huiles de friture et listes de contrôle tracées au même endroit.",
        ],
      },
      {
        h2: "Le jour du contrôle sanitaire",
        paragraphs: [
          "L'historique se retrouve par période et s'exporte vers Excel ; le dossier HACCP sort en PDF pour les dates choisies. Vous pouvez aussi remettre à l'inspecteur un accès en lecture seule, par lien ou QR code, sans compte ni papier.",
          "Chaque saisie est horodatée et signée, et ne peut plus être modifiée : une correction s'ajoute à l'historique, elle n'efface rien.",
        ],
      },
      {
        h2: "Pensé pour le coup de feu",
        paragraphs: [
          "La tablette de la cuisine s'ouvre directement sur l'HACCP de l'établissement : vert, c'est fait ; rouge, c'est à faire. Si le réseau coupe pendant la tournée des températures, les relevés restent sur l'appareil et partent dès qu'il revient. Vous ajoutez autant de personnes que vous voulez, sans supplément.",
        ],
      },
    ],
    faq: [
      {
        q: "Un logiciel HACCP est-il obligatoire ?",
        a: "Non : la réglementation impose de tenir et de pouvoir présenter vos enregistrements, pas d'utiliser un logiciel. Un logiciel évite les oublis, horodate chaque relevé et rend le dossier consultable en quelques secondes.",
      },
      {
        q: "Le module HACCP d'ALTAIR est-il vraiment gratuit ?",
        a: "Oui, sans abonnement, sans limite d'utilisateurs et sans carte bancaire.",
      },
      {
        q: "Faut-il une tablette particulière ?",
        a: "Non. Une tablette ou un téléphone récent avec un navigateur suffit. Le module s'installe comme une application, avec sa propre icône.",
      },
    ],
  },
  {
    slug: "planning-restaurant",
    label: "Planning restaurant gratuit",
    module: "rh-planning",
    metaTitle: "Logiciel de planning restaurant gratuit : semaine, signature, export comptable",
    metaDescription:
      "Faites le planning de votre restaurant gratuitement : grille de la semaine par glisser-déposer, repères de la convention HCR, publication et signature sur téléphone, export mensuel pour le comptable.",
    eyebrow: "Planning restaurant",
    h1: "Le planning de la semaine, en quelques minutes.",
    lead: "Vous glissez les shifts dans la grille, vous publiez, chaque salarié consulte et signe son planning sur son téléphone. En fin de mois, l'export part chez votre comptable. Sans tableur, sans abonnement.",
    sections: [
      {
        h2: "Une grille faite pour la restauration",
        paragraphs: [
          "Coupures, services du midi et du soir, extras du week-end : la grille de la semaine montre toute l'équipe d'un coup d'œil. Vous glissez un shift pour le déplacer ou le dupliquer, vous ajoutez repos, absences et notes du jour sur la même grille.",
          "ALTAIR signale les repos et les amplitudes à surveiller selon la convention collective des hôtels, cafés, restaurants (HCR). Il vous informe ; il ne vous bloque pas : c'est vous qui décidez.",
        ],
      },
      {
        h2: "Publier, faire signer, retrouver",
        paragraphs: [],
        bullets: [
          "Vous publiez la semaine : chaque salarié la consulte et la signe depuis son téléphone.",
          "L'application Mon planning montre à chacun ses shifts, et seulement les siens.",
          "La pointeuse compare ensuite le prévu et le réel, jour par jour.",
          "Congés payés, absences et acomptes sont suivis sans tableur.",
        ],
      },
      {
        h2: "La fin de mois sans ressaisie",
        paragraphs: [
          "L'export mensuel réunit les heures, les absences et les variables du mois dans un document clair, prêt à transmettre au cabinet comptable. ALTAIR ne fait pas la paie : il vous évite de la préparer deux fois.",
        ],
      },
    ],
    faq: [
      {
        q: "Le planning est-il gratuit pour tous mes salariés ?",
        a: "Oui, sans limite de salariés et sans supplément par établissement.",
      },
      {
        q: "Mes salariés doivent-ils installer une application ?",
        a: "Non, un navigateur suffit. Ils peuvent aussi ajouter Mon planning à l'écran d'accueil de leur téléphone.",
      },
      {
        q: "ALTAIR calcule-t-il les salaires ?",
        a: "Non. ALTAIR prépare l'export des heures et des absences ; les bulletins restent établis par votre comptable.",
      },
    ],
  },
  {
    slug: "pointeuse-restaurant",
    label: "Pointeuse restaurant",
    module: "rh-planning",
    metaTitle: "Pointeuse restaurant gratuite sur tablette, avec photo et signature",
    metaDescription:
      "Pointeuse gratuite pour restaurant : sur la tablette de l'établissement, sans code à retenir, chaque pointage enregistre une signature et l'heure (photo au choix), comparés au planning.",
    eyebrow: "Pointeuse pour restaurant",
    h1: "Une pointeuse sur tablette. Sans badge, sans abonnement.",
    lead: "La tablette de l'établissement devient une borne de pointage : une signature, une photo si vous le souhaitez, l'heure est enregistrée. ALTAIR compare aussitôt les heures pointées au planning.",
    sections: [
      {
        h2: "Pourquoi pointer en restauration",
        paragraphs: [
          "Lorsque les salariés ne suivent pas tous le même horaire collectif, ce qui est le cas de la plupart des restaurants, l'employeur doit pouvoir décompter chaque jour les heures de chacun (article D3171-8 du Code du travail). Des heures pointées, plutôt que déclarées, évitent les oublis et les désaccords en fin de mois.",
        ],
      },
      {
        h2: "Comment fonctionne la pointeuse ALTAIR",
        paragraphs: [],
        bullets: [
          "Sur la tablette de l'établissement, sans code à retenir : une photo, une signature, l'heure est enregistrée.",
          "La pointeuse affiche les présents, les pauses et les points d'attention.",
          "L'émargement montre, jour par jour, les heures pointées et les écarts avec le planning.",
          "Les heures du mois rejoignent l'export transmis au comptable.",
        ],
      },
      {
        h2: "Vos salariés et leurs données",
        paragraphs: [
          "Les photos et signatures de pointage sont effacées après trente et un jours. ALTAIR ne vend aucune donnée et n'affiche aucune publicité.",
        ],
      },
    ],
    faq: [
      {
        q: "Faut-il acheter une pointeuse ?",
        a: "Non. Une tablette avec un navigateur suffit : la pointeuse ALTAIR s'y installe comme une application, gratuitement.",
      },
      {
        q: "Y a-t-il un coût par salarié ?",
        a: "Non. Contrairement à beaucoup de pointeuses facturées par salarié, celle d'ALTAIR est gratuite, quel que soit le nombre de personnes.",
      },
      { q: "Combien de temps les photos sont-elles gardées ?", a: "Trente et un jours, puis elles sont effacées." },
    ],
  },
  {
    slug: "commande-fournisseurs-restaurant",
    label: "Commandes fournisseurs",
    module: "achats",
    metaTitle: "Commande fournisseurs restaurant : bon de commande, réception, inventaire",
    metaDescription:
      "Passez vos commandes fournisseurs depuis le téléphone ou la tablette : catalogue, jours de livraison et franco, bon de commande PDF envoyé par e-mail, réception contrôlée, demandes d'avoir et inventaire chiffré. Gratuit.",
    eyebrow: "Commandes fournisseurs",
    h1: "Commander. Recevoir. Compter. Sans ressaisie.",
    lead: "Vous commandez depuis le catalogue de vos fournisseurs, le bon de commande part par e-mail, la livraison se contrôle sur tablette et l'inventaire se chiffre tout seul.",
    sections: [
      {
        h2: "Des commandes qui laissent une trace",
        paragraphs: [
          "Commander par téléphone ou par message, c'est souvent découvrir l'erreur à la livraison, sans rien pour la prouver. Avec ALTAIR, chaque commande est écrite, datée et envoyée au fournisseur.",
        ],
        bullets: [
          "Le catalogue par fournisseur, les jours de livraison, le franco et les frais de port : le panier vous dit quand la commande peut partir.",
          "À la validation, le fournisseur reçoit un bon de commande en PDF par e-mail, et la commande devient une livraison attendue.",
          "La commande du mardi peut se préparer seule : vous n'avez qu'à vérifier.",
        ],
      },
      {
        h2: "Une réception contrôlée, des avoirs documentés",
        paragraphs: [
          "Sur la tablette, vous pointez les quantités reçues, la température et l'état. Les écarts sont notés ligne par ligne ; manquant, abîmé ou erreur de prix, la demande d'avoir se prépare à partir de la réception. Le même contrôle alimente le registre HACCP.",
        ],
      },
      {
        h2: "L'inventaire, chiffré immédiatement",
        paragraphs: [
          "L'inventaire se compte par zone et par famille, au téléphone ou sur tablette, à plusieurs en même temps. La valeur du stock est calculée à partir de vos prix d'achat.",
        ],
      },
    ],
    faq: [
      {
        q: "Mes fournisseurs doivent-ils utiliser ALTAIR ?",
        a: "Non. Ils reçoivent un bon de commande PDF par e-mail, comme d'habitude.",
      },
      {
        q: "Puis-je commander depuis mon téléphone ?",
        a: "Oui, depuis le téléphone, la tablette ou l'ordinateur. Le module Achats s'installe aussi comme une application.",
      },
      {
        q: "Le module Achats est-il payant ?",
        a: "Non, il est gratuit comme tout ALTAIR, sans limite de fournisseurs ni de commandes.",
      },
    ],
  },
  {
    slug: "fiches-techniques-restaurant",
    label: "Fiches techniques et coût matière",
    module: "achats",
    metaTitle: "Fiches techniques restaurant gratuites : coût portion, allergènes, photo",
    metaDescription:
      "Créez vos fiches techniques gratuitement : coût par portion calculé à partir de vos vrais prix d'achat, allergènes, photo du dressage, grammes, litres et centilitres.",
    eyebrow: "Fiches techniques",
    h1: "Le vrai coût de chaque assiette.",
    lead: "Composez un plat à partir de vos produits : ALTAIR calcule le coût par portion avec vos prix d'achat, réunit les allergènes et garde la photo du dressage.",
    sections: [
      {
        h2: "Un coût matière fondé sur vos vrais prix",
        paragraphs: [
          "Un coût matière estimé de tête se trompe vite quand les prix bougent. Dans ALTAIR, les fiches techniques sont reliées aux produits que vous commandez : le coût par portion s'appuie sur vos prix d'achat.",
        ],
        bullets: [
          "Ingrédients en grammes, kilos, litres, centilitres ou millilitres.",
          "Allergènes réunis à partir des produits.",
          "Photo du dressage pour que chaque assiette sorte pareille.",
          "Fiches rangées par catégorie de votre carte.",
        ],
      },
      {
        h2: "Relié au reste du restaurant",
        paragraphs: [
          "Les mêmes produits servent aux commandes, aux réceptions et aux inventaires : vous ne saisissez rien deux fois. Le chef retrouve ses fiches sur la tablette de la cuisine.",
        ],
      },
    ],
    faq: [
      { q: "Les fiches techniques sont-elles gratuites ?", a: "Oui, comme tout ALTAIR, sans limite de fiches." },
      {
        q: "Le coût se met-il à jour quand les prix changent ?",
        a: "Le coût par portion s'appuie sur les prix d'achat de vos produits dans ALTAIR.",
      },
    ],
  },
];

export const guideBySlug = (slug: string) => GUIDES.find((g) => g.slug === slug);
export const guidePath = (slug: string) => `/decouvrir/solutions/${slug}`;
