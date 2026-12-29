/**
 * Durées de conservation des données personnelles (lot 3 Base de données, ADR-290).
 * Validées par le porteur le 16/12/2026 (« Oui, ces durées ») à partir des référentiels de la CNIL (gestion des ressources
 * humaines, publié le 02/04/2026 ; gestion des activités commerciales) et du Code du travail, lus le 15/12/2026.
 * La CNIL précise que ses référentiels ne sont pas obligatoires : un professionnel (DPO, juriste) doit les confirmer avant
 * qu'un autre restaurant s'y fie (K-534). Module pur : lu par le service `retention` et par l'écran « Durées de conservation ».
 */
import type { RETENTION_RULE_KEYS } from "@/lib/db/value-lists";

export type RetentionRuleKey = (typeof RETENTION_RULE_KEYS)[number];
export type RetentionAction = "effacer" | "anonymiser";

export interface RetentionRule {
  key: RetentionRuleKey;
  label: string;
  /** Où le restaurant voit ces données. */
  where: string;
  /** Point de départ du délai. */
  start: string;
  months: number;
  action: RetentionAction;
  /** Ce qui part, ce qui reste, en mots simples. */
  effect: string;
  source: string;
}

const CNIL_RH = "CNIL, référentiel gestion des ressources humaines (02/04/2026)";
const CNIL_COM = "CNIL, référentiel gestion des activités commerciales";

/**
 * Bulletins de paie remis en ligne : l'employeur garantit au salarié d'y accéder 50 ans, ou jusqu'à 6 ans après l'âge de la
 * retraite d'office (Code du travail D3243-8, vérifié le 25/12/2026). ALTAIR tient la première, à compter du dépôt.
 */
export const PAYSLIP_MONTHS = 600;

export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    key: "salarie_identite",
    label: "Fiche d'un salarié parti",
    where: "Équipe",
    start: "Départ (sortie des effectifs)",
    months: 60,
    action: "anonymiser",
    effect:
      "Nom, naissance, adresse, coordonnées, titre de séjour, santé et contact d'urgence retirés ; documents, contrats signés en ligne, candidature, entretiens, mutuelle, signature, notes et motifs du planning, des absences, des heures et de la paie effacés ; compte de connexion anonymisé s'il ne sert plus ailleurs. Matricule, poste, dates et heures restent. Bulletins de paie déposés dans ALTAIR gardés 50 ans, avec le nom et la date de naissance pour pouvoir les rendre au salarié.",
    source: `${CNIL_RH} ; Code du travail R1221-26 (registre unique du personnel) et D3243-8 (bulletins)`,
  },
  {
    key: "salarie_banque",
    label: "IBAN et numéro de sécurité sociale d'un salarié parti",
    where: "Fiche salarié (chiffrés)",
    start: "Départ",
    months: 72,
    action: "effacer",
    effect: "IBAN, BIC, titulaire du compte et numéro de sécurité sociale effacés.",
    source: `${CNIL_RH} ; Code de la sécurité sociale L243-16`,
  },
  {
    key: "pointages",
    label: "Pointages",
    where: "Pointeuse",
    start: "Jour pointé",
    months: 36,
    action: "effacer",
    effect: "Pointages effacés. Les heures reportées dans le planning restent.",
    source: `${CNIL_RH} ; Code du travail L3245-1 (salaires : 3 ans)`,
  },
  {
    key: "signatures",
    label: "Signatures de planning et du règlement d'hygiène",
    where: "Planning à signer, HACCP",
    start: "Signature",
    months: 60,
    action: "effacer",
    effect: "Signature, adresse IP et navigateur effacés.",
    source: "Preuve (prescription de 5 ans)",
  },
  {
    key: "candidats",
    label: "Candidats non retenus",
    where: "Recrutement",
    start: "Dernier contact",
    months: 24,
    action: "effacer",
    effect: "Candidature effacée. Les embauchés ne sont jamais concernés (fiche salarié).",
    source: "CNIL, référentiel recrutement (CVthèque : 2 ans après le dernier contact)",
  },
  {
    key: "clients",
    label: "Clients inactifs",
    where: "Clientèle",
    start: "Dernière visite, réservation, demande, devis, tampon de fidélité ou modification",
    months: 36,
    action: "anonymiser",
    effect:
      "Nom, téléphone, e-mail, allergies, anniversaire et notes retirés (« Client anonymisé »), carte de fidélité supprimée, y compris dans Google Wallet. Les réservations passées gardent leurs couverts.",
    source: CNIL_COM,
  },
  {
    key: "prospects",
    label: "Prospects et demandes",
    where: "Commercial",
    start: "Dernier contact",
    months: 36,
    action: "effacer",
    effect: "Demande et son historique effacés ; un devis lié reste, sans le lien.",
    source: CNIL_COM,
  },
  {
    key: "devis_acceptes",
    label: "Devis acceptés",
    where: "Devis",
    start: "Date du devis",
    months: 120,
    action: "anonymiser",
    effect: "Nom, coordonnées et signature du client retirés. Numéro, date, lignes et montants restent.",
    source: `${CNIL_COM} (pièces comptables : 10 ans)`,
  },
  {
    key: "devis_autres",
    label: "Devis refusés, expirés ou brouillons",
    where: "Devis",
    start: "Date du devis",
    months: 36,
    action: "anonymiser",
    effect: "Nom et coordonnées du client retirés. Numéro, date, lignes et montants restent.",
    source: CNIL_COM,
  },
  {
    key: "reservations",
    label: "Nom et coordonnées des réservations",
    where: "Réservations",
    start: "Date du repas",
    months: 36,
    action: "anonymiser",
    effect: "Nom, téléphone, e-mail, demande et note retirés. Date, heure et couverts restent.",
    source: CNIL_COM,
  },
  {
    key: "liste_attente",
    label: "Liste d'attente",
    where: "Réservations",
    start: "Jour demandé",
    months: 3,
    action: "effacer",
    effect: "Demande effacée.",
    source: "Minimisation (RGPD article 5)",
  },
  {
    key: "marketing",
    label: "Destinataires des e-mails et WhatsApp marketing",
    where: "Newsletter, WhatsApp",
    start: "Envoi",
    months: 36,
    action: "effacer",
    effect: "Ligne d'envoi effacée (adresse ou numéro). La campagne et ses chiffres restent.",
    source: CNIL_COM,
  },
  {
    key: "telechargements",
    label: "Journal des téléchargements de fichiers",
    where: "Sécurité",
    start: "Téléchargement",
    months: 12,
    action: "effacer",
    effect: "Ligne effacée (adresse IP comprise).",
    source: "Minimisation (RGPD article 5), à confirmer",
  },
  {
    key: "emails",
    label: "E-mails envoyés par ALTAIR",
    where: "File d'envoi (planning, réservations, newsletter, factures)",
    start: "Création de l'e-mail",
    months: 12,
    action: "effacer",
    effect:
      "Copie de l'e-mail (destinataire, objet, texte) effacée. Les e-mails pas encore partis ne sont jamais touchés.",
    source: "Minimisation (RGPD article 5), à confirmer",
  },
  {
    // Audit 60 métiers A-38 (v0.553) : photos de réception et de nettoyage gardées 3 ans, comme les autres preuves du plan de maîtrise sanitaire.
    key: "photos_haccp",
    label: "Photos HACCP (réception, nettoyage)",
    where: "HACCP › Contrôle à réception, Nettoyage",
    start: "Prise de la photo",
    months: 36,
    action: "effacer",
    effect: "Photo effacée. Le relevé (date, température, personne, résultat) reste.",
    source: "Plan de maîtrise sanitaire (règlement CE 852/2004) : durée usuelle de 3 ans, à confirmer",
  },
];

/** Préavis : un responsable est prévenu au moins 30 jours avant tout effacement ; rien ne part avant. */
export const NOTICE_DAYS = 30;
/** Fenêtre lue pour le préavis : 37 jours, avec un rappel au plus une fois par semaine (au moins 30 jours de préavis par fiche). */
export const NOTICE_WINDOW_DAYS = 37;
export const NOTICE_REPEAT_DAYS = 7;

/** Hors organisation, sans préavis (traces techniques) : appareils connus 12 mois après la dernière utilisation, essais de connexion 24 h. */
export const DEVICE_MONTHS = 12;
export const THROTTLE_HOURS = 24;
/** Sessions et codes de connexion : effacés 30 jours après leur expiration. */
export const EXPIRED_SESSION_DAYS = 30;
/** Pièces jointes d'e-mails : effacées chaque nuit dès que leur e-mail n'est plus gardé ; 2 jours de marge (C12-019). */
export const ORPHAN_ATTACHMENT_DAYS = 2;
/**
 * Sauvegardes : ce qui est effacé d'ALTAIR y reste encore, au plus ce nombre de jours (C12-133). Durées de `deploy/backup.sh` :
 * 15 jours pleins, puis effacement au passage de la nuit suivante. Un test compare les deux.
 */
export const BACKUP_KEEP_DAYS = 16;
/** Conversations avec IA.LTAIR : effacées un an après la dernière question (v0.907). */
export const CONVERSATION_DAYS = 365;
/**
 * Adresse IP du journal « qui a fait quoi » : effacée 1 an après l'action (choix du porteur du 16/12/2026, v0.498).
 * Le reste de la ligne est gardé : le journal est une preuve. La durée est aussi inscrite en base (garde de `audit_log`).
 */
export const AUDIT_IP_MONTHS = 12;
/** Lignes traitées au plus par nuit (le reste passe la nuit suivante). */
export const AUDIT_IP_BATCH = 20_000;

/** Règles rangées par sujet pour l'écran « Durées de conservation » : chaque règle est dans un seul groupe (testé). */
export const RETENTION_GROUPS: readonly { title: string; keys: readonly RetentionRuleKey[] }[] = [
  { title: "Équipe", keys: ["salarie_identite", "salarie_banque", "pointages", "signatures", "candidats"] },
  {
    title: "Clients",
    keys: ["clients", "prospects", "devis_acceptes", "devis_autres", "reservations", "liste_attente", "marketing"],
  },
  { title: "Hygiène", keys: ["photos_haccp"] },
  { title: "ALTAIR", keys: ["telechargements", "emails"] },
];

export const ruleOf = (key: string) => RETENTION_RULES.find((r) => r.key === key) ?? null;
export const durationLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} an${months >= 24 ? "s" : ""}` : `${months} mois`;
