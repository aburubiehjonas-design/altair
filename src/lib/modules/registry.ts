/**
 * Registre des modules ALTAIR (MODULE_REGISTRY.md).
 * Le statut affiché dans l'interface provient exclusivement de ce registre :
 * un module « not_developed » n'expose aucun bouton fonctionnel (page d'information /modules/[slug]).
 *
 * Les 7 statuts du cahier des charges (docs/produit/ALTAIR_MASTER_PLAN.md, « Suivi du développement » ; définitions dans docs/suivi/ALTAIR_PROGRESS.md).
 * Correspondance avec les 4 anciens statuts (v0.80) : operational → production, partial → in_development,
 * not_started → not_developed, blocked → awaiting_api.
 */
export const MODULE_STATUSES = [
  "not_developed",
  "in_development",
  "developed",
  "awaiting_api",
  "awaiting_regulatory",
  "tested",
  "production",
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
  /** Retiré du menu et de la liste des modules à la demande du porteur (v0.152) ; les pages et les calculs restent en service. */
  hidden?: true;
  /** Absent du menu latéral, atteint par les onglets de sa rubrique (menu Finance regroupé, UX-006). */
  menu?: false;
}

/** Modules proposés dans le menu et la liste des modules (sans ceux retirés à la demande du porteur). */
export const visibleModules = (): ModuleDef[] => MODULES.filter((m) => !m.hidden);

export const MODULES: readonly ModuleDef[] = [
  {
    slug: "accueil",
    label: "Accueil",
    group: "Pilotage",
    icon: "LayoutDashboard",
    phase: 1,
    status: "in_development",
    href: "/",
    specSection: 9,
    summary:
      "Centre de commande par fonction (Direction, Finance, Exploitation, Cuisine, RH, Marketing), blocs affichés et ordre choisis par chacun ; indicateurs traçables issus des ventes importées et des charges saisies.",
  },
  {
    slug: "finance",
    label: "Résultat",
    group: "Finance",
    icon: "LineChart",
    phase: 2,
    status: "in_development",
    href: "/finance/resultat",
    menu: false,
    specSection: 10,
    summary: "Résultat opérationnel estimé, ratios food/beverage/labor/prime cost.",
  },
  {
    slug: "factures-pennylane",
    label: "Factures",
    group: "Finance",
    icon: "Receipt",
    phase: 2,
    status: "developed",
    href: "/finance/factures",
    specSection: 10,
    summary:
      "Chaque facture fournisseur Pennylane reliée à sa commande et à son bon de livraison : conforme, écart à récupérer (prix, quantités, frais de port malgré le franco), sans commande, doublon possible. Lignes lues dans Pennylane, sinon dans la facture électronique ou le PDF. Lecture seule.",
  },
  {
    slug: "a-payer",
    label: "À payer",
    group: "Finance",
    icon: "CalendarCheck",
    phase: 2,
    status: "developed",
    href: "/finance/a-payer",
    specSection: 10,
    summary:
      "Factures fournisseurs Pennylane à payer par échéance (en retard, cette semaine, plus tard), proposées Bon à payer ou Ne pas payer (écart ou doublon), décision changée en un clic ; paiement dans Pennylane (l'API ne paie pas les fournisseurs), état du paiement relu à chaque synchronisation.",
  },
  {
    slug: "mon-argent",
    label: "Mon argent",
    group: "Finance",
    icon: "Wallet",
    phase: 2,
    status: "developed",
    href: "/finance/mon-argent",
    specSection: 10,
    summary:
      "Un seul écran : chiffre d'affaires, bénéfice avant impôt, marge brute, masse salariale, coût d'achat (food et liquide) et pertes, en euros et en part du CA, comparés aux deux années précédentes, puis par heure, jour, semaine ou mois. Calculé tout seul depuis la caisse, Pennylane, les commandes, les inventaires et les pertes ; estimation de gestion, jamais un résultat comptable.",
  },
  {
    slug: "charges-fixes",
    label: "Charges fixes",
    group: "Finance",
    icon: "Receipt",
    phase: 2,
    status: "developed",
    href: "/finance/charges-fixes",
    specSection: 10,
    summary:
      "Bail, charges locatives, électricité, gaz, eau, assurance… lus tout seuls dans les factures Pennylane (rangées par poste), avec une saisie en quatre champs en secours (jamais en double avec Pennylane). Le mois en trois chiffres (CA de caisse, charges, résultat estimé) et le CA jour par jour. Estimation de gestion, jamais un résultat comptable.",
  },
  {
    slug: "benefice",
    label: "Bénéfice",
    group: "Finance",
    icon: "TrendingUp",
    phase: 2,
    status: "developed",
    href: "/finance/benefice",
    menu: false,
    specSection: 10,
    summary:
      "Bénéfice avant et après impôt estimé par heure, jour, semaine et mois, calculé tout seul depuis les ventes de caisse, les achats et inventaires, la masse salariale (planning, pointages, contrats) et les charges proratisées ; impôt sur les sociétés estimé (taux réduit PME puis taux normal, paramétrables, à valider par l'expert-comptable) ; comparaison au même jour ou à la même date l'an dernier, ou à la période précédente ; ce que rapporte chaque plat vendu avant et après impôt (fiches techniques). Jamais un résultat comptable (Pennylane fait foi).",
  },
  {
    slug: "categories-pennylane",
    label: "Catégories Pennylane",
    group: "Finance",
    icon: "Network",
    phase: 2,
    status: "developed",
    href: "/finance/categories-pennylane",
    menu: false,
    specSection: 10,
    summary:
      "Catégories des factures et opérations lues dans Pennylane (Food, Beverage, Loyers, Énergie…) rangées automatiquement dans les postes ALTAIR par leur nom, modifiables en secours ; factures « Non catégorisé » signalées et non comptées ; les factures rangées alimentent le résultat et le bénéfice sans double comptage avec les achats ALTAIR.",
  },
  {
    slug: "clotures",
    label: "Clôtures et bilan",
    group: "Finance",
    icon: "ClipboardCheck",
    phase: 2,
    status: "developed",
    menu: false,
    href: "/finance/clotures",
    specSection: 10,
    summary:
      "Clôture mensuelle par établissement : chiffres du mois figés (instantané), écritures refusées dans un mois clos tant qu'il n'est pas rouvert avec un motif, écart chiffré entre l'instantané et le calcul du jour (données Pennylane ou caisse arrivées après la clôture).",
  },
  {
    slug: "pre-bilan",
    label: "Pré-bilan",
    group: "Finance",
    icon: "FileBarChart",
    phase: 2,
    status: "developed",
    href: "/finance/pre-bilan",
    menu: false,
    specSection: 10,
    summary:
      "Compte de résultat estimé de l'exercice (ventes, achats consommés, charges externes, impôts et taxes, personnel, résultat d'exploitation, IS estimé, résultat net) avec l'année précédente, mois par mois, explications en langage simple et contrôles avant la clôture. Ni bilan officiel ni liasse fiscale : l'expert-comptable et Pennylane font foi.",
  },
  {
    slug: "commissions-redevances",
    label: "Commissions et redevances",
    group: "Finance",
    icon: "Percent",
    phase: 2,
    status: "developed",
    href: "/finance/commissions",
    menu: false,
    specSection: 10,
    summary:
      "Commissions des plateformes (Uber Eats, Deliveroo, TheFork…) et redevances de franchise calculées chaque jour à partir des ventes et du taux du contrat, ajoutées au résultat, au bénéfice et au pré-bilan comme charges estimées ; plateformes repérées seules dans les ventes ; une facture réelle du même poste remplace l'estimation, sans double comptage.",
  },
  {
    slug: "budget",
    label: "Budget et prévisions",
    group: "Finance",
    icon: "Target",
    phase: 2,
    status: "production",
    menu: false,
    href: "/finance/budget",
    specSection: 10,
    summary:
      "Objectifs mensuels par établissement (CA HT, couverts, charges, coût nourriture, coût boissons et coût du personnel) face au réalisé estimé, à ce jour pour le mois en cours (jours forts et fermetures compris) ; objectifs calculés depuis le même mois N-1 ou le mois précédent avec un % choisi, et objectif jour par jour (J-364).",
  },
  {
    slug: "previsions",
    label: "Prévisions",
    group: "Finance",
    icon: "TrendingUp",
    phase: 2,
    status: "developed",
    href: "/finance/previsions",
    menu: false,
    specSection: 10,
    summary:
      "Chiffre d'affaires prévu jour par jour (même jour de semaine N-1 et couverts réservés) avec fourchette basse et haute, seuil de rentabilité et point mort, simulateur « et si » (prix, couverts, coût nourriture, masse salariale, charges). Prévisions de gestion, jamais un résultat comptable.",
  },
  {
    slug: "simulations",
    label: "Simulations",
    group: "Finance",
    icon: "Target",
    phase: 5,
    status: "developed",
    href: "/finance/simulations",
    menu: false,
    specSection: 16,
    summary:
      "Questions stratégiques chiffrées sur vos 3 derniers mois : puis-je embaucher (coût chargé, CA à ajouter), combien investir dans un deuxième restaurant (mensualité, retour sur investissement, capacité), comment gagner 5 000 € de plus par mois (levier par levier). Simulations de gestion, sans clé d'IA.",
  },
  {
    slug: "abonnements",
    label: "Abonnements",
    group: "Finance",
    icon: "Receipt",
    phase: 3,
    status: "developed",
    href: "/finance/abonnements",
    menu: false,
    specSection: 11,
    summary:
      "Abonnements payés repérés automatiquement dans les factures d'achat (Pennylane compris) et les charges : fréquence, coût mensuel et annuel estimé, prochaine échéance, hausses de prix et abonnements sans paiement récent à vérifier. Rien à saisir.",
  },
  {
    slug: "masse-salariale",
    label: "Masse salariale",
    group: "Finance",
    icon: "Users",
    phase: 2,
    status: "developed",
    href: "/finance/masse-salariale",
    menu: false,
    specSection: 10,
    summary:
      "Masse salariale chargée estimée (heures validées, pointées ou planning publié × taux du contrat × coefficient de charges patronales saisi, à valider par l'expert-comptable), injectée dans le coût du personnel et le résultat estimé sans double comptage avec les charges saisies ; suivi prévu / réel, écart, projection, ratio au CA jour par jour, par équipe et par semaine ; alerte masse salariale / CA. Ce n'est pas la paie.",
  },
  {
    slug: "charges",
    label: "Charges",
    group: "Finance",
    icon: "Receipt",
    phase: 2,
    status: "in_development",
    menu: false,
    href: "/finance/charges",
    specSection: 10,
    summary: "Saisie et suppression tracée des charges d'exploitation.",
  },
  {
    slug: "comptabilite",
    label: "Pennylane",
    group: "Finance",
    icon: "BookOpen",
    phase: 2,
    status: "awaiting_api",
    href: "/banque/pennylane",
    specSection: 11,
    summary:
      "Pennylane en lecture seule : factures fournisseurs, factures clients et transactions lues avec un jeton « Lecture seule », comparées aux factures d'achat d'ALTAIR. Rien n'est écrit dans Pennylane, qui reste la comptabilité officielle.",
  },
  {
    slug: "banque",
    label: "Trésorerie",
    group: "Finance",
    icon: "Landmark",
    phase: 2,
    status: "in_development",
    href: "/banque",
    specSection: 12,
    summary:
      "Trésorerie lue dans Pennylane (soldes, transactions classées et rapprochées, échéancier, TVA estimée), prévision 30/60/90 jours avec seuil d'alerte. Import de relevés CSV/OFX seulement en secours, pour un établissement sans Pennylane (v0.459).",
  },
  {
    slug: "ventes",
    label: "Ventes",
    group: "Finance",
    icon: "ShoppingCart",
    phase: 2,
    status: "in_development",
    href: "/ventes",
    specSection: 13,
    summary:
      "Import CSV des ventes (formats ALTAIR v1 simple et v2 enrichi : heure, service, produit, remises, offerts, paiements) ; réglages familles et horaires de service ; ventes détaillées (produits, jours × heures, services, serveurs, tables, canaux) et tickets ; serveurs reliés aux salariés avec CA par heure travaillée ; API Cashpad à vérifier.",
  },
  {
    slug: "achats",
    label: "Achats",
    group: "Opérations",
    icon: "PackageSearch",
    phase: 3,
    status: "in_development",
    href: "/achats",
    specSection: 14,
    summary:
      "Factures et avoirs fournisseurs, bons de commande et réception, demandes d'avoir, mercuriales ; hausses de prix sur une fenêtre glissante à seuil réglable et impact annuel estimé, offres fournisseurs comparées au kg, au litre ou à l'unité, contrôle commandé / reçu / facturé ; OCR et ALTAIR Negotiator à venir.",
  },
  {
    slug: "fournisseurs",
    label: "Fournisseurs",
    group: "Opérations",
    icon: "Truck",
    phase: 3,
    status: "in_development",
    href: "/fournisseurs",
    specSection: 14,
    summary: "Base fournisseurs, coordonnées, délais de paiement ; catalogues et contrats à venir.",
  },
  {
    slug: "stocks",
    label: "Stocks",
    group: "Opérations",
    icon: "Boxes",
    phase: 3,
    status: "in_development",
    href: "/stocks/inventaires", // AC-12 : /stocks est réservé à l'administration ALTAIR
    specSection: 15,
    summary:
      "Produits, stock en continu, seuils et alertes, pertes, inventaires valorisés et consommation réelle ; stock théorique (ventes × fiches, chiffre séparé), écart théorique / réel valorisé, rotation et alerte de surstock ; transferts entre établissements valorisés au coût de sortie ; DLC à venir.",
  },
  {
    slug: "menus",
    label: "Fiches techniques",
    group: "Opérations",
    icon: "ChefHat",
    phase: 3,
    status: "in_development",
    href: "/menus",
    specSection: 16,
    summary:
      "Fiches techniques, coût matière par portion, coût nourriture et coefficient ; correspondance produits vendus ↔ fiches et menu engineering (popularité × marge, estimation de gestion) ; formules, menus de groupe et menus d'événement datés gérés dans Commercial › Menus prédéfinis.",
  },
  {
    slug: "rh",
    label: "Équipe",
    group: "Équipe",
    icon: "Users",
    phase: 4,
    status: "in_development",
    href: "/equipe",
    specSection: 17,
    summary:
      "Fiches salariés, contrats et avenants (convention HCR), registre unique du personnel, documents RH en PDF, espace salarié (planning, profil, bulletins, demandes d'absence, soldes de congés), compteurs de congés payés et repos compensateur ; recrutement (postes, candidats par étape, embauche en un clic), intégration des nouveaux cochée automatiquement, formations avec échéances et attestations, entretiens de parcours professionnel datés avec compte rendu PDF, grille de compétences et postes fragiles.",
  },
  {
    slug: "rh-suivi",
    label: "RH",
    group: "Équipe",
    icon: "Briefcase",
    phase: 4,
    status: "in_development",
    href: "/rh",
    specSection: 17,
    summary:
      "Suivi RH en un coup d'œil : à surveiller (fins de période d'essai et de CDD, titres de séjour, visites médicales, DPAE, documents à signer), congés payés mois par mois avec projection au 31 mai, bande d'heures (corriger, reporter sur l'année suivante), demandes d'acompte à traiter jusqu'au versement, absences du mois, feuille de présence (prévu, pointé, photo et signature de la borne, signature du planning, PDF de contrôle), dossier contrôle URSSAF ou inspection du travail (ce qui manque, ZIP en un clic, lien + QR code en lecture seule), affichage obligatoire imprimable et lisible dans l'application salarié.",
  },
  {
    slug: "planning",
    label: "Planning",
    group: "Équipe",
    icon: "CalendarRange",
    phase: 4,
    status: "in_development",
    href: "/planning",
    specSection: 19,
    summary:
      "Planning semaine et jour par équipe, repos et congés, duplication, publication, compteurs d'heures, coût brut estimé et alertes HCR ; envoi par e-mail et heures réelles à venir.",
  },
  {
    slug: "pointeuse",
    label: "Pointeuse",
    group: "Équipe",
    icon: "Timer",
    phase: 4,
    status: "in_development",
    href: "/pointeuse",
    specSection: 18,
    summary:
      "Borne sur tablette : chacun touche son nom et signe son arrivée, ses pauses et son départ (photo au hasard ou à chaque pointage, au choix) ; pointages gardés hors ligne puis validés par le responsable ; présences du jour, retards et départs non pointés, heures de la semaine, corrections avec motif, report des heures dans le planning ; QR code de la borne pour pointer avec son téléphone.",
  },
  {
    slug: "haccp",
    label: "HACCP",
    group: "Opérations",
    icon: "ShieldCheck",
    phase: 5,
    status: "in_development",
    href: "/haccp",
    specSection: 20,
    summary:
      "Relevés de température, contrôles à réception, nettoyage, listes de contrôle, huiles, températures produit et traçabilité avec photo sur téléphone, tableau de bord, dossier HACCP en PDF.",
  },
  {
    slug: "marketing",
    label: "Newsletter",
    group: "Croissance",
    icon: "Megaphone",
    phase: 8,
    status: "in_development",
    href: "/marketing",
    specSection: 23,
    summary:
      "Newsletter (v0.447, Marketing) : e-mails aux seuls clients d'accord (RGPD, case cochée en réservant en ligne ou accord noté sur la fiche) pour un menu de saison, une soirée ou un événement ; segments VIP, habitués, à faire revenir, nouveaux, anniversaires ; aperçu et test, envoi par la boîte Gmail du restaurant (environ 500 e-mails par jour chez Gmail), désabonnement en un clic, réservations qui suivent l'envoi ; campagnes suggérées chaque jour d'après vos clients.",
  },
  {
    slug: "reservations-google",
    label: "Réservations",
    group: "Croissance",
    icon: "CalendarCheck",
    phase: 8,
    status: "in_development",
    href: "/reservations-google",
    specSection: 27,
    summary:
      "Réservations Google (v0.447, Marketing) : le bouton « Réserver une table » de la fiche Google mène à la page de réservation d'ALTAIR, posé par ALTAIR sur la fiche (API Google Business Profile, Place Actions), gratuit et sans commission ; réservations à venir jour par jour avec les couverts, clients et accords e-mail ou WhatsApp récupérés à chaque réservation. « Réserver avec Google » (réservation sans quitter Google) reste réservé aux plateformes agréées par Google.",
  },
  {
    slug: "groupes",
    label: "Groupes",
    group: "Croissance",
    icon: "Users",
    phase: 8,
    status: "in_development",
    href: "/groupes",
    specSection: 27,
    summary:
      "Groupes du Club des restaurants (Marketing) : nouveaux groupes, modifications et annulations recopiés depuis le compte du restaurant sur le site du Club, sans e-mail ; fiche avec menu, personnes, gratuités, créneaux d'arrivée, tarif confidentiel (direction) et historique ; couverts de groupe sous chaque jour du planning RH. La validation « OK » reste sur le site du Club.",
  },
  {
    slug: "whatsapp",
    label: "WhatsApp",
    group: "Croissance",
    icon: "MessageCircle",
    phase: 8,
    status: "in_development",
    href: "/whatsapp",
    specSection: 24,
    summary:
      "WhatsApp (v0.447, Marketing) : bouton « Écrire sur WhatsApp » sur la page de réservation ; annonce gratuite prête à partager (soirée, menu, lien de réservation) depuis l'application WhatsApp Business. Envoi automatique payant chez Meta retiré en v0.477 (demande du porteur) : ALTAIR n'envoie rien.",
  },
  {
    slug: "xiaohongshu",
    label: "Xiaohongshu",
    group: "Croissance",
    icon: "BookHeart",
    phase: 8,
    status: "in_development",
    href: "/xiaohongshu",
    specSection: 24,
    summary:
      "Xiaohongshu (v0.791, Marketing) : le réseau des voyageurs chinois. Un compte par établissement (lien du profil, jamais de mot de passe). ALTAIR prépare le texte chinois et sa traduction, les hashtags et les photos en 1080 × 1440, contrôle les règles, sonne à l'heure et propose la réponse à un commentaire collé. Une personne appuie sur Publier : la plateforme n'ouvre ni la publication ni les commentaires aux logiciels. Statistiques recopiées à la main.",
  },
  {
    slug: "marketing-aujourdhui",
    label: "Aujourd'hui",
    group: "Croissance",
    icon: "LayoutDashboard",
    phase: 8,
    status: "in_development",
    href: "/marketing-aujourdhui",
    specSection: 24,
    summary:
      "Aujourd'hui (v0.634, Marketing, audit du 19/12 lot 1) : écran d'accueil de l'application MARKETING et du module. Avis à relire (réponses retenues, avis 1-2 ★ récents sans réponse), réponses publiées à corriger, note Google (toutes et 90 jours), avis de la semaine, vues de la fiche sur 28 jours, prochaines publications Instagram / Facebook et publications à valider, état des connexions Google et Meta ; gros boutons Publier une photo, Avis, Ma fiche. Lecture seule.",
  },
  {
    slug: "mes-fichiers",
    label: "Mes fichiers",
    group: "Croissance",
    icon: "FolderOpen",
    phase: 8,
    status: "in_development",
    href: "/mes-fichiers",
    specSection: 24,
    summary:
      "Mes fichiers (v0.523, Marketing) : menus, affiches et visuels d'événement finis, faits ailleurs, déposés en PDF ou en image (25 Mo au plus) et rangés par établissement (menus, affiches, événements, autres), avec une date facultative ; recherche, ouverture pour imprimer, téléchargement, nom et rangement modifiables, retrait. Rien ne se dessine ni ne se modifie dans ALTAIR : Ma carte, Affichage et le Calendrier marketing ont été retirés (v0.523, demande du porteur).",
  },
  {
    slug: "altair-pdf",
    label: "AltairPDF",
    group: "Croissance",
    icon: "FileText",
    phase: 8,
    status: "in_development",
    href: "/altair-pdf",
    specSection: 24,
    summary:
      "AltairPDF (v0.664, nommé AltairPDF en v0.683, Marketing) : studio documentaire sur le serveur ALTAIR, sans service extérieur ni clé payante. 33 outils réels (v0.665 : Word, Excel, PowerPoint ↔ PDF avec LibreOffice ; v0.683 : Modifier, texte, surlignage, dessin, forme, signature dessinée et masque posés sur la page ; v0.693 : corriger une ligne déjà écrite dans la police du PDF) : organiser (fusionner, diviser, extraire, supprimer, réorganiser par glisser-déposer, pivoter, pages blanches, numéros, filigrane, recadrer, images et pièces jointes), convertir (PDF en JPG/PNG/WebP/TIFF, images en PDF, PDF en texte), lire et vérifier (OCR Tesseract en 7 langues, scan rendu cherchable, vérification mathématique d'une facture), protéger (analyse, AES-256, déverrouillage avec mot de passe, assainissement, métadonnées, caviardage définitif, vérification des signatures), réparer, compresser, comparer deux PDF. Contrôle qualité automatique de chaque fichier produit ; un fichier en échec n'est jamais proposé. Moteur commun à tous les modules : src/lib/pdf-engine.",
  },
  {
    slug: "reseaux-sociaux",
    label: "Réseaux sociaux",
    group: "Croissance",
    icon: "Share2",
    phase: 8,
    status: "awaiting_api",
    href: "/reseaux-sociaux",
    specSection: 25,
    summary:
      "Calendrier des publications Instagram et Facebook à partir d'une photo de Mes photos : programmation, validation, annulation ; préparation automatique (désactivée par défaut) des fermetures exceptionnelles et des beaux avis (sans le nom du client, toujours à valider), à l'heure choisie ; statistiques par publication. Application Meta d'ALTAIR créée le 14/12/2026, Instagram relié le 18/12/2026 ; examen Meta (App Review) envoyé le 21/12/2026, réponse attendue : seuls les comptes du porteur peuvent publier.",
  },
  {
    slug: "reputation",
    label: "Google",
    group: "Croissance",
    icon: "Star",
    phase: 8,
    status: "in_development",
    href: "/reputation",
    specSection: 26,
    summary:
      "Avis Google, Tripadvisor, TheFork et autres saisis ou importés : note moyenne et tendance, répartition, taux de réponse, avis négatifs en attente, réponse préparée selon la note à copier sur la plateforme, note interne, lien et QR code « laisser un avis » ; règles de réponse par note (5 ★ remercier, 4 ★ inviter à revenir, 3 ★ demander un retour, 2 ★ transmettre à un responsable, 1 ★ alerte immédiate à la direction), ton, langue, mots interdits et signature, brouillons par modèle sans IA, comparatif entre établissements et courbe mensuelle de la note ; connexion Google (compte Google relié en un clic), lecture automatique des avis Google et publication automatique des réponses par note (désactivée par défaut, mots interdits bloquants) prêtes ; actualités Google aux jours choisis ou N par semaine, préparées par l'IA (ou par modèle) à partir du menu du jour, des événements, des fermetures, des meilleures ventes et des beaux avis, à valider ou publiées automatiquement (désactivé par défaut) ; en attente de l'accès API accordé par Google.",
  },
  {
    slug: "instagram",
    label: "Instagram",
    group: "Croissance",
    icon: "Camera",
    phase: 8,
    status: "awaiting_api",
    href: "/instagram",
    specSection: 25,
    summary:
      "Instagram relié en un clic (avec la page Facebook) : photos, carrousels (2 à 10 photos) et stories programmés, photo publiée seule N fois par semaine depuis Ma photothèque (jamais deux fois la même avant d'avoir tout publié), publications préparées automatiquement (fermetures, beaux avis sans nom du client) à valider, statistiques (vues, personnes touchées, j'aime, commentaires, partages, enregistrements, abonnés), profil en lecture (Meta ne permet pas de modifier la bio ni la photo). Publication par l'API de Meta : application créée le 14/12/2026, examen Meta pas encore envoyé (seuls les comptes du porteur publient).",
  },
  {
    slug: "facebook",
    label: "Facebook",
    group: "Croissance",
    icon: "ThumbsUp",
    phase: 8,
    status: "awaiting_api",
    href: "/facebook",
    specSection: 25,
    summary:
      "Page Facebook reliée en un clic : photos, publications de plusieurs photos et stories programmées, photothèque partagée avec Instagram et Google, publications automatiques, statistiques, infos de la page modifiables depuis ALTAIR (à propos, téléphone, site, e-mail, horaires). Publication par l'API de Meta : application créée le 14/12/2026, examen Meta pas encore envoyé (seuls les comptes du porteur publient).",
  },
  {
    slug: "referencement",
    label: "Référencement",
    menu: false,
    group: "Croissance",
    icon: "Search",
    phase: 8,
    status: "in_development",
    href: "/referencement",
    specSection: 25,
    summary:
      "Fiche unique par établissement reprise automatiquement des autres modules (nom et adresse, horaires des services de réservation, réservation en ligne, avis) : balisage schema.org pour Google, Bing et les assistants IA, fiche texte identique pour chaque annuaire, description et mots-clés proposés, fiche complète (40 points du score SEO local) avec les actions à faire, catalogue de 51 sites où inscrire le restaurant (cartes, avis et guides, réservation, livraison, réseaux sociaux, annuaires, presse parisienne, titres-restaurant et événements) paginé et filtrable, avec coût, étapes d'inscription, lien officiel et informations prêtes à copier, état détecté automatiquement depuis les autres modules et signalé « à mettre à jour » dès qu'une information change ; fiche Google reliée relue automatiquement ; positions dans Google non lues (Search Console non relié).",
  },
  {
    slug: "clientele",
    label: "Clients",
    group: "Clients",
    icon: "Contact",
    phase: 7,
    status: "in_development",
    href: "/clients",
    specSection: 29,
    summary:
      "Fiches clients créées à chaque réservation : visites, non-venues, table habituelle, allergies, préférences, anniversaire, VIP, consentements e-mail et SMS datés, export Excel, anonymisation RGPD ; programme de fidélité par établissement (une récompense toutes les N visites, comptées automatiquement sur les réservations honorées, remise et ajustements tracés) relié aux segments de campagne ; analyse de la clientèle sur 12 mois (taux de retour, fréquence, non-venues, habitués à faire revenir, meilleurs clients, part des couverts identifiés et chiffre estimé croisés avec les ventes).",
  },
  {
    slug: "integrations",
    label: "Intégrations",
    group: "Système",
    icon: "Plug",
    phase: 1,
    status: "in_development",
    href: "/connect",
    specSection: 38,
    summary: "ALTAIR Connect : registre et état de chaque connecteur.",
  },
  {
    slug: "administratif",
    label: "Administratif",
    group: "Système",
    icon: "BriefcaseBusiness",
    phase: 9,
    status: "developed",
    href: "/administratif",
    specSection: 15,
    summary:
      "Tous les papiers du restaurant, prêts pour chaque contrôle : 42 pièces (bail, licence, terrasse, assurances, rapports…) avec leur échéance, celles de l'HACCP et de la RH lues en direct dans leur module ; 13 dossiers de contrôle (URSSAF, inspection du travail, hygiène, sécurité…) à donner par QR code, e-mail ou ZIP, avec accès temporaire ; affichage obligatoire rempli tout seul.",
  },
  {
    slug: "administration",
    label: "Administration",
    group: "Système",
    icon: "Settings",
    phase: 1,
    status: "in_development",
    href: "/administration",
    specSection: 37,
    summary:
      "Structure multi-sociétés, invitation des membres avec rôle et établissements, modification et retrait des accès, journal d'audit.",
  },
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

/** Sens de chaque statut, repris d'docs/suivi/ALTAIR_PROGRESS.md (affiché sur /modules). */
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
