/**
 * Navigation HACCP (UX-005) : cinq entrées de terrain dans les onglets, le reste regroupé dans « Registres et réglages »
 * (/haccp/registres). Une seule source pour les onglets et la page de regroupement.
 */
export const HACCP_FIELD_TABS = [
  { href: "/haccp", label: "Aujourd'hui", exact: true },
  { href: "/haccp/releves", label: "Relevés", record: true },
  { href: "/haccp/receptions", label: "Réceptions" },
  { href: "/haccp/nettoyage", label: "Nettoyage" },
  { href: "/haccp/etiquettes", label: "Étiquettes" },
  { href: "/haccp/actions-correctives", label: "Actions correctives" },
] as const;

export const HACCP_REGISTER_GROUPS = [
  { title: "Registres", items: [
    { href: "/haccp/temperatures", label: "Historique des températures", hint: "Tous les relevés, hors plage en premier." },
    { href: "/haccp/checklists", label: "Listes de contrôle", hint: "Ouverture, fermeture et contrôles du service." },
    { href: "/haccp/huiles", label: "Huiles de friture", hint: "Contrôles et changements d'huile." },
    { href: "/haccp/temperatures-produit", label: "Températures produit", hint: "Cuisson, refroidissement, remise en température." },
    { href: "/haccp/tracabilite", label: "Traçabilité", hint: "Lots, dates limites, origine des produits." },
    { href: "/haccp/qualite", label: "Qualité des plats", hint: "Contrôles qualité en sortie de cuisine." },
    { href: "/haccp/rappels", label: "Rappels produits", hint: "Alertes RappelConso et suites données." },
    { href: "/haccp/nuisibles", label: "Nuisibles", hint: "Passages du prestataire et constats." },
  ] },
  { title: "Suivi et dossier", items: [
    { href: "/haccp/suivi", label: "Suivi par jour", hint: "Ce qui a été fait ou manqué chaque jour." },
    { href: "/haccp/historique", label: "Journal complet", hint: "Toutes les saisies HACCP, avec export." },
    { href: "/haccp/dossier", label: "Dossier PDF", hint: "Le dossier à présenter lors d'un contrôle." },
  ] },
  { title: "Réglages", items: [
    { href: "/haccp/equipements", label: "Équipements", hint: "Frigos, congélateurs et plages de température." },
    { href: "/haccp/sondes", label: "Sondes", hint: "Sondes de température connectées." },
    { href: "/haccp/appareils", label: "Tablettes et téléphones", hint: "Code de l'établissement, appareils qui n'ouvrent que l'HACCP." },
  ] },
] as const;

/** Chemins rattachés à l'onglet « Registres et réglages ». */
export const HACCP_REGISTER_PATHS = ["/haccp/registres", "/tablettes", ...HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href))];
