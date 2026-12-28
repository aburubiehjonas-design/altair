/**
 * « Faire connaître ALTAIR » (Admin ALTAIR, 21/12/2026) : le kit de communication d'ALTAIR lui-même, préparé pour le
 * porteur qui s'en occupe en personne. Contenus fixes et relus : mots-clés visés, actions Google, textes de profil des
 * réseaux, calendrier de publications prêt à copier, campagnes Google Ads complètes (exportables pour Google Ads Editor).
 *
 * RÈGLES : on parle de « membres », jamais de « clients » (porteur, 21/12) ; aucun nom de logiciel concurrent, ni dans
 * les textes ni dans les mots-clés (porteur, 18/12) ; « Ouvert à tous, sans paiement » (offre payante masquée le 28/12, src/lib/billing/switch.ts), jamais de promesse pour toujours (CGU) ; aucun avis, aucune note,
 * aucun nombre de membres inventé. Les limites de longueur des plateformes sont vérifiées par un test.
 */
import { conseilPath } from "@/lib/site/conseils";
import { guidePath } from "@/lib/site/guides";

export const SITE = "https://altair.paris";

/* ───────────────────────── Google : mots-clés et actions ───────────────────────── */

export type Segment = "tous" | "hygiene" | "equipe" | "achats" | "rapide" | "brasserie";
export const SEGMENT_LABEL: Record<Segment, string> = {
  tous: "Tous les restaurants",
  hygiene: "Hygiène",
  equipe: "Équipe et planning",
  achats: "Fournisseurs et achats",
  rapide: "Restauration rapide",
  brasserie: "Brasseries",
};

/** Recherches visées, et la page du site qui y répond. */
export const KEYWORDS: { query: string; segment: Segment; page: string }[] = [
  { query: "logiciel restaurant", segment: "tous", page: guidePath("logiciel-restaurant") },
  { query: "logiciel gestion restaurant", segment: "tous", page: guidePath("logiciel-restaurant") },
  { query: "altair logiciel restaurant", segment: "tous", page: "/decouvrir" },
  { query: "logiciel haccp restaurant", segment: "hygiene", page: guidePath("logiciel-haccp-restaurant") },
  { query: "application haccp tablette", segment: "hygiene", page: guidePath("logiciel-haccp-restaurant") },
  {
    query: "relevé température restaurant",
    segment: "hygiene",
    page: conseilPath("temperatures-conservation-restaurant"),
  },
  {
    query: "plan de maîtrise sanitaire restaurant",
    segment: "hygiene",
    page: conseilPath("plan-de-maitrise-sanitaire-restaurant"),
  },
  { query: "traçabilité restaurant", segment: "hygiene", page: conseilPath("tracabilite-alimentaire-restaurant") },
  {
    query: "refroidissement rapide restaurant",
    segment: "hygiene",
    page: conseilPath("refroidissement-rapide-restaurant"),
  },
  { query: "planning restaurant", segment: "equipe", page: guidePath("planning-restaurant") },
  { query: "pointeuse restaurant", segment: "equipe", page: guidePath("pointeuse-restaurant") },
  { query: "durée du travail hcr", segment: "equipe", page: conseilPath("duree-du-travail-restaurant-hcr") },
  {
    query: "registre unique du personnel restaurant",
    segment: "equipe",
    page: conseilPath("embauche-restaurant-dpae-registre"),
  },
  { query: "commande fournisseur restaurant", segment: "achats", page: guidePath("commande-fournisseurs-restaurant") },
  { query: "fiche technique restaurant", segment: "achats", page: guidePath("fiches-techniques-restaurant") },
  { query: "calcul coût matière restaurant", segment: "achats", page: conseilPath("calcul-cout-matiere-restaurant") },
  { query: "logiciel restauration rapide", segment: "rapide", page: guidePath("logiciel-restaurant") },
  { query: "haccp restauration rapide", segment: "rapide", page: guidePath("logiciel-haccp-restaurant") },
  { query: "logiciel brasserie", segment: "brasserie", page: guidePath("logiciel-restaurant") },
  { query: "planning brasserie", segment: "brasserie", page: guidePath("planning-restaurant") },
];

export const googleSearchUrl = (q: string) => `https://www.google.com/search?hl=fr&gl=fr&q=${encodeURIComponent(q)}`;

export type PromoAction = {
  id: string;
  title: string;
  detail: string;
  href?: string;
  /** Faite une fois pour toutes (vérifiée le 21/12/2026) : affichée cochée, sans case. */
  doneOn?: string;
  /** Cochée toute seule dès qu'un compte d'ALTAIR est enregistré dans « Réseaux sociaux ». */
  auto?: "socials";
};

export const GOOGLE_ACTIONS: PromoAction[] = [
  {
    id: "search-console",
    title: "Site vérifié dans Google Search Console",
    detail:
      "Propriété altair.paris vérifiée, plan du site lu, changement d'adresse depuis l'ancienne adresse confirmé.",
    href: "https://search.google.com/search-console?resource_id=sc-domain%3Aaltair.paris",
    doneOn: "2026-12-12",
  },
  {
    id: "sitemap-renvoi",
    title: "Redemander l'exploration du plan du site",
    detail: "Après chaque nouvelle série de pages : Search Console › Sitemaps › altair.paris/sitemap.xml › Renvoyer.",
    href: "https://search.google.com/search-console/sitemaps?resource_id=sc-domain%3Aaltair.paris",
  },
  {
    id: "inspection",
    title: "Demander l'indexation des nouvelles pages",
    detail:
      "Search Console › Inspection de l'URL : collez l'adresse d'un nouvel article, puis « Demander une indexation ».",
    href: "https://search.google.com/search-console/inspect?resource_id=sc-domain%3Aaltair.paris",
  },
  {
    id: "reseaux-relies",
    auto: "socials",
    title: "Relier les réseaux d'ALTAIR au site",
    detail:
      "Enregistrez les adresses des comptes ALTAIR dans « Réseaux sociaux » : elles s'affichent en bas du site et sont annoncées à Google, qui relie ainsi la marque à ses comptes.",
    href: "/plateforme/notoriete/reseaux",
  },
  {
    id: "stores",
    title: "Mots-clés dans les fiches App Store et Google Play",
    detail:
      "Les fiches des applications sont des pages que Google affiche aussi. Recollez les mots-clés ci-contre dans App Store Connect (champ « Mots-clés » de chaque application), puis cochez.",
    href: "https://appstoreconnect.apple.com/apps",
  },
  {
    id: "partenaires",
    title: "Obtenir des liens vers altair.paris",
    detail:
      "Écoles hôtelières, associations de restaurateurs, chambres de commerce, presse spécialisée : un lien depuis un site reconnu fait plus monter ALTAIR que n'importe quel réglage.",
  },
];

/** Mots-clés Apple des cinq applications (100 caractères au plus), identiques aux fiches `mobile/store/*.md` (testé). */
export const STORE_KEYWORDS: { app: string; file: string; keywords: string }[] = [
  {
    app: "ALTAIR - HACCP",
    file: "haccp",
    keywords: "haccp,hygiène,restaurant,température,nettoyage,traçabilité,DLC,cuisine,PMS,brasserie,snack,étiquette",
  },
  {
    app: "ALTAIR - PLANNING",
    file: "planning",
    keywords: "planning,horaires,restaurant,équipe,salariés,services,congés,absences,HCR,brasserie,snack,roulement",
  },
  {
    app: "ALTAIR - POINTEUSE",
    file: "pointeuse",
    keywords: "pointeuse,pointage,badgeuse,restaurant,émargement,présence,heures,salariés,brasserie,snack,HCR",
  },
  {
    app: "ALTAIR - COMMANDE",
    file: "commande",
    keywords: "commande,fournisseurs,restaurant,achats,inventaire,stock,réception,fiche technique,brasserie,avoir",
  },
  {
    app: "ALTAIR - MARKETING",
    file: "marketing",
    keywords: "restaurant,marketing,avis,google,instagram,facebook,newsletter,fidélité,wallet,brasserie,snack",
  },
];

/** Pourquoi ALTAIR n'a pas de fiche Google Business Profile (relu le 21/12/2026). */
export const GBP_NOTE = {
  text: "Google réserve les fiches d'établissement aux entreprises qui reçoivent leurs clients en personne : une activité uniquement en ligne n'y a pas droit. ALTAIR se fait donc connaître par son site, ses réseaux et ses applications.",
  source: "https://support.google.com/business/answer/13763036",
};

/* ───────────────────────── Réseaux sociaux ───────────────────────── */

export type Network = "tiktok" | "instagram" | "facebook" | "linkedin" | "youtube";
export const NETWORKS: {
  key: Network;
  label: string;
  /** Adresse de création du compte (ou de la page). */
  createUrl: string;
  /** Début obligatoire de l'adresse du profil (contrôle de saisie). */
  host: RegExp;
  /** Limite de la biographie sur la plateforme (caractères). */
  bioMax: number;
  bio: string;
  tip: string;
}[] = [
  {
    key: "tiktok",
    label: "TikTok",
    createUrl: "https://www.tiktok.com/signup",
    host: /^https:\/\/(www\.)?tiktok\.com\/@[\w.]+\/?$/,
    bioMax: 80,
    bio: "Le système des restos. Hygiène, planning, achats. Ouvert à tous, sans paiement",
    tip: "Vidéos verticales de 15 à 45 secondes, filmées en cuisine : un geste, un avant/après, un chiffre.",
  },
  {
    key: "instagram",
    label: "Instagram",
    createUrl: "https://www.instagram.com/accounts/emailsignup/",
    host: /^https:\/\/(www\.)?instagram\.com\/[\w.]+\/?$/,
    bioMax: 150,
    bio: "ALTAIR, le système des restaurateurs 🦅\nHACCP · planning · pointeuse · commandes fournisseurs\nOuvert à tous, sans paiement. Rejoins les membres 👇",
    tip: "Carrousels « la règle expliquée » tirés des conseils du site, et Reels repris de TikTok.",
  },
  {
    key: "facebook",
    label: "Facebook",
    createUrl: "https://www.facebook.com/pages/create",
    // Une page neuve n'a pas encore de nom : « profile.php?id=… » (C14-064).
    host: /^https:\/\/(www\.)?facebook\.com\/(profile\.php\?id=\d+|(?!profile\.php)[\w.\-]+\/?|(people|p)\/[^/?#\s"'<>]+(\/\d+)?\/?)$/,
    bioMax: 255,
    bio: "ALTAIR réunit l'hygiène, l'équipe et les achats d'un restaurant dans un seul système, sur ordinateur, tablette et téléphone. Imaginé par un restaurateur, ouvert à tous les restaurants de France, sans paiement : rapide, brasserie, traditionnel, groupe.",
    tip: "Partager chaque conseil du site dans les groupes de restaurateurs, avec une vraie question pour lancer la discussion.",
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    createUrl: "https://www.linkedin.com/company/setup/new/",
    host: /^https:\/\/(www\.)?linkedin\.com\/company\/[\w\-]+\/?$/,
    bioMax: 120,
    bio: "Le système des restaurants : hygiène, équipe, achats. Créé par un restaurateur. Ouvert à tous, sans paiement.",
    tip: "Pour les directeurs de groupes et les écoles hôtelières : coulisses, nouveautés, chiffres du métier.",
  },
  {
    key: "youtube",
    label: "YouTube",
    createUrl: "https://www.youtube.com/create_channel",
    host: /^https:\/\/(www\.)?youtube\.com\/@[\w.\-]+\/?$/,
    bioMax: 1000,
    bio: "Tutoriels ALTAIR, module par module : relevés HACCP, planning de la semaine, pointeuse, commandes fournisseurs, inventaires, fiches techniques. Pour tous les restaurants de France.",
    tip: "Un tutoriel par module (2 à 4 minutes) : Google affiche souvent les vidéos YouTube dans ses résultats.",
  },
];

export const HANDLE = "altair.paris";

export type Post = {
  week: number;
  day: string;
  networks: Network[];
  format: string;
  /** Première phrase (ou texte à l'écran pour une vidéo). */
  hook: string;
  caption: string;
  hashtags: string;
  link: string;
};

/** Repère d'une publication parmi les actions cochées (« post-1-lundi »). */
export const postId = (p: Pick<Post, "week" | "day">) => `post-${p.week}-${p.day.toLowerCase()}`;

/** Quatre semaines de publications prêtes à copier (trois par semaine). */
export const POSTS: Post[] = [
  {
    week: 1,
    day: "Lundi",
    networks: ["tiktok", "instagram", "facebook"],
    format: "Vidéo 20 s : on filme le classeur HACCP qu'on referme, puis la tablette",
    hook: "Le classeur HACCP, c'est fini.",
    caption:
      "Relevés de température, nettoyage, réceptions, traçabilité : tout se fait sur la tablette de la cuisine, en quelques secondes, et le jour du contrôle le dossier est prêt. Créé par un restaurateur, pour tous les restaurants.",
    hashtags: "#restaurant #haccp #cuisine #restaurateur #hygienealimentaire",
    link: `${SITE}${guidePath("logiciel-haccp-restaurant")}`,
  },
  {
    week: 1,
    day: "Mercredi",
    networks: ["instagram", "facebook", "linkedin"],
    format: "Carrousel 5 images : le tableau des températures",
    hook: "Viande hachée : +2 °C. Plats cuisinés à l'avance : +3 °C. Tu connais les autres ?",
    caption:
      "Les températures maximales de conservation à afficher en cuisine, avec leurs sources officielles. Enregistre ce post pour ta prochaine mise en place.",
    hashtags: "#haccp #chambrefroide #cuisinepro #restauration #hygiene",
    link: `${SITE}${conseilPath("temperatures-conservation-restaurant")}`,
  },
  {
    week: 1,
    day: "Vendredi",
    networks: ["tiktok", "instagram"],
    format: "Vidéo face caméra 30 s, filmée par toi : l'histoire d'ALTAIR",
    hook: "J'en avais marre de payer cinq logiciels pour faire tourner mon resto.",
    caption:
      "Alors j'ai imaginé ALTAIR : l'hygiène, l'équipe et les achats au même endroit. Une idée de restaurateur, depuis 2021. Aujourd'hui, chaque restaurant de France peut devenir membre, sans paiement.",
    hashtags: "#restaurateur #entrepreneur #restaurant #brasserie #fastfood",
    link: `${SITE}/decouvrir/pourquoi`,
  },
  {
    week: 2,
    day: "Lundi",
    networks: ["tiktok", "instagram", "facebook"],
    format: "Vidéo 25 s : le planning de la semaine fait en direct, en accéléré",
    hook: "Le planning de ta brasserie, fini avant le service.",
    caption:
      "Glisser-déposer, heures comptées toutes seules, repères HCR signalés (durée du jour, repos), et chaque salarié reçoit son planning sur son téléphone.",
    hashtags: "#planning #brasserie #restaurant #managerrestaurant #hcr",
    link: `${SITE}${guidePath("planning-restaurant")}`,
  },
  {
    week: 2,
    day: "Mercredi",
    networks: ["instagram", "facebook", "linkedin"],
    format: "Carrousel 4 images : durée du travail HCR",
    hook: "Un cuisinier peut-il faire 12 heures ? Non. Voici les règles HCR.",
    caption:
      "11 h par jour pour un cuisinier, 11 h 30 pour la salle, 48 h par semaine au maximum, 11 h de repos entre deux journées. Les repères essentiels, avec leurs sources.",
    hashtags: "#hcr #restauration #droitdutravail #planning #restaurateur",
    link: `${SITE}${conseilPath("duree-du-travail-restaurant-hcr")}`,
  },
  {
    week: 2,
    day: "Vendredi",
    networks: ["tiktok", "instagram"],
    format: "Vidéo 15 s : pointage sur tablette, photo + signature",
    hook: "Pointer en un geste. Sans badge. Sans code.",
    caption:
      "La pointeuse d'ALTAIR tient sur une tablette à l'entrée : une photo, une signature, et les heures arrivent dans le planning et dans l'export du comptable.",
    hashtags: "#pointeuse #restaurant #equipe #fastfood #snack",
    link: `${SITE}${guidePath("pointeuse-restaurant")}`,
  },
  {
    week: 3,
    day: "Lundi",
    networks: ["tiktok", "instagram", "facebook"],
    format: "Vidéo 20 s : commande fournisseur envoyée depuis le téléphone",
    hook: "Ta commande fournisseur part avant la fin du service.",
    caption:
      "Le bon de commande est envoyé par e-mail au fournisseur, la livraison attendue apparaît sur la tablette, et s'il manque un carton l'avoir est demandé tout de suite.",
    hashtags: "#fournisseurs #restaurant #achats #cuisine #grossiste",
    link: `${SITE}${guidePath("commande-fournisseurs-restaurant")}`,
  },
  {
    week: 3,
    day: "Mercredi",
    networks: ["instagram", "facebook", "linkedin"],
    format: "Carrousel 5 images : le coût matière pas à pas",
    hook: "Ton plat à 18,70 € te coûte combien vraiment ?",
    caption:
      "La formule du coût matière, le coefficient et un exemple complet, hors taxes contre hors taxes. Le calcul que chaque chef devrait connaître par cœur.",
    hashtags: "#foodcost #coutmatiere #restaurant #chef #gestion",
    link: `${SITE}${conseilPath("calcul-cout-matiere-restaurant")}`,
  },
  {
    week: 3,
    day: "Vendredi",
    networks: ["tiktok", "instagram"],
    format: "Vidéo 30 s : avant/après d'une réception de livraison",
    hook: "Le livreur attend. Toi, tu contrôles en 30 secondes.",
    caption:
      "Température, état, quantités : la réception se contrôle sur la tablette à partir du bon de commande, et la photo de l'étiquette garde la traçabilité.",
    hashtags: "#haccp #livraison #restaurant #tracabilite #cuisine",
    link: `${SITE}${conseilPath("tracabilite-alimentaire-restaurant")}`,
  },
  {
    week: 4,
    day: "Lundi",
    networks: ["tiktok", "instagram", "facebook"],
    format: "Vidéo 30 s : le contrôle sanitaire arrive, on montre le dossier",
    hook: "L'inspecteur arrive. Tu lui tends la tablette.",
    caption:
      "Plan de maîtrise sanitaire, relevés, nettoyage, traçabilité : tout est rangé, daté et signé, et l'inspecteur peut même avoir un accès en lecture seule.",
    hashtags: "#controlesanitaire #haccp #restaurant #pms #hygiene",
    link: `${SITE}${conseilPath("plan-de-maitrise-sanitaire-restaurant")}`,
  },
  {
    week: 4,
    day: "Mercredi",
    networks: ["instagram", "facebook", "linkedin"],
    format: "Carrousel 4 images : embaucher en règle",
    hook: "Un extra d'un soir ? La DPAE est obligatoire quand même.",
    caption:
      "DPAE avant la prise de poste, registre unique du personnel, contrat écrit, visite d'information : les démarches d'une embauche, dans l'ordre.",
    hashtags: "#embauche #restaurant #rh #dpae #extra",
    link: `${SITE}${conseilPath("embauche-restaurant-dpae-registre")}`,
  },
  {
    week: 4,
    day: "Vendredi",
    networks: ["tiktok", "instagram", "facebook", "linkedin"],
    format: "Vidéo 30 s : tour rapide des modules, musique rythmée",
    hook: "Un seul système pour tout le restaurant.",
    caption:
      "HACCP, planning, pointeuse, commandes, inventaires, fiches techniques, avis Google : ALTAIR réunit tout, sur ordinateur, tablette et téléphone. Restauration rapide, brasserie, restaurant ou groupe : ouvert à tous, sans paiement.",
    hashtags: "#restaurant #logiciel #brasserie #fastfood #restaurateur",
    link: `${SITE}/decouvrir`,
  },
];

/* ───────────────────────── Google Ads ───────────────────────── */

export type MatchType = "Exact" | "Phrase";
export type AdGroup = {
  name: string;
  finalUrl: string;
  keywords: { text: string; match: MatchType }[];
  /** Titres d'annonce responsive (30 caractères au plus, 3 à 15). */
  headlines: string[];
  /** Descriptions (90 caractères au plus, 2 à 4). */
  descriptions: string[];
};
export type Campaign = { name: string; goal: string; adGroups: AdGroup[] };

const COMMON_DESCRIPTIONS = [
  "Ouvert à tous les restaurants, sans paiement. Ordinateur, tablette et téléphone.",
  "Restauration rapide, brasserie, restaurant ou groupe : un seul système pour tout gérer.",
];

export const CAMPAIGNS: Campaign[] = [
  {
    name: "ALTAIR · Hygiène HACCP",
    goal: "Restaurateurs qui cherchent à remplacer le classeur HACCP.",
    adGroups: [
      {
        name: "Logiciel HACCP",
        finalUrl: `${SITE}${guidePath("logiciel-haccp-restaurant")}`,
        keywords: [
          { text: "logiciel haccp restaurant", match: "Phrase" },
          { text: "application haccp", match: "Phrase" },
          { text: "haccp tablette", match: "Phrase" },
          { text: "logiciel haccp", match: "Exact" },
          { text: "plan de maîtrise sanitaire numérique", match: "Phrase" },
          { text: "relevé température chambre froide application", match: "Phrase" },
        ],
        headlines: [
          "HACCP sur tablette",
          "Fini le classeur HACCP",
          "Relevés en quelques secondes",
          "Dossier prêt pour le contrôle",
          "Traçabilité par photo",
          "ALTAIR, l'HACCP simplifié",
          "Créé par un restaurateur",
          "Nettoyage et réceptions",
          "Ouvert à tous, sans paiement",
        ],
        descriptions: [
          "Températures, nettoyage, réceptions, traçabilité : tout est daté et signé sur tablette.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
    ],
  },
  {
    name: "ALTAIR · Équipe et planning",
    goal: "Gérants qui font le planning et le pointage à la main.",
    adGroups: [
      {
        name: "Planning restaurant",
        finalUrl: `${SITE}${guidePath("planning-restaurant")}`,
        keywords: [
          { text: "planning restaurant", match: "Phrase" },
          { text: "logiciel planning restaurant", match: "Phrase" },
          { text: "planning brasserie", match: "Phrase" },
          { text: "planning équipe restauration", match: "Phrase" },
          { text: "logiciel planning hcr", match: "Phrase" },
        ],
        headlines: [
          "Planning glisser-déposer",
          "Planning de restaurant",
          "Heures comptées toutes seules",
          "Repères HCR signalés",
          "Planning sur le téléphone",
          "ALTAIR pour votre équipe",
          "Créé par un restaurateur",
          "Ouvert à tous, sans paiement",
        ],
        descriptions: [
          "Glisser-déposer, heures et repos vérifiés, export clair pour le comptable en fin de mois.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
      {
        name: "Pointeuse restaurant",
        finalUrl: `${SITE}${guidePath("pointeuse-restaurant")}`,
        keywords: [
          { text: "pointeuse restaurant", match: "Phrase" },
          { text: "pointeuse restauration", match: "Phrase" },
          { text: "pointeuse tablette", match: "Phrase" },
          { text: "badgeuse restaurant", match: "Phrase" },
        ],
        headlines: [
          "Pointeuse sur tablette",
          "Photo et signature",
          "Pointage en un geste",
          "Heures reliées au planning",
          "ALTAIR, pointeuse resto",
          "Créé par un restaurateur",
          "Ouvert à tous, sans paiement",
        ],
        descriptions: [
          "Une tablette à l'entrée, une photo, une signature : les heures arrivent dans le planning.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
    ],
  },
  {
    name: "ALTAIR · Fournisseurs et achats",
    goal: "Chefs et gérants qui commandent par téléphone ou SMS.",
    adGroups: [
      {
        name: "Commandes fournisseurs",
        finalUrl: `${SITE}${guidePath("commande-fournisseurs-restaurant")}`,
        keywords: [
          { text: "commande fournisseur restaurant", match: "Phrase" },
          { text: "application commande fournisseur", match: "Phrase" },
          { text: "gestion des stocks restaurant", match: "Phrase" },
          { text: "inventaire restaurant application", match: "Phrase" },
        ],
        headlines: [
          "Commandes fournisseurs",
          "Bon de commande par e-mail",
          "Réception sur tablette",
          "Avoirs demandés tout de suite",
          "Inventaires chiffrés",
          "ALTAIR pour vos achats",
          "Créé par un restaurateur",
          "Ouvert à tous, sans paiement",
        ],
        descriptions: [
          "Commandez, recevez, contrôlez : la livraison est comparée au bon de commande sur tablette.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
      {
        name: "Fiches techniques",
        finalUrl: `${SITE}${guidePath("fiches-techniques-restaurant")}`,
        keywords: [
          { text: "fiche technique restaurant", match: "Phrase" },
          { text: "calcul coût matière", match: "Phrase" },
          { text: "logiciel fiche technique cuisine", match: "Phrase" },
        ],
        headlines: [
          "Fiches techniques en ligne",
          "Coût matière calculé",
          "Coût par portion",
          "Le vrai coût de l'assiette",
          "ALTAIR pour vos recettes",
          "Créé par un restaurateur",
          "Ouvert à tous, sans paiement",
        ],
        descriptions: [
          "Le coût de chaque portion est calculé à partir des prix de vos produits, sans calculette.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
    ],
  },
  {
    name: "ALTAIR · Restaurant tout-en-un",
    goal: "Recherches générales : rapide, brasserie, restaurant, groupe.",
    adGroups: [
      {
        name: "Logiciel restaurant",
        finalUrl: `${SITE}${guidePath("logiciel-restaurant")}`,
        keywords: [
          { text: "logiciel restaurant", match: "Phrase" },
          { text: "logiciel gestion restaurant", match: "Phrase" },
          { text: "logiciel restauration rapide", match: "Phrase" },
          { text: "logiciel brasserie", match: "Phrase" },
          { text: "application gestion restaurant", match: "Phrase" },
          { text: "altair restaurant", match: "Exact" },
        ],
        headlines: [
          "Un seul système pour tout",
          "Logiciel de restaurant",
          "HACCP, planning, achats",
          "Rapide, brasserie, restaurant",
          "Devenez membre d'ALTAIR",
          "Créé par un restaurateur",
          "Ordinateur, tablette, mobile",
          "Sans paiement",
        ],
        descriptions: [
          "HACCP, planning, pointeuse, commandes, inventaires, fiches techniques et avis Google.",
          ...COMMON_DESCRIPTIONS,
        ],
      },
    ],
  },
];

/** Mots-clés exclus de toutes les campagnes (recherches qui ne mènent jamais à un membre). */
export const NEGATIVE_KEYWORDS = [
  "emploi",
  "recrutement",
  "offre d'emploi",
  "stage",
  "formation haccp",
  "diplôme",
  "cours",
  "pdf",
  "exemple",
  "modèle word",
  "altair engineering",
  "altair hyperworks",
  "altair simulation",
  "étoile",
  "astronomie",
  "assassin's creed",
  "jeu",
];

/** Liens annexes (texte de 25 caractères au plus). */
export const SITELINKS: { text: string; url: string }[] = [
  { text: "Module HACCP", url: `${SITE}/decouvrir/modules/haccp` },
  { text: "Planning et pointeuse", url: `${SITE}/decouvrir/modules/rh-planning` },
  { text: "Commandes et achats", url: `${SITE}/decouvrir/modules/achats` },
  { text: "Démonstration", url: `${SITE}/decouvrir/demonstration` },
];

/** Accroches (25 caractères au plus). */
export const CALLOUTS = ["Sans paiement", "Ouvert à tous", "Créé par un restaurateur", "Tablette et téléphone"];

/** Budgets quotidiens proposés pour l'ensemble des campagnes, en centimes (partagés à parts égales entre elles). */
export const DAILY_BUDGETS_CENTS = [1000, 2000, 4000, 8000] as const;

/** Part de chaque campagne (centimes entiers, arrondie au centime inférieur : jamais plus que le total choisi). */
export const perCampaignCents = (totalDailyCents: number) => Math.floor(totalDailyCents / CAMPAIGNS.length);

/**
 * Plafond mensuel facturé par Google pour un budget quotidien moyen : 30,4 fois le budget quotidien
 * (support.google.com/google-ads/answer/2375423, relu le 21/12/2026). Calcul en centimes entiers.
 */
export const monthlyCapCents = (dailyCents: number) => Math.round((dailyCents * 304) / 10);

/** Fichier CSV des campagnes pour Google Ads Editor (Compte › Importer › Depuis un fichier). */
export function adsEditorCsv(totalDailyCents: number): string {
  const dailyBudgetCents = perCampaignCents(totalDailyCents);
  const H = 15;
  const D = 4;
  const header = [
    "Campaign",
    "Campaign Type",
    "Budget",
    "Campaign Status",
    "Networks",
    "Languages",
    "Location",
    "Ad group",
    "Keyword",
    "Criterion Type",
    "Ad type",
    "Final URL",
    ...Array.from({ length: H }, (_, i) => `Headline ${i + 1}`),
    ...Array.from({ length: D }, (_, i) => `Description ${i + 1}`),
  ];
  const budget = `${Math.floor(dailyBudgetCents / 100)}.${String(dailyBudgetCents % 100).padStart(2, "0")}`;
  const rows: string[][] = [];
  const blank = () => header.map(() => "");
  const set = (r: string[], col: string, v: string) => {
    r[header.indexOf(col)] = v;
  };
  for (const c of CAMPAIGNS) {
    const cr = blank();
    set(cr, "Campaign", c.name);
    set(cr, "Campaign Type", "Search");
    set(cr, "Budget", budget);
    // En pause : « Publier » dans Google Ads Editor n'engage aucune dépense tant que le porteur n'a pas activé la campagne.
    set(cr, "Campaign Status", "Paused");
    set(cr, "Networks", "Google search");
    set(cr, "Languages", "fr");
    set(cr, "Location", "France");
    rows.push(cr);
    for (const n of NEGATIVE_KEYWORDS) {
      const r = blank();
      set(r, "Campaign", c.name);
      set(r, "Keyword", n);
      set(r, "Criterion Type", "Campaign Negative Phrase");
      rows.push(r);
    }
    for (const g of c.adGroups) {
      const gr = blank();
      set(gr, "Campaign", c.name);
      set(gr, "Ad group", g.name);
      rows.push(gr);
      for (const k of g.keywords) {
        const r = blank();
        set(r, "Campaign", c.name);
        set(r, "Ad group", g.name);
        set(r, "Keyword", k.text);
        set(r, "Criterion Type", k.match);
        rows.push(r);
      }
      const ad = blank();
      set(ad, "Campaign", c.name);
      set(ad, "Ad group", g.name);
      set(ad, "Ad type", "Responsive search ad");
      set(ad, "Final URL", g.finalUrl);
      g.headlines.forEach((h, i) => set(ad, `Headline ${i + 1}`, h));
      g.descriptions.forEach((d, i) => set(ad, `Description ${i + 1}`, d));
      rows.push(ad);
    }
  }
  const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}

/** Étapes pour lancer les campagnes le jour où le porteur décide de payer. */
export const ADS_STEPS: { id: string; title: string; detail: string; href?: string }[] = [
  {
    id: "ads-compte",
    title: "Créer le compte Google Ads",
    detail:
      "Avec le compte Google d'ALTAIR. Choisir « Passer en mode Expert » pour ne pas lancer la campagne automatique proposée.",
    href: "https://ads.google.com/",
  },
  {
    id: "ads-editor",
    title: "Installer Google Ads Editor",
    detail: "Le logiciel de Google, sans frais, pour importer des campagnes complètes depuis un fichier.",
    href: "https://ads.google.com/intl/fr_fr/home/tools/ads-editor/",
  },
  {
    id: "ads-import",
    title: "Importer le fichier des campagnes",
    detail:
      "Télécharger le fichier ci-dessus, puis dans Google Ads Editor : Compte › Importer › Depuis un fichier. Vérifier, puis « Publier » : les campagnes arrivent en pause, rien n'est dépensé. Si Google demande une déclaration sur la publicité politique dans l'Union européenne, répondre non.",
  },
  {
    id: "ads-mesure",
    title: "Mesurer les inscriptions",
    detail:
      "Dans Google Ads : Objectifs › Conversions › Nouvelle action › Site web, page de confirmation d'inscription. Google donne alors une balise à poser sur le site ALTAIR : elle n'y est pas encore.",
  },
  {
    id: "ads-activer",
    title: "Activer les campagnes",
    detail:
      "Dans Google Ads, vérifier le budget et le moyen de paiement, puis passer chaque campagne de « En pause » à « Activée ». La dépense commence à ce moment-là.",
  },
  {
    id: "ads-bilan",
    title: "Laisser tourner deux semaines",
    detail: "Puis garder les mots-clés qui amènent des inscriptions, couper ceux qui ne coûtent que des clics.",
  },
];

/** Titre d'une action cochée : action Google, étape de Google Ads ou publication du calendrier. */
export function promoTitle(id: string): string | null {
  const post = POSTS.find((p) => postId(p) === id);
  if (post) return `Publication de la semaine ${post.week}, ${post.day.toLowerCase()}`;
  const step = ADS_STEPS.find((a) => a.id === id);
  if (step) return `Google Ads : ${step.title}`;
  return GOOGLE_ACTIONS.find((a) => a.id === id)?.title ?? null;
}
