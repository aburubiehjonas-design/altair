/**
 * Pages ouvertes par un bouton ou un onglet, absentes du menu (audit 360° chantier 08, tour 17) : une centaine ne se
 * trouvaient pas en tapant leur propre titre (« Seuils de stock », « Demandes d'avoir », « Tickets de caisse »).
 * Rangées par catégorie du menu : proposées seulement si la catégorie est dans le menu du compte ET que le droit de la page
 * est accordé. Un test impose que toute nouvelle page soit ici, dans le menu, ou écartée avec sa raison.
 */
import type { CategoryTone, NavCategory } from "@/lib/shell/categories";

export type SubPage = {
  href: string;
  /** Titre compréhensible seul : « Commentaires Instagram », pas « Commentaires ». */
  label: string;
  permission: string;
  /** Mots courants absents du titre. */
  words?: readonly string[];
  /** Entrée du menu nécessaire (pages de la centrale d'achat : jamais proposées à un restaurant). */
  needs?: string;
};

const page = (
  href: string,
  label: string,
  permission: string,
  words: readonly string[] = [],
  needs?: string,
): SubPage => ({ href, label, permission, words, ...(needs ? { needs } : {}) });

export const SUB_PAGES: Partial<Record<CategoryTone, readonly SubPage[]>> = {
  haccp: [
    page("/haccp/registres", "Tout le HACCP", "haccp.view", ["registres"]),
    page("/haccp/suivi", "Suivi HACCP par jour", "haccp.view", ["fait sur prévu"]),
    page("/haccp/temperatures", "Historique des températures", "haccp.view"),
    page("/haccp/thermometres", "Thermomètres", "haccp.view", ["étalonnage", "vérifier un thermomètre"]),
    page("/haccp/tracabilite/lot", "Retrouver un lot", "haccp.view", ["numéro de lot", "origine de la viande"]),
    page("/haccp/receptions/nouvelle", "Nouvelle réception HACCP", "haccp.record", ["contrôler une livraison"]),
    page("/haccp/etiquettes/conservation", "Durées de conservation des produits", "haccp.view", ["dlc secondaire"]),
    page("/haccp/qualite", "Contrôle qualité des plats", "haccp.view"),
    page("/haccp/controle-officiel", "Contrôles officiels HACCP", "haccp.view", ["ddpp", "inspection"]),
    page("/haccp/controleur", "Accès contrôleur", "haccp.manage", ["inspecteur"]),
    page("/haccp/nettoyage/plan", "Modifier le plan de nettoyage", "haccp.manage"),
    page("/haccp/checklists/modeles", "Nouvelle liste de contrôle", "haccp.manage", ["modèle de liste de contrôle"]),
    page("/haccp/refroidissement/methodes", "Méthodes et volumes de refroidissement", "haccp.manage"),
    page("/haccp/heures", "Heures et rappels HACCP", "haccp.manage", [
      "ouvert dimanche",
      "ouvert lundi",
      "ouvert un jour férié",
      "jour de fermeture",
      "fermeture exceptionnelle",
      "heure du relevé",
      "jours fériés",
    ]),
    page("/haccp/parametres", "Paramètres HACCP", "haccp.view", ["réglages haccp"]),
    page("/haccp/appareils", "Tablettes et téléphones HACCP", "haccp.manage", ["relier une tablette"]),
    page("/haccp/importer", "Importer l'historique HACCP", "haccp.manage", ["ancien logiciel"]),
    page("/haccp/groupe", "HACCP : vue de groupe", "haccp.view", ["tous les restaurants"]),
    page("/haccp/archives", "Archives HACCP", "haccp.view", ["établissement supprimé"]),
  ],
  rh: [
    page("/equipe/conges", "Compteurs de congés payés", "team.view", ["solde de congés"]),
    page("/equipe/importer", "Importer son équipe", "team.manage", ["importer des salariés"]),
    page("/equipe/emails", "Boîte Gmail d'envoi", "team.view", ["message aux salariés", "e-mails de l'équipe"]),
    page("/planning/importer", "Importer un planning", "team.manage", [
      "planning excel",
      "ancien logiciel de planning",
    ]),
    page("/planning/modeles", "Horaires types", "team.view", ["modèles de planning", "semaine type"]),
    page("/planning/proposition", "Planning proposé", "team.view", ["planning automatique"]),
    page("/planning/signatures", "Envoyer le planning à signer", "team.manage", ["signature du planning"]),
    page("/pointeuse/semaine", "Heures pointées de la semaine", "clock.view", ["corriger un pointage"]),
    page("/pointeuse/emargement", "Émargement", "clock.manage", ["feuille d'heures", "signature"]),
    page("/pointeuse/paie", "Préparation de la paie", "clock.manage"),
    page("/pointeuse/borne", "Borne de pointage", "clock.kiosk", ["pointer"]),
    page("/pointeuse/appareils", "Tablettes et téléphones de pointage", "clock.manage", ["relier une tablette"]),
    page("/pointeuse/reglages", "Réglages de la borne de pointage", "clock.manage", ["réglages pointeuse"]),
  ],
  achats: [
    page("/achats/avoirs", "Demandes d'avoir", "purchases.view", [
      "remboursement fournisseur",
      "avoir fournisseur",
      "produit manquant",
    ]),
    page("/achats/avoirs/nouvelle", "Nouvelle demande d'avoir", "purchases.manage"),
    page("/achats/budgets", "Budgets d'achats", "purchases.view"),
    page("/achats/commandes", "Commandes fournisseurs", "purchases.view", ["bon de commande"]),
    page("/achats/commandes/nouvelle", "Nouveau bon de commande", "purchases.manage"),
    page("/achats/commandes/recurrentes", "Commandes récurrentes", "purchases.view", ["commande habituelle"]),
    page("/achats/commandes-groupees", "Commandes groupées", "purchases.view"),
    page("/achats/comparatif", "Comparatif fournisseurs", "purchases.view", ["meilleur prix", "moins cher"]),
    page("/achats/controle", "Contrôle des commandes", "purchases.view", ["contrôle des factures", "écart de prix"]),
    page("/achats/prix", "Historique des prix", "purchases.view", ["évolution des prix"]),
    page("/achats/prix/hausses", "Hausses de prix", "purchases.view", ["augmentation", "prix qui augmentent"]),
    page("/achats/prix/pennylane", "Prix depuis Pennylane", "purchases.view"),
    page("/achats/mercuriales", "Mercuriales", "purchases.view", ["liste de prix", "tarif fournisseur"]),
    page("/achats/mercuriales/importer", "Importer une mercuriale", "stock.manage", ["importer des prix"]),
    page("/achats/mercuriales/recues", "Mercuriales reçues par e-mail", "stock.view"),
    page("/achats/mercuriales/categories", "Catégories de produits", "purchases.view", ["famille de produits"]),
    page("/achats/mercuriales/photos", "Photos des produits en lot", "purchases.view"),
    page("/achats/etablissements", "Comparer les achats des établissements", "stock.view", [
      "comparer les restaurants",
    ]),
    page("/fournisseurs/importer", "Importer mes fournisseurs et mes articles", "purchases.manage", [
      "importer mes produits",
    ]),
    page("/stocks/pertes", "Déclarations de pertes", "stock.view", ["gaspillage", "casse", "produit jeté"]),
    page("/stocks/ratio-matiere", "Ratio matière", "stock.view", ["food cost", "coût matière"]),
    page("/stocks/ecarts", "Écarts de stock, théorique et réel", "stock.view", ["écart inexpliqué"]),
    page("/stocks/dates-limites", "Dates limites", "stock.view", [
      "dlc",
      "ddm",
      "péremption",
      "périmé",
      "dlc dépassée",
      "date dépassée",
    ]),
    page("/stocks/inventaires/express", "Inventaire express", "stock.view"),
    page("/stocks/inventaires/importer", "Importer un inventaire", "stock.manage"),
    page("/stocks/produits/nouveau", "Nouveau produit", "stock.manage", ["ajouter un produit"], "/stocks"),
    page("/stocks/seuils", "Seuils de stock", "stock.manage", ["stock minimum", "alerte de stock"], "/stocks"),
    page("/stocks/rotation", "Rotation du stock", "stock.view", [], "/stocks"),
    page("/stocks/transferts", "Transferts entre établissements", "stock.view", ["transferts de stock"], "/stocks"),
    page("/stocks/transferts/nouveau", "Nouveau transfert", "stock.manage", [], "/stocks"),
    page(
      "/achats/factures/nouvelle",
      "Saisir une facture ou un avoir",
      "purchases.manage",
      ["nouvelle facture d'achat"],
      "/achats",
    ),
    page("/menus/nouvelle", "Nouvelle fiche technique", "recipes.manage", ["ajouter un plat", "nouvelle recette"]),
    page("/menus/importer", "Importer des fiches techniques", "recipes.manage", [
      "importer ma carte",
      "importer mes recettes",
    ]),
    page("/menus/categories", "Catégories de plats", "recipes.manage", ["catégories des fiches techniques"]),
    page("/menus/allergenes", "Matrice des allergènes", "recipes.view", ["allergie", "sans gluten"]),
    page("/menus/mise-en-place", "Mise en place en cuisine", "recipes.view", ["fiche de fabrication"]),
    page("/menus/repas-personnel", "Repas du personnel", "recipes.view"),
    page("/menus/correspondances", "Ventes et fiches techniques à relier", "recipes.view", ["ventes ↔ fiches"]),
  ],
  finance: [
    page("/banque/mouvements", "Opérations bancaires lues dans Pennylane", "bank.view", [
      "mouvements",
      "rapprochement bancaire",
      "remise en banque",
      "prélèvement bancaire",
    ]),
    page("/banque/operations", "Opérations bancaires", "bank.view", ["mouvements", "opérations des relevés"]),
    page("/banque/comptes", "Comptes bancaires et règles", "bank.view"),
    page("/banque/import", "Importer un relevé bancaire", "bank.manage"),
    page("/banque/releves", "Relevés bancaires importés", "bank.view"),
    page("/banque/previsions", "Flux de trésorerie prévus", "bank.view", [
      "trésorerie prévue",
      "prévision de trésorerie",
    ]),
    page("/ventes/tickets", "Tickets de caisse", "sales.view", ["addition"]),
    page("/ventes/analyse", "Ventes détaillées", "sales.view", ["plats les plus vendus", "meilleures ventes"]),
    page("/ventes/historique", "Historique mensuel des ventes", "sales.view", ["export cashpad"]),
    page("/ventes/serveurs", "Serveurs et productivité", "sales.view", ["ventes par serveur", "ticket moyen"]),
    page("/ventes/reglages", "Familles et services", "sales.view", ["réglages des ventes"]),
    page("/finance/a-payer/fournisseurs-prevenus", "Fournisseurs prévenus d'un paiement", "finance.view"),
    page("/finance/categories-pennylane", "Catégories Pennylane", "finance.view"),
    page("/finance/charges", "Charges d'exploitation", "expenses.view", ["dépenses", "noter une charge"]),
    page("/finance/clotures", "Clôtures de mois", "finance.view", ["clôturer un mois"]),
    page("/finance/comptable/ecritures", "Écritures comptables", "accounting.view"),
    page("/finance/comptable/exports", "Exports comptables", "finance.view", ["fec", "balance", "grand livre"]),
    page("/finance/factures/clients", "Factures client", "finance.view"),
    page("/finance/factures/clients/nouvelle", "Nouvelle facture client", "pennylane.write", ["facturer un client"]),
    page("/finance/factures/deposer", "Déposer une facture", "pennylane.write", ["envoyer une facture"]),
  ],
  marketing: [
    page("/marketing-aujourdhui/campagnes", "Campagnes du groupe", "marketing.view"),
    page("/marketing-aujourdhui/publicite", "Publicité", "marketing.view", ["google ads"]),
    page("/marketing-aujourdhui/rapport", "Rapport marketing du mois", "marketing.view", ["rapport mensuel"]),
    page("/marketing-aujourdhui/carte", "Scanner une carte de fidélité", "customers.manage", ["tampon"]),
    page("/marketing", "Newsletter", "marketing.view", ["emailing", "campagne"]),
    page("/marketing/nouvelle", "Nouvelle campagne", "marketing.manage", ["envoyer une newsletter"]),
    page("/clients/analyse", "Analyse de la clientèle", "customers.view", ["clients fidèles"]),
    page("/clients/fidelite", "Programme de fidélité", "customers.view", ["carte de fidélité"]),
    page("/reputation/fiche", "Ma fiche Google", "reviews.view", ["horaires google", "adresse google"]),
    page("/reputation/photos", "Photos de la fiche Google", "reviews.view", ["photo du restaurant", "photo de plat"]),
    page("/reputation/actualites", "Actualités Google", "reviews.view", ["post google"]),
    page("/reputation/actualites/nouvelle", "Écrire une actualité Google", "reviews.manage"),
    page("/reputation/actualites/reglages", "Rythme des actualités Google", "reviews.view", ["rythme et publication"]),
    page("/reputation/reponses", "Réponses aux avis", "reviews.view"),
    page("/reputation/anciens-avis", "Anciens avis sans réponse", "reviews.manage", ["anciens avis : aperçu"]),
    page("/reputation/lien", "Lien et QR code d'avis", "reviews.view"),
    page("/referencement", "Référencement Google", "marketing.view", ["seo", "position sur google"]),
    page("/referencement/mots-cles", "Mots-clés Google", "marketing.view"),
    page("/referencement/presence", "Présence en ligne", "marketing.view", [
      "annuaires",
      "tripadvisor",
      "site internet",
    ]),
    page("/instagram/automatique", "Publications automatiques Instagram", "marketing.view", [
      "publier tout seul",
      "programmer automatiquement",
    ]),
    page("/instagram/commentaires", "Commentaires Instagram", "marketing.view"),
    page("/instagram/comparer", "Comparer sur Instagram", "marketing.view", ["concurrents"]),
    page("/instagram/photos", "Photos Instagram", "marketing.view"),
    page("/instagram/profil", "Profil Instagram", "marketing.view"),
    page("/instagram/programmer", "Programmer sur Instagram", "marketing.manage", [
      "publier sur instagram",
      "poster une photo",
      "publier une photo",
      "story",
      "stories",
    ]),
    page("/facebook/automatique", "Publications automatiques Facebook", "marketing.view", [
      "publier tout seul",
      "programmer automatiquement",
    ]),
    page("/facebook/avis", "Avis Facebook", "reviews.view"),
    page("/facebook/commentaires", "Commentaires Facebook", "marketing.view"),
    page("/facebook/page", "Ma page Facebook", "marketing.view"),
    page("/facebook/photos", "Photos Facebook", "marketing.view"),
    page("/facebook/programmer", "Programmer sur Facebook", "marketing.manage", [
      "publier sur facebook",
      "story",
      "stories",
    ]),
    page("/reseaux-sociaux/idees", "Idées de publications et horaires", "marketing.view"),
    page("/reseaux-sociaux/statistiques", "Statistiques des réseaux sociaux", "marketing.view", ["abonnés", "vues"]),
    page("/xiaohongshu/automatique", "Publications automatiques Xiaohongshu", "marketing.view"),
    page("/xiaohongshu/commentaires", "Commentaires Xiaohongshu", "marketing.view"),
    page("/xiaohongshu/preparer", "Préparer une publication Xiaohongshu", "marketing.manage"),
    page("/xiaohongshu/statistiques", "Statistiques Xiaohongshu", "marketing.view"),
  ],
  administratif: [
    page("/administratif/postes/nouvelle", "Écrire une fiche de poste", "compliance.manage"),
    page("/administratif/pannes/couts", "Coûts de réparation", "maintenance.view", [
      "dépenses de réparation",
      "réparateur",
    ]),
    page("/maintenance/panne", "Signaler une panne", "maintenance.report", [
      "en panne",
      "ne marche plus",
      "réparateur",
    ]),
  ],
  reglages: [
    page("/notifications", "Notifications", "dashboard.view", ["alertes"]),
    page("/modules", "État des modules", "dashboard.view", ["mes modules"]),
    page("/ialtair", "IA.LTAIR", "dashboard.view", ["assistant", "poser une question"]),
    page("/aide", "Aide", "dashboard.view", [
      "mode d'emploi",
      "assistance",
      "support",
      "contacter",
      "contacter altair",
    ]),
    page("/aide/lexique", "Les mots expliqués", "dashboard.view", ["lexique", "définition"]),
    page("/aide/applications", "Les applications ALTAIR", "dashboard.view", ["app store", "installer l'application"]),
  ],
};

/** L'accueil n'est dans aucun menu (le logo y mène) : « accueil » ou « à faire » ne le proposaient pas (C08-298). */
const ACCUEIL: SubPage = page("/", "Accueil", "dashboard.view", [
  "à faire",
  "mes tâches",
  "ce que je dois faire",
  "quoi faire aujourd'hui",
  "en bref",
  "tableau de bord",
  "page d'accueil",
  "urgent",
]);
/**
 * Pages ouvertes à tous, même quand leur catégorie n'est pas dans le menu du compte : un chef de cuisine tapait « signaler une
 * panne », « aide » ou « notifications » sans jamais voir la page (C08-297). Seule la panne demande un droit.
 */
const POUR_TOUS: ReadonlySet<string> = new Set([
  "/maintenance/panne",
  "/notifications",
  "/ialtair",
  "/aide",
  "/aide/lexique",
  "/aide/applications",
]);
/** Pages que le droit du compte ouvre sans que son menu les montre : le nom du module, puis la page (C08-299). */
const HORS_MENU: readonly (readonly [string, SubPage])[] = [
  ["Administratif", page("/administratif/pannes", "Pannes et entretien", "maintenance.view")],
  ["Administratif", page("/administratif/pannes/couts", "Coûts de réparation", "maintenance.view")],
  ["RH & Planning", page("/rh/duerp", "Document unique (DUERP)", "compliance.view")],
  ["Achats", page("/achats/catalogue", "Produits et prix", "purchases.view", ["prix des produits"])],
];
/** Qui gère la structure a déjà ces mentions dans ses réglages, sur la fiche du restaurant. */
const MENTIONS = page("/equipe/employeur", "Mentions employeur", "team.manage", ["convention collective", "code naf"]);

const A_FAIRE_RH = page("/rh", "À faire", "team.view", ["mes tâches", "ce que je dois faire", "accueil"]);

/** Pages à proposer après celles du menu, avec le lieu à afficher ; une page déjà au menu n'y revient pas. */
export function pagesHorsMenu(can: (permission: string) => boolean): readonly (readonly [string, SubPage])[] {
  return [
    ...(can("dashboard.view") ? [["Vue d'ensemble", ACCUEIL] as const] : []),
    // Sans accueil, la première page du responsable RH s'appelle « À faire ».
    ...(!can("dashboard.view") && can("team.view") ? [["RH & Planning", A_FAIRE_RH] as const] : []),
    ...Object.values(SUB_PAGES)
      .flat()
      .filter((p) => POUR_TOUS.has(p.href) && (p.permission === "dashboard.view" || can(p.permission)))
      .map((p) => ["Pour toute l'équipe", p] as const),
    ...HORS_MENU.filter(([, p]) => can(p.permission)),
    ...(can("team.manage") && !can("structure.manage") ? [["Équipe", MENTIONS] as const] : []),
  ];
}

/** Pages ajoutées d'une catégorie que ce compte peut ouvrir. */
export const subPagesOf = (c: NavCategory, can: (permission: string) => boolean): readonly SubPage[] =>
  (SUB_PAGES[c.code] ?? []).filter((p) => can(p.permission) && (!p.needs || c.entries.some((e) => e.href === p.needs)));
