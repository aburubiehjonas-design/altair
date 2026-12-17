/**
 * Référencement (v0.153) : catalogue des sites où inscrire un restaurant en France (Paris compris).
 * Contenu vérifié sur le web le 01/12/2026 (sources indiquées par site) : à quoi sert le site, coût, étapes d'inscription,
 * lien officiel, et état de son API. Aucune inscription n'est faite par ALTAIR : l'équipe s'inscrit avec la fiche pré-remplie,
 * ALTAIR suit l'état (détecté automatiquement quand une donnée d'un autre module le prouve) et signale les fiches à mettre à jour.
 */

export const DIRECTORY_CATEGORIES = [
  { code: "cartes", label: "Moteurs et cartes" },
  { code: "avis", label: "Avis et guides" },
  { code: "reservation", label: "Réservation" },
  { code: "livraison", label: "Livraison et anti-gaspi" },
  { code: "reseaux", label: "Réseaux sociaux" },
  { code: "annuaires", label: "Annuaires" },
  { code: "presse", label: "Presse et sorties (Paris)" },
  { code: "titres", label: "Titres-restaurant et événements" },
] as const;
export type DirectoryCategory = (typeof DIRECTORY_CATEGORIES)[number]["code"];

/** gratuit · gratuit avec options payantes · abonnement · commission par commande · sélection éditoriale (on ne s'inscrit pas). */
export const COSTS = {
  gratuit: { label: "Gratuit", tone: "success" },
  freemium: { label: "Gratuit + options payantes", tone: "success" },
  abonnement: { label: "Payant (abonnement)", tone: "warning" },
  commission: { label: "Commission par commande", tone: "warning" },
  selection: { label: "Sélection par la rédaction", tone: "neutral" },
} as const;
export type DirectoryCost = keyof typeof COSTS;

/** Champs de la fiche ALTAIR que le site demande, proposés prêts à copier. */
export type CopyField =
  | "name"
  | "address"
  | "phone"
  | "website"
  | "email"
  | "description"
  | "cuisines"
  | "price"
  | "hours"
  | "booking"
  | "menu";

export interface DirectoryDef {
  code: string;
  label: string;
  category: DirectoryCategory;
  /** Lien officiel d'inscription ou de revendication. */
  url: string;
  cost: DirectoryCost;
  costNote: string;
  why: string;
  steps: readonly string[];
  /** Champs à copier depuis la fiche ALTAIR. */
  fields: readonly CopyField[];
  /** API : « reliee » = ALTAIR sait déjà s'y relier (accès éditeur en attente), « lecture » = API publique en lecture seule, « aucune ». */
  api: { kind: "reliee" | "lecture" | "partenaire" | "aucune"; note: string };
  /** Indispensable pour un restaurant (compte dans le score). */
  main?: true;
  source: string;
  checkedOn: string;
}

const NAP: CopyField[] = ["name", "address", "phone", "website"];
const FULL: CopyField[] = [
  "name",
  "address",
  "phone",
  "website",
  "email",
  "description",
  "cuisines",
  "price",
  "hours",
  "booking",
  "menu",
];
const D = "2026-12-01",
  D2 = "2026-12-08";

export const DIRECTORY_CATALOG: readonly DirectoryDef[] = [
  // Moteurs et cartes
  {
    code: "google",
    label: "Google (fiche d'établissement)",
    category: "cartes",
    url: "https://business.google.com/",
    cost: "gratuit",
    main: true,
    costNote: "Fiche gratuite ; publicités Google Ads facultatives.",
    why: "La fiche qui apparaît dans Google Recherche et Google Maps : horaires, photos, avis, bouton Réserver. C'est la première source de clients pour un restaurant.",
    steps: [
      "Ouvrez business.google.com avec le compte Google du restaurant.",
      "Cherchez le nom du restaurant : revendiquez la fiche si elle existe, sinon créez-la (catégorie « Restaurant »).",
      "Collez nom, adresse, téléphone et site exactement comme ci-dessous.",
      "Validez la fiche (vidéo, appel ou courrier selon ce que Google propose).",
      "Ajoutez horaires, description, lien de réservation et photos, puis reliez le compte Google dans ALTAIR (Comptes à relier).",
    ],
    fields: FULL,
    api: {
      kind: "reliee",
      note: "API Google Business Profile reliée dans ALTAIR (avis, actualités) : la fiche est détectée automatiquement dès que le compte Google est relié. Accès API demandé à Google, pas encore accordé.",
    },
    source: "support.google.com/business/answer/2911778",
    checkedOn: D,
  },
  {
    code: "apple",
    label: "Apple Plans (Business Connect)",
    category: "cartes",
    url: "https://businessconnect.apple.com/",
    cost: "gratuit",
    main: true,
    costNote: "Gratuit.",
    why: "La fiche affichée dans Plans, Siri et Safari sur iPhone, iPad et Mac : environ la moitié des téléphones en France.",
    steps: [
      "Connectez-vous sur businessconnect.apple.com avec un identifiant Apple.",
      "Recherchez l'établissement et revendiquez-le, ou ajoutez-le.",
      "Collez les informations ci-dessous et choisissez la catégorie « Restaurant ».",
      "Validez (appel téléphonique ou justificatif).",
      "Ajoutez photos, horaires et le lien de réservation (« Showcase » et actions).",
    ],
    fields: FULL,
    api: {
      kind: "partenaire",
      note: "API Business Connect réservée aux partenaires agréés par Apple : pas de synchronisation possible aujourd'hui.",
    },
    source: "support.apple.com/fr-afri/guide/apple-business-connect",
    checkedOn: D,
  },
  {
    code: "bing",
    label: "Bing Places",
    category: "cartes",
    url: "https://www.bingplaces.com/",
    cost: "gratuit",
    main: true,
    costNote: "Gratuit.",
    why: "Alimente Bing, Copilot, DuckDuckGo et plusieurs assistants IA : souvent oublié, donc facile à gagner.",
    steps: [
      "Ouvrez bingplaces.com et connectez-vous (compte Microsoft, Google ou Facebook).",
      "Le plus rapide : « Importer depuis Google Business Profile » (vos informations Google sont reprises).",
      "Sinon, ajoutez l'établissement et collez les informations ci-dessous.",
      "Validez la fiche (code par téléphone, e-mail ou courrier).",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Pas d'API publique de gestion ; l'import depuis Google évite la ressaisie." },
    source: "blogs.bing.com (Introducing the New Bing Places for Business, octobre 2025)",
    checkedOn: D,
  },
  {
    code: "waze",
    label: "Waze",
    category: "cartes",
    url: "https://www.waze.com/editor",
    cost: "freemium",
    costNote: "Lieu gratuit ; publicités Waze Ads payantes.",
    why: "Les conducteurs trouvent le restaurant et y sont guidés ; utile si vous êtes sur un axe passant ou proposez un parking.",
    steps: [
      "Ouvrez l'éditeur de carte Waze (waze.com/editor) avec un compte Waze.",
      "Placez un « Lieu » sur l'entrée du restaurant, catégorie « Restaurant ».",
      "Collez nom, adresse, téléphone, site et horaires.",
      "Le lieu est validé par les éditeurs bénévoles de Waze (quelques jours).",
    ],
    fields: ["name", "address", "phone", "website", "hours"],
    api: { kind: "aucune", note: "Pas d'API publique d'ajout de lieu." },
    source: "support.google.com/waze/answer/6263233",
    checkedOn: D,
  },
  {
    code: "mappy",
    label: "Mappy",
    category: "cartes",
    url: "https://fr.mappy.com/",
    cost: "freemium",
    costNote: "Présence reprise des annuaires ; offres de visibilité payantes.",
    why: "Plan et itinéraires très utilisés en France ; Mappy reprend une grande partie des fiches de PagesJaunes (même groupe historique).",
    steps: [
      "Vérifiez d'abord votre fiche PagesJaunes : Mappy en reprend les informations.",
      "Cherchez le restaurant sur fr.mappy.com.",
      "S'il manque ou est faux, signalez-le depuis la fiche (« Signaler une erreur ») avec les informations ci-dessous.",
    ],
    fields: NAP,
    api: { kind: "aucune", note: "Pas d'API publique de gestion." },
    source: "blog.mappy.com/entreprise/nos-offres-commerciales",
    checkedOn: D,
  },
  {
    code: "osm",
    label: "OpenStreetMap",
    category: "cartes",
    url: "https://www.openstreetmap.org/",
    cost: "gratuit",
    costNote: "Gratuit, carte libre.",
    why: "Carte libre reprise par de nombreuses applications (Organic Maps, certains GPS, applis vélo, assistants IA).",
    steps: [
      "Créez un compte sur openstreetmap.org.",
      "Cliquez sur « Modifier », placez un point sur le restaurant.",
      "Choisissez « Restaurant » puis collez nom, adresse, téléphone, site et horaires.",
      "Enregistrez avec un commentaire (ex. « ajout du restaurant »).",
    ],
    fields: ["name", "address", "phone", "website", "hours", "cuisines"],
    api: {
      kind: "aucune",
      note: "API d'édition ouverte, mais l'ajout doit rester fait par une personne (règles de la communauté OSM).",
    },
    source: "wiki.openstreetmap.org/wiki/FR:Beginners_Guide",
    checkedOn: D,
  },
  {
    code: "foursquare",
    label: "Foursquare / Swarm",
    category: "cartes",
    url: "https://foursquare.com/",
    cost: "gratuit",
    costNote: "Revendication gratuite.",
    why: "Sa base de lieux alimente de nombreuses applis (Uber, Snapchat, assistants IA…) : une fiche juste s'y propage.",
    steps: [
      "Cherchez le restaurant sur foursquare.com (ou dans l'appli Swarm).",
      "Sur la fiche, choisissez « Revendiquer ce lieu » (Claim this business).",
      "Validez par téléphone ou e-mail.",
      "Corrigez avec les informations ci-dessous.",
    ],
    fields: NAP,
    api: {
      kind: "lecture",
      note: "Places API Foursquare : lecture des lieux (offre gratuite limitée), pas de modification de fiche.",
    },
    source: "support.foursquare.com/hc/en-us/articles/23646714300444-Claiming-a-listing",
    checkedOn: D,
  },

  // Avis et guides
  {
    code: "tripadvisor",
    label: "Tripadvisor",
    category: "avis",
    url: "https://www.tripadvisor.fr/Owners",
    cost: "freemium",
    costNote: "Fiche et réponses aux avis gratuites ; options marketing payantes.",
    why: "Premier site d'avis des touristes à Paris ; la note influence le choix des visiteurs étrangers.",
    steps: [
      "Cherchez le restaurant sur tripadvisor.fr/Owners.",
      "Revendiquez la fiche (ou ajoutez l'établissement).",
      "Validez par téléphone, carte bancaire (sans débit) ou e-mail professionnel.",
      "Complétez avec les informations ci-dessous et ajoutez le lien de la fiche dans ALTAIR.",
    ],
    fields: FULL,
    api: {
      kind: "lecture",
      note: "Content API Tripadvisor : lecture seule de la fiche et de quelques avis (clé gratuite avec quota). Pas de modification de fiche.",
    },
    source: "tripadvisor-content-api.readme.io/reference/faq",
    checkedOn: D,
  },
  {
    code: "yelp",
    label: "Yelp",
    category: "avis",
    url: "https://biz.yelp.fr/",
    cost: "freemium",
    costNote: "Fiche gratuite ; publicité payante.",
    why: "Utilisé par les visiteurs américains et repris par certains assistants IA et applis de cartes.",
    steps: [
      "Ouvrez biz.yelp.fr et cherchez le restaurant.",
      "Revendiquez la fiche ou créez-la.",
      "Validez par téléphone ou e-mail.",
      "Collez les informations ci-dessous.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "API Yelp Fusion devenue payante : pas de synchronisation prévue." },
    source: "biz.yelp.fr ; godaddy.com/fr/help/list-my-business-on-yelp-40123",
    checkedOn: D,
  },
  {
    code: "restaurantguru",
    label: "Restaurant Guru",
    category: "avis",
    url: "https://restaurantguru.com/",
    cost: "freemium",
    costNote: "Fiche créée automatiquement ; revendication gratuite, options payantes.",
    why: "Agrège les avis de plusieurs sites et apparaît souvent dans Google : mieux vaut que les informations y soient justes.",
    steps: [
      "Cherchez le restaurant sur restaurantguru.com.",
      "Sur la fiche, choisissez l'option propriétaire (« Is this your restaurant? »).",
      "Validez puis corrigez avec les informations ci-dessous.",
    ],
    fields: ["name", "address", "phone", "website", "hours", "menu"],
    api: { kind: "aucune", note: "Aucune API publique." },
    source: "restaurant-guru.in/businessLanding",
    checkedOn: D,
  },
  {
    code: "petitfute",
    label: "Petit Futé",
    category: "avis",
    url: "https://pro.petitfute.com/",
    cost: "freemium",
    costNote: "Espace pro gratuit ; parution mise en avant payante.",
    why: "Guide connu des Français, en ligne et en librairie.",
    steps: [
      "Créez votre espace sur pro.petitfute.com.",
      "Cherchez l'établissement ou proposez-le.",
      "Collez description, coordonnées et horaires ci-dessous, ajoutez des photos.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Aucune API publique." },
    source: "pro.petitfute.com/pdf/espacepro-petitfute-tutoriel.pdf",
    checkedOn: D,
  },
  {
    code: "michelin",
    label: "Guide Michelin",
    category: "avis",
    url: "https://guide.michelin.com/fr/fr",
    cost: "selection",
    costNote: "Gratuit et non achetable : sélection par les inspecteurs, de façon anonyme.",
    why: "La référence gastronomique ; une mention (Bib Gourmand, Assiette, étoile) attire des clients de loin.",
    steps: [
      "On ne s'inscrit pas : les inspecteurs choisissent seuls.",
      "Vous pouvez signaler l'ouverture ou un changement via le formulaire de contact du site.",
      "Gardez à jour la fiche si vous êtes sélectionné.",
    ],
    fields: ["name", "address", "phone", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "guide.michelin.com/lu/fr/faq-foire-aux-questions-lu",
    checkedOn: D,
  },
  {
    code: "gaultmillau",
    label: "Gault&Millau",
    category: "avis",
    url: "https://fr.gaultmillau.com/",
    cost: "selection",
    costNote: "Sélection par les inspecteurs ; aucun coût pour figurer.",
    why: "Guide gastronomique reconnu (toques) ; utile pour une cuisine de chef.",
    steps: [
      "On ne s'inscrit pas : la rédaction choisit.",
      "Vous pouvez présenter votre restaurant via la page contact du site.",
      "Si vous êtes référencé, vérifiez vos coordonnées.",
    ],
    fields: ["name", "address", "phone", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "fr.gaultmillau.com",
    checkedOn: D,
  },
  {
    code: "lefooding",
    label: "Le Fooding",
    category: "avis",
    url: "https://lefooding.com/",
    cost: "selection",
    costNote: "Sélection éditoriale, non payante.",
    why: "Guide des tables tendance, très lu à Paris.",
    steps: [
      "On ne s'inscrit pas : la rédaction choisit.",
      "Présentez le restaurant à la rédaction (contact du site) avec la description ci-dessous et quelques photos.",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "lefooding.com",
    checkedOn: D,
  },
  {
    code: "routard",
    label: "Le Routard",
    category: "avis",
    url: "https://www.routard.com/",
    cost: "selection",
    costNote: "Sélection éditoriale.",
    why: "Guide de voyage très lu ; une adresse citée attire touristes et visiteurs de province.",
    steps: [
      "On ne s'inscrit pas : la rédaction choisit.",
      "Présentez votre restaurant via le contact du site avec la fiche ci-dessous.",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "routard.com",
    checkedOn: D,
  },

  // Réservation
  {
    code: "thefork",
    label: "TheFork",
    category: "reservation",
    url: "https://www.theforkmanager.com/",
    cost: "abonnement",
    costNote: "Abonnement mensuel et frais par client venu via TheFork (tarif sur devis).",
    why: "Première plateforme de réservation en France ; visibilité auprès de millions d'utilisateurs, promotions possibles.",
    steps: [
      "Demandez une démonstration sur theforkmanager.com.",
      "Choisissez l'offre et signez le contrat.",
      "Remplissez la fiche avec les informations ci-dessous.",
      "Collez le lien de votre page TheFork dans ALTAIR (Réservations › Plateformes) pour que les réservations arrivent dans l'agenda.",
    ],
    fields: FULL,
    api: {
      kind: "partenaire",
      note: "API réservée aux partenaires TheFork : import des réservations prêt dans ALTAIR, accès non accordé.",
    },
    source: "theforkmanager.com ; capterra.fr/software/1085063/TheFork-Manager",
    checkedOn: D,
  },
  {
    code: "opentable",
    label: "OpenTable",
    category: "reservation",
    url: "https://restaurant.opentable.fr/",
    cost: "abonnement",
    costNote: "Abonnement mensuel et frais par client selon l'offre.",
    why: "Réservations des clients internationaux (États-Unis, Royaume-Uni), présent dans Google et Apple Plans.",
    steps: [
      "Demandez une offre sur restaurant.opentable.fr.",
      "Signez puis complétez la fiche avec les informations ci-dessous.",
      "Collez le lien de votre page OpenTable dans ALTAIR (bouton Réserver).",
    ],
    fields: FULL,
    api: { kind: "partenaire", note: "API réservée aux partenaires OpenTable ; non accordée." },
    source: "restaurant.opentable.fr",
    checkedOn: D,
  },
  {
    code: "zenchef",
    label: "Zenchef",
    category: "reservation",
    url: "https://www.zenchef.com/fr",
    cost: "abonnement",
    costNote: "Abonnement mensuel, sans commission par couvert.",
    why: "Module de réservation diffusé sur Google, Instagram et des guides partenaires (dont Petit Futé).",
    steps: [
      "Demandez une démonstration sur zenchef.com.",
      "Signez puis complétez la fiche avec les informations ci-dessous.",
      "Collez le lien Zenchef dans ALTAIR (bouton Réserver).",
    ],
    fields: FULL,
    api: { kind: "partenaire", note: "API partenaires Zenchef ; non accordée." },
    source: "zenchef.com ; help.zenchef.com/hc/en-gb/articles/26669134291357-Le-Petit-Fut%C3%A9",
    checkedOn: D,
  },

  // Livraison et anti-gaspi
  {
    code: "ubereats",
    label: "Uber Eats",
    category: "livraison",
    url: "https://merchants.ubereats.com/fr/fr/",
    cost: "commission",
    costNote: "Commission sur chaque commande selon l'offre choisie (à lire au contrat).",
    why: "Livraison et vente à emporter : visible dans l'appli Uber Eats par tout le quartier.",
    steps: [
      "Inscrivez-vous sur merchants.ubereats.com.",
      "Envoyez les documents demandés (Kbis, RIB, pièce d'identité, carte).",
      "Choisissez l'offre (livraison, à emporter) et activez la tablette ou l'intégration caisse.",
      "Copiez la carte et les horaires ci-dessous.",
    ],
    fields: ["name", "address", "phone", "description", "cuisines", "hours", "menu"],
    api: { kind: "partenaire", note: "API réservée aux intégrateurs agréés Uber Eats." },
    source: "uber.com/legal/uber-eats/terms/fr-fr ; fooderise.com (commissions 2026)",
    checkedOn: D,
  },
  {
    code: "deliveroo",
    label: "Deliveroo",
    category: "livraison",
    url: "https://restaurants.deliveroo.com/fr/",
    cost: "commission",
    costNote: "Commission sur chaque commande selon l'offre (à lire au contrat).",
    why: "Livraison à Paris et dans les grandes villes.",
    steps: [
      "Inscrivez-vous sur restaurants.deliveroo.com.",
      "Envoyez les documents demandés et la carte.",
      "Choisissez l'offre et activez la tablette.",
      "Copiez les informations ci-dessous.",
    ],
    fields: ["name", "address", "phone", "description", "cuisines", "hours", "menu"],
    api: { kind: "partenaire", note: "API réservée aux partenaires Deliveroo." },
    source: "fooderise.com/en/blog/commission-deliveroo-restaurant-france-pourcentage-2026",
    checkedOn: D,
  },
  {
    code: "justeat",
    label: "Just Eat",
    category: "livraison",
    url: "https://restaurants.just-eat.fr/",
    cost: "commission",
    costNote: "Commission sur chaque commande (à lire au contrat).",
    why: "Troisième plateforme de livraison en France.",
    steps: [
      "Inscrivez-vous sur restaurants.just-eat.fr.",
      "Envoyez documents et carte, choisissez livraison par Just Eat ou par vous.",
      "Copiez les informations ci-dessous.",
    ],
    fields: ["name", "address", "phone", "description", "cuisines", "hours", "menu"],
    api: { kind: "partenaire", note: "API réservée aux partenaires." },
    source: "fooderise.com/en/blog/uber-eats-vs-deliveroo-vs-just-eat-comparatif-restaurateurs",
    checkedOn: D,
  },
  {
    code: "toogoodtogo",
    label: "Too Good To Go",
    category: "livraison",
    url: "https://www.toogoodtogo.com/fr/business",
    cost: "commission",
    costNote: "Frais par panier vendu et petit abonnement annuel (à lire au contrat).",
    why: "Vend les invendus en fin de service et fait découvrir le restaurant à de nouveaux clients du quartier.",
    steps: [
      "Inscrivez-vous sur toogoodtogo.com/fr/business.",
      "Indiquez les créneaux de retrait et la valeur des paniers.",
      "Copiez nom, adresse et description ci-dessous.",
    ],
    fields: ["name", "address", "phone", "description"],
    api: { kind: "aucune", note: "Pas d'API publique." },
    source: "toogoodtogo.com/fr/business",
    checkedOn: D,
  },

  // Réseaux sociaux
  {
    code: "instagram",
    label: "Instagram (profil professionnel)",
    category: "reseaux",
    url: "https://www.instagram.com/",
    cost: "gratuit",
    costNote: "Gratuit ; publicités facultatives.",
    why: "Le premier réflexe des clients pour voir les plats et l'ambiance ; bouton Réserver possible.",
    steps: [
      "Créez le compte du restaurant dans l'appli Instagram.",
      "Passez en compte professionnel (catégorie « Restaurant »).",
      "Collez description, adresse, téléphone et lien de réservation ci-dessous.",
      "Reliez-le à la page Facebook puis à ALTAIR (Réseaux sociaux) pour publier automatiquement.",
    ],
    fields: ["name", "address", "phone", "website", "description", "booking"],
    api: { kind: "reliee", note: "API Graph de Meta prévue dans ALTAIR (Réseaux sociaux) ; application Meta à créer." },
    source: "help.instagram.com (compte professionnel)",
    checkedOn: D,
  },
  {
    code: "facebook",
    label: "Facebook (page)",
    category: "reseaux",
    url: "https://www.facebook.com/pages/create",
    cost: "gratuit",
    costNote: "Gratuit ; publicités facultatives.",
    why: "Page indispensable pour Instagram professionnel, les avis Facebook et les recherches locales.",
    steps: [
      "Créez la page sur facebook.com/pages/create (catégorie « Restaurant »).",
      "Collez les informations ci-dessous (horaires, adresse, téléphone, site).",
      "Ajoutez le bouton « Réserver » avec votre lien de réservation.",
    ],
    fields: FULL,
    api: { kind: "reliee", note: "API Graph de Meta prévue dans ALTAIR (Réseaux sociaux) ; application Meta à créer." },
    source: "facebook.com/business/help",
    checkedOn: D,
  },
  {
    code: "tiktok",
    label: "TikTok (compte professionnel)",
    category: "reseaux",
    url: "https://www.tiktok.com/business/fr",
    cost: "gratuit",
    costNote: "Gratuit ; publicités facultatives.",
    why: "Vidéos courtes très regardées par les 18-35 ans pour choisir un restaurant.",
    steps: [
      "Créez le compte dans l'appli TikTok puis passez en compte professionnel.",
      "Collez la description et le lien du site ou de réservation ci-dessous.",
    ],
    fields: ["name", "website", "description", "booking"],
    api: { kind: "aucune", note: "Pas de synchronisation prévue pour l'instant." },
    source: "tiktok.com/business/fr",
    checkedOn: D,
  },
  {
    code: "pinterest",
    label: "Pinterest (compte professionnel)",
    category: "reseaux",
    url: "https://business.pinterest.com/fr/",
    cost: "gratuit",
    costNote: "Gratuit.",
    why: "Photos de plats et de décoration retrouvées longtemps dans les recherches ; utile pour événements et privatisations.",
    steps: [
      "Créez un compte professionnel sur business.pinterest.com.",
      "Collez nom, site et description ci-dessous.",
      "Publiez quelques photos des plats et de la salle.",
    ],
    fields: ["name", "website", "description"],
    api: { kind: "aucune", note: "Pas de synchronisation prévue." },
    source: "business.pinterest.com/fr",
    checkedOn: D,
  },
  {
    code: "snapchat",
    label: "Snapchat (profil public / Snap Map)",
    category: "reseaux",
    url: "https://businesshelp.snapchat.com/",
    cost: "gratuit",
    costNote: "Gratuit.",
    why: "Le restaurant apparaît sur la Snap Map, très consultée par les jeunes pour sortir.",
    steps: [
      "Créez un profil public d'entreprise depuis l'appli Snapchat.",
      "Revendiquez le lieu sur la Snap Map.",
      "Collez adresse, horaires, téléphone et site ci-dessous.",
    ],
    fields: ["name", "address", "phone", "website", "hours"],
    api: { kind: "aucune", note: "Pas de synchronisation prévue." },
    source: "businesshelp.snapchat.com",
    checkedOn: D,
  },
  {
    code: "whatsapp",
    label: "WhatsApp Business",
    category: "reseaux",
    url: "https://business.whatsapp.com/",
    cost: "gratuit",
    costNote: "Appli gratuite.",
    why: "Fiche entreprise avec horaires et adresse, réponses rapides aux demandes de réservation et de groupes.",
    steps: [
      "Installez l'appli WhatsApp Business avec le numéro du restaurant.",
      "Remplissez le profil professionnel avec les informations ci-dessous.",
    ],
    fields: ["name", "address", "email", "website", "description", "hours"],
    api: { kind: "aucune", note: "API WhatsApp payante par conversation : pas prévue." },
    source: "business.whatsapp.com",
    checkedOn: D,
  },

  // Annuaires
  {
    code: "pagesjaunes",
    label: "PagesJaunes",
    category: "annuaires",
    url: "https://www.solocal.com/",
    cost: "freemium",
    costNote: "Fiche de base gratuite ; offres Solocal payantes.",
    why: "Annuaire très consulté en France, repris par Mappy et d'autres services.",
    steps: [
      "Cherchez le restaurant sur pagesjaunes.fr.",
      "Choisissez « Gérer cette fiche » (espace pro Solocal) ou ajoutez l'établissement.",
      "Validez puis collez les informations ci-dessous.",
      "Refusez les options payantes si vous ne les voulez pas : la fiche reste gratuite.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Pas d'API publique pour les restaurateurs." },
    source: "solocal.com ; help.solocal.com",
    checkedOn: D,
  },
  {
    code: "hoodspot",
    label: "Hoodspot",
    category: "annuaires",
    url: "https://www.hoodspot.fr/",
    cost: "gratuit",
    costNote: "Gratuit.",
    why: "Annuaire local français bien positionné dans Google : un lien de plus vers votre site.",
    steps: [
      "Cherchez le restaurant sur hoodspot.fr.",
      "Revendiquez ou ajoutez la fiche, puis collez les informations ci-dessous.",
    ],
    fields: NAP,
    api: { kind: "aucune", note: "Aucune API." },
    source: "hoodspot.fr",
    checkedOn: D,
  },
  {
    code: "cylex",
    label: "Cylex",
    category: "annuaires",
    url: "https://www.cylex-france.fr/",
    cost: "freemium",
    costNote: "Fiche gratuite ; options payantes.",
    why: "Annuaire européen repris par d'autres sites : renforce la cohérence de vos coordonnées.",
    steps: [
      "Ouvrez cylex-france.fr et choisissez « Ajouter une entreprise ».",
      "Collez les informations ci-dessous et validez par e-mail.",
    ],
    fields: NAP,
    api: { kind: "aucune", note: "Aucune API." },
    source: "cylex-france.fr",
    checkedOn: D,
  },
  {
    code: "infobel",
    label: "Infobel",
    category: "annuaires",
    url: "https://www.infobel.com/fr/france",
    cost: "freemium",
    costNote: "Fiche gratuite ; options payantes.",
    why: "Annuaire international qui fournit des données à d'autres services.",
    steps: [
      "Cherchez le restaurant sur infobel.com.",
      "Corrigez ou ajoutez la fiche avec les informations ci-dessous.",
    ],
    fields: NAP,
    api: { kind: "aucune", note: "Aucune API." },
    source: "infobel.com",
    checkedOn: D,
  },
  {
    code: "parisinfo",
    label: "Paris je t'aime (Office de tourisme)",
    category: "annuaires",
    url: "https://pro.parisjetaime.com/",
    cost: "abonnement",
    costNote: "Référencement des restaurants lié à l'adhésion à l'Office de tourisme (payante).",
    why: "Le site officiel des visiteurs de Paris ; utile pour les touristes et les groupes.",
    steps: [
      "Consultez l'espace pro de l'Office de tourisme (pro.parisjetaime.com).",
      "Demandez les conditions d'adhésion.",
      "Si vous adhérez, collez la fiche ci-dessous.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Aucune API." },
    source: "pro.parisjetaime.com",
    checkedOn: D,
  },

  // Presse et sorties (Paris)
  {
    code: "timeout",
    label: "Time Out Paris",
    category: "presse",
    url: "https://www.timeout.fr/paris",
    cost: "selection",
    costNote: "Sélection éditoriale.",
    why: "Média de sorties très lu à Paris ; une citation fait venir du monde.",
    steps: [
      "Envoyez un court message à la rédaction (contact du site) avec la description ci-dessous, la carte et 3 photos.",
      "Prévenez-les de vos nouveautés (ouverture, nouveau chef, terrasse).",
    ],
    fields: ["name", "address", "website", "description", "menu"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "timeout.fr/paris",
    checkedOn: D,
  },
  {
    code: "sortiraparis",
    label: "Sortir à Paris",
    category: "presse",
    url: "https://www.sortiraparis.com/",
    cost: "selection",
    costNote: "Sélection éditoriale ; contenus sponsorisés payants.",
    why: "Site de sorties parisien très consulté (nouveautés, terrasses, brunchs).",
    steps: ["Envoyez votre actualité à la rédaction (contact du site) avec la fiche ci-dessous et des photos."],
    fields: ["name", "address", "website", "description", "menu"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "sortiraparis.com",
    checkedOn: D,
  },
  {
    code: "lebonbon",
    label: "Le Bonbon",
    category: "presse",
    url: "https://www.lebonbon.fr/paris/",
    cost: "selection",
    costNote: "Sélection éditoriale ; partenariats payants.",
    why: "Média de sorties des 20-35 ans à Paris, très relayé sur Instagram.",
    steps: ["Présentez le restaurant à la rédaction (contact du site) avec la fiche ci-dessous et des photos."],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "lebonbon.fr/paris",
    checkedOn: D,
  }, // Ajouts v0.280 (lot Marketing › Google) : vérifiés le 2026-12-08.
  {
    code: "lonelyplanet",
    label: "Lonely Planet",
    category: "avis",
    url: "https://www.lonelyplanet.com/france/paris",
    cost: "selection",
    costNote: "Sélection par les auteurs du guide ; on ne s'inscrit pas.",
    why: "Guide de voyage très lu par les touristes étrangers.",
    steps: [
      "Gardez une fiche Google et Tripadvisor impeccables : les auteurs s'en servent pour repérer les adresses.",
      "Vous pouvez présenter le restaurant via le formulaire de contact du site, avec la fiche ci-dessous.",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "lonelyplanet.com",
    checkedOn: D2,
  },
  {
    code: "laliste",
    label: "La Liste",
    category: "avis",
    url: "https://www.laliste.com/",
    cost: "selection",
    costNote: "Classement établi à partir des guides et des avis ; on ne s'inscrit pas.",
    why: "Classement international qui agrège guides et avis : vos bonnes notes ailleurs y comptent.",
    steps: [
      "Vérifiez si le restaurant apparaît sur laliste.com.",
      "Si une information est fausse, signalez-la via le contact du site avec la fiche ci-dessous.",
    ],
    fields: NAP,
    api: { kind: "aucune", note: "Aucune API." },
    source: "laliste.com",
    checkedOn: D2,
  },
  {
    code: "happycow",
    label: "HappyCow (végétarien et vegan)",
    category: "avis",
    url: "https://www.happycow.net/claim-listing",
    cost: "gratuit",
    costNote: "Fiche gratuite, revendication gratuite.",
    why: "Le guide mondial des adresses végétariennes et vegan : utile si votre carte a des plats sans viande.",
    steps: [
      "Cherchez le restaurant sur happycow.net.",
      "S'il existe, choisissez « Claim listing » ; sinon proposez-le (« Add listing »).",
      "Collez les informations ci-dessous et précisez vos plats végétariens ou vegan.",
    ],
    fields: ["name", "address", "phone", "website", "description", "hours", "menu"],
    api: { kind: "aucune", note: "Aucune API pour les restaurateurs." },
    source: "happycow.net/claim-listing ; happycow.net/business/faq",
    checkedOn: D2,
  },
  {
    code: "mapstr",
    label: "Mapstr",
    category: "cartes",
    url: "https://mapstr.com/mapstr-pro/restaurants-hotels-bars",
    cost: "freemium",
    costNote: "Application gratuite pour les clients ; offres pro payantes chez Mapstr.",
    why: "Application française où les clients enregistrent et partagent leurs adresses préférées.",
    steps: [
      "Vérifiez que le restaurant apparaît dans l'application Mapstr.",
      "Pour gérer la fiche, consultez l'espace pro (mapstr.com/mapstr-pro) et collez les informations ci-dessous.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Aucune API publique." },
    source: "mapstr.com/mapstr-pro/restaurants-hotels-bars",
    checkedOn: D2,
  },
  {
    code: "linkedin",
    label: "LinkedIn (page entreprise)",
    category: "reseaux",
    url: "https://www.linkedin.com/company/setup/new/",
    cost: "gratuit",
    costNote: "Page gratuite ; publicités facultatives.",
    why: "Utile pour les repas d'affaires, les groupes et le recrutement de l'équipe.",
    steps: [
      "Connectez-vous à LinkedIn et créez une page « Entreprise ».",
      "Ajoutez le logo, la description, le site et l'adresse ci-dessous.",
      "Publiez de temps en temps (nouvelle carte, recrutement).",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "API réservée aux partenaires LinkedIn : non reliée." },
    source: "linkedin.com/help/linkedin/answer/a543852",
    checkedOn: D2,
  },
  {
    code: "youtube",
    label: "YouTube (chaîne)",
    category: "reseaux",
    url: "https://www.youtube.com/",
    cost: "gratuit",
    costNote: "Gratuit.",
    why: "Vidéos courtes (Shorts) de vos plats et de la salle : YouTube est aussi un moteur de recherche, et Google affiche ses vidéos.",
    steps: [
      "Créez une chaîne au nom du restaurant avec le compte Google de l'établissement.",
      "Ajoutez la description, le site et l'adresse ci-dessous dans « À propos ».",
      "Publiez des vidéos courtes (préparation d'un plat, ambiance d'une soirée).",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "API YouTube non reliée dans ALTAIR." },
    source: "support.google.com/youtube/answer/1646861",
    checkedOn: D2,
  },
  {
    code: "justacote",
    label: "Justacote",
    category: "annuaires",
    url: "https://www.justacote.com/register?pro=1",
    cost: "freemium",
    costNote: "Fiche gratuite ; options payantes.",
    why: "Annuaire local français de commerces de proximité, bien présent dans Google.",
    steps: [
      "Créez un compte professionnel sur justacote.com.",
      "Revendiquez ou ajoutez le restaurant, puis collez les informations ci-dessous.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Aucune API." },
    source: "justacote.com/faq-pro",
    checkedOn: D2,
  },
  {
    code: "telephonefr",
    label: "Telephone.fr",
    category: "annuaires",
    url: "https://telephone.fr/suggerer-une-entreprise/",
    cost: "gratuit",
    costNote: "Ajout gratuit.",
    why: "Annuaire téléphonique en ligne : un lien de plus avec les mêmes coordonnées.",
    steps: ["Ouvrez la page « Suggérer une entreprise » de telephone.fr.", "Collez les informations ci-dessous."],
    fields: NAP,
    api: { kind: "aucune", note: "Aucune API." },
    source: "telephone.fr/suggerer-une-entreprise",
    checkedOn: D2,
  },
  {
    code: "annuaireentreprises",
    label: "Annuaire des Entreprises (État)",
    category: "annuaires",
    url: "https://annuaire-entreprises.data.gouv.fr/faq/modifier",
    cost: "gratuit",
    costNote: "Gratuit (service public).",
    why: "Fiche officielle tirée du répertoire SIRENE : beaucoup d'annuaires recopient ces informations, elles doivent être justes.",
    steps: [
      "Cherchez votre SIRET sur annuaire-entreprises.data.gouv.fr.",
      "Vérifiez le nom commercial (enseigne) et l'adresse.",
      "Pour corriger, suivez la page « Modifier les informations » (déclaration au guichet unique de l'INPI ou à l'INSEE selon le cas).",
    ],
    fields: ["name", "address"],
    api: {
      kind: "lecture",
      note: "API publique Recherche d'entreprises en lecture seule (déjà utilisée par ALTAIR pour remplir le SIRET).",
    },
    source: "annuaire-entreprises.data.gouv.fr/faq/modifier",
    checkedOn: D2,
  },
  {
    code: "edenred",
    label: "Ticket Restaurant (Edenred)",
    category: "titres",
    url: "https://www.edenred.fr/ticket-restaurant/comment-accepter-ticket-restaurant",
    cost: "commission",
    costNote: "Commission sur les titres encaissés, selon le contrat d'affiliation.",
    why: "Les salariés cherchent dans l'application Edenred les restaurants qui acceptent leur carte : être affilié vous y fait apparaître.",
    steps: [
      "Ouvrez la page « Comment accepter Ticket Restaurant » d'Edenred.",
      "Demandez l'affiliation (SIRET, RIB, terminal de paiement).",
      "Vérifiez ensuite la fiche du restaurant dans l'application et collez les informations ci-dessous.",
    ],
    fields: ["name", "address", "phone", "hours"],
    api: { kind: "aucune", note: "Aucune API pour la fiche commerçant." },
    source: "edenred.fr/faq/partenaire/ticket-restaurant/affiliation",
    checkedOn: D2,
  },
  {
    code: "pluxee",
    label: "Pluxee (ex-Sodexo)",
    category: "titres",
    url: "https://www.pluxee.fr/products/commercant/rejoindre-le-reseau-titres-restaurant/",
    cost: "commission",
    costNote: "Commission sur les titres encaissés (tarifs publiés par Pluxee).",
    why: "Le restaurant apparaît dans la carte des établissements acceptant Pluxee Restaurant.",
    steps: [
      "Ouvrez « Rejoindre le réseau Pluxee restaurant ».",
      "Remplissez la demande d'affiliation (SIRET, RIB).",
      "Une fois affilié, vérifiez vos informations dans l'espace marchand.",
    ],
    fields: ["name", "address", "phone", "hours"],
    api: { kind: "aucune", note: "Aucune API pour la fiche commerçant." },
    source: "pluxee.fr/tarifs-pluxee-restaurant ; pluxee.fr/helpcenter/marchand",
    checkedOn: D2,
  },
  {
    code: "swile",
    label: "Swile",
    category: "titres",
    url: "https://swile.co/en/affiliates",
    cost: "commission",
    costNote: "Commission sur les paiements, selon les tarifs commerçants de Swile.",
    why: "Les détenteurs de la carte Swile trouvent les restaurants acceptés dans l'application.",
    steps: [
      "Ouvrez la page commerçants de Swile.",
      "Faites la demande d'acceptation de la carte Swile.",
      "Vérifiez la fiche du restaurant dans l'application.",
    ],
    fields: ["name", "address", "hours"],
    api: { kind: "aucune", note: "Aucune API pour la fiche commerçant." },
    source: "help.swile.co (Accept Swile in my restaurant) ; swile.co/en/merchants/meal-vouchers",
    checkedOn: D2,
  },
  {
    code: "updejeuner",
    label: "Up Déjeuner (Up Coop)",
    category: "titres",
    url: "https://up.coop/wp-content/uploads/GUIDE_AFFILIES-2025.pdf",
    cost: "commission",
    costNote: "Commission sur les titres encaissés (tarifs Up Coop).",
    why: "Le restaurant apparaît dans « Où utiliser Up Déjeuner » pour les salariés équipés.",
    steps: [
      "Lisez le guide des affiliés Up Coop.",
      "Faites la demande d'affiliation (SIRET, RIB).",
      "Vérifiez ensuite la fiche sur ou-utiliser-updejeuner.up.coop.",
    ],
    fields: ["name", "address", "phone"],
    api: { kind: "aucune", note: "Aucune API." },
    source: "up.coop (guide des affiliés 2025)",
    checkedOn: D2,
  },
  {
    code: "eventbrite",
    label: "Eventbrite",
    category: "titres",
    url: "https://www.eventbrite.fr/",
    cost: "freemium",
    costNote: "Gratuit pour un événement gratuit ; frais sur les billets payants.",
    why: "Pour vos soirées (match, karaoké, dégustation) : l'événement est trouvé par les gens qui cherchent quoi faire ce soir.",
    steps: [
      "Créez un compte organisateur sur Eventbrite.",
      "Créez l'événement avec l'adresse et la description ci-dessous.",
      "Ajoutez une affiche (module Affichage, format réseau social).",
    ],
    fields: ["name", "address", "website", "description"],
    api: { kind: "aucune", note: "API Eventbrite non reliée dans ALTAIR." },
    source: "eventbrite.fr (aide organisateurs)",
    checkedOn: D2,
  },
  {
    code: "privateaser",
    label: "Privateaser (privatisation)",
    category: "titres",
    url: "https://www.privateaser.com/",
    cost: "commission",
    costNote: "Commission sur les réservations, conditions données par Privateaser.",
    why: "Plateforme de privatisation de bars et restaurants pour les groupes et les afterworks (Paris, Lyon, etc.).",
    steps: [
      "Contactez Privateaser depuis son site pour référencer le lieu.",
      "Préparez photos, capacités et formules de groupe.",
      "Collez les informations ci-dessous.",
    ],
    fields: FULL,
    api: { kind: "aucune", note: "Aucune API publique." },
    source: "privateaser.com",
    checkedOn: D2,
  },
];

export const DIRECTORY_PAGE_SIZE = 10;
export const isCategory = (c: string): c is DirectoryCategory => DIRECTORY_CATEGORIES.some((x) => x.code === c);

/** Statut affiché : suivi automatiquement à partir des vérifications de l'équipe et des données des autres modules. */
export type ListingState = "inscrit" | "a_jour_detecte" | "a_mettre_a_jour" | "a_faire" | "non_concerne";
export const STATE_LABELS: Record<ListingState, { label: string; tone: "success" | "danger" | "warning" | "neutral" }> =
  {
    inscrit: { label: "Inscrit", tone: "success" },
    a_jour_detecte: { label: "Inscrit (détecté)", tone: "success" },
    a_mettre_a_jour: { label: "Fiche à mettre à jour", tone: "danger" },
    a_faire: { label: "À faire", tone: "warning" },
    non_concerne: { label: "Non concerné", tone: "neutral" },
  };

export function listingState(row: { status: string; stale: boolean } | undefined, detected: boolean): ListingState {
  if (row?.status === "non_concerne") return "non_concerne";
  if (row?.status === "en_ligne") return row.stale ? "a_mettre_a_jour" : "inscrit";
  if (detected && row?.status !== "absent") return "a_jour_detecte";
  return "a_faire";
}

/** Page demandée bornée au nombre de pages (au moins 1). */
export function paginate<T>(items: readonly T[], page: number, size = DIRECTORY_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, Number.isFinite(page) ? Math.trunc(page) : 1), pages);
  return { pages, current, items: items.slice((current - 1) * size, current * size) };
}

export interface DetectionInput {
  links: Partial<Record<string, string>>;
  booking: { thefork: string | null; opentable: string | null; zenchef: string | null };
  reviewSources: readonly string[];
  googleLocation: string | null;
  metaConnected: boolean;
}
export interface Detection {
  evidence: string;
  url: string | null;
}

/** Preuves de présence tirées des autres modules (liens de la fiche, bouton Réserver, avis importés, comptes reliés). */
export function detectListings(d: DetectionInput): Record<string, Detection> {
  const out: Record<string, Detection> = {};
  const add = (code: string, evidence: string, url: string | null = null) => {
    if (!out[code]) out[code] = { evidence, url };
    else if (!out[code].url && url) out[code].url = url;
  };
  if (d.googleLocation) add("google", "fiche Google reliée (Réputation)");
  for (const [code, url] of Object.entries(d.links))
    if (url && DIRECTORY_CATALOG.some((x) => x.code === code)) add(code, "lien enregistré dans la fiche", url);
  if (d.booking.thefork) add("thefork", "lien TheFork du bouton Réserver", d.booking.thefork);
  if (d.booking.opentable) add("opentable", "lien OpenTable du bouton Réserver", d.booking.opentable);
  if (d.booking.zenchef) add("zenchef", "lien Zenchef du bouton Réserver", d.booking.zenchef);
  for (const s of d.reviewSources)
    if (DIRECTORY_CATALOG.some((x) => x.code === s)) add(s, "avis reçus sur ce site (Réputation)");
  if (d.metaConnected) add("facebook", "page Facebook reliée (Réseaux sociaux)");
  return out;
}
