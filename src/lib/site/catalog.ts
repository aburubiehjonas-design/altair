/**
 * Contenu du site public (v0.310) : univers des modules, métiers, questions fréquentes, sécurité.
 *
 * RÈGLE : seul ce qui est EN SERVICE pour les membres est décrit comme disponible (packs HACCP, RH & Planning, Achats,
 * Marketing, Finance et l'administration multi-établissements, cf. src/lib/modules/packs.ts). Les modules masqués par le porteur
 * figurent dans `COMING_SOON` avec la mention « Bientôt » (décision du 10/12/2026) et ne sont jamais comptés dans une
 * économie. Aucun témoignage, aucune statistique d'usage, aucun nom de client.
 */
import type { CategoryId } from "./competitors";
import { storesSentence } from "@/lib/site/stores";

export type ModuleSlug = "haccp" | "rh-planning" | "achats" | "marketing" | "finance" | "multi-etablissements";

export interface Shot {
  src: string;
  alt: string;
}
export interface SiteModule {
  slug: ModuleSlug;
  name: string;
  /** Jeton de couleur de la catégorie (globals.css, --mod-*). */
  color: string;
  soft: string;
  icon: "ShieldCheck" | "CalendarRange" | "PackageSearch" | "Megaphone" | "Wallet" | "Building2";
  tagline: string;
  /** Balise <title> de la page du module (référencement, v0.341) : le besoin cherché sur Google en tête. */
  seoTitle: string;
  /** Balise meta description (≤ 160 caractères, audit SV-13). */
  seoDescription: string;
  title: string;
  intro: string;
  /** Captures RÉELLES de l'application (organisation de démonstration, données fictives). */
  shots: { desktop: Shot; tablet?: Shot; phone: Shot; extra: Shot[] };
  problems: string[];
  features: { title: string; text: string }[];
  useCases: { who: string; text: string }[];
  /** Situations de terrain (v0.320). Chaque phrase décrit une fonction vérifiée dans l'application. */
  moments?: { title: string; text: string }[];
  benefits: string[];
  replaces: CategoryId[];
  apps?: string[];
}

const shot = (name: string, device: "d" | "t" | "m", alt: string): Shot => ({
  src: `/site/${name}-${device}.webp`,
  alt,
});

export const MODULES: SiteModule[] = [
  {
    slug: "haccp",
    name: "HACCP",
    color: "var(--mod-haccp)",
    soft: "var(--mod-haccp-soft)",
    icon: "ShieldCheck",
    tagline: "L'hygiène, sans classeur.",
    seoTitle: "Logiciel HACCP gratuit : températures, traçabilité",
    seoDescription:
      "Températures, réceptions, nettoyage et traçabilité sur la tablette de la cuisine : vert c'est fait, rouge c'est à faire. Dossier prêt le jour du contrôle.",
    title: "Votre plan de maîtrise sanitaire tient dans une tablette.",
    intro:
      "Températures, réceptions, nettoyage, traçabilité : chaque geste se fait en quelques secondes sur la tablette de la cuisine. Vert, c'est fait. Rouge, c'est à faire. Le jour du contrôle, tout est déjà prêt.",
    shots: {
      desktop: shot(
        "haccp",
        "d",
        "Tableau de bord HACCP du jour dans ALTAIR : progression des tâches et tuiles Températures, Réception, Nettoyage, Traçabilité",
      ),
      tablet: shot("haccp_releves", "t", "Relevés de température dans ALTAIR sur tablette"),
      phone: shot("haccp", "m", "HACCP du jour dans ALTAIR sur téléphone"),
      extra: [
        shot("haccp_releves", "d", "Saisie des relevés de température par équipement"),
        shot("haccp_nettoyage", "d", "Plan de nettoyage du jour, poste par poste"),
        shot("haccp_tracabilite", "d", "Traçabilité : photo de l'étiquette, lot, date limite et allergènes"),
      ],
    },
    problems: [
      "Des classeurs papier que personne ne remplit à l'heure.",
      "Un contrôle sanitaire préparé dans l'urgence.",
      "Une application HACCP payée chaque mois, par établissement.",
    ],
    features: [
      {
        title: "Relevés de température",
        text: "Chaque équipement a sa plage. Vous saisissez la valeur, ALTAIR note l'heure et votre nom, et signale tout écart.",
      },
      { title: "Températures produit", text: "Refroidissement rapide et remise en température suivis pas à pas." },
      {
        title: "Contrôle à réception",
        text: "La livraison attendue vient de votre bon de commande : vous contrôlez température, état et quantités.",
      },
      {
        title: "Plan de nettoyage",
        text: "Les postes du jour selon leur fréquence. Vous cochez, vous ajoutez une photo si vous le souhaitez.",
      },
      {
        title: "Traçabilité",
        text: "Une photo de l'étiquette suffit : lot, date limite et allergènes sont retrouvés en quelques secondes en cas d'alerte.",
      },
      { title: "Étiquettes", text: "Dates limites après ouverture et étiquettes de préparation, prêtes à imprimer." },
      {
        title: "Huiles de friture et listes de contrôle",
        text: "Changements d'huile, ouvertures et fermetures : tout est tracé au même endroit.",
      },
      {
        title: "Historique et dossier de contrôle",
        text: "Recherche par jour, export, et un accès en lecture seule à remettre à l'inspecteur par lien ou QR code.",
      },
      {
        title: "Enregistrements inaltérables",
        text: "Chaque saisie est horodatée, signée et ne peut plus être modifiée : une correction s'ajoute, elle n'efface rien.",
      },
    ],
    useCases: [
      {
        who: "Le matin en cuisine",
        text: "Le second ouvre la tablette : elle montre directement ce qu'il reste à relever. Deux minutes, et la tuile passe au vert.",
      },
      {
        who: "À la livraison",
        text: "Le cuisinier contrôle la réception depuis la commande passée la veille, sans rien ressaisir.",
      },
      {
        who: "Le jour du contrôle",
        text: "Le gérant ouvre un accès en lecture seule : l'inspecteur consulte l'historique sans compte ni papier.",
      },
    ],
    // Vérifié dans l'application le 11/12/2026 : file hors ligne des tournées de température (`src/lib/haccp/offline-queue`),
    // aucun plafond de membres, dossier PDF scellé par période et export Excel de l'historique, photo jointe à la
    // réception, à l'étiquette (traçabilité) et au nettoyage.
    moments: [
      {
        title: "En plein coup de feu",
        text: "Entre la mise en place et le service, personne n'a le temps d'ouvrir un classeur. Un relevé prend quelques secondes sur la tablette ou le téléphone. Si le réseau coupe pendant la tournée des températures, les relevés restent sur l'appareil et partent dès qu'il revient.",
      },
      {
        title: "Une équipe qui change",
        text: "Extras, saisonniers, nouveaux commis : l'écran montre ce qu'il reste à faire et signale tout écart. Vous ajoutez autant de personnes que vous voulez, sans limite ni supplément.",
      },
      {
        title: "Un contrôle à l'improviste",
        text: "L'inspecteur demande les relevés du mois dernier ? L'historique se retrouve par période, s'exporte vers Excel, et le dossier HACCP sort en PDF pour les dates choisies.",
      },
      {
        title: "Les papiers qui s'entassent",
        text: "Une photo à la réception d'une livraison, une photo de l'étiquette d'un produit : elle est rangée avec l'enregistrement concerné, et se retrouve en quelques secondes.",
      },
    ],
    benefits: [
      "Zéro papier en cuisine",
      "Une tablette qui s'ouvre directement sur l'HACCP",
      "Un historique complet, consultable à tout moment",
    ],
    replaces: ["haccp"],
    apps: ["HACCP"],
  },
  {
    slug: "rh-planning",
    name: "RH & Planning",
    color: "var(--mod-rh)",
    soft: "var(--mod-rh-soft)",
    icon: "CalendarRange",
    tagline: "Votre équipe, d'un seul regard.",
    seoTitle: "Planning et pointeuse restaurant gratuits",
    seoDescription:
      "Planning de la semaine, pointeuse sur tablette, salariés, contrats et congés, export mensuel pour le comptable : la gestion d'équipe du restaurant, gratuite.",
    title: "Le planning se construit à la main. Tout le reste suit.",
    intro:
      "Vous glissez les shifts dans la semaine, vous publiez, l'équipe signe. La pointeuse compare le prévu et le réel, et l'export du mois part chez votre comptable. ALTAIR ne fait pas la paie : il vous évite de la préparer deux fois.",
    shots: {
      desktop: shot("planning", "d", "Planning de la semaine dans ALTAIR : shifts par salarié, cuisine et salle"),
      tablet: shot("pointeuse", "t", "Pointeuse ALTAIR : présents, pauses et points d'attention"),
      phone: shot("rh", "m", "Suivi RH dans ALTAIR sur téléphone"),
      extra: [
        shot("pointeuse", "d", "Pointeuse : heures prévues, pointées et écarts"),
        shot("equipe", "d", "Équipe : collaborateurs, rôles et rattachements"),
        shot("rh", "d", "RH à surveiller : contrats, congés, bande d'heures"),
      ],
    },
    problems: [
      "Un planning refait chaque semaine sur un tableur.",
      "Des heures recopiées à la main pour le comptable.",
      "Un abonnement de planning facturé par établissement, plus la pointeuse.",
    ],
    features: [
      {
        title: "Grille de la semaine",
        text: "Glissez un shift pour le déplacer ou le dupliquer. Repos, absences et notes du jour sur la même grille.",
      },
      {
        title: "Repères de la convention HCR",
        text: "ALTAIR signale les repos et amplitudes à surveiller. Il informe, il ne vous bloque pas.",
      },
      {
        title: "Publication et signature",
        text: "Vous publiez la semaine, chaque salarié la consulte et la signe depuis son téléphone.",
      },
      {
        title: "Pointeuse avec photo et signature",
        text: "Sur la tablette de l'établissement, sans code à retenir : une photo, une signature, l'heure est enregistrée.",
      },
      {
        title: "Émargement",
        text: "La feuille des heures pointées, jour par jour, avec les écarts par rapport au planning.",
      },
      {
        title: "Fiche salarié et contrats",
        text: "Contrat, mutuelle, transport, documents : le dossier de chacun au même endroit, avec signature en ligne.",
      },
      { title: "Congés et compteurs", text: "Congés payés, absences et acomptes suivis sans tableur." },
      { title: "Registre unique du personnel", text: "Tenu à jour à partir des fiches, exportable." },
      {
        title: "Export mensuel pour le comptable",
        text: "Heures, absences et variables du mois dans un document clair, prêt à transmettre.",
      },
      {
        title: "Application Mon planning",
        text: "Chaque salarié installe son planning sur son téléphone et ne voit que le sien.",
      },
    ],
    useCases: [
      {
        who: "Le dimanche soir",
        text: "Le directeur duplique la semaine type, ajuste trois shifts et publie. L'équipe reçoit son planning.",
      },
      { who: "À la prise de poste", text: "Le serveur pointe sur la tablette : photo, signature, c'est fait." },
      {
        who: "En fin de mois",
        text: "Le gérant télécharge l'export et l'envoie au cabinet comptable, sans recopier une seule heure.",
      },
    ],
    benefits: [
      "Un planning lisible par toute l'équipe",
      "Des heures pointées, pas déclarées",
      "Un export propre pour la paie",
    ],
    replaces: ["planning", "pointeuse"],
    apps: ["Planning", "Pointeuse", "Mon planning"],
  },
  {
    slug: "achats",
    name: "Achats",
    color: "var(--mod-achats)",
    soft: "var(--mod-achats-soft)",
    icon: "PackageSearch",
    tagline: "Commander. Recevoir. Compter.",
    seoTitle: "Commandes, stocks et fiches techniques gratuits",
    seoDescription:
      "Commandes fournisseurs par e-mail, réceptions contrôlées, inventaires chiffrés et fiches techniques au vrai coût, sur téléphone et tablette. Gratuit, à vie.",
    title: "De la commande à l'inventaire, sans ressaisie.",
    intro:
      "Vous commandez depuis le catalogue de vos fournisseurs, le bon de commande part par e-mail, la livraison se contrôle sur tablette et l'inventaire se chiffre tout seul. Et parce qu'ALTAIR se construit pour l'entraide, la base de produits est commune à tous les membres.",
    shots: {
      desktop: shot("achats_catalogue", "d", "Commander dans ALTAIR : catalogue des produits et panier"),
      tablet: shot("stocks_inventaires", "t", "Inventaires dans ALTAIR sur tablette"),
      phone: shot("achats_catalogue", "m", "Commander dans ALTAIR sur téléphone"),
      extra: [shot("stocks_inventaires", "d", "Inventaires : comptage et valeur du stock")],
    },
    problems: [
      "Des commandes passées par téléphone, sans trace.",
      "Des erreurs de livraison découvertes trop tard.",
      "Un coût matière estimé de tête.",
    ],
    features: [
      {
        title: "Commander",
        text: "Le catalogue par fournisseur, les jours de livraison, le franco et les frais de port : le panier vous dit quand la commande peut partir.",
      },
      {
        title: "Bon de commande par e-mail",
        text: "À la validation, le fournisseur reçoit un bon de commande en PDF. La commande devient une livraison attendue.",
      },
      {
        title: "Réception sur tablette",
        text: "Vous pointez les quantités reçues, la température et l'état. Les écarts sont notés ligne par ligne.",
      },
      {
        title: "Demandes d'avoir",
        text: "Manquant, abîmé, erreur de prix : la demande d'avoir se prépare à partir de la réception.",
      },
      {
        title: "Inventaires",
        text: "Comptage par zone et par famille, au téléphone ou sur tablette. La valeur du stock est calculée.",
      },
      {
        title: "Fiches techniques",
        text: "Composez un plat à partir de vos produits : coût par portion, allergènes et photo du dressage.",
      },
      { title: "Commandes récurrentes", text: "La commande du mardi se prépare seule ; vous n'avez qu'à vérifier." },
      {
        title: "Base Achats commune",
        text: "Produits, références et conditions de livraison partagés entre les membres : chaque nouveau restaurant démarre avec un catalogue déjà rempli.",
      },
    ],
    useCases: [
      {
        who: "Après le service",
        text: "Le chef passe la commande du lendemain depuis son téléphone, en trois minutes.",
      },
      {
        who: "À la réception",
        text: "Le commis compare la livraison à la commande sur la tablette et signale le carton manquant.",
      },
      {
        who: "En fin de mois",
        text: "L'inventaire se compte à deux, sur deux téléphones, et se chiffre immédiatement.",
      },
    ],
    benefits: [
      "Une trace écrite de chaque commande",
      "Des litiges fournisseurs documentés",
      "Un coût matière fondé sur vos vrais prix",
    ],
    replaces: ["achats"],
    apps: ["Achats"],
  },
  {
    slug: "marketing",
    name: "Marketing",
    color: "var(--mod-marketing)",
    soft: "var(--mod-marketing-soft)",
    icon: "Megaphone",
    tagline: "Faites-vous voir. Faites-vous choisir.",
    seoTitle: "Avis Google, réseaux, newsletter et fidélité",
    seoDescription:
      "Réponses aux avis Google, fiche Google, Instagram et Facebook, newsletter avec consentement et carte de fidélité Apple et Google Wallet, gratuits.",
    title: "Vos avis, votre fiche Google et vos clients, sans agence.",
    // Audit du site vitrine SV-05 (v0.585) : aligné sur le pack Marketing (src/lib/modules/packs.ts), newsletter v0.570 et
    // cartes de fidélité v0.571 comprises. Ma carte, Affichage et le Calendrier ne reviennent pas (décision du 16/12/2026).
    intro:
      "Vos avis Google se suivent et se répondent au même endroit, votre fiche et vos actualités Google se gèrent depuis ALTAIR, vos clients reçoivent votre newsletter et leur carte de fidélité, et vos menus et affiches finis restent rangés.",
    shots: {
      desktop: shot("reputation", "d", "Réputation : note moyenne, avis à traiter et répartition"),
      tablet: shot("reputation", "t", "Avis clients dans ALTAIR sur tablette"),
      phone: shot("reputation", "m", "Avis clients dans ALTAIR sur téléphone"),
      extra: [],
    },
    problems: [
      "Des avis Google laissés sans réponse.",
      "Une fiche Google pas à jour.",
      "Des clients fidèles qu'on ne recontacte jamais.",
    ],
    features: [
      {
        title: "Avis Google",
        text: "Note moyenne, avis à traiter et réponses préparées, publiées automatiquement si vous l'activez, note par note.",
      },
      {
        title: "Fiche, actualités et réservations Google",
        text: "Une fois votre compte Google relié : votre fiche, vos actualités, et les réservations faites depuis le bouton Réserver de Google.",
      },
      {
        title: "Instagram et Facebook",
        text: "Une fois votre page reliée : vos publications et leurs statistiques depuis ALTAIR.",
      },
      {
        title: "Clients et newsletter",
        text: "Le fichier de vos clients, avec leur accord, et votre newsletter. Ouvertures et clics mesurés seulement pour ceux qui l'ont accepté.",
      },
      {
        title: "Carte de fidélité",
        text: "Une carte à tampons, que vos clients ajoutent dans Apple Wallet ou Google Wallet.",
      },
      {
        title: "Mes fichiers",
        text: "Vos menus, affiches et visuels d'événement finis, déposés en PDF ou en image, rangés et prêts à réimprimer.",
      },
    ],
    useCases: [
      { who: "Chaque lundi", text: "Le manager répond aux avis de la semaine depuis un seul écran." },
      {
        who: "Avant un événement",
        text: "La directrice envoie la newsletter du brunch et retrouve l'affiche de l'an dernier pour la réimprimer.",
      },
    ],
    benefits: ["Aucun avis oublié", "Une fiche Google à jour", "Des clients qui reviennent"],
    replaces: ["avis"],
  },
  {
    // Audit du site vitrine SV-01 (v0.585) : le pack Finance est ouvert aux membres (src/lib/modules/packs.ts) ; chaque
    // phrase ci-dessous décrit un écran vérifié dans l'application (Mon argent, Bénéfice, Factures, À payer, Trésorerie,
    // Charges fixes). Pennylane reste la comptabilité officielle ; ALTAIR ne paie rien et ne remplace pas l'expert-comptable.
    slug: "finance",
    name: "Finance",
    color: "var(--mod-finance)",
    soft: "var(--mod-finance-soft)",
    icon: "Wallet",
    tagline: "Votre argent, en clair. Avec Pennylane.",
    seoTitle: "Bénéfice et trésorerie du restaurant avec Pennylane",
    seoDescription:
      "Bénéfice, factures rapprochées, À payer et trésorerie du restaurant, lus dans Pennylane qui reste votre comptabilité officielle. Gratuit, sans saisie.",
    title: "Ce que vous gagnez, ce que vous devez, en un coup d'œil.",
    intro:
      "Reliez votre compte Pennylane : vos factures fournisseurs sont rapprochées de vos commandes, ce qu'il faut payer est rangé par échéance, et votre bénéfice avant et après impôt s'affiche en clair. Pennylane reste votre comptabilité officielle.",
    shots: {
      desktop: shot("finance", "d", "Mon argent dans ALTAIR : chiffre d'affaires, bénéfice avant et après impôt"),
      tablet: shot("finance", "t", "Mon argent dans ALTAIR sur tablette"),
      phone: shot("finance", "m", "Mon argent dans ALTAIR sur téléphone"),
      extra: [shot("finance_benefice", "d", "Bénéfice avant et après impôt, comparé à l'an dernier")],
    },
    problems: [
      "Le bénéfice du mois connu seulement au bilan.",
      "Des factures payées sans les comparer à la commande.",
      "Des échéances fournisseurs suivies de tête.",
    ],
    features: [
      {
        title: "Mon argent",
        text: "Chiffre d'affaires, bénéfice avant et après impôt, masse salariale et coût d'achat, comparés à l'an dernier.",
      },
      {
        title: "Factures reliées",
        text: "Chaque facture Pennylane rapprochée de sa commande et de sa livraison : les écarts et l'argent à récupérer ressortent.",
      },
      {
        title: "À payer",
        text: "Vos factures fournisseurs par échéance : en retard, cette semaine, bloquées. Le paiement se fait dans Pennylane.",
      },
      {
        title: "Trésorerie et charges fixes",
        text: "Le solde lu dans Pennylane, et le bail, l'énergie ou l'assurance reconnus tout seuls ; vous complétez seulement ce qui manque.",
      },
    ],
    useCases: [
      { who: "Le lundi matin", text: "Le gérant regarde ce qu'il reste après impôt sur le mois en cours." },
      {
        who: "À réception d'une facture",
        text: "La comptable voit tout de suite si elle correspond à la commande et à la livraison.",
      },
    ],
    benefits: ["Un bénéfice lisible chaque jour", "Aucune facture payée à l'aveugle", "Rien à ressaisir"],
    replaces: [],
  },
  {
    slug: "multi-etablissements",
    name: "Multi-établissements",
    color: "var(--mod-pilotage)",
    soft: "var(--mod-pilotage-soft)",
    icon: "Building2",
    tagline: "Un restaurant ou plusieurs. La même interface.",
    seoTitle: "Multi-établissements pour groupes de restaurants",
    seoDescription:
      "Plusieurs sociétés et restaurants dans un seul compte : rôles par module, accès par établissement, journal d'audit et vue d'ensemble du groupe. Gratuit.",
    title: "Votre groupe, organisé comme il existe vraiment.",
    intro:
      "Sociétés, participations, établissements : ALTAIR reprend la structure de votre groupe. Chaque membre voit ses établissements, avec un rôle par module. Tout ce qui est modifié est écrit dans un journal.",
    shots: {
      desktop: shot(
        "administration",
        "d",
        "Structure et administration dans ALTAIR : sociétés, participations et établissements",
      ),
      tablet: shot("equipe", "t", "Équipe par établissement dans ALTAIR sur tablette"),
      phone: shot("administration", "m", "Structure du groupe dans ALTAIR sur téléphone"),
      extra: [shot("equipe", "d", "Collaborateurs et rattachements par établissement")],
    },
    problems: [
      "Un compte par restaurant, et autant de mots de passe.",
      "Aucune vue d'ensemble des procédures suivies sur chaque site.",
      "Des accès trop larges, faute de réglage fin.",
    ],
    features: [
      {
        title: "Sociétés et établissements",
        text: "Plusieurs sociétés, leurs participations et leurs établissements dans un seul compte. Le numéro SIRET remplit la fiche.",
      },
      {
        title: "Un sélecteur d'établissement partout",
        text: "HACCP, planning, commandes, inventaires : chaque écran se filtre sur un site en un geste.",
      },
      {
        title: "Rôles par module",
        text: "Lecture ou modification, module par module : HACCP, RH, Achats. Un membre peut être limité à certains établissements.",
      },
      {
        title: "Journal d'audit",
        text: "Qui a fait quoi, quand : chaque écriture est consignée dans un journal qui ne se modifie pas.",
      },
      {
        title: "Données cloisonnées",
        text: "Les données d'une organisation sont isolées des autres jusque dans la base de données.",
      },
      {
        title: "Tablettes par établissement",
        text: "Chaque site a ses tablettes appairées, qui s'ouvrent directement sur son HACCP ou sa pointeuse.",
      },
    ],
    useCases: [
      {
        who: "À l'ouverture d'un site",
        text: "Le responsable de groupe crée l'établissement, invite le directeur et lui donne les modules dont il a besoin.",
      },
      {
        who: "En tournée",
        text: "Le directeur d'exploitation passe d'un restaurant à l'autre et consulte l'HACCP du jour de chacun.",
      },
      {
        who: "En cas de doute",
        text: "Le dirigeant ouvre le journal d'audit et retrouve la modification en question.",
      },
    ],
    benefits: [
      "Une seule connexion pour tout le groupe",
      "Des droits ajustés à chaque fonction",
      "Une trace de chaque modification",
    ],
    replaces: [],
  },
];

export const moduleBySlug = (slug: string) => MODULES.find((m) => m.slug === slug);

/** Modules existants mais pas encore ouverts aux membres : toujours présentés avec « Bientôt ». */
export const COMING_SOON: { name: string; text: string }[] = [
  { name: "Pilotage", text: "Tableau de bord, alertes et rapports programmés." },
  { name: "Réservations", text: "Agenda et plan de salle (la réservation en ligne est déjà dans Marketing)." },
  { name: "Service du jour", text: "Le déroulé du service, sans papier." },
  { name: "Maintenance", text: "Équipements, pannes et interventions." },
  { name: "Documents", text: "Le coffre des documents de l'entreprise." },
  { name: "Automatisations", text: "Les tâches répétitives lancées à votre place." },
  { name: "Caisse", text: "La liaison avec votre caisse, pour un chiffre d'affaires lu tout seul." },
];

/**
 * Applications installables (SITE-06) : les mêmes 5 que sur l'App Store et Google Play (`STORE_APPS`), dans le même ordre,
 * pour qu'il n'y ait qu'une seule liste sur le site.
 */
export const APPS: { name: string; text: string; icon: string }[] = [
  {
    name: "HACCP",
    text: "Les relevés du jour, sur la tablette de la cuisine ou au téléphone.",
    icon: "/brand/apps/store/haccp-144.webp",
  },
  {
    name: "Planning",
    text: "La semaine de l'équipe pour les responsables, et son planning pour chaque salarié.",
    icon: "/brand/apps/store/planning-144.webp",
  },
  {
    name: "Marketing",
    text: "Avis Google, Instagram, Facebook et Mes fichiers.",
    icon: "/brand/apps/store/marketing-144.webp",
  },
  { name: "Pointeuse", text: "La borne de pointage de l'établissement.", icon: "/brand/apps/store/pointeuse-144.webp" },
  {
    name: "Commande",
    text: "Commander, réceptionner et compter l'inventaire.",
    icon: "/brand/apps/store/commande-144.webp",
  },
];

export type RoleGroup = "Direction" | "Salle et cuisine" | "Gestion" | "Groupe";
export interface SiteRole {
  id: string;
  label: string;
  group: RoleGroup;
  headline: string;
  /** Ce que le métier fait concrètement dans ALTAIR, avec le module concerné. */
  day: { module: ModuleSlug; text: string }[];
}

export const ROLES: SiteRole[] = [
  {
    id: "patron",
    label: "Patron de restaurant",
    group: "Direction",
    headline: "Vous gardez la main sur tout, sans tout faire vous-même.",
    day: [
      {
        module: "rh-planning",
        text: "Vous publiez le planning de la semaine et suivez les heures réellement pointées.",
      },
      { module: "haccp", text: "Vous voyez d'un coup d'œil si les relevés du jour sont faits." },
      { module: "achats", text: "Vous validez les commandes et gardez une trace de chaque livraison." },
      { module: "marketing", text: "Vous répondez à vos avis Google et retrouvez vos menus dans Mes fichiers." },
    ],
  },
  {
    id: "gerant",
    label: "Gérant",
    group: "Direction",
    headline: "Un seul outil à ouvrir le matin.",
    day: [
      { module: "haccp", text: "Les tâches d'hygiène en retard apparaissent en rouge." },
      { module: "rh-planning", text: "Les absences, les congés et les contrats à surveiller sont listés pour vous." },
      { module: "achats", text: "Les livraisons attendues et les demandes d'avoir sont au même endroit." },
    ],
  },
  {
    id: "dg",
    label: "Directeur général",
    group: "Direction",
    headline: "La structure du groupe, et qui a accès à quoi.",
    day: [
      { module: "multi-etablissements", text: "Sociétés, participations et établissements dans un seul compte." },
      { module: "multi-etablissements", text: "Un rôle par module et par établissement pour chaque membre." },
      { module: "multi-etablissements", text: "Un journal d'audit de toutes les modifications." },
    ],
  },
  {
    id: "dex",
    label: "Directeur d'exploitation",
    group: "Direction",
    headline: "Chaque site, de n'importe où.",
    day: [
      { module: "haccp", text: "Vous consultez l'HACCP du jour de chaque établissement." },
      { module: "rh-planning", text: "Vous comparez le planning prévu et les heures pointées, site par site." },
      { module: "achats", text: "Vous suivez commandes, réceptions et inventaires de chaque cuisine." },
    ],
  },
  {
    id: "directeur",
    label: "Directeur de restaurant",
    group: "Direction",
    headline: "Votre semaine se prépare en quelques minutes.",
    day: [
      { module: "rh-planning", text: "Vous dupliquez la semaine type, ajustez et publiez." },
      { module: "rh-planning", text: "L'émargement vous montre les retards et les écarts." },
      { module: "marketing", text: "Vous programmez la publication de la semaine à partir d'une photo." },
    ],
  },
  {
    id: "rrh",
    label: "Responsable des ressources humaines",
    group: "Gestion",
    headline: "Les dossiers du personnel, enfin rangés.",
    day: [
      { module: "rh-planning", text: "Fiche salarié, contrat, mutuelle, transport et documents au même endroit." },
      { module: "rh-planning", text: "Contrats signés en ligne et registre unique du personnel à jour." },
      { module: "rh-planning", text: "Congés, absences et acomptes suivis par compteur." },
    ],
  },
  {
    id: "manager",
    label: "Manager",
    group: "Salle et cuisine",
    headline: "Vous savez qui est là, et ce qui reste à faire.",
    day: [
      { module: "rh-planning", text: "La pointeuse affiche les présents, les pauses et les retards." },
      { module: "haccp", text: "Vous suivez les listes de contrôle du service." },
      { module: "marketing", text: "Vous répondez aux avis de la semaine." },
    ],
  },
  {
    id: "serveur",
    label: "Serveur",
    group: "Salle et cuisine",
    headline: "Votre planning dans la poche.",
    day: [
      { module: "rh-planning", text: "L'application Mon planning montre vos shifts, et seulement les vôtres." },
      { module: "rh-planning", text: "Vous signez votre planning depuis votre téléphone." },
      { module: "rh-planning", text: "Vous pointez sur la tablette : une photo, une signature." },
    ],
  },
  {
    id: "chef",
    label: "Chef de cuisine",
    group: "Salle et cuisine",
    headline: "Votre cuisine tourne, vos chiffres aussi.",
    day: [
      { module: "achats", text: "Vous commandez depuis le catalogue de vos fournisseurs." },
      { module: "achats", text: "Vos fiches techniques donnent le coût de chaque portion." },
      { module: "haccp", text: "Les relevés et le nettoyage se suivent sur la tablette." },
    ],
  },
  {
    id: "second",
    label: "Second de cuisine",
    group: "Salle et cuisine",
    headline: "Les contrôles du jour, sans rien oublier.",
    day: [
      { module: "haccp", text: "Relevés de température et températures produit en quelques secondes." },
      { module: "achats", text: "Vous réceptionnez la livraison à partir de la commande." },
      { module: "achats", text: "Vous comptez l'inventaire par zone." },
    ],
  },
  {
    id: "cuisinier",
    label: "Cuisinier",
    group: "Salle et cuisine",
    headline: "La tablette vous dit quoi faire.",
    day: [
      { module: "haccp", text: "Traçabilité : une photo de l'étiquette à l'ouverture d'un produit." },
      { module: "haccp", text: "Étiquettes de préparation avec la date limite." },
      { module: "rh-planning", text: "Votre planning sur votre téléphone." },
    ],
  },
  {
    id: "plongeur",
    label: "Plongeur",
    group: "Salle et cuisine",
    headline: "Simple, même sans avoir l'habitude.",
    day: [
      { module: "haccp", text: "Le plan de nettoyage du jour : vous cochez ce qui est fait." },
      { module: "rh-planning", text: "Vous pointez sur la tablette, sans code à retenir." },
      { module: "rh-planning", text: "Votre planning sur votre téléphone." },
    ],
  },
  {
    id: "daf",
    label: "Responsable financier",
    group: "Gestion",
    headline: "Vos chiffres, rapprochés de Pennylane.",
    day: [
      { module: "finance", text: "Le bénéfice avant et après impôt, établissement par établissement." },
      { module: "finance", text: "Chaque facture rapprochée de sa commande, et les échéances à venir." },
      { module: "achats", text: "La valeur du stock à chaque inventaire." },
    ],
  },
  {
    id: "comptable",
    label: "Comptable",
    group: "Gestion",
    headline: "L'export du mois, sans ressaisie.",
    day: [
      { module: "rh-planning", text: "Un export mensuel des heures, absences et variables, prêt pour la paie." },
      { module: "finance", text: "Les factures fournisseurs déjà rapprochées des commandes." },
      { module: "multi-etablissements", text: "Un accès limité à ce qui vous concerne." },
    ],
  },
  {
    id: "groupe",
    label: "Responsable de groupe",
    group: "Groupe",
    headline: "Les mêmes procédures sur tous vos sites.",
    day: [
      {
        module: "multi-etablissements",
        text: "Vous créez un établissement et invitez son équipe en quelques minutes.",
      },
      { module: "haccp", text: "Le même plan d'hygiène, suivi site par site." },
      { module: "achats", text: "Des fournisseurs et un catalogue réglés par établissement." },
    ],
  },
  {
    id: "franchise",
    label: "Franchisé",
    group: "Groupe",
    headline: "Votre restaurant, vos données.",
    day: [
      { module: "multi-etablissements", text: "Votre organisation est isolée : personne d'autre ne voit vos données." },
      { module: "haccp", text: "Un dossier d'hygiène toujours prêt pour un audit de l'enseigne." },
      { module: "rh-planning", text: "Planning et pointeuse pour votre équipe." },
    ],
  },
];

export const FAQ: { q: string; a: string }[] = [
  {
    q: "ALTAIR est-il vraiment gratuit ?",
    a: "Oui. ALTAIR ne demande aucun abonnement, aucune carte bancaire, et ne sera jamais payant : c'est l'engagement de son créateur. Les modules ouverts aux membres sont inclus, ainsi que les mises à jour.",
  },
  {
    q: "Où est le piège ?",
    a: "Il n'y en a pas. ALTAIR a été imaginé par un restaurateur pour que chaque établissement, même le plus petit, ait accès aux outils que d'autres paient chaque mois. Les seuls frais possibles sont ceux de tiers : votre matériel (tablette, imprimante), vos impressions, et les logiciels que vous choisissez de garder, comme votre caisse ou votre comptabilité.",
  },
  {
    q: "Quels modules sont disponibles aujourd'hui ?",
    a: "HACCP, RH & Planning (planning, pointeuse, équipe, congés, contrats), Achats (commandes, réceptions, inventaires, fiches techniques) Marketing (avis et fiche Google, Instagram et Facebook, Mes fichiers, newsletter) et Finance (factures Pennylane reliées aux commandes, ce qu'il faut payer, trésorerie et bénéfice, avec votre compte Pennylane), avec la gestion de plusieurs sociétés et établissements. Les autres modules portent la mention « Bientôt ».",
  },
  {
    q: "Que veut dire « Bientôt » ?",
    a: "Le module existe ou est en cours de finition, mais il n'est pas encore ouvert aux membres. ALTAIR est mis à jour chaque semaine : chaque nouveau module arrive dans votre compte, sans rien payer.",
  },
  {
    q: "Dois-je utiliser tous les modules ?",
    a: "Non. À l'inscription, vous choisissez les modules dont vous avez besoin. Vous pouvez n'utiliser que l'HACCP, ou seulement les commandes, et en ajouter d'autres plus tard.",
  },
  {
    q: "Faut-il installer quelque chose ?",
    a: "Non. ALTAIR fonctionne dans le navigateur, sur ordinateur, tablette et téléphone. Chaque module peut aussi s'installer comme une application, avec sa propre icône sur l'écran d'accueil.",
  },
  {
    q: "Les applications sont-elles sur l'App Store et Google Play ?",
    a: `${storesSentence()}. Les applications ALTAIR (HACCP, Planning, Pointeuse, Commande et Marketing) sont gratuites, comme tout ALTAIR, pour iPhone, iPad et Android, en France. Les liens de chaque application sont sur l'accueil, partie Applications. Chaque module s'installe aussi depuis le navigateur, avec sa propre icône.`,
  },
  {
    q: "ALTAIR remplace-t-il ma caisse ou mon logiciel comptable ?",
    a: "Non. Votre caisse reste votre caisse officielle et votre comptabilité reste dans Pennylane, chez votre expert-comptable. ALTAIR s'occupe de l'exploitation (hygiène, équipe, achats, communication) et lit Pennylane pour vous montrer vos chiffres en clair.",
  },
  {
    q: "ALTAIR fait-il la paie ?",
    a: "Non. ALTAIR prépare un export mensuel clair des heures, absences et variables, que vous transmettez à votre comptable. Les bulletins restent établis par lui.",
  },
  {
    q: "Mes données sont-elles protégées ?",
    a: "Les données de chaque organisation sont isolées des autres, les mots de passe sont hachés, les accès sont réglés par rôle et par établissement et chaque modification est consignée dans un journal. Le détail figure sur la page Sécurité. ALTAIR ne revendique aucune certification qu'il n'a pas.",
  },
  {
    q: "Puis-je gérer plusieurs restaurants ?",
    a: "Oui. Un même compte réunit plusieurs sociétés et établissements, avec des rôles par module et par établissement. Le module Finance montre aussi le bénéfice de tout le groupe ou d'un seul établissement.",
  },
  {
    q: "Les prix des autres logiciels affichés ici sont-ils exacts ?",
    a: "Ce sont des prix publics, relevés à la date indiquée, avec leur source. Un éditeur qui ne publie pas ses prix est écrit « sur devis » et n'est compté dans aucun calcul. Vous pouvez aussi saisir vos propres montants dans le calculateur.",
  },
  {
    q: "Qui est derrière ALTAIR ?",
    a: "ALTAIR est une idée originale de Jonas, restaurateur, depuis 2021, conçue au fil d'années d'expérience sur le terrain.",
  },
];

/** Mécanismes réellement en place (SECURITY.md, ADR-180, deploy/backup.sh). Aucune certification revendiquée. */
export const SECURITY: {
  title: string;
  text: string;
  icon:
    | "Lock"
    | "KeyRound"
    | "Users"
    | "ScrollText"
    | "Database"
    | "History"
    | "ShieldCheck"
    | "EyeOff"
    | "HardDrive"
    | "FileSearch";
}[] = [
  {
    icon: "Database",
    title: "Des données cloisonnées",
    text: "Chaque organisation est isolée des autres jusque dans la base de données : une règle appliquée par la base elle-même refuse toute lecture en dehors de votre organisation.",
  },
  {
    icon: "KeyRound",
    title: "Des mots de passe jamais stockés en clair",
    text: "Les mots de passe sont hachés avec argon2id. Les essais répétés sont ralentis puis bloqués, et le titulaire du compte est prévenu.",
  },
  {
    icon: "Users",
    title: "Des accès réglés par rôle",
    text: "Chaque membre reçoit un rôle, module par module, en lecture ou en modification, et peut être limité à certains établissements. L'autorisation est vérifiée côté serveur à chaque page et à chaque action.",
  },
  {
    icon: "ScrollText",
    title: "Un journal d'audit",
    text: "Chaque écriture est consignée : qui, quoi, quand. Le journal fonctionne en ajout seul, il ne se modifie pas et ne s'efface pas.",
  },
  {
    icon: "History",
    title: "Un historique qui ne se réécrit pas",
    text: "Les enregistrements d'hygiène sont horodatés et signés. Une correction s'ajoute à l'historique, elle ne remplace rien.",
  },
  {
    icon: "Lock",
    title: "Des échanges chiffrés",
    text: "Le site est servi en HTTPS uniquement. Les sessions utilisent des témoins inaccessibles aux scripts, et les secrets de connexion à des services tiers sont chiffrés en AES-256.",
  },
  {
    icon: "ShieldCheck",
    title: "Un navigateur verrouillé",
    text: "Une politique de sécurité de contenu stricte n'autorise que les scripts d'ALTAIR. Le site ne peut pas être affiché dans une autre page.",
  },
  {
    icon: "HardDrive",
    title: "Des sauvegardes quotidiennes",
    text: "La base est sauvegardée chaque nuit et avant chaque mise à jour. Chaque sauvegarde est relue en entier pour vérifier qu'elle est lisible, et celles des sept derniers jours sont conservées.",
  },
  {
    icon: "EyeOff",
    title: "Vos données personnelles",
    text: "ALTAIR ne vend aucune donnée et n'affiche aucune publicité. Les photos et signatures de pointage sont effacées après trente et un jours.",
  },
  {
    icon: "FileSearch",
    title: "Pas de fausse promesse",
    text: "ALTAIR ne revendique aucune certification ni aucun label qu'il n'a pas obtenu. Ce qui est écrit ici décrit ce qui est réellement en place.",
  },
];
