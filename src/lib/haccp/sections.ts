/**
 * Navigation HACCP (UX-005) : cinq entrées de terrain dans les onglets, le reste regroupé dans « Registres et réglages »
 * (/haccp/registres). Une seule source pour les onglets et la page de regroupement.
 * Retirés à la demande du porteur (v0.249) : Actions correctives, Qualité des plats (pages et données gardées, sans lien).
 * Rappels produits réaffichés à sa demande (v0.385) : onglet de terrain, l'équipe doit le voir.
 */
export const HACCP_FIELD_TABS = [
  { href: "/haccp", label: "Aujourd'hui", exact: true },
  { href: "/haccp/releves", label: "Relevés", record: true },
  { href: "/haccp/receptions", label: "Réceptions" },
  { href: "/haccp/nettoyage", label: "Nettoyage" },
  { href: "/haccp/rappels", label: "Rappels produits" },
] as const;

export const HACCP_REGISTER_GROUPS = [
  { title: "Registres", items: [
    { href: "/haccp/temperatures", label: "Historique des températures", hint: "Tous les relevés, hors plage en premier." },
    { href: "/haccp/checklists", label: "Listes de contrôle", hint: "Ouverture, fermeture et contrôles du service." },
    { href: "/haccp/huiles", label: "Huiles de friture", hint: "Contrôles et changements d'huile." },
    { href: "/haccp/refroidissement", label: "Refroidissement rapide", hint: "Courbe mesurée, zone de danger quittée en combien de temps." },
    { href: "/haccp/temperatures-produit", label: "Températures produit", hint: "Cuisson, remise en température, contrôle à cœur." },
    { href: "/haccp/tracabilite", label: "Traçabilité", hint: "Lots, dates limites, origine des produits." },
    { href: "/haccp/allergenes", label: "Allergènes", hint: "Les 14 allergènes de chaque plat, pour répondre à un client." },
    { href: "/haccp/etiquettes", label: "Étiquettes DLC", hint: "Imprimer les étiquettes DLC, préparateur et allergènes." },
    { href: "/haccp/decongelation", label: "Décongélation", hint: "Produits mis à décongeler au froid, date limite J+n." },
    { href: "/haccp/thermometres", label: "Thermomètres", hint: "Vérification mensuelle dans l'eau glacée (0 °C)." },
    { href: "/haccp/nuisibles", label: "Nuisibles", hint: "Passages du prestataire et constats." },
    { href: "/haccp/laboratoire", label: "Prélèvements laboratoire", hint: "Passages du laboratoire, rapports et contrat." },
    { href: "/haccp/personnel", label: "Personnel et hygiène", hint: "Formation hygiène, attestations, règles signées par l'équipe." },
  ] },
  { title: "Suivi et dossier", items: [
    { href: "/haccp/visite-blanche", label: "Visite blanche", hint: "Votre niveau estimé, comme un inspecteur, et quoi reprendre en premier." },
    { href: "/haccp/suivi", label: "Suivi par jour", hint: "Ce qui a été fait ou manqué chaque jour." },
    { href: "/haccp/historique", label: "Journal complet", hint: "Toutes les saisies HACCP, avec export." },
    { href: "/haccp/pms", label: "Plan de maîtrise sanitaire", hint: "Le plan écrit par ALTAIR depuis vos réglages, à valider." },
    { href: "/haccp/dossier", label: "Dossier PDF", hint: "Le dossier à présenter lors d'un contrôle." },
    { href: "/haccp/controleur", label: "Accès contrôleur", hint: "Lien temporaire en lecture seule pour un contrôle d'hygiène." },
  ] },
  { title: "Réglages", items: [
    { href: "/haccp/equipements", label: "Équipements", hint: "Frigos, congélateurs et plages de température." },
    { href: "/haccp/etiquettes/conservation", label: "Durées de conservation", hint: "J+n des préparations et des produits entamés." },
    { href: "/haccp/heures", label: "Heures et rappels", hint: "Heures des relevés, rappel si oublié." },
    { href: "/haccp/sondes", label: "Sondes", hint: "Sondes de température connectées." },
    { href: "/haccp/appareils", label: "Tablettes et téléphones", hint: "Code de l'établissement, appareils qui n'ouvrent que l'HACCP." },
  ] },
] as const;

/** Chemins rattachés à l'onglet « Registres et réglages ». */
export const HACCP_REGISTER_PATHS = ["/haccp/registres", ...HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href))];
