/**
 * Pages « Solutions » du site public (v0.341, référencement) : une page par besoin que les restaurateurs tapent dans
 * Google (« logiciel HACCP restaurant », « pointeuse restaurant », « planning restaurant »…).
 *
 * RÈGLES : chaque phrase décrit une fonction déjà décrite dans `catalog.ts` (vérifiée dans l'application) ou un repère
 * réglementaire général dont la référence est citée. Aucun chiffre d'utilisateurs, aucun avis client, aucun nom de
 * restaurant. ALTAIR ne revendique aucune certification. Les modules masqués restent « Bientôt ».
 */
import type { ModuleSlug, Shot } from "./catalog";
import { frDeep } from "./typo";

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
  /** Capture montrée sous le titre (ordinateur ; sa jumelle téléphone prend le relais sur petit écran). */
  shot: Shot;
  /** Page générale : le second bouton mène à tous les modules, pas à un seul. */
  allModules?: boolean;
  /** `shot` : l'écran dont parle la partie, montré dessous (tour 36). */
  sections: { h2: string; paragraphs: string[]; bullets?: string[]; shot?: Shot }[];
  faq: { q: string; a: string }[];
}

export const GUIDES: Guide[] = frDeep<Guide[]>([
  {
    slug: "logiciel-restaurant",
    label: "Logiciel de restaurant tout-en-un",
    module: "haccp",
    shot: {
      src: "/site/accueil-d.webp",
      alt: "Accueil d'ALTAIR : l'essentiel du jour, les chiffres clés, l'équipe et l'hygiène sur un seul écran",
    },
    allModules: true,
    metaTitle: "Logiciel de restaurant tout-en-un : HACCP, planning",
    metaDescription:
      "Logiciel de restaurant tout-en-un : HACCP, planning, pointeuse, commandes, inventaires, fiches techniques et avis Google, sur ordinateur, tablette et téléphone.",
    eyebrow: "Logiciel de restaurant tout-en-un",
    h1: "Un logiciel de restaurant complet. Un seul système.",
    lead: "ALTAIR réunit l'hygiène, l'équipe, les achats et la communication de votre restaurant dans un seul logiciel, sur ordinateur, tablette et téléphone. Essai gratuit.",
    sections: [
      {
        h2: "Pourquoi un logiciel de restaurant tout-en-un ?",
        paragraphs: [
          "Un restaurant jongle souvent entre un logiciel pour l'HACCP, un autre pour le planning, un troisième pour la pointeuse, un autre encore pour les commandes et les stocks. Autant d'outils, d'accès et de façons de faire à apprendre.",
          "ALTAIR a été imaginé par un restaurateur pour que chaque établissement, même le plus petit, ait ces outils au même endroit, avec les mêmes gestes partout. Les modules ouverts aux membres et les mises à jour arrivent dans le même compte.",
        ],
      },
      {
        h2: "Ce que contient ALTAIR aujourd'hui",
        shot: { src: "/site/planning-d.webp", alt: "Planning de la semaine dans ALTAIR" },
        paragraphs: [
          "Vous choisissez les modules dont vous avez besoin à la première connexion, et vous en ajoutez d'autres quand vous voulez.",
        ],
        bullets: [
          "HACCP : relevés de température, contrôle à réception, plan de nettoyage, traçabilité par photo d'étiquette, étiquettes de date limite, accès en lecture seule pour l'inspecteur.",
          "RH & Planning : planning de la semaine par glisser-déposer, pointeuse sur tablette avec signature, fiches salariés, contrats, congés, registre unique du personnel, export mensuel pour le comptable.",
          "Achats : commandes fournisseurs avec bon de commande envoyé par e-mail, réception sur tablette, demandes d'avoir, inventaires chiffrés, fiches techniques et coût par portion.",
          "Marketing : avis et fiche Google, Instagram et Facebook, newsletter, carte de fidélité, menus et affiches rangés.",
          "Finance, avec votre compte Pennylane : bénéfice avant et après impôt, factures rapprochées des commandes, échéances et trésorerie.",
          "Administratif : documents et échéances, un dossier par contrôle à donner par QR code, affichage obligatoire prêt à imprimer.",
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
        q: "Existe-t-il un logiciel de restaurant vraiment complet ?",
        a: "Oui : ALTAIR réunit HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques et avis Google dans un seul compte, sur ordinateur, tablette et téléphone.",
      },
      {
        q: "Puis-je n'utiliser qu'un seul module ?",
        a: "Oui. Vous pouvez n'utiliser que l'HACCP, ou seulement les commandes, et ajouter d'autres modules plus tard.",
      },
      {
        q: "ALTAIR convient-il à un petit restaurant ?",
        a: "Oui. ALTAIR a justement été pensé pour les petits établissements qui n'ont pas le temps de jongler entre plusieurs logiciels. Il convient aussi aux groupes de plusieurs restaurants.",
      },
    ],
  },
  {
    slug: "logiciel-haccp-restaurant",
    label: "Logiciel HACCP",
    module: "haccp",
    shot: { src: "/site/haccp_releves-d.webp", alt: "Saisie des relevés de température par équipement" },
    metaTitle: "Logiciel HACCP pour restaurant, sur tablette",
    metaDescription:
      "HACCP sur tablette : températures, refroidissement, réceptions, nettoyage, traçabilité par photo et dossier prêt pour le contrôle sanitaire.",
    eyebrow: "Logiciel HACCP pour restaurant",
    h1: "Votre plan de maîtrise sanitaire, sans classeur.",
    lead: "Le module HACCP d'ALTAIR remplace les classeurs de la cuisine par une tablette : chaque relevé prend quelques secondes, l'heure est notée toute seule, et le jour du contrôle le dossier est déjà prêt.",
    sections: [
      {
        h2: "Ce que la réglementation vous demande",
        paragraphs: [
          "Tout restaurant doit appliquer des procédures fondées sur les principes HACCP (règlement (CE) n° 852/2004) et pouvoir le démontrer : c'est le plan de maîtrise sanitaire. Concrètement, il faut enregistrer les températures, contrôler les livraisons, suivre le nettoyage et assurer la traçabilité des produits.",
          "Pour les plats cuisinés à l'avance, deux repères bien connus des cuisines : un refroidissement rapide de +63 °C à moins de +10 °C en moins de deux heures, et une remise en température à +63 °C en moins d'une heure. L'arrêté du 21 décembre 2009 les impose en restauration collective ; en restauration commerciale, ce sont les repères du guide de bonnes pratiques, sauf autre délai validé par votre analyse des dangers.",
        ],
      },
      {
        h2: "Ce que fait ALTAIR, geste par geste",
        paragraphs: [],
        bullets: [
          "Relevés de température : chaque équipement a sa plage, ALTAIR note l'heure et le nom de la personne et signale tout écart.",
          "Températures produit : refroidissement rapide et remise en température suivis pas à pas.",
          "Rappels de produits : les rappels officiels sont comparés chaque matin à ce que vous avez reçu.",
          "Contrôle à réception : la livraison attendue vient de votre bon de commande ; vous contrôlez la température, l'état et les quantités.",
          "Plan de nettoyage : les postes du jour selon leur fréquence, à cocher, avec une photo si vous le souhaitez.",
          "Traçabilité : ALTAIR lit le lot et la date limite sur la photo de l'étiquette quand ils sont lisibles ; vous vérifiez, et le produit se retrouve par son nom, son lot ou son fournisseur.",
          "Étiquettes : dates limites après ouverture et étiquettes de préparation, prêtes à imprimer.",
          "Huiles de friture et listes de contrôle tracées au même endroit.",
        ],
      },
      {
        h2: "Le jour du contrôle sanitaire",
        shot: {
          src: "/site/haccp_visite-d.webp",
          alt: "Visite blanche : ce qu'un inspecteur remarquerait, et où le corriger",
        },
        paragraphs: [
          "L'historique se retrouve par période et s'exporte vers Excel ; le dossier HACCP sort en PDF pour les dates choisies. Vous pouvez aussi remettre à l'inspecteur un accès en lecture seule, par lien ou QR code, sans compte ni papier.",
          "Chaque saisie garde son heure et sa signature, et ne peut plus être modifiée : une correction s'ajoute à l'historique, elle n'efface rien.",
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
        a: "Non : la réglementation impose de tenir et de pouvoir présenter vos enregistrements, pas d'utiliser un logiciel. Un logiciel évite les oublis, note l'heure de chaque relevé et rend le dossier consultable en quelques secondes.",
      },
      {
        q: "Suis-je prévenu quand un produit que j'ai reçu est rappelé ?",
        a: "Oui. ALTAIR lit chaque matin les rappels publiés par l'État sur RappelConso et les compare à vos produits : codes-barres, lots et étiquettes photographiées. Il dit si le produit est concerné ou à vérifier, et ouvre une action à traiter. La décision de le retirer reste la vôtre.",
      },
      {
        q: "Combien de personnes peuvent remplir l'HACCP ?",
        a: "Toute l'équipe, sans limite d'utilisateurs : sur la tablette de la cuisine, chacun touche son prénom avant de remplir.",
      },
      {
        q: "Faut-il une tablette particulière ?",
        a: "Non. Une tablette ou un téléphone récent avec un navigateur suffit. Le module s'installe comme une application, avec sa propre icône.",
      },
    ],
  },
  {
    slug: "planning-restaurant",
    label: "Planning restaurant",
    module: "rh-planning",
    shot: {
      src: "/site/planning-d.webp",
      alt: "Planning de la semaine dans ALTAIR : shifts par salarié, cuisine et salle",
    },
    metaTitle: "Planning restaurant : semaine, signature, export",
    metaDescription:
      "Planning de restaurant : semaine par glisser-déposer, repères HCR, publication et signature sur téléphone, export mensuel pour le comptable.",
    eyebrow: "Planning restaurant",
    h1: "Le planning de la semaine, en quelques minutes.",
    lead: "Vous glissez les shifts dans la grille, vous publiez, chaque salarié consulte et signe son planning sur son téléphone. En fin de mois, l'export part chez votre comptable. Sans tableur.",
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
          "L'application Mon planning montre à chacun ses shifts dès que la semaine est publiée.",
          "La pointeuse compare ensuite le prévu et le réel, jour par jour.",
          "Congés payés, absences et acomptes sont suivis sans tableur.",
        ],
      },
      {
        h2: "La fin de mois sans ressaisie",
        shot: { src: "/site/rh_fin_de_mois-d.webp", alt: "Fin de mois : heures et absences prêtes pour le comptable" },
        paragraphs: [
          "L'export mensuel réunit les heures, les absences et les variables du mois dans un document clair, prêt à transmettre au cabinet comptable. ALTAIR ne fait pas la paie : il vous évite de la préparer deux fois.",
        ],
      },
    ],
    faq: [
      {
        q: "Y a-t-il une limite de salariés ?",
        a: "Non, sans limite de salariés ni d'établissements.",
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
    shot: { src: "/site/pointeuse-d.webp", alt: "Pointeuse : heures prévues, pointées et écarts" },
    metaTitle: "Pointeuse restaurant sur tablette",
    metaDescription:
      "Pointeuse sur la tablette du restaurant, sans code à retenir : chaque pointage garde l'heure et une signature (photo au choix), comparés au planning.",
    eyebrow: "Pointeuse pour restaurant",
    h1: "Une pointeuse sur tablette. Sans badge, sans code.",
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
        shot: {
          src: "/site/rh_fin_de_mois-d.webp",
          alt: "Fin de mois : les heures de chacun, prêtes pour le comptable",
        },
        paragraphs: [],
        bullets: [
          "Sur la tablette de l'établissement, sans code à retenir : une signature, l'heure est enregistrée. La photo de contrôle se règle : jamais, au hasard ou à chaque pointage.",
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
        a: "Non. Une tablette avec un navigateur suffit : la pointeuse ALTAIR s'y installe comme une application.",
      },
      {
        q: "Faut-il un badge par salarié ?",
        a: "Non. Toute l'équipe pointe sur la même tablette, sans badge ni code à retenir.",
      },
      {
        q: "Un salarié peut-il pointer avec son téléphone ?",
        a: "Oui, si vous l'activez. Vous pouvez aussi régler une zone autour du restaurant : en dehors, le pointage est refusé. ALTAIR garde la distance, jamais sa position.",
      },
      {
        q: "Et si Internet coupe à l'heure du service ?",
        a: "La borne continue. Les pointages restent sur la tablette et partent au retour du réseau. Le responsable les accepte avant qu'ils comptent dans les heures.",
      },
      { q: "Combien de temps les photos sont-elles gardées ?", a: "Trente et un jours, puis elles sont effacées." },
    ],
  },
  {
    slug: "commande-fournisseurs-restaurant",
    label: "Commandes fournisseurs",
    module: "achats",
    shot: { src: "/site/achats_catalogue-d.webp", alt: "Commander dans ALTAIR : catalogue des produits et panier" },
    metaTitle: "Commandes fournisseurs du restaurant, sur téléphone",
    metaDescription:
      "Commandes fournisseurs sur téléphone ou tablette : franco, bon de commande PDF par e-mail, réception contrôlée, avoirs et inventaire chiffré.",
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
        shot: { src: "/site/stocks_inventaires-d.webp", alt: "Inventaires : comptage et valeur du stock" },
        paragraphs: [
          "L'inventaire se compte par zone et par famille, au téléphone ou sur tablette, à plusieurs en même temps. La valeur du stock est calculée à partir de vos prix d'achat.",
        ],
        bullets: [
          "Inventaire express : ALTAIR choisit les produits qui coûtent le plus, vous les comptez, les écarts ressortent tout de suite.",
          "Pertes et casse : le produit, la quantité et le motif, déclarés au moment où cela arrive.",
          "Stock minimum : vous fixez un seuil par produit, ALTAIR vous dit quoi commander.",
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
        q: "Y a-t-il une limite de fournisseurs ou de commandes ?",
        a: "Non, sans limite de fournisseurs ni de commandes.",
      },
    ],
  },
  {
    slug: "fiches-techniques-restaurant",
    label: "Fiches techniques et coût matière",
    module: "achats",
    shot: {
      src: "/site/fiches_techniques-d.webp",
      alt: "Fiche technique d'un plat : coût par portion, coût nourriture, ingrédients et allergènes",
    },
    metaTitle: "Fiches techniques : coût par portion et allergènes",
    metaDescription:
      "Fiches techniques : coût par portion calculé sur vos vrais prix d'achat, allergènes, photo du dressage, grammes, litres et centilitres.",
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
        h2: "Du coût au prix de vente",
        paragraphs: [
          "Vous indiquez la marge que vous voulez garder : ALTAIR donne le prix de vente conseillé, TVA comprise. C'est un repère pour décider, pas un résultat comptable.",
        ],
      },
      {
        h2: "En cuisine, la recette au bon nombre de portions",
        paragraphs: [
          "La fiche de fabrication recalcule les quantités pour le nombre de portions à produire. Le cuisinier coche chaque ingrédient pesé et chaque étape faite.",
          "En salle, le tableau des allergènes se remplit avec vos fiches et s'imprime. Vous pouvez aussi l'ouvrir à vos clients sur leur téléphone.",
        ],
      },
      {
        h2: "Relié au reste du restaurant",
        shot: {
          src: "/site/achats_catalogue-d.webp",
          alt: "Catalogue des produits dans ALTAIR : les mêmes que dans vos fiches",
        },
        paragraphs: [
          "Les mêmes produits servent aux commandes, aux réceptions et aux inventaires : vous ne saisissez rien deux fois. Le chef retrouve ses fiches sur la tablette de la cuisine.",
        ],
      },
    ],
    faq: [
      {
        q: "ALTAIR propose-t-il un prix de vente ?",
        a: "Oui. Vous choisissez votre marge brute minimum et ALTAIR calcule le prix conseillé TTC. Il s'affiche quand tous les ingrédients ont un prix. C'est vous qui décidez du prix de la carte.",
      },
      { q: "Y a-t-il une limite de fiches techniques ?", a: "Non, sans limite de fiches." },
      {
        q: "Le coût se met-il à jour quand les prix changent ?",
        a: "Oui. Le coût par portion suit le dernier prix connu de chaque produit : votre dernier achat, sinon votre catalogue. Un prix absent s'affiche « Donnée manquante ».",
      },
    ],
  },
]);

export const guideBySlug = (slug: string) => GUIDES.find((g) => g.slug === slug);
export const guidePath = (slug: string) => `/decouvrir/solutions/${slug}`;
