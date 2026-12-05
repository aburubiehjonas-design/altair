/**
 * Modèles RGPD (lot 12, v0.87) : registre des activités de traitement et mentions d'information (clients, salariés).
 * Fonctions pures. Ils ne contiennent que des faits connus d'ALTAIR (nom de l'organisation, établissements, catégories de données
 * réellement rangées, mesures de sécurité d'ALTAIR). Base légale, durées de conservation, destinataires et responsable de traitement
 * restent « à compléter avec votre conseil » : ALTAIR n'invente ni obligation, ni délai, ni durée (K-131). Seuls faits datés : le délai
 * de réponse fixé par l'art. 12.3 du RGPD et les durées appliquées par ALTAIR lui-même (photos et signatures de pointage : 31 jours, REG-016).
 */

export const TEMPLATE_BANNER = "Modèle à valider par un professionnel (DPO, juriste ou avocat). ALTAIR ne garantit pas la conformité de ce document.";
export const TO_COMPLETE = "[à compléter avec votre conseil]";

/** Traitements portés par ALTAIR, avec les tables où les données sont réellement rangées (vérifiées par un test sur le schéma). */
export const TREATMENTS = [
  {
    key: "personnel", label: "Gestion du personnel", subjects: "Salariés, apprentis, stagiaires, extras",
    data: ["identité et coordonnées", "numéro de sécurité sociale (chiffré)", "coordonnées bancaires (IBAN chiffré)", "contrats, classification et rémunération", "planning, absences et pointages", "documents déposés (bulletins de paie, pièces d'identité, documents de santé)", "documents envoyés pour signature"],
    tables: ["employees", "employee_contracts", "shifts", "planning_absences", "absence_requests", "clock_events", "clock_pins", "employee_files", "signature_requests"],
  },
  {
    key: "pointage", label: "Pointage des heures (borne et téléphone)", subjects: "Salariés qui pointent",
    data: ["heure d'arrivée et de départ", "signature au doigt à la borne (effacée automatiquement par ALTAIR après 31 jours)", "photo à la borne, seulement si l'option est activée sur la tablette (effacée automatiquement par ALTAIR après 31 jours)",
      "pointage par téléphone : distance à l'établissement et précision annoncée, en mètres, au moment du pointage (jamais la position elle-même ni un suivi continu)"],
    tables: ["clock_events", "clock_event_signatures", "clock_event_photos"],
  },
  {
    key: "clients", label: "Fichier clients et réservations", subjects: "Clients",
    data: ["nom, téléphone, e-mail", "allergies (donnée de santé : accord explicite du client, daté ; fiches antérieures signalées « accord à recueillir ») et préférences saisies", "historique des réservations", "consentements marketing (date et origine)"],
    tables: ["customers", "reservations"],
  },
  {
    key: "commercial", label: "Devis et demandes commerciales (groupes, événements)", subjects: "Clients et prospects",
    data: ["nom, société, coordonnées", "détail de l'événement et du devis"],
    tables: ["quotes", "leads"],
  },
  {
    key: "marketing", label: "Campagnes e-mail", subjects: "Clients ayant donné leur accord",
    data: ["adresse e-mail", "envoi et désabonnement"],
    tables: ["marketing_campaigns", "campaign_recipients"],
  },
  {
    key: "comptes", label: "Comptes utilisateurs, messagerie et journal d'activité", subjects: "Utilisateurs d'ALTAIR (direction, équipe)",
    data: ["nom et e-mail du compte", "messages de la messagerie d'équipe", "journal des actions (qui, quoi, quand)"],
    tables: ["users", "memberships", "messages", "audit_log"],
  },
  {
    key: "droits", label: "Suivi des demandes d'exercice des droits", subjects: "Personnes ayant fait une demande",
    data: ["nom saisi", "type de demande, dates, suite donnée"],
    tables: ["privacy_requests"],
  },
] as const;

/** Mesures de sécurité réellement mises en place par ALTAIR (SECURITY.md). */
export const ALTAIR_SECURITY_MEASURES = [
  "Accès par rôle (propriétaire, direction, gérant, comptable, chef, employé…) et par établissement, vérifié par le serveur à chaque action.",
  "Numéro de sécurité sociale et IBAN des salariés chiffrés en base (AES-256-GCM).",
  "Journal d'audit des modifications ; journal des téléchargements des documents confidentiels et à accès restreint.",
  "Mots de passe hachés (argon2id) ; double authentification disponible, imposable aux rôles de direction.",
  "Données de santé des salariés réservées aux rôles autorisés.",
];

export interface TemplateFacts { organization: string; establishments: string[]; generatedOn: string }

const fr = (iso: string) => iso.split("-").reverse().join("/");
const header = (title: string, f: TemplateFacts) => [
  `*** ${TEMPLATE_BANNER} ***`, "", title, `Organisation : ${f.organization}`,
  `Établissements : ${f.establishments.length ? f.establishments.join(", ") : TO_COMPLETE}`, `Préparé avec ALTAIR le ${fr(f.generatedOn)}`, "",
];
const footer = ["", "---", TEMPLATE_BANNER, "Les rubriques « à compléter » ne sont pas remplies par ALTAIR : elles relèvent de votre analyse avec votre conseil."];

export function processingRegisterTemplate(f: TemplateFacts): string {
  const lines = header("REGISTRE DES ACTIVITÉS DE TRAITEMENT (modèle)", f);
  lines.push(`Responsable du traitement : ${TO_COMPLETE}`, `Contact (DPO ou référent) : ${TO_COMPLETE}`, "");
  TREATMENTS.forEach((t, i) => {
    lines.push(`${i + 1}. ${t.label}`,
      `   Personnes concernées : ${t.subjects}`,
      `   Données rangées dans ALTAIR : ${t.data.join(" ; ")}`,
      `   Finalité : ${TO_COMPLETE}`,
      `   Base légale : ${TO_COMPLETE}`,
      `   Destinataires : ${TO_COMPLETE}`,
      `   Transferts hors Union européenne : ${TO_COMPLETE}`,
      `   Durée de conservation : ${TO_COMPLETE}`,
      "");
  });
  lines.push("Mesures de sécurité mises en place par ALTAIR :", ...ALTAIR_SECURITY_MEASURES.map((m) => `- ${m}`), `- Autres mesures de l'organisation : ${TO_COMPLETE}`);
  return [...lines, ...footer].join("\n");
}

export type NoticeAudience = "client" | "salarie";

export function privacyNoticeTemplate(f: TemplateFacts, audience: NoticeAudience): string {
  const t = audience === "client" ? TREATMENTS.filter((x) => ["clients", "commercial", "marketing"].includes(x.key)) : TREATMENTS.filter((x) => ["personnel", "pointage", "comptes"].includes(x.key));
  const lines = header(audience === "client" ? "MENTION D'INFORMATION DES CLIENTS (modèle)" : "MENTION D'INFORMATION DES SALARIÉS (modèle)", f);
  lines.push(`${f.organization} traite des données personnelles vous concernant${audience === "client" ? " lorsque vous réservez, demandez un devis ou acceptez de recevoir nos e-mails" : " dans le cadre de votre emploi"}.`, "",
    "Données concernées :", ...t.flatMap((x) => x.data.map((d) => `- ${d}`)), "",
    `Responsable du traitement : ${TO_COMPLETE}`,
    `Finalités : ${TO_COMPLETE}`,
    `Base légale : ${TO_COMPLETE}`,
    `Destinataires : ${TO_COMPLETE}`,
    `Durée de conservation : ${TO_COMPLETE}`, "",
    "Vos droits : vous pouvez demander l'accès à vos données, leur rectification, leur effacement ou vous opposer à leur traitement, dans les conditions prévues par la réglementation applicable.",
    RESPONSE_DELAY_TEXT,
    `Pour exercer vos droits : ${TO_COMPLETE}`,
    `Réclamation auprès de l'autorité de contrôle : ${TO_COMPLETE}`);
  if (audience === "client") lines.push("", "Vous pouvez retirer à tout moment votre accord pour recevoir nos e-mails, avec le lien de désabonnement présent dans chaque message.",
    "Allergies : depuis la mise en place du recueil d'accord, elles ne sont enregistrées qu'avec votre accord explicite et daté, pour préparer vos repas ; vous pouvez le retirer à tout moment et elles sont alors effacées. Les allergies notées avant cette date sont gardées pour la sécurité de votre repas et signalées « accord à recueillir » jusqu'à votre réponse.");
  else lines.push("", "Pointage : la borne enregistre l'heure et votre signature ; une photo n'est prise que si l'établissement a activé cette option sur la tablette. Signatures et photos sont effacées automatiquement après 31 jours. Le pointage par téléphone n'enregistre que la distance à l'établissement au moment du pointage, jamais votre position ni un suivi.");
  return [...lines, ...footer].join("\n");
}

export const TEMPLATES = [
  { slug: "registre", label: "Registre des activités de traitement", build: (f: TemplateFacts) => processingRegisterTemplate(f) },
  { slug: "mention-clients", label: "Mention d'information des clients", build: (f: TemplateFacts) => privacyNoticeTemplate(f, "client") },
  { slug: "mention-salaries", label: "Mention d'information des salariés", build: (f: TemplateFacts) => privacyNoticeTemplate(f, "salarie") },
] as const;
export type TemplateSlug = (typeof TEMPLATES)[number]["slug"];

/* ───────────── Registre des demandes : libellés ───────────── */

export const REQUEST_TYPES = [
  { code: "acces", label: "Accès" },
  { code: "rectification", label: "Rectification" },
  { code: "effacement", label: "Effacement" },
  { code: "opposition", label: "Opposition" },
] as const;
export const REQUEST_STATUSES = [
  { code: "recue", label: "Reçue" },
  { code: "en_cours", label: "En cours" },
  { code: "traitee", label: "Traitée" },
  { code: "refusee", label: "Refusée" },
  { code: "sans_suite", label: "Sans suite" },
] as const;
export const REQUEST_CHANNELS = [
  { code: "email", label: "E-mail" },
  { code: "courrier", label: "Courrier" },
  { code: "oral", label: "Oral" },
  { code: "sur_place", label: "Sur place" },
  { code: "autre", label: "Autre" },
] as const;
export const SUBJECT_KINDS = [
  { code: "salarie", label: "Salarié" },
  { code: "client", label: "Client" },
  { code: "autre", label: "Autre personne" },
] as const;
const lab = (list: readonly { code: string; label: string }[]) => (c: string) => list.find((x) => x.code === c)?.label ?? c;
export const requestTypeLabel = lab(REQUEST_TYPES);
export const requestStatusLabel = lab(REQUEST_STATUSES);
export const requestChannelLabel = lab(REQUEST_CHANNELS);
export const subjectKindLabel = lab(SUBJECT_KINDS);
/** Texte neutre affiché à la place de tout compte à rebours (aucun délai légal n'est calculé, K-132). */
export const NO_DELAY_NOTE = "Délai de réponse : un mois à compter de la réception de la demande, prolongeable de deux mois si la demande est complexe ou si les demandes sont nombreuses, à condition d'en informer la personne dans le premier mois (art. 12.3 du RGPD). La « date visée » proposée est la réception plus un mois ; à confirmer avec un professionnel pour un cas particulier.";
/** Texte des mentions d'information (art. 12.3 du RGPD). */
export const RESPONSE_DELAY_TEXT = "Nous répondons à votre demande dans un délai d'un mois à compter de sa réception ; ce délai peut être prolongé de deux mois si la demande est complexe ou si les demandes sont nombreuses, et vous en serez alors informé dans le premier mois (art. 12.3 du RGPD).";

/**
 * Notice courte du formulaire de réservation en ligne (REG-016) : ce qui est collecté, pourquoi, les droits et le délai de
 * réponse. Le restaurant est responsable du traitement ; la durée de conservation relève de sa politique (non inventée ici).
 */
export function bookingNotice(restaurant: string, address: string | null): string[] {
  return [
    `Responsable du traitement : ${restaurant}${address ? `, ${address}` : ""}. ALTAIR héberge les données pour le compte du restaurant.`,
    "Données collectées : nom, prénom, téléphone, e-mail (facultatif), date, heure et nombre de couverts, demande particulière.",
    "Finalité : gérer votre réservation (confirmation, rappel, modification, annulation) ; base légale : les mesures prises à votre demande avant votre venue.",
    "Allergies : le champ prévu n'est transmis qu'avec votre accord explicite (case à cocher, datée) ; elles servent uniquement à préparer votre repas. Elles restent attachées à cette réservation et ne modifient pas votre fiche client. Vous pouvez retirer cet accord à tout moment auprès du restaurant : elles sont alors effacées. N'en écrivez pas dans la « demande particulière ».",
    "Aucune publicité ne vous est envoyée sans votre accord ; vous pouvez le retirer à tout moment avec le lien de désabonnement.",
    "Durée de conservation : selon la politique du restaurant, à lui demander.",
    `Vos droits : accès, rectification, effacement, opposition, en vous adressant au restaurant. ${RESPONSE_DELAY_TEXT}`,
    "Vous pouvez aussi adresser une réclamation à la CNIL (www.cnil.fr).",
  ];
}
