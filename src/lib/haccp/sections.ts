/**
 * Navigation HACCP (UX-005) : cinq entrées de terrain dans les onglets, le reste regroupé dans « Registres et réglages »
 * (/haccp/registres). Une seule source pour les onglets et la page de regroupement.
 * Retirés à la demande du porteur (v0.249) : Actions correctives, Qualité des plats (pages et données gardées, sans lien).
 * Rappels produits réaffichés à sa demande (v0.385) : onglet de terrain, l'équipe doit le voir.
 */
export const HACCP_FIELD_TABS = [
  { href: "/haccp", label: "Aujourd'hui", exact: true },
  { href: "/haccp/releves", label: "Relevés", record: true },
  { href: "/haccp/receptions", label: "Livraisons" },
  { href: "/haccp/nettoyage", label: "Nettoyage" },
  { href: "/haccp/rappels", label: "Rappels produits" },
] as const;

export const HACCP_REGISTER_GROUPS = [
  {
    code: "registres",
    title: "Registres",
    subtitle: "Ce que l'équipe enregistre au fil des jours.",
    items: [
      {
        href: "/haccp/temperatures",
        label: "Températures (historique)",
        hint: "Tous les relevés, hors plage en premier.",
        keywords: "frigo chambre froide congélateur relevé chaîne du froid",
      },
      {
        href: "/haccp/checklists",
        label: "Contrôles",
        hint: "Ouverture, fermeture et contrôles du service.",
        keywords: "liste ouverture fermeture service",
      },
      {
        href: "/haccp/huiles",
        label: "Huiles",
        hint: "Contrôles et changements d'huile.",
        keywords: "friture friteuse polaire bandelette",
      },
      {
        href: "/haccp/refroidissement",
        label: "Refroidir",
        hint: "Courbe mesurée, zone de danger quittée en combien de temps.",
        keywords: "cellule refroidissement rapide courbe 63 10",
      },
      {
        href: "/haccp/temperatures-produit",
        label: "T° plats",
        hint: "Cuisson, remise en température, contrôle à cœur.",
        keywords: "cuisson coeur remise en température sonde plat",
      },
      {
        href: "/haccp/tracabilite",
        label: "Traçabilité",
        hint: "Lots, dates limites, origine des produits.",
        keywords: "lot étiquette photo origine dlc ddm",
      },
      {
        href: "/haccp/allergenes",
        label: "Allergènes",
        hint: "Les 14 allergènes de chaque plat, pour répondre à un client.",
        keywords: "gluten arachide lait client inco",
      },
      {
        href: "/haccp/etiquettes",
        label: "Étiquettes DLC",
        hint: "Imprimer les étiquettes DLC, préparateur et allergènes.",
        keywords: "imprimante brother étiquette dlc préparation",
      },
      {
        href: "/haccp/decongelation",
        label: "Décongélation",
        hint: "Produits mis à décongeler au froid, date limite J+n.",
        keywords: "congelé surgelé décongeler",
      },
      {
        href: "/haccp/thermometres",
        label: "Thermomètres",
        hint: "Vérification mensuelle dans l'eau glacée (0 °C).",
        keywords: "sonde étalonnage eau glacée vérification",
      },
      {
        // C01-031 : sans cette entrée, la page n'était atteignable que depuis « Rappels produits » ou la recherche de lot.
        href: "/haccp/alerte",
        label: "Alerte sanitaire",
        hint: "Un fournisseur rappelle un lot, des clients malades : quoi faire, et l'écart ouvert.",
        keywords: "intoxication tiac malade clients rappel lot retrait fournisseur listeria salmonelle urgence",
      },
      {
        href: "/haccp/nuisibles",
        label: "Nuisibles",
        hint: "Passages du prestataire et constats.",
        keywords: "rat souris cafard insecte dératisation 3d prestataire",
      },
      {
        href: "/haccp/laboratoire",
        label: "Laboratoire",
        hint: "Passages du laboratoire, rapports et contrat.",
        keywords: "analyse prélèvement microbiologie",
      },
      {
        href: "/haccp/personnel",
        label: "Personnel",
        hint: "Formation hygiène, attestations, règles signées par l'équipe.",
        keywords: "formation hygiène attestation équipe salarié",
      },
    ],
  },
  {
    code: "dossier",
    title: "Dossier de contrôle",
    subtitle: "Ce que vous montrez le jour d'une inspection.",
    items: [
      {
        href: "/haccp/controle-officiel",
        label: "Contrôles officiels",
        hint: "Résultats publiés par Alim'confiance pour votre SIRET, lus automatiquement.",
        keywords: "alim'confiance alimconfiance inspection ddpp dgal smiley niveau hygiène résultat officiel",
      },
      {
        href: "/haccp/visite-blanche",
        label: "Visite blanche",
        hint: "Votre niveau estimé, comme un inspecteur, et quoi reprendre en premier.",
        keywords: "inspection contrôle note niveau ddpp",
      },
      {
        href: "/haccp/suivi",
        label: "Suivi par jour",
        hint: "Ce qui a été fait ou manqué chaque jour.",
        keywords: "calendrier jour oubli",
      },
      {
        href: "/haccp/groupe",
        label: "Vue de groupe",
        hint: "Tous les établissements, du plus urgent au plus à jour.",
        keywords: "groupe multisite sites établissements écarts directeur",
      },
      {
        href: "/haccp/historique",
        label: "Historique complet",
        hint: "Toutes les saisies HACCP, avec export.",
        keywords: "export journal complet saisie historique",
      },
      {
        href: "/haccp/pms",
        label: "Plan sanitaire (PMS)",
        hint: "Le plan écrit par ALTAIR depuis vos réglages, à valider.",
        keywords: "plan de maîtrise sanitaire",
      },
      {
        href: "/haccp/dossier",
        label: "Dossier PDF",
        hint: "Le dossier à présenter lors d'un contrôle.",
        keywords: "pdf imprimer inspecteur ddpp",
      },
      {
        href: "/haccp/controleur",
        label: "Accès contrôleur",
        hint: "Lien temporaire en lecture seule pour un contrôle d'hygiène.",
        keywords: "inspecteur lien qr code lecture seule",
      },
    ],
  },
  {
    code: "reglages",
    title: "Réglages",
    subtitle: "Ce qui se règle une fois pour l'établissement.",
    items: [
      {
        href: "/haccp/equipements",
        label: "Équipements",
        hint: "Frigos, congélateurs et plages de température.",
        keywords: "frigo congélateur chambre froide plage",
      },
      {
        href: "/haccp/etiquettes/conservation",
        label: "Conservation J+n",
        hint: "J+n des préparations et des produits entamés.",
        keywords: "durée jours dlc secondaire entamé",
      },
      {
        href: "/haccp/heures",
        label: "Heures et jours",
        hint: "Heures des relevés, jours d'ouverture, rappel si oublié.",
        keywords: "horaires ouverture rappel jours",
      },
      {
        href: "/haccp/sondes",
        label: "Sondes",
        hint: "Sondes de température connectées.",
        keywords: "capteur connecté wifi 24/7",
      },
      {
        href: "/haccp/appareils",
        label: "Tablettes et téléphones",
        hint: "Code de l'établissement, appareils qui n'ouvrent que l'HACCP.",
        keywords: "tablette téléphone code appairage relier",
      },
      {
        href: "/haccp/importer",
        label: "Importer l'historique",
        hint: "Reprendre les relevés de votre ancien logiciel (Excel, CSV, PDF).",
        keywords: "import ancien logiciel excel csv pdf reprise historique changer",
      },
    ],
  },
] as const;

/** Une entrée de « Tout le HACCP » : `keywords` sert seulement à la recherche de la page (v0.507). */
export type HaccpHubItem = { href: string; label: string; hint: string; keywords: string };
export type HaccpHubGroupCode = (typeof HACCP_REGISTER_GROUPS)[number]["code"];

/** Chemins rattachés à l'onglet « Registres et réglages ». */
export const HACCP_REGISTER_PATHS = [
  "/haccp/registres",
  // Ouverte depuis « Dossier PDF » : même rubrique, sinon la page n'était rattachée à rien dans le menu.
  "/haccp/archives",
  ...HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href)),
];
