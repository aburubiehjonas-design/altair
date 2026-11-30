/**
 * Registre des modules ALTAIR (MODULE_REGISTRY.md).
 * Le statut affiché dans l'interface provient exclusivement de ce registre :
 * un module « not_developed » n'expose aucun bouton fonctionnel (page d'information /modules/[slug]).
 *
 * Les 7 statuts du cahier des charges (ALTAIR_MASTER_PLAN.md, « Suivi du développement » ; définitions dans ALTAIR_PROGRESS.md).
 * Correspondance avec les 4 anciens statuts (v0.80) : operational → production, partial → in_development,
 * not_started → not_developed, blocked → awaiting_api.
 */
export const MODULE_STATUSES = [
  "not_developed", "in_development", "developed", "awaiting_api", "awaiting_regulatory", "tested", "production",
] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export interface ModuleDef {
  slug: string;
  label: string;
  group: "Pilotage" | "Finance" | "Opérations" | "Équipe" | "Clients" | "Croissance" | "Système";
  icon: string;
  phase: number;
  status: ModuleStatus;
  href: string;
  specSection: number;
  summary: string;
}

const ns = (slug: string, label: string, group: ModuleDef["group"], icon: string, phase: number, specSection: number, summary: string): ModuleDef =>
  ({ slug, label, group, icon, phase, status: "not_developed", href: `/modules/${slug}`, specSection, summary });

export const MODULES: readonly ModuleDef[] = [
  { slug: "accueil", label: "Accueil", group: "Pilotage", icon: "LayoutDashboard", phase: 1, status: "in_development", href: "/", specSection: 9, summary: "Centre de commande : indicateurs traçables issus des ventes importées et des charges saisies." },
  { slug: "alertes", label: "Alertes", group: "Pilotage", icon: "Bell", phase: 3, status: "in_development", href: "/alertes", specSection: 9, summary: "Hausses de prix, ruptures et stocks bas, commandes en retard, avoirs sans réponse, marges sous l'objectif ; notifications à venir." },
  { slug: "intelligence", label: "Intelligence", group: "Pilotage", icon: "Sparkles", phase: 9, status: "awaiting_api", href: "/intelligence", specSection: 8, summary: "Assistant en français qui répond à partir des chiffres d'ALTAIR (rapport de gestion, alertes, réservations, devis, stocks, planning de la semaine, achats et commandes, budget du mois, rentabilité de la carte, recommandations), en lecture seule et avec les droits de chacun ; clé Anthropic, plafond mensuel. Recommandations chiffrées sans clé (achats, carte, ventes, objectifs) ; actions validées à venir." },
  { slug: "finance", label: "Finance", group: "Finance", icon: "LineChart", phase: 2, status: "in_development", href: "/finance/resultat", specSection: 10, summary: "Résultat opérationnel estimé, ratios food/beverage/labor/prime cost." },
  { slug: "budget", label: "Budget", group: "Finance", icon: "Target", phase: 2, status: "production", href: "/finance/budget", specSection: 10, summary: "Objectifs mensuels par établissement (CA HT, couverts, charges, food, beverage et labor cost) face au réalisé estimé, au prorata du mois en cours." },
  { slug: "previsions", label: "Prévisions", group: "Finance", icon: "TrendingUp", phase: 2, status: "developed", href: "/finance/previsions", specSection: 10, summary: "Chiffre d'affaires prévu jour par jour (même jour de semaine N-1 et couverts réservés) avec fourchette basse et haute, seuil de rentabilité et point mort, simulateur « et si » (prix, couverts, food cost, masse salariale, charges). Prévisions de gestion, jamais un résultat comptable." },
  { slug: "masse-salariale", label: "Masse salariale", group: "Finance", icon: "Users", phase: 2, status: "developed", href: "/finance/masse-salariale", specSection: 10, summary: "Masse salariale chargée estimée (heures validées, pointées ou planning publié × taux du contrat × coefficient de charges patronales saisi, à valider par l'expert-comptable), injectée dans le labor cost et le résultat estimé sans double comptage avec les charges saisies ; alerte masse salariale / CA. Ce n'est pas la paie." },
  { slug: "charges", label: "Charges", group: "Finance", icon: "Receipt", phase: 2, status: "in_development", href: "/finance/charges", specSection: 10, summary: "Saisie et suppression tracée des charges d'exploitation." },
  { slug: "comptabilite", label: "Comptabilité", group: "Finance", icon: "BookOpen", phase: 2, status: "awaiting_api", href: "/banque/pennylane", specSection: 11, summary: "Pennylane en lecture seule : factures fournisseurs, factures clients et transactions lues avec un jeton « Lecture seule », comparées aux factures d'achat d'ALTAIR. Rien n'est écrit dans Pennylane, qui reste la comptabilité officielle." },
  { slug: "banque", label: "Banque", group: "Finance", icon: "Landmark", phase: 2, status: "in_development", href: "/banque", specSection: 12, summary: "Comptes, import des relevés CSV/OFX sans doublon, classement automatique par règles, rapprochement avec les factures fournisseurs, flux prévus, prévision de trésorerie 7/30/90/365 jours avec seuil d'alerte ; connexion bancaire directe à venir (agrégateur à valider)." },
  { slug: "ventes", label: "Ventes", group: "Finance", icon: "ShoppingCart", phase: 2, status: "in_development", href: "/ventes", specSection: 13, summary: "Import CSV des ventes (formats ALTAIR v1 simple et v2 enrichi : heure, service, produit, remises, offerts, paiements) ; réglages familles et horaires de service ; ventes détaillées (produits, jours × heures, services, serveurs, tables, canaux) et tickets ; serveurs reliés aux salariés avec CA par heure travaillée ; API Cashpad à vérifier." },
  { slug: "achats", label: "Achats", group: "Opérations", icon: "PackageSearch", phase: 3, status: "in_development", href: "/achats", specSection: 14, summary: "Factures et avoirs fournisseurs, bons de commande et réception, demandes d'avoir, mercuriales ; hausses de prix sur une fenêtre glissante à seuil réglable et impact annuel estimé, offres fournisseurs comparées au kg, au litre ou à l'unité, contrôle commandé / reçu / facturé ; OCR et ALTAIR Negotiator à venir." },
  { slug: "fournisseurs", label: "Fournisseurs", group: "Opérations", icon: "Truck", phase: 3, status: "in_development", href: "/fournisseurs", specSection: 14, summary: "Base fournisseurs, coordonnées, délais de paiement ; catalogues et contrats à venir." },
  { slug: "stocks", label: "Stocks", group: "Opérations", icon: "Boxes", phase: 3, status: "in_development", href: "/stocks", specSection: 15, summary: "Produits, stock en continu, seuils et alertes, pertes, inventaires valorisés et consommation réelle ; stock théorique (ventes × fiches, chiffre séparé), écart théorique / réel valorisé, rotation et alerte de surstock ; transferts entre établissements valorisés au coût de sortie ; DLC à venir." },
  { slug: "menus", label: "Menus", group: "Opérations", icon: "ChefHat", phase: 3, status: "in_development", href: "/menus", specSection: 16, summary: "Fiches techniques, coût matière par portion, food cost et coefficient ; correspondance produits vendus ↔ fiches et menu engineering (popularité × marge, estimation de gestion) ; formules et menus composés à venir." },
  { slug: "rh", label: "Équipe", group: "Équipe", icon: "Users", phase: 4, status: "in_development", href: "/equipe", specSection: 17, summary: "Fiches salariés, contrats et avenants (convention HCR), registre unique du personnel, documents RH en PDF, espace salarié (planning, profil, bulletins, demandes d'absence) et messagerie d'équipe ; signature électronique et e-mails à venir." },
  { slug: "planning", label: "Planning", group: "Équipe", icon: "CalendarRange", phase: 4, status: "in_development", href: "/planning", specSection: 19, summary: "Planning semaine et jour par équipe, repos et congés, duplication, publication, compteurs d'heures, coût brut estimé et alertes HCR ; envoi par e-mail et heures réelles à venir." },
  { slug: "pointeuse", label: "Pointeuse", group: "Équipe", icon: "Timer", phase: 4, status: "in_development", href: "/pointeuse", specSection: 18, summary: "Borne sur tablette : chacun pointe arrivée, pauses et départ avec son code PIN ; pointages gardés hors ligne puis validés par le responsable ; présences du jour, retards et départs non pointés, heures de la semaine, corrections avec motif, report des heures dans le planning ; badge et QR à venir." },
  { slug: "haccp", label: "HACCP", group: "Opérations", icon: "ShieldCheck", phase: 5, status: "in_development", href: "/haccp", specSection: 20, summary: "Relevés de température, contrôles à réception, nettoyage, check-lists, huiles, températures produit et traçabilité avec photo sur téléphone, tableau de bord, dossier HACCP en PDF." },
  { slug: "taches", label: "Tâches", group: "Opérations", icon: "ListChecks", phase: 5, status: "in_development", href: "/taches", specSection: 21, summary: "Tâches récurrentes (jour, semaine, mois) avec heure limite et personne désignée, cochées sur téléphone, retards signalés ; rappels par notification à venir." },
  { slug: "maintenance", label: "Maintenance", group: "Opérations", icon: "Wrench", phase: 5, status: "in_development", href: "/maintenance", specSection: 22, summary: "Registre des équipements, pannes signalées avec photo, entretiens et réparations avec coût et prochaine échéance ; contrats de maintenance à venir." },
  { slug: "marketing", label: "Marketing", group: "Croissance", icon: "Megaphone", phase: 8, status: "in_development", href: "/marketing", specSection: 23, summary: "Campagnes e-mail aux seuls clients d'accord (RGPD) : segments VIP, habitués, à faire revenir, nouveaux, anniversaires ; aperçu et test, envoi par la boîte Gmail, désabonnement en un clic, réservations qui suivent l'envoi ; réseaux sociaux et avis à venir." },
  { slug: "studio", label: "Studio", group: "Croissance", icon: "Palette", phase: 8, status: "in_development", href: "/studio", specSection: 24, summary: "Visuels prêts à publier dessinés dans le navigateur, sans service payant : menu du jour, plat à la une avec photo, événement, avis client ; charte graphique de l'établissement (couleurs, police, logo, compte Instagram), export PNG aux formats Instagram et Facebook, partage direct depuis la tablette, légende proposée ; brouillons Réseaux sociaux et vidéo à venir." },
  ns("reseaux-sociaux", "Réseaux sociaux", "Croissance", "Share2", 8, 25, "Publication multicanal avec validation."),
  { slug: "reputation", label: "Réputation", group: "Croissance", icon: "Star", phase: 8, status: "in_development", href: "/reputation", specSection: 26, summary: "Avis Google, Tripadvisor, TheFork et autres saisis ou importés : note moyenne et tendance, répartition, taux de réponse, avis négatifs en attente, réponse préparée selon la note à copier sur la plateforme, note interne, lien et QR code « laisser un avis » ; règles de réponse par note (5 ★ remercier, 4 ★ inviter à revenir, 3 ★ demander un retour, 2 ★ transmettre à un responsable, 1 ★ alerte immédiate à la direction), ton, langue, mots interdits et signature, brouillons par modèle sans IA, comparatif entre établissements et courbe mensuelle de la note ; lecture automatique des avis Google dès que Google accorde l'accès à l'API." },
  { slug: "reservations", label: "Réservations", group: "Clients", icon: "CalendarCheck", phase: 7, status: "in_development", href: "/reservations", specSection: 27, summary: "Agenda jour et semaine, prise de réservation en quelques touches avec places restantes par créneau, tables sans double réservation, service en direct sur le plan (arrivées, clients sans réservation, changement de table), horaires et exceptions, provenance, e-mails au client ; acomptes et réservation en ligne à venir." },
  { slug: "plan-de-salle", label: "Plan de salle", group: "Clients", icon: "LayoutGrid", phase: 7, status: "in_development", href: "/salle", specSection: 27, summary: "Éditeur de salles sur téléphone et ordinateur : tables rondes, carrées ou rectangulaires au numéro libre, murs, bar, portes, fenêtres, zones ; état des tables en direct pendant le service." },
  { slug: "clientele", label: "Clientèle", group: "Clients", icon: "Contact", phase: 7, status: "in_development", href: "/clients", specSection: 29, summary: "Fiches clients créées à chaque réservation : visites, non-venues, table habituelle, allergies, préférences, anniversaire, VIP, consentements e-mail et SMS datés, export Excel, anonymisation RGPD ; campagnes marketing à venir." },
  ns("gmail", "Gmail", "Clients", "Mail", 6, 30, "Messagerie multicomptes via OAuth Google."),
  { slug: "commercial", label: "Commercial", group: "Clients", icon: "Briefcase", phase: 6, status: "in_development", href: "/commercial", specSection: 31, summary: "Demandes de groupes, privatisations, séminaires et traiteur suivies par étape jusqu'au devis accepté : relances datées, historique des appels et e-mails, devis créé depuis la demande, passage en « Gagné » à l'acceptation, taux de transformation et montants en attente ; formulaire public de demande à venir." },
  { slug: "devis", label: "Devis", group: "Clients", icon: "FileSignature", phase: 6, status: "in_development", href: "/devis", specSection: 31, summary: "Devis de privatisation, groupe, séminaire ou traiteur : prix TTC, TVA ventilée par taux, acompte, PDF, envoi par e-mail, accord en ligne du client horodaté, suivi des acomptes." },
  { slug: "documents", label: "Documents", group: "Système", icon: "FolderOpen", phase: 6, status: "in_development", href: "/documents", specSection: 35, summary: "Assurances, bail, licences, contrôles réglementaires, contrats : fichier rangé, échéance et date de préavis saisie avec rappel dans les alertes, renouvellement avec historique, fichiers remplacés gardés (versions), doublons exacts signalés, niveaux de confidentialité avec journal des téléchargements, export ZIP du coffre selon vos droits." },
  { slug: "conformite", label: "Conformité", group: "Système", icon: "ClipboardCheck", phase: 6, status: "awaiting_regulatory", href: "/conformite", specSection: 35, summary: "Référentiel d'obligations sourcé (texte de référence, date de vérification, statut de validation), profil réglementaire saisi par l'établissement, état « non vérifiable » par défaut ou vérifié avec un justificatif du module Documents (justificatif proposé automatiquement, confirmé par le responsable), suivi RH sur les dates saisies (titre de travail, visite médicale, DPAE), registre des demandes RGPD (dates saisies, aucun délai calculé), exports individuels d'un salarié ou d'un client, modèles de registre et de mentions à valider par un professionnel, score de préparation sur 100 (calculé seulement sur les obligations validées, sinon « non vérifiable ») avec code couleur, mode S.O.S. contrôle (18 organismes, dossier ZIP avec sommaire limité aux rubriques de l'organisme, tracé ; lien temporaire en lecture seule pour le contrôleur, révocable). DUERP par unité de travail (modèle restaurant à valider, cotation saisie, versions publiées figées en PDF). Générateur d'affichages salariés et clients (modèles à valider, champs préremplis qui suivent les données, prix et allergènes calculés depuis les fiches techniques, PDF A4/A3, photo de l'installation, validation par le responsable). Aucune obligation n'est activée sans validation par un professionnel ; aucune certification." },
  { slug: "automatisations", label: "Automatisations", group: "Système", icon: "Workflow", phase: 6, status: "in_development", href: "/automatisations", specSection: 33, summary: "Règles SI une situation apparaît (HACCP, stock, commande, panne, document, relance commerciale…) ALORS prévenir les bonnes personnes dans la cloche et par e-mail, chacun selon ses droits ; une fois par jour et par personne, de 7 h à 22 h ; aperçu, pause, journal et arrêt d'urgence. Déclencheurs finances (masse salariale, food cost, hausse de prix, écart de stock inexpliqué) et pointage (retard, départ non pointé, heures au-delà du planning). Actions « préparer un brouillon » : bon de commande (produit sous son seuil), demande d'avoir (écart de réception ou de facture), demande d'intervention (panne, entretien dépassé), à valider par une personne qui en a le droit ; rien n'est commandé, envoyé ni payé automatiquement." },
  { slug: "rapports", label: "Rapports", group: "Pilotage", icon: "FileBarChart", phase: 9, status: "in_development", href: "/rapports", specSection: 34, summary: "Rapport de gestion d'une période (ventes, résultat estimé, trésorerie, devis, échéances) comparé à la période précédente, en PDF ; exports CSV pour Excel ou le comptable ; envoi automatique par e-mail chaque lundi, chaque 1er du mois ou les jours choisis (journée de la veille), à l'heure choisie, avec un nom, le PDF joint et une notification dans ALTAIR ; rapport journalier de fermeture d'un établissement (ventes importées, stocks, HACCP, tâches, pointage, avis, échéances, brouillons) comparé à la veille et à N-1, en PDF et en envoi quotidien." },
  { slug: "investissements", label: "Investissements", group: "Finance", icon: "TrendingUp", phase: 10, status: "in_development", href: "/investissements", specSection: 36, summary: "Simulations de rachat (fonds, parts), de travaux ou d'ouverture : besoin de financement, apport, mensualité et tableau d'amortissement, EBE retraité, couverture de la dette, prix rapporté à l'EBE, emprunt possible, scénarios dégradés et variantes à comparer ; reprise automatique des chiffres d'un établissement à venir." },
  { slug: "groupe", label: "Groupe", group: "Pilotage", icon: "Network", phase: 1, status: "in_development", href: "/administration", specSection: 37, summary: "Sociétés, participations, établissements ; consolidation en mode « tous les établissements »." },
  { slug: "integrations", label: "Intégrations", group: "Système", icon: "Plug", phase: 1, status: "in_development", href: "/connect", specSection: 38, summary: "ALTAIR Connect : registre et état de chaque connecteur." },
  { slug: "administration", label: "Administration", group: "Système", icon: "Settings", phase: 1, status: "in_development", href: "/administration", specSection: 37, summary: "Structure multi-sociétés, invitation des membres avec rôle et établissements, modification et retrait des accès, journal d'audit." },
];

export const MODULE_STATUS_LABEL: Record<ModuleStatus, string> = {
  not_developed: "Non développée",
  in_development: "En développement",
  developed: "Développée",
  awaiting_api: "En attente d'accès API",
  awaiting_regulatory: "En attente de validation réglementaire",
  tested: "Testée",
  production: "Opérationnelle en production",
};

/** Sens de chaque statut, repris d'ALTAIR_PROGRESS.md (affiché sur /modules). */
export const MODULE_STATUS_HELP: Record<ModuleStatus, string> = {
  not_developed: "Rien n'existe encore : page d'information seulement, aucune action.",
  in_development: "Partielle : utilisable, ce qui manque est indiqué dans la description.",
  developed: "Le code existe, sans vrais tests.",
  awaiting_api: "Il faut des identifiants, un partenaire ou une approbation d'API.",
  awaiting_regulatory: "Une règle juridique doit être validée par un professionnel.",
  tested: "Construite avec des tests, mais pas encore en production.",
  production: "Fusionnée, déployée et couverte par des tests.",
};

/** Un module « non développé » n'a pas d'écran : son lien mène à la page d'information. */
export const isModuleStarted = (m: Pick<ModuleDef, "status">) => m.status !== "not_developed";

export function findModule(slug: string): ModuleDef | undefined {
  return MODULES.find((m) => m.slug === slug);
}
