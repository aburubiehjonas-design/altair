/**
 * Centre de notifications (v0.101) : catalogue des sujets, des canaux, des réglages par défaut et des modèles.
 * Module pur (sans base) : testé seul, lu par le service `notification-center` et par les pages.
 */

import { offerShown } from "@/lib/billing/switch";
import { cutText } from "@/lib/format/couper";
import type { Permission } from "@/lib/auth/permissions";

export const CHANNELS = [
  { code: "in_app", label: "Dans ALTAIR", hint: "La cloche en haut de l'écran." },
  { code: "email", label: "E-mail", hint: "À l'adresse de votre compte." },
  {
    code: "push",
    label: "Téléphone / ordinateur",
    hint: "Notification sur les appareils activés : application ALTAIR des stores ou site installé (PWA).",
  },
  { code: "sms", label: "SMS", hint: "Simulé : aucun prestataire SMS n'est choisi, rien n'est envoyé ni facturé." },
] as const;
export type Channel = (typeof CHANNELS)[number]["code"];
export const CHANNEL_CODES = CHANNELS.map((c) => c.code) as readonly Channel[];
/**
 * « choice » : la personne choisit ; « always » : toujours envoyé (sécurité) ; « elsewhere » : réglé ailleurs
 * (par exemple la liste de destinataires d'un rapport programmé), affiché sans interrupteur avec le lien du réglage.
 */
export type ChannelRule =
  /** `parModule` : la personne choisit ici, mais le module écrit et envoie l'e-mail lui-même (`mailWanted`). */
  | { mode: "choice"; default: boolean; parModule?: true }
  | { mode: "always" }
  | { mode: "elsewhere"; where: string; href: string }
  | { mode: "none" };

export interface Category {
  code: string;
  label: string;
  description: string;
  /** Anciennes valeurs de `notifications.kind` rangées dans ce sujet. */
  kinds: readonly string[];
  channels: Record<Channel, ChannelRule>;
  /** Modules du registre concernés : le sujet n'est montré que si l'un d'eux est ouvert (audit Réglages RG-06, 16/12/2026). */
  modules?: readonly string[];
  /** Droits qui font recevoir ce sujet (un seul suffit) : sans aucun, il n'est pas proposé. Absent : tout le monde. */
  needs?: readonly Permission[];
  /** Fonction retirée à la demande du porteur (boîte à idées) : sujet jamais montré. */
  retired?: boolean;
}

const on = { mode: "choice", default: true } as const;
const off = { mode: "choice", default: false } as const;
const none = { mode: "none" } as const;

export const CATEGORIES: readonly Category[] = [
  {
    code: "planning",
    label: "Planning",
    description:
      "Semaine publiée ou modifiée, vos horaires, rappel avant votre service si vous l'avez demandé, oubli de pointage, retard annoncé par un salarié, pause ou départ oublié, salarié de moins de 18 ans encore pointé le soir, report automatique des heures pointées arrêté, départ ou reprise indiqués par un salarié, pointage ou bande d'heures corrigés par votre responsable, heures validées sous vos pointages ou absence constatée, planning jamais reçu par un salarié, salarié qui change de restaurant.",
    kinds: [
      "planning",
      "rappel_service",
      "oubli_pointage",
      "retard_annonce",
      "pause_longue",
      "depart_oublie",
      "mineur_tard",
      "report_pointages_arrete",
      "depart_indique",
      "reprise_indiquee",
      "planning_non_remis",
      "planning_non_prevenu",
      "pointage_corrige",
      "heures_corrigees",
      "heures_reduites",
      "changement_restaurant",
      "salarie_mute",
    ],
    modules: ["planning", "pointeuse", "rh"],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  {
    code: "absences",
    label: "Congés, absences et acomptes",
    description:
      "Demande d'absence reçue (l'e-mail part à la boîte de l'organisation, ou à vous si elle n'en a pas et qu'aucun téléphone n'est relié) et un seul rappel si elle reste sans réponse, réponse à votre demande, absence acceptée puis retirée ou remise, absence d'une semaine passée corrigée, solde de congés corrigé, demande d'acompte et sa réponse, document déposé, salarié prêté par un autre restaurant absent ou de nouveau disponible, fiche complétée, coordonnées ou disponibilités changées par un salarié, correction demandée. Un acompte, un document ou une correction à traiter arrive par e-mail tant qu'aucun téléphone n'est relié.",
    kinds: [
      "absence_demande",
      "absence_reponse",
      "conge_retire",
      "conge_remis",
      "conges_corriges",
      "absence_corrigee",
      "fiche_completee",
      "fiche_correction",
      "document_salarie",
      "pret_absent",
      "pret_disponible",
      "acompte_demande",
      "acompte_reponse",
    ],
    modules: ["rh", "planning"],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  {
    code: "documents_rh",
    label: "Bulletins de paie et documents",
    description:
      "Votre bulletin de paie du mois est disponible dans votre espace (sans aucun montant dans la notification), document déposé pour vous, document que vous aviez envoyé supprimé, fin de votre accès après votre dernier jour, document à signer, document signé, refusé, non signé à temps ou jamais reçu par un salarié, justificatif de transport à déposer ou déposé. Tant qu'aucun téléphone n'est relié, un nouveau bulletin ou document arrive par e-mail.",
    kinds: [
      "bulletin_disponible",
      "document_disponible",
      "document_supprime",
      "fin_acces",
      "document_a_signer",
      "document_signe",
      "document_refuse",
      "signature_non_remise",
      "signature_expiree",
      "justificatif_transport",
      "transport_depose",
    ],
    modules: ["rh", "planning"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  {
    code: "automatisations",
    label: "Alertes et automatisations",
    description: "Situations signalées par vos règles, brouillons à valider.",
    kinds: ["automatisation"],
    modules: [],
    channels: {
      in_app: on,
      email: { mode: "elsewhere", where: "dans chaque règle (« prévenir par e-mail »)", href: "/automatisations" },
      push: on,
      sms: off,
    },
  },
  {
    code: "rapports",
    label: "Rapports programmés",
    description: "Rapport de gestion ou de fermeture envoyé.",
    kinds: ["rapport"],
    modules: [],
    channels: {
      in_app: on,
      email: { mode: "elsewhere", where: "dans la liste des destinataires du rapport", href: "/rapports" },
      push: off,
      sms: none,
    },
  },
  {
    code: "resume_groupe",
    label: "Résumé du groupe",
    description:
      "Résumé programmé de tous vos établissements (chiffre d'affaires, alertes) : par SMS ou sur le téléphone en plus de l'e-mail.",
    kinds: ["resume_groupe"],
    modules: [],
    channels: {
      in_app: on,
      email: { mode: "elsewhere", where: "dans la liste des destinataires du résumé", href: "/groupe/resume" },
      push: on,
      sms: on,
    },
  },
  {
    code: "commandes",
    label: "Commandes récurrentes et mercuriales reçues",
    description:
      "Brouillon de commande récurrente prêt à relire, les jours choisis ; mercuriale reçue par e-mail, avec les hausses ou les lignes à vérifier.",
    kinds: ["commandes_du_jour", "commande_recurrente", "mercuriale_recue"],
    modules: ["achats"],
    needs: ["purchases.manage", "stock.manage"],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  // Lot 3 de l'audit Achats (A-19, 18/12/2026) : ce qui arrive ou n'arrive pas, jamais un rappel de commande (Jonas, 15/12/2026).
  {
    code: "achats",
    label: "Achats : livraisons, écarts et commandes à valider",
    description:
      "Livraison attendue aujourd'hui ou en retard, écart lu sur un bon de livraison, commande ou demande d'avoir que le fournisseur n'a pas reçue, commande à valider (dépassement du budget), commande validée, refusée ou annulée par un collègue.",
    kinds: [
      "livraison_du_jour",
      "livraison_en_retard",
      "ecart_fournisseur",
      "commande_a_valider",
      "commande_validee",
      "commande_refusee",
      "commande_annulee",
      "demande_prix_reponse",
      "avoir_non_remis",
      "commande_non_remise",
    ],
    modules: ["achats"],
    needs: ["purchases.manage", "purchases.approve"],
    channels: { in_app: on, email: off, push: on, sms: off },
  },
  // C16-117 : le réglage du seuil promettait de prévenir. Une hausse n'est pas urgente, une fois par semaine suffit.
  {
    code: "hausses_prix",
    label: "Hausses de prix",
    description: "Produits dont le prix payé vient de dépasser votre seuil de hausse. Une fois par semaine au plus.",
    kinds: ["hausse_prix"],
    modules: ["achats"],
    needs: ["purchases.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  // Lot 6 Achats (13/12/2026) : sur demande seulement (tout est désactivé par défaut), envoyé chaque lundi matin.
  {
    code: "resume_achats",
    label: "Résumé Achats du lundi",
    description:
      "Chaque lundi matin : achats de la semaine par établissement, écarts de livraison, pertes, hausses de prix et avoirs en attente.",
    kinds: ["resume_achats"],
    modules: ["achats"],
    needs: ["purchases.view"],
    channels: { in_app: off, email: off, push: off, sms: none },
  },
  // H-14 (audit HACCP v0.429) : activé d'office pour les responsables HACCP, désactivable ici.
  {
    code: "resume_haccp",
    label: "Résumé HACCP du lundi",
    description:
      "Chaque lundi matin : ce qui a été fait sur ce qui était attendu la semaine dernière (relevés, nettoyage, listes, livraisons) et les jours incomplets.",
    kinds: ["resume_haccp"],
    modules: ["haccp"],
    needs: ["haccp.manage"],
    channels: { in_app: on, email: on, push: off, sms: none },
  },
  {
    code: "reservations",
    label: "Réservations en ligne",
    description:
      "Nouvelle réservation ou demande de groupe arrivée par le site, groupe du Club nouveau, modifié ou annulé, réservation annulée par le client, réponse jamais reçue par le client, page de réservation coupée.",
    kinds: [
      "reservation_en_ligne",
      "groupe_en_ligne",
      "groupe_club",
      "reservation_annulee_client",
      "reservation_non_remise",
      "groupe_non_remise",
      "page_reservation_coupee",
    ],
    modules: ["reservations-google", "groupes"],
    // `quotes.manage` : les demandes de groupe vont à qui fait les devis, même sans gérer les tables (C07-275).
    needs: ["reservations.manage", "reservations.settings", "quotes.manage"],
    channels: { in_app: on, email: off, push: on, sms: off },
  },
  {
    code: "avis",
    label: "Avis clients",
    description:
      "Avis à traiter, avis transmis ou repris par un collègue, actualités Google à valider. Par e-mail : la direction seulement, pour un avis à traiter tout de suite.",
    kinds: ["avis_alerte", "avis_transmis", "avis_repris", "google_post_a_valider"],
    modules: ["reputation"],
    needs: ["reviews.view", "reviews.manage"],
    channels: {
      in_app: on,
      email: { ...on, parModule: true },
      push: on,
      sms: off,
    },
  },
  {
    code: "publications",
    label: "Publications sur les réseaux",
    description:
      "Publications à valider, publication Instagram ou Facebook qui n'est pas parue, résumé marketing du mois repris par un collègue. Pour Xiaohongshu : heure de publier et commentaires à regarder, à couper aussi dans Xiaohongshu › Automatique.",
    kinds: [
      "social_a_valider",
      "social_echec",
      "xiaohongshu_a_valider",
      "xiaohongshu_publier",
      "xiaohongshu_commentaires",
      "rapport_repris",
    ],
    modules: ["xiaohongshu", "instagram", "facebook"],
    needs: ["marketing.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  // C16-116 : la page Publicité promettait de prévenir à 80 % et 100 % du budget, rien ne partait.
  {
    code: "publicite",
    label: "Budget de publicité",
    description:
      "Publicité Meta : 80 % du budget du mois dépensés, puis budget dépassé, une fois chacun par mois. Prévient aussi si la lecture des dépenses s'arrête.",
    kinds: ["publicite_budget"],
    modules: ["marketing-aujourdhui"],
    needs: ["marketing.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  {
    code: "presence",
    label: "Infos à corriger en ligne",
    description:
      "Chaque lundi matin : téléphone, horaires, adresse ou site différents ou absents sur Google ou Facebook, sites à revérifier.",
    kinds: ["presence_a_corriger"],
    modules: ["reputation"],
    needs: ["marketing.manage"],
    channels: { in_app: on, email: on, push: off, sms: none },
  },
  {
    code: "maintenance",
    label: "Pannes et réparations",
    description:
      "Panne signalée (une petite panne attend le matin), devis à valider, devis validé ou refusé, facture rattachée, panne réparée ou rouverte, entretien à prévoir ou en retard.",
    kinds: [
      "panne_signalee",
      "petite_panne",
      "devis_a_valider",
      "devis_decide",
      "facture_rattachee",
      "panne_reparee",
      "panne_rouverte",
      "entretien_a_suivre",
    ],
    // Pannes : pour toutes les offres (Administratif › Pannes et entretien). « modules: [] » cachait le sujet : impossible à couper.
    needs: ["maintenance.report", "maintenance.manage", "maintenance.approve"],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  {
    code: "hygiene",
    label: "Hygiène : températures, tâches en retard, rappels de produits et nuisibles",
    description:
      "Température hors plage puis revenue, sonde qui n'envoie plus de mesure, tâche HACCP du jour en retard, refroidissement hors délai ou à terminer, produit rappelé, suspicion d'intoxication, nuisibles, thermomètre à vérifier, contrôle non conforme, relevé saisi en retard, écart ouvert ou à valider, formation hygiène à renouveler, historique importé à relire. Les rappels de retard : un e-mail par jour au plus.",
    kinds: [
      "temperature_hors_plage",
      "temperature_revenue",
      "sonde_muette",
      "haccp_en_retard",
      "rappel_produit",
      "nuisibles_activite",
      "thermometre_a_verifier",
      "releve_saisi_en_retard",
      "huile_non_conforme",
      "temperature_produit_non_conforme",
      "refroidissement_non_conforme",
      "refroidissement_hors_delai",
      "suivi_a_terminer",
      "liste_controle_non_conforme",
      "rappel_fournisseur",
      "tiac",
      "ecart_ouvert",
      "ecart_a_valider",
      "ecart_en_retard",
      "formation_hygiene",
      "import_a_reprendre",
    ],
    modules: ["haccp"],
    needs: ["haccp.record", "haccp.manage", "members.manage"],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  // Audit 360°, chantier 06 : la sécurité n'avait plus aucun rappel depuis le retrait de la page Alertes.
  {
    code: "securite_restaurant",
    label: "Sécurité du restaurant",
    description:
      "Accident du travail à déclarer sous 48 heures : tout de suite. Le reste une fois par semaine au plus : contrôle de sécurité de plus d'un an, document unique (DUERP) à relire, action de prévention dépassée.",
    kinds: ["securite_a_jour"],
    modules: ["administratif"],
    needs: ["documents.manage", "compliance.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  // v0.897 (audit 360°) : une fois par étape, jamais chaque jour. L'e-mail reste au choix de la personne.
  {
    code: "papiers",
    label: "Papiers à renouveler",
    description:
      "Assurance, bail, licence, contrôle, contrat : l'échéance ou la date de préavis approche (délai du document, 30 jours, 7 jours) ou vient de passer.",
    kinds: ["document_echeance"],
    modules: ["administratif"],
    needs: ["documents.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  // C16-112 : RH › À faire les montrait, rien ne prévenait. Une notification par restaurant, seulement quand quelque chose change.
  {
    code: "echeances_rh",
    label: "Échéances de l'équipe",
    description:
      "Fin de période d'essai ou de contrat, DPAE à faire, refusée ou sans réponse de l'URSSAF, titre de séjour ou visite médicale à renouveler : quand la date approche, jamais chaque jour.",
    kinds: ["echeance_rh", "dpae_refusee", "dpae_sans_reponse"],
    modules: ["rh"],
    needs: ["team.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  // C16-114 : le seuil d'alerte de la Trésorerie n'alertait plus personne depuis le retrait des règles automatiques.
  {
    code: "tresorerie",
    label: "Trésorerie et factures en retard",
    description:
      "Solde prévu sous votre seuil dans les deux semaines, TVA à payer cette semaine, facture fournisseur ou client en retard. Sans aucun montant dans la notification, seulement quand c'est nouveau.",
    kinds: ["tresorerie_alerte"],
    modules: ["banque"],
    needs: ["bank.manage"],
    channels: { in_app: on, email: off, push: on, sms: none },
  },
  {
    code: "courrier",
    label: "Boîte mail (factures reçues)",
    description: "Facture ou attestation reçue par e-mail à vérifier, réponse prête à relire, boîte Gmail en échec.",
    kinds: ["facture_recue", "document_recu", "boite_mail_erreur", "reponse_a_valider"],
    modules: [],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  // Audit 360° C07-048 : une connexion coupée ne se voyait que sur la page Connexions.
  {
    code: "connexions",
    label: "Comptes reliés",
    description:
      "Boîte Gmail d'envoi, caisse, Pennylane, Club des restaurants ou publicité Meta qui ne répond plus : une fois par panne. Clé Pennylane à renouveler. Compte débranché par un collègue. Clôture de caisse incomplète : une fois par clôture. E-mails abandonnés après 7 jours d'attente : une fois par jour au plus.",
    kinds: [
      "connexion_coupee",
      "connexion_retiree",
      "lecture_incomplete",
      "cle_a_renouveler",
      "ventes_incompletes",
      "emails_abandonnes",
    ],
    needs: ["connect.manage"],
    channels: { in_app: on, email: on, push: on, sms: none },
  },
  {
    code: "idees",
    label: "Mes demandes à ALTAIR",
    description: "L'équipe ALTAIR répond à votre idée ou à votre demande, ou change son statut.",
    kinds: ["feedback_statut", "feedback_livree", "feedback_reponse"],
    channels: { in_app: on, email: on, push: on, sms: none },
  },
  {
    code: "entraide",
    // Reçu par les administrateurs ALTAIR seulement (Admin ALTAIR › Demandes) : montré à eux seuls dans leurs réglages.
    label: "Demandes et clients ALTAIR",
    description: `Une demande arrive dans Admin ALTAIR, le site a une panne, un restaurant s'inscrit${offerShown() ? ", s'abonne, arrête, annonce un virement" : ""} ou demande sa fermeture. L'e-mail ne concerne que les demandes.`,
    kinds: [
      "feedback_nouveau",
      "feedback_commentaire",
      "feedback_fusion",
      "feedback_testeurs",
      "feedback_testeur",
      "incident_site",
      "client_inscrit",
      "client_fermeture",
      "client_abonne",
      "client_arret",
      "client_virement",
    ],
    retired: true,
    channels: { in_app: on, email: on, push: on, sms: none },
  },
  {
    code: "securite",
    label: "Sécurité du compte",
    description:
      "Connexion depuis un nouvel appareil, essais de mot de passe, mot de passe, identifiant, e-mail ou accès changé, IBAN de votre fiche changé. Pour le propriétaire : fermeture du compte, suppression d'un restaurant ou d'une société, direction transférée, archive complète téléchargée, accès de direction donné ou retiré. Pour les responsables : accès d'un salarié sorti, tablette ou téléphone arrêté, journal d'audit, durée de conservation des données. Quand votre mot de passe, identifiant, e-mail ou code de connexion change, et pour ce qui concerne le propriétaire, l'e-mail part toujours.",
    kinds: [
      "connexion_nouvel_appareil",
      "appareil_relie",
      "appareil_arrete",
      "boite_envoi_changee",
      "essais_mot_de_passe",
      "journal_altere",
      "conservation_preavis",
      "acces_conserve",
      "compte_supprime",
      "compte_mot_de_passe",
      "compte_identifiant",
      "compte_code_retire",
      "compte_code_active",
      "compte_codes_secours",
      "compte_secours_utilise",
      "compte_email",
      "iban_modifie",
      "fermeture_demandee",
      "fermeture_annulee",
      "fermeture_rappel",
      "fermeture_equipe",
      "restaurant_supprime",
      "societe_supprimee",
      "direction_transferee",
      "mandat_signe",
      "archive_telechargee",
      "acces_change",
      "acces_direction",
      "acces_direction_retire",
    ],
    channels: { in_app: { mode: "always" }, email: on, push: on, sms: off },
  },
  {
    code: "challenges",
    label: "Challenges des serveurs",
    description: "Résultat d'un challenge commercial à sa clôture (classement, récompenses).",
    kinds: ["challenge_resultat"],
    modules: [],
    channels: { in_app: on, email: off, push: on, sms: off },
  },
  {
    code: "validations",
    label: "Situations à valider",
    description: "Une règle d'automatisation attend votre validation avant de prévenir l'équipe.",
    kinds: ["automatisation_a_valider"],
    modules: [],
    channels: { in_app: on, email: on, push: on, sms: off },
  },
  {
    code: "systeme",
    label: "Tests et messages d'ALTAIR",
    // Offre masquée : le réglage ne parle pas d'un abonnement qui n'existe pas (C16-356).
    description: `Notifications d'essai envoyées depuis cette page, invitation ou dossier de contrôle que vous avez envoyé sans qu'il arrive,${offerShown() ? " e-mail de votre abonnement non reçu," : ""} et adresse e-mail à corriger.`,
    kinds: ["test", "systeme", "invitation_non_remise", "adresse_refusee", "abonnement_non_remis", "dossier_non_remis"],
    channels: { in_app: { mode: "always" }, email: off, push: on, sms: off },
  },
];

/**
 * Réglages rangés par domaine (C16-133) : vingt-trois sujets à la suite faisaient plus de cinq écrans au téléphone. Chaque
 * sujet est dans un seul groupe (un test l'impose).
 */
export const TOPIC_GROUPS: readonly { label: string; codes: readonly string[] }[] = [
  { label: "Équipe", codes: ["planning", "absences", "documents_rh", "echeances_rh", "challenges"] },
  {
    label: "Hygiène, sécurité et pannes",
    codes: ["hygiene", "resume_haccp", "maintenance", "securite_restaurant", "papiers"],
  },
  {
    label: "Achats et finances",
    codes: [
      "achats",
      "commandes",
      "hausses_prix",
      "resume_achats",
      "tresorerie",
      "courrier",
      "rapports",
      "resume_groupe",
    ],
  },
  { label: "Clients et communication", codes: ["reservations", "avis", "publications", "publicite", "presence"] },
  {
    label: "Mon compte et ALTAIR",
    codes: ["securite", "connexions", "idees", "systeme", "automatisations", "validations", "entraide"],
  },
];

export const categoryOf = (codeOrKind: string): Category =>
  CATEGORIES.find((c) => c.code === codeOrKind) ??
  CATEGORIES.find((c) => c.kinds.includes(codeOrKind)) ??
  CATEGORIES.find((c) => c.code === "systeme")!;

/** Réglage par défaut (aucune préférence enregistrée). */
export function defaultEnabled(category: string, channel: Channel): boolean {
  const r = categoryOf(category).channels[channel];
  return r.mode === "always" || (r.mode === "choice" && r.default);
}

/** Choix final pour une personne : « always » l'emporte, « elsewhere » et « none » ne passent jamais par le centre. */
export function resolveEnabled(category: string, channel: Channel, saved: boolean | undefined): boolean {
  const r = categoryOf(category).channels[channel];
  if (r.mode === "always") return true;
  if (r.mode !== "choice") return false;
  return saved ?? r.default;
}

/* ──────────────── Modèles ──────────────── */

/** Variables disponibles dans les modèles (toujours remplacées, jamais de code exécuté). */
export const TEMPLATE_VARS = [
  { code: "prenom", label: "Prénom du destinataire" },
  { code: "titre", label: "Titre de la notification" },
  { code: "message", label: "Détail de la notification" },
  { code: "lien", label: "Lien vers la page concernée" },
  { code: "organisation", label: "Nom de l'organisation" },
  { code: "expediteur", label: "Signature des e-mails" },
] as const;
export type TemplateVars = Partial<Record<(typeof TEMPLATE_VARS)[number]["code"], string>>;

export type TemplateChannel = "email" | "push" | "sms";
export interface Template {
  subject: string;
  body: string;
}

/** Modèles par défaut (un par canal), utilisés quand l'organisation n'a pas personnalisé le sujet. */
export const DEFAULT_TEMPLATES: Record<TemplateChannel, Template> = {
  email: { subject: "{{titre}}", body: "Bonjour {{prenom}},\n\n{{titre}}\n{{message}}\n\n{{lien}}\n\n{{expediteur}}" },
  push: { subject: "{{titre}}", body: "{{message}}" },
  sms: { subject: "", body: "ALTAIR : {{titre}}. {{lien}}" },
};

export const TEMPLATE_LIMITS: Record<TemplateChannel, { subject: number; body: number }> = {
  email: { subject: 200, body: 5000 },
  push: { subject: 120, body: 240 },
  sms: { subject: 0, body: 320 },
};

/** Remplace {{variable}} ; une variable inconnue ou vide disparaît, les lignes laissées vides en double sont resserrées. */
export function renderTemplate(tpl: string, vars: TemplateVars): string {
  const out = tpl.replace(
    /\{\{\s*([a-z_]+)\s*\}\}/g,
    (_, k: string) => (vars as Record<string, string | undefined>)[k] ?? "",
  );
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Variables utilisées dans un modèle qui n'existent pas (refus à l'enregistrement). */
export function unknownVars(tpl: string): string[] {
  const known = new Set<string>(TEMPLATE_VARS.map((v) => v.code));
  return [...new Set([...tpl.matchAll(/\{\{\s*([^}\s]*)\s*\}\}/g)].map((m) => m[1] ?? ""))].filter(
    (k) => !known.has(k),
  );
}

/** Rendu d'un modèle avec ses limites de longueur (SMS : 2 messages au plus). */
export function renderFor(channel: TemplateChannel, tpl: Template, vars: TemplateVars): Template {
  const lim = TEMPLATE_LIMITS[channel];
  return {
    subject: lim.subject ? cutText(renderTemplate(tpl.subject, vars), lim.subject) : "",
    body: cutText(renderTemplate(tpl.body, vars), lim.body),
  };
}

/** Numéro de téléphone pour les SMS : format international +33…, 8 à 15 chiffres. Renvoie null si invalide. */
export function normalizePhone(raw: string): string | null {
  const s = raw.replace(/[\s.()-]/g, "");
  if (/^0[1-9]\d{8}$/.test(s)) return `+33${s.slice(1)}`;
  // « +33 (0)6 12… » : le zéro entre parenthèses ne se compose pas.
  const fr = /^(?:\+|00)330([1-9]\d{8})$/.exec(s);
  if (fr) return `+33${fr[1]}`;
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^00[1-9]\d{7,14}$/.test(s)) return `+${s.slice(2)}`;
  return null;
}

/**
 * Sujets montrés dans « Mes préférences » : modules ouverts seulement, jamais les fonctions retirées, et seulement ce que la
 * personne peut recevoir (`can`) : un serveur voyait Achats, Avis clients et Papiers à renouveler.
 */
export const topicShown = (
  c: Pick<Category, "modules" | "retired" | "needs">,
  isOpen: (slug: string) => boolean,
  can: (p: Permission) => boolean = () => true,
): boolean => !c.retired && (!c.modules || c.modules.some(isOpen)) && (!c.needs || c.needs.some(can));
