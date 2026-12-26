/**
 * Contenu du site public (v0.310) : univers des modules, métiers, questions fréquentes, sécurité.
 *
 * RÈGLE : seul ce qui est EN SERVICE pour les membres est décrit comme disponible (packs HACCP, RH & Planning, Achats,
 * Marketing, Finance et l'administration multi-établissements, cf. src/lib/modules/packs.ts). Les modules masqués par le porteur
 * figurent dans `COMING_SOON` avec la mention « Bientôt » (décision du 10/12/2026) et ne sont jamais comptés dans une
 * économie. Aucun témoignage, aucune statistique d'usage, aucun nom de client.
 */
import { storesSentence } from "@/lib/site/stores";
import { frDeep } from "@/lib/site/typo";

export type ModuleSlug =
  "haccp" | "rh-planning" | "achats" | "marketing" | "finance" | "administratif" | "multi-etablissements";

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
  icon: "ShieldCheck" | "CalendarRange" | "PackageSearch" | "Megaphone" | "Wallet" | "BriefcaseBusiness" | "Building2";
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
  apps?: string[];
}

const shot = (name: string, device: "d" | "t" | "m", alt: string): Shot => ({
  src: `/site/${name}-${device}.webp`,
  alt,
});

export const MODULES: SiteModule[] = frDeep<SiteModule[]>([
  {
    slug: "haccp",
    name: "HACCP",
    color: "var(--mod-haccp)",
    soft: "var(--mod-haccp-soft)",
    icon: "ShieldCheck",
    tagline: "L'hygiène, sans classeur.",
    seoTitle: "Logiciel HACCP : températures, traçabilité",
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
        shot("haccp_visite", "d", "Visite blanche : ce qu'un inspecteur remarquerait, et où le corriger"),
      ],
    },
    problems: [
      "Des classeurs papier que personne ne remplit à l'heure.",
      "Un contrôle sanitaire préparé dans l'urgence.",
      "Une application HACCP de plus, séparée du planning et des achats.",
    ],
    features: [
      {
        title: "Relevés de température",
        text: "Chaque équipement a sa plage : ALTAIR note l'heure et votre nom, et signale tout écart. Refroidissement rapide et remise en température sont suivis pas à pas.",
      },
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
        text: "Vous photographiez l'étiquette : ALTAIR y lit le lot et la date limite quand ils sont lisibles, vous vérifiez. En cas d'alerte, le produit se retrouve en quelques secondes.",
      },
      {
        title: "Rappels de produits",
        text: "Chaque matin, les rappels officiels de RappelConso sont comparés à vos produits reçus, photographiés ou en stock. Si l'un d'eux est concerné, vos responsables sont prévenus.",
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
        title: "Plan de maîtrise sanitaire",
        text: "ALTAIR l'écrit à partir de vos réglages : équipements, nettoyage, fournisseurs. Vous le relisez, vous le validez, et chaque version reste datée.",
      },
      {
        title: "Visite blanche",
        text: "Votre contrôle d'hygiène avant le vrai : ALTAIR relit vos 30 derniers jours, dit ce qu'un inspecteur remarquerait et où le corriger.",
      },
      {
        title: "Contrôles officiels",
        text: "Le résultat publié par l'État sur Alim'confiance est lu chaque semaine à partir de votre SIRET, sans rien modifier.",
      },
      {
        title: "Nuisibles et laboratoire",
        text: "Le contrat, les passages prévus et chaque compte rendu, avec le bon ou le rapport en photo. Tout rejoint le dossier de contrôle.",
      },
      {
        title: "Formation et thermomètres",
        text: "La formation à l'hygiène de l'équipe et la vérification de vos thermomètres sont suivies au même endroit.",
      },
      {
        title: "Un client malade",
        text: "Vous notez le repas et les symptômes, sans aucun nom : ALTAIR rappelle quoi faire. C'est vous qui prévenez les autorités.",
      },
      {
        title: "Enregistrements inaltérables",
        text: "Chaque saisie garde son heure et sa signature, et ne peut plus être modifiée : une correction s'ajoute, elle n'efface rien.",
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
        text: "Entre la mise en place et le service, personne n'a le temps d'ouvrir un classeur. Un relevé prend quelques secondes sur la tablette ou le téléphone. Si le réseau coupe pendant la tournée des températures, les relevés restent sur l'appareil et partent dès qu'il revient. Les listes de contrôle aussi.",
      },
      {
        title: "Une équipe qui change",
        text: "Extras, saisonniers, nouveaux commis : l'écran montre ce qu'il reste à faire et signale tout écart. Chaque nouvelle personne a son accès en quelques secondes.",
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
    apps: ["HACCP"],
  },
  {
    slug: "rh-planning",
    name: "RH & Planning",
    color: "var(--mod-rh)",
    soft: "var(--mod-rh-soft)",
    icon: "CalendarRange",
    tagline: "Votre équipe, d'un seul regard.",
    seoTitle: "Planning et pointeuse restaurant",
    seoDescription:
      "Planning de la semaine, pointeuse sur tablette, salariés, contrats et congés, export mensuel pour le comptable : la gestion d'équipe du restaurant.",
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
        shot("rh", "d", "RH à faire : congés, planning et heures à confirmer"),
      ],
    },
    problems: [
      "Un planning refait chaque semaine sur un tableur.",
      "Des heures recopiées à la main pour le comptable.",
      "Un logiciel de planning d'un côté, la pointeuse de l'autre.",
    ],
    features: [
      {
        title: "Grille de la semaine",
        text: "Glissez un shift pour le déplacer ou le dupliquer. Repos, absences et notes du jour sur la même grille. Une vue du mois montre les heures et les absences de chacun.",
      },
      {
        title: "Planning proposé",
        text: "ALTAIR prépare une semaine à partir de l'activité attendue, des horaires habituels, des contrats et des absences. Vous relisez, vous ajustez, vous publiez.",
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
        title: "Pointeuse et émargement",
        text: "Sur la tablette de l'établissement, sans code à retenir : une signature, et l'heure est enregistrée. La photo de contrôle se règle, et les écarts avec le planning ressortent jour par jour.",
      },
      {
        title: "Pointage au téléphone",
        text: "Une option que vous activez : le salarié pointe depuis son téléphone. Vous pouvez l'exiger sur place, dans une zone autour du restaurant : ALTAIR garde la distance, jamais sa position.",
      },
      {
        title: "Embauche en huit champs",
        text: "Vous saisissez l'essentiel du contrat. Le salarié complète sa fiche depuis son téléphone, et la déclaration d'embauche se prépare avec ces informations.",
      },
      {
        title: "Fiche salarié et contrats",
        text: "Contrat, mutuelle, transport, documents : le dossier de chacun au même endroit, avec signature en ligne.",
      },
      { title: "Congés et compteurs", text: "Congés payés, absences et acomptes suivis sans tableur." },
      {
        title: "Échéances de l'équipe",
        text: "Fin de période d'essai ou de contrat, DPAE à faire, visite médicale en retard : le responsable reçoit une notification. Après un accident du travail, ALTAIR rappelle le délai pour le déclarer.",
      },
      {
        title: "Départ d'un salarié",
        text: "Sa fiche propose les documents de sortie et signale les shifts prévus après son dernier jour. Le reçu pour solde de tout compte peut se signer en ligne.",
      },
      { title: "Registre unique du personnel", text: "Tenu à jour à partir des fiches, exportable." },
      {
        title: "Export mensuel pour le comptable",
        text: "Heures, absences et variables du mois dans un document clair, prêt à transmettre.",
      },
      {
        title: "Bulletins de paie",
        text: "Vous déposez le PDF du cabinet : chaque salarié retrouve le sien dans son espace. Ceux qui manquent sont signalés.",
      },
      {
        title: "Équipe importée d'un fichier",
        text: "Votre liste de salariés arrive depuis un tableau : ALTAIR reconnaît les colonnes, montre un aperçu, puis crée les fiches.",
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
      { who: "À la prise de poste", text: "Le serveur pointe sur la tablette : il signe, c'est fait." },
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
    apps: ["Planning", "Pointeuse", "Mon planning"],
  },
  {
    slug: "achats",
    name: "Achats",
    color: "var(--mod-achats)",
    soft: "var(--mod-achats-soft)",
    icon: "PackageSearch",
    tagline: "Commander. Recevoir. Compter.",
    seoTitle: "Commandes, stocks et fiches techniques",
    seoDescription:
      "Commandes fournisseurs par e-mail, réceptions contrôlées, inventaires chiffrés et fiches techniques au vrai coût, sur téléphone et tablette.",
    title: "De la commande à l'inventaire, sans ressaisie.",
    intro:
      "Vous commandez depuis le catalogue de vos fournisseurs, le bon de commande part par e-mail, la livraison se contrôle sur tablette et l'inventaire se chiffre tout seul. Votre catalogue et vos prix restent propres à votre restaurant.",
    shots: {
      desktop: shot("achats_catalogue", "d", "Commander dans ALTAIR : catalogue des produits et panier"),
      tablet: shot("stocks_inventaires", "t", "Inventaires dans ALTAIR sur tablette"),
      phone: shot("achats_catalogue", "m", "Commander dans ALTAIR sur téléphone"),
      extra: [
        shot("fiches_techniques", "d", "Fiche technique : coût par portion, ingrédients et allergènes"),
        shot("stocks_inventaires", "d", "Inventaires : comptage et valeur du stock"),
      ],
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
        text: "Vous pointez les quantités reçues, la température et l'état. Photographiez le bon de livraison : ALTAIR en lit les lignes, les compare à la commande, et vous vérifiez les écarts.",
      },
      {
        title: "Demandes d'avoir",
        text: "Manquant, abîmé, erreur de prix : la demande d'avoir se prépare à partir de la réception.",
      },
      {
        title: "Inventaires",
        text: "Comptage par zone et par famille, au téléphone ou sur tablette. Scannez le code-barres pour trouver un produit. À deux, chacun voit avancer le comptage de l'autre. La valeur du stock est calculée.",
      },
      {
        title: "Fiches techniques",
        text: "Composez un plat à partir de vos produits : coût par portion, allergènes et photo du dressage.",
      },
      {
        title: "Allergènes de la carte",
        text: "Les 14 allergènes de chaque plat, calculés depuis vos fiches. Le tableau s'imprime daté. Une affichette avec son QR code se pose en salle : vos clients l'ouvrent sur leur téléphone.",
      },
      {
        title: "Mise en place",
        text: "Vous indiquez les couverts prévus par plat : les préparations à faire et les produits à sortir se calculent.",
      },
      { title: "Commandes récurrentes", text: "La commande du mardi se prépare seule ; vous n'avez qu'à vérifier." },
      {
        title: "Prix comparés et hausses",
        text: "Vos fournisseurs côte à côte, au kilo, au litre ou à la pièce. Une hausse ressort avec les plats qu'elle touche.",
      },
      {
        title: "Commande groupée",
        text: "Une seule commande pour plusieurs établissements : un bon pour chacun et les frais de livraison partagés.",
      },
      {
        title: "Votre catalogue importé",
        text: "Vos fournisseurs, produits, références et jours de livraison s'importent depuis un fichier : pas de ressaisie, et le catalogue reste propre à votre restaurant.",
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
      "Réponses aux avis Google, fiche Google, Instagram et Facebook, newsletter avec consentement et carte de fidélité Apple et Google Wallet.",
    title: "Vos avis, votre fiche Google et vos clients, sans agence.",
    // Audit du site vitrine SV-05 (v0.585) : aligné sur le pack Marketing (src/lib/modules/packs.ts), newsletter v0.570 et
    // cartes de fidélité v0.571 comprises. Ma carte, Affichage et le Calendrier ne reviennent pas (décision du 16/12/2026).
    intro:
      "Vous répondez à vos avis Google et gérez votre fiche et vos actualités depuis ALTAIR. Vos clients reçoivent votre newsletter et leur carte de fidélité. Vos menus et affiches finis restent rangés.",
    shots: {
      desktop: shot("reputation", "d", "Avis : note moyenne, avis à traiter et répartition"),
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
        text: "Note moyenne, avis à traiter et réponses préparées, publiées automatiquement si vous l'activez, note par note. Un avis grave attend toujours votre relecture.",
      },
      {
        title: "Fiche, actualités et réservations Google",
        text: "Une fois votre compte Google relié : votre fiche, vos actualités, et les réservations faites depuis le bouton Réserver de Google.",
      },
      {
        title: "Instagram et Facebook",
        text: "Une fois votre page reliée : vos publications, les réponses aux commentaires et vos statistiques. Vous pouvez aussi choisir les jours et l'heure : ALTAIR prépare la publication, et elle part seule ou attend votre accord.",
      },
      {
        title: "Votre page de réservation",
        text: "Une adresse à mettre sur votre site, vos réseaux et Google. Vous réglez les horaires, les couverts et les jours fermés ; le client reçoit sa confirmation par e-mail.",
      },
      {
        title: "QR code pour les avis",
        text: "Le lien « laisser un avis » de votre fiche Google devient un QR code à imprimer pour la salle ou l'addition.",
      },
      {
        title: "Rapport du mois",
        text: "Avis, réponses et publications du mois, comparés au mois d'avant, sur une page à lire ou à imprimer.",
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
      {
        title: "AltairPDF",
        text: "Fusionner, découper, compresser, corriger, signer ou convertir un PDF, sans envoyer vos fichiers à un autre service.",
      },
      {
        title: "Xiaohongshu",
        text: "Le réseau des voyageurs chinois : ALTAIR prépare le texte, sa traduction et les photos au bon format. Vous publiez depuis l'application.",
      },
      {
        title: "WhatsApp",
        text: "Une annonce prête à partager depuis WhatsApp Business : une soirée, un menu, un lien de réservation.",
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
      "Bénéfice, factures rapprochées, À payer et trésorerie du restaurant, lus dans Pennylane qui reste votre comptabilité officielle. Sans saisie.",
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
        text: "Chiffre d'affaires, bénéfice avant et après impôt, masse salariale et coût d'achat, comparés à l'an dernier. Avec plusieurs restaurants, ils s'affichent côte à côte.",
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
        text: "Le solde lu dans Pennylane, et le bail, l'énergie ou l'assurance reconnus tout seuls ; vous complétez seulement ce qui manque. Les commissions des plateformes de livraison comptent dans le résultat.",
      },
      {
        title: "Prévisions",
        text: "Le chiffre d'affaires attendu jour par jour, avec les jours fériés, les vacances et les couverts déjà réservés, et le seuil de rentabilité : combien vendre pour ne plus perdre d'argent. C'est une prévision, jamais un résultat.",
      },
      {
        title: "Simulations",
        text: "Puis-je embaucher ? Ouvrir un deuxième restaurant ? Comment gagner plus chaque mois ? La réponse se calcule sur la moyenne de vos trois derniers mois.",
      },
      {
        title: "Pré-bilan de l'année",
        text: "L'année en cours présentée comme chez l'expert-comptable, avec l'année d'avant, pour préparer votre rendez-vous. Le bilan officiel reste le sien.",
      },
      {
        title: "Abonnements repérés",
        text: "Logiciels, téléphone, location de matériel : ce qui revient régulièrement dans vos factures est listé, avec les hausses.",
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
  },
  {
    // Audit 360°, chantier 09 : module en service depuis la v0.797 et ouvert à tous les comptes, absent du site jusque-là.
    // Chaque phrase décrit un écran vérifié dans l'application (Contrôles, Documents, Affichage, Registre de sécurité, Pannes, DUERP, Annuaire, Fiches de poste,
    // Étapes de vente, Objectif et analyses). Les listes de papiers aident : elles ne remplacent pas un professionnel.
    slug: "administratif",
    name: "Administratif",
    color: "var(--mod-administratif)",
    soft: "var(--mod-administratif-soft)",
    icon: "BriefcaseBusiness",
    tagline: "Un contrôle ? Vos papiers sont prêts.",
    seoTitle: "Documents et contrôles du restaurant",
    seoDescription:
      "Papiers du restaurant et échéances, registre de sécurité, pannes : un dossier par contrôle (URSSAF, hygiène) à donner par QR code.",
    title: "Tous les papiers du restaurant, rangés par contrôle.",
    intro:
      "Bail, licence, assurances, rapports de vérification : chaque document a sa place et son échéance. Quand un contrôleur arrive, vous choisissez son contrôle et ALTAIR sort les papiers utiles. Ceux de l'HACCP et de la RH sont lus dans leur module, jamais déposés deux fois.",
    shots: {
      desktop: shot("administratif", "d", "Administratif dans ALTAIR : choix du contrôle et documents à compléter"),
      tablet: shot("administratif_controles", "t", "Dossiers de contrôle dans ALTAIR sur tablette"),
      phone: shot("administratif", "m", "Administratif dans ALTAIR sur téléphone"),
      extra: [
        shot(
          "administratif_controles",
          "d",
          "Un dossier par contrôle : URSSAF, inspection du travail, hygiène, sécurité",
        ),
        shot("administratif_affichage", "d", "Affichage obligatoire : ce qui doit être au mur, prêt à imprimer"),
        shot(
          "administratif_securite",
          "d",
          "Registre de sécurité : contrôles, exercices et moyens de secours, avec les prochaines dates",
        ),
      ],
    },
    problems: [
      "Une licence ou une assurance qui expire sans prévenir.",
      "Des papiers cherchés pendant que le contrôleur attend.",
      "Une panne racontée dix fois, et jamais suivie.",
    ],
    features: [
      {
        title: "Dossiers de contrôle",
        text: "URSSAF, inspection du travail, hygiène, commission de sécurité… Chaque contrôle a sa liste, avec ce qui est prêt et ce qui manque.",
      },
      {
        title: "À donner en un geste",
        text: "Le dossier se montre par QR code, s'envoie par e-mail ou se télécharge. L'accès donné au contrôleur est temporaire.",
      },
      {
        title: "Documents et échéances",
        text: "Bail, licence, terrasse, assurances, rapports : ce qui manque ou expire bientôt passe en tête de liste, et une notification vous prévient avant l'échéance.",
      },
      {
        title: "Affichage obligatoire",
        text: "Les affiches se remplissent avec les informations de votre établissement. Vous imprimez, vous notez ce qui est au mur. Un prix ou un horaire change ? L'affiche passe « À réimprimer ».",
      },
      {
        title: "Registre de sécurité",
        text: "Contrôles, exercices d'évacuation, extincteurs et alarmes : une ligne par geste. ALTAIR lit la date du contrôle dans le rapport déposé, dit ce qui est à refaire et prépare le PDF pour la commission.",
      },
      {
        title: "Pannes et entretien",
        text: "Une panne se signale au téléphone avec une photo, puis se suit jusqu'à la facture. Les prochains entretiens sont au même endroit.",
      },
      {
        title: "Document unique des risques",
        text: "Le DUERP part d'un modèle pour la restauration ou de vos propres postes de travail. Vous évaluez, vous publiez, et ALTAIR rappelle quand le relire.",
      },
      {
        title: "Annuaire et fiches de poste",
        text: "Les numéros de vos prestataires au même endroit, et une fiche de poste par métier, à faire signer.",
      },
      {
        title: "Étapes de vente et objectif",
        text: "Les étapes du service à imprimer, un questionnaire pour l'équipe, et l'objectif du mois suivi jour après jour.",
      },
    ],
    useCases: [
      {
        who: "Un contrôleur se présente",
        text: "Le responsable choisit le contrôle et montre le QR code : le dossier s'ouvre sur l'écran du contrôleur.",
      },
      {
        who: "Le mois d'une échéance",
        text: "L'assurance arrive à son terme : le document remonte dans la liste à traiter, à remplacer en un dépôt.",
      },
      {
        who: "À l'arrivée d'un serveur",
        text: "Il signe sa fiche de poste et apprend les étapes de vente de la maison.",
      },
    ],
    benefits: [
      "Un dossier par contrôle, prêt à montrer",
      "Des échéances qui se voient à temps",
      "Aucun papier déposé deux fois",
    ],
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
      "Plusieurs sociétés et restaurants dans un seul compte : rôles par module, accès par établissement, journal d'audit et vue d'ensemble du groupe.",
    title: "Votre groupe, organisé comme il existe vraiment.",
    intro:
      "Sociétés, participations, établissements : ALTAIR reprend la structure de votre groupe. Chaque membre voit ses établissements, avec un rôle par module. Tout ce qui est modifié est écrit dans un journal.",
    shots: {
      desktop: shot("administration", "d", "Mes restaurants dans ALTAIR : établissements, sociétés et participations"),
      tablet: shot("equipe", "t", "Équipe par établissement dans ALTAIR sur tablette"),
      phone: shot("administration", "m", "Restaurants et sociétés du groupe dans ALTAIR sur téléphone"),
      extra: [
        shot(
          "finance_restaurants",
          "d",
          "Restaurants comparés dans ALTAIR : chiffre d'affaires, personnel, achats et bénéfice de chacun",
        ),
        shot("equipe", "d", "Collaborateurs et rattachements par établissement"),
      ],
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
      {
        title: "Achats et stocks partagés",
        text: "Une commande groupée, un bon pour chaque restaurant. Un produit part d'un site à l'autre et les deux stocks suivent.",
      },
      {
        title: "Campagnes du groupe",
        text: "Vous écrivez une publication une seule fois. Chaque restaurant relit sa version et la valide avant qu'elle parte.",
      },
      {
        title: "Restaurants comparés",
        text: "Hygiène du jour, coût matière, bénéfice : trois tableaux où vos restaurants sont côte à côte. Et IA.LTAIR répond à « Quel restaurant gagne le plus ? ».",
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
  },
]);

export const moduleBySlug = (slug: string) => MODULES.find((m) => m.slug === slug);

/** Modules existants mais pas encore ouverts aux membres : toujours présentés avec « Bientôt ». */
export const COMING_SOON: { name: string; text: string }[] = [
  { name: "Pilotage", text: "Tableau de bord, alertes et rapports programmés." },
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

// Métiers : fichier à part, lu tel quel par l'explorateur des métiers (composant client) sans le reste du catalogue.
export { ROLES } from "./roles";

export const FAQ: { q: string; a: string }[] = frDeep([
  {
    q: "Pourquoi ALTAIR ?",
    a: "ALTAIR a été imaginé par un restaurateur. Chaque établissement, même le plus petit, a au même endroit des outils d'habitude éparpillés entre plusieurs logiciels : hygiène, équipe, achats, communication et chiffres.",
  },
  {
    q: "Que dois-je prévoir de mon côté ?",
    a: "Votre matériel (tablette, téléphone, imprimante d'étiquettes), votre connexion Internet, et les logiciels que vous choisissez de garder, comme votre caisse ou votre comptabilité. ALTAIR ne touche aucune commission sur ces services.",
  },
  {
    q: "Quels modules sont disponibles aujourd'hui ?",
    a: "HACCP, RH & Planning, Achats, Marketing, Finance et Administratif. Vous pouvez aussi gérer plusieurs sociétés et établissements. Finance lit votre compte Pennylane. La page Écosystème détaille chaque module : ceux qui arrivent portent la mention « Bientôt ».",
  },
  {
    q: "Que veut dire « Bientôt » ?",
    a: "Le module existe ou est en cours de finition, mais il n'est pas encore ouvert aux membres. ALTAIR est mis à jour chaque semaine : chaque nouveau module arrive dans votre compte, sans rien réinstaller.",
  },
  {
    q: "Dois-je utiliser tous les modules ?",
    a: "Non. À votre première connexion, vous choisissez les modules dont vous avez besoin. Vous pouvez n'utiliser que l'HACCP, ou seulement les commandes, et en ajouter d'autres plus tard, sans changer de prix.",
  },
  {
    q: "Faut-il installer quelque chose ?",
    a: "Non. ALTAIR fonctionne dans le navigateur, sur ordinateur, tablette et téléphone. Chaque module peut aussi s'installer comme une application, avec sa propre icône sur l'écran d'accueil.",
  },
  {
    // Vérifié dans le code le 25/12/2026 : src/lib/haccp/offline-queue, kept-sends, borne de la Pointeuse, public/sw.js.
    q: "Que se passe-t-il si Internet coupe ?",
    a: "Le service continue. Relevés de température, nettoyage, listes de contrôle, pointages, réceptions et comptages d'inventaire restent sur l'appareil, puis partent au retour du réseau. Il suffit d'avoir ouvert la page avant la coupure. Un pointage fait sans réseau attend l'accord du responsable. Le reste, comme envoyer une commande à un fournisseur, demande une connexion.",
  },
  {
    q: "Comment apprendre à s'en servir ?",
    a: "L'aide est dans l'application : sur chaque page, un bouton explique les gestes de cette page, étape par étape, avec le nom exact des boutons. Vous pouvez aussi écrire votre question comme vous parlez, et les mots difficiles sont expliqués en une phrase. Vos salariés ont leur propre aide.",
  },
  {
    q: "Les applications sont-elles sur l'App Store et Google Play ?",
    a: `Elles sont ${storesSentence().replace(/^./, (c) => c.toLowerCase())}, en France : HACCP, Planning, Pointeuse, Commande et Marketing, pour iPhone, iPad et Android. Les liens de chaque application sont sur l'accueil, partie Applications. Chaque module s'installe aussi depuis le navigateur, avec sa propre icône.`,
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
    a: "Oui. Aucun autre client ne peut lire vos données, personne ne peut lire votre mot de passe, et chaque changement reste écrit dans un journal. Vous choisissez qui voit quoi, par module et par établissement. Le détail figure sur la page Sécurité. ALTAIR ne revendique aucune certification qu'il n'a pas.",
  },
  {
    q: "Puis-je gérer plusieurs restaurants ?",
    a: "Oui. Un même compte réunit plusieurs sociétés et établissements, avec des rôles par module et par établissement. Le module Finance montre aussi le bénéfice de tout le groupe ou d'un seul établissement.",
  },
  {
    q: "Qui est derrière ALTAIR ?",
    a: "ALTAIR est une idée originale de Jonas, restaurateur, depuis 2021, conçue au fil d'années d'expérience sur le terrain.",
  },
]);

/** Page FAQ : les questions rangées par thème (début de chaque question). Un test vérifie qu'aucune n'est oubliée. */
export const FAQ_THEMES: { title: string; id: string; starts: string[] }[] = [
  {
    id: "commencer",
    title: "Commencer",
    starts: ["Que dois-je prévoir", "Faut-il installer", "Les applications sont", "Comment apprendre"],
  },
  {
    id: "modules",
    title: "Les modules",
    starts: ["Quels modules", "Dois-je utiliser", "Puis-je gérer plusieurs", "Que veut dire"],
  },
  {
    id: "quotidien",
    title: "Avec vos outils et vos données",
    starts: ["ALTAIR remplace", "ALTAIR fait-il la paie", "Que se passe-t-il si Internet", "Mes données"],
  },
  { id: "altair", title: "ALTAIR", starts: ["Pourquoi ALTAIR", "Qui est derrière"] },
];
export const faqOf = (starts: readonly string[]) => starts.flatMap((q) => FAQ.filter((f) => f.q.startsWith(q)));

/** Les cinq questions montrées sur l'accueil : celles qui décident un restaurateur (début de la question). */
const HOME_QUESTIONS = ["Quels modules", "Dois-je utiliser", "ALTAIR remplace", "Faut-il installer", "Mes données"];
export const HOME_FAQ = faqOf(HOME_QUESTIONS);

/**
 * IA.LTAIR sur l'accueil (v0.948). Des règles et des calculs, aucun service d'intelligence artificielle : le site le dit.
 * Chaque question ci-dessous a été posée dans l'application et a reçu une réponse.
 */
export const IALTAIR = frDeep({
  shot: shot(
    "ialtair",
    "d",
    "Question posée à IA.LTAIR : le chiffre d'affaires du mois dernier, avec ses comparaisons",
  ),
  questions: [
    "Combien ai-je vendu hier ?",
    "Qui travaille demain ?",
    "Quel fournisseur a augmenté ses prix ?",
    "Quel est mon bénéfice du mois dernier ?",
  ],
});

/** Mécanismes réellement en place (SECURITY.md, ADR-180, deploy/backup.sh). Aucune certification revendiquée. */
export const SECURITY: {
  title: string;
  /** Pour tout le monde : aucun terme technique (un test l'impose). */
  text: string;
  /** Pour qui veut le terme exact : page Sécurité seulement. */
  detail?: string;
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
    text: "Aucun autre client ne peut lire vos données : elles sont séparées de toutes les autres.",
    detail: "La base de données refuse elle-même toute lecture en dehors de votre organisation.",
  },
  {
    icon: "KeyRound",
    title: "Des mots de passe illisibles",
    text: "Personne ne peut lire votre mot de passe, pas même l'équipe ALTAIR. Les essais répétés sont ralentis puis bloqués, et le titulaire du compte est prévenu.",
    detail: "Les mots de passe sont hachés avec argon2id.",
  },
  {
    icon: "Users",
    title: "Des accès réglés par rôle",
    text: "Module par module, vous choisissez qui consulte, qui modifie et qui n'a pas accès. Un membre peut être limité à certains établissements.",
    detail: "L'autorisation est vérifiée par le serveur à chaque page et à chaque action.",
  },
  {
    icon: "ScrollText",
    title: "Un journal de chaque changement",
    text: "Vous retrouvez qui a changé quoi, et quand. Une ligne du journal ne se modifie pas et ne s'efface pas.",
    detail: "Le journal d'audit fonctionne en ajout seul.",
  },
  {
    icon: "History",
    title: "Un historique qui ne se réécrit pas",
    text: "Chaque relevé d'hygiène garde son heure et sa signature. Une correction s'ajoute à l'historique, elle ne remplace rien.",
  },
  {
    icon: "Lock",
    title: "Des échanges chiffrés",
    text: "Ce qui circule entre votre appareil et ALTAIR est illisible pour qui l'intercepterait. Les accès à vos autres logiciels sont gardés chiffrés.",
    detail:
      "HTTPS uniquement, secrets chiffrés en AES-256, témoins de session inaccessibles aux scripts. Seuls les scripts d'ALTAIR s'exécutent dans vos pages, qui ne peuvent pas être affichées dans un autre site.",
  },
  {
    icon: "ShieldCheck",
    title: "Vos appareils sous contrôle",
    text: "Une connexion depuis un nouvel appareil vous est signalée. Votre profil montre les appareils connectés à votre compte, et vous déconnectez ceux que vous ne reconnaissez pas.",
  },
  {
    icon: "HardDrive",
    title: "Des sauvegardes quotidiennes",
    text: "La base est sauvegardée chaque nuit et avant chaque mise à jour. Chaque sauvegarde est relue en entier pour vérifier qu'elle est lisible, et celles des sept derniers jours sont conservées. Une copie chiffrée est aussi gardée dans un autre lieu, dans l'Union européenne.",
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
