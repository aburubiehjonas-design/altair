/**
 * Modèles RGPD (lot 12, v0.87) : registre des activités de traitement et mentions d'information (clients, salariés).
 * Fonctions pures. Ils ne contiennent que des faits connus d'ALTAIR (nom de l'organisation, établissements, catégories de données
 * réellement rangées, mesures de sécurité d'ALTAIR). Base légale, durées de conservation, destinataires et responsable de traitement
 * restent « à compléter avec votre conseil » : ALTAIR n'invente ni obligation, ni délai, ni durée (K-131).
 */

export const TEMPLATE_BANNER =
  "Modèle à valider par un professionnel (DPO, juriste ou avocat). ALTAIR ne garantit pas la conformité de ce document.";
export const TO_COMPLETE = "[à compléter avec votre conseil]";

/** Traitements portés par ALTAIR, avec les tables où les données sont réellement rangées (vérifiées par un test sur le schéma). */
export const TREATMENTS = [
  {
    key: "personnel",
    label: "Gestion du personnel",
    subjects: "Salariés, apprentis, stagiaires, extras",
    data: [
      "identité et coordonnées",
      "numéro de sécurité sociale (chiffré)",
      "coordonnées bancaires (IBAN chiffré)",
      "contrats, classification et rémunération",
      "planning, absences et pointages",
      "documents déposés (bulletins de paie, pièces d'identité, documents de santé)",
      "documents envoyés pour signature",
    ],
    tables: [
      "employees",
      "employee_contracts",
      "shifts",
      "planning_absences",
      "absence_requests",
      "clock_events",
      "clock_pins",
      "employee_files",
      "signature_requests",
    ],
  },
  {
    key: "clients",
    label: "Fichier clients et réservations",
    subjects: "Clients",
    data: [
      "nom, téléphone, e-mail",
      "allergies et préférences saisies",
      "historique des réservations",
      "consentements marketing (date et origine)",
    ],
    tables: ["customers", "reservations"],
  },
  {
    key: "commercial",
    label: "Devis et demandes commerciales (groupes, événements)",
    subjects: "Clients et prospects",
    data: ["nom, société, coordonnées", "détail de l'événement et du devis"],
    tables: ["quotes", "leads"],
  },
  {
    key: "marketing",
    label: "Campagnes e-mail",
    subjects: "Clients ayant donné leur accord",
    data: ["adresse e-mail", "envoi et désabonnement"],
    tables: ["marketing_campaigns", "campaign_recipients"],
  },
  {
    key: "comptes",
    label: "Comptes utilisateurs et journal d'activité",
    subjects: "Utilisateurs d'ALTAIR (direction, équipe)",
    data: ["nom et e-mail du compte", "journal des actions (qui, quoi, quand)"],
    tables: ["users", "memberships", "audit_log"],
  },
  {
    key: "droits",
    label: "Suivi des demandes d'exercice des droits",
    subjects: "Personnes ayant fait une demande",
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

export interface TemplateFacts {
  organization: string;
  establishments: string[];
  generatedOn: string;
}

const fr = (iso: string) => iso.split("-").reverse().join("/");
const header = (title: string, f: TemplateFacts) => [
  `*** ${TEMPLATE_BANNER} ***`,
  "",
  title,
  `Organisation : ${f.organization}`,
  `Établissements : ${f.establishments.length ? f.establishments.join(", ") : TO_COMPLETE}`,
  `Préparé avec ALTAIR le ${fr(f.generatedOn)}`,
  "",
];
const footer = [
  "",
  "---",
  TEMPLATE_BANNER,
  "Les rubriques « à compléter » ne sont pas remplies par ALTAIR : elles relèvent de votre analyse avec votre conseil.",
];

export function processingRegisterTemplate(f: TemplateFacts): string {
  const lines = header("REGISTRE DES ACTIVITÉS DE TRAITEMENT (modèle)", f);
  lines.push(`Responsable du traitement : ${TO_COMPLETE}`, `Contact (DPO ou référent) : ${TO_COMPLETE}`, "");
  TREATMENTS.forEach((t, i) => {
    lines.push(
      `${i + 1}. ${t.label}`,
      `   Personnes concernées : ${t.subjects}`,
      `   Données rangées dans ALTAIR : ${t.data.join(" ; ")}`,
      `   Finalité : ${TO_COMPLETE}`,
      `   Base légale : ${TO_COMPLETE}`,
      `   Destinataires : ${TO_COMPLETE}`,
      `   Transferts hors Union européenne : ${TO_COMPLETE}`,
      `   Durée de conservation : ${TO_COMPLETE}`,
      "",
    );
  });
  lines.push(
    "Mesures de sécurité mises en place par ALTAIR :",
    ...ALTAIR_SECURITY_MEASURES.map((m) => `- ${m}`),
    `- Autres mesures de l'organisation : ${TO_COMPLETE}`,
  );
  return [...lines, ...footer].join("\n");
}

export type NoticeAudience = "client" | "salarie";

export function privacyNoticeTemplate(f: TemplateFacts, audience: NoticeAudience): string {
  const t =
    audience === "client"
      ? TREATMENTS.filter((x) => ["clients", "commercial", "marketing"].includes(x.key))
      : TREATMENTS.filter((x) => ["personnel", "comptes"].includes(x.key));
  const lines = header(
    audience === "client"
      ? "MENTION D'INFORMATION DES CLIENTS (modèle)"
      : "MENTION D'INFORMATION DES SALARIÉS (modèle)",
    f,
  );
  lines.push(
    `${f.organization} traite des données personnelles vous concernant${audience === "client" ? " lorsque vous réservez, demandez un devis ou acceptez de recevoir nos e-mails" : " dans le cadre de votre emploi"}.`,
    "",
    "Données concernées :",
    ...t.flatMap((x) => x.data.map((d) => `- ${d}`)),
    "",
    `Responsable du traitement : ${TO_COMPLETE}`,
    `Finalités : ${TO_COMPLETE}`,
    `Base légale : ${TO_COMPLETE}`,
    `Destinataires : ${TO_COMPLETE}`,
    `Durée de conservation : ${TO_COMPLETE}`,
    "",
    "Vos droits : vous pouvez demander l'accès à vos données, leur rectification, leur effacement ou vous opposer à leur traitement, dans les conditions prévues par la réglementation applicable.",
    `Pour exercer vos droits : ${TO_COMPLETE}`,
    `Réclamation auprès de l'autorité de contrôle : ${TO_COMPLETE}`,
  );
  if (audience === "client")
    lines.push(
      "",
      "Vous pouvez retirer à tout moment votre accord pour recevoir nos e-mails, avec le lien de désabonnement présent dans chaque message.",
    );
  return [...lines, ...footer].join("\n");
}

export const TEMPLATES = [
  {
    slug: "registre",
    label: "Registre des activités de traitement",
    build: (f: TemplateFacts) => processingRegisterTemplate(f),
  },
  {
    slug: "mention-clients",
    label: "Mention d'information des clients",
    build: (f: TemplateFacts) => privacyNoticeTemplate(f, "client"),
  },
  {
    slug: "mention-salaries",
    label: "Mention d'information des salariés",
    build: (f: TemplateFacts) => privacyNoticeTemplate(f, "salarie"),
  },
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
const lab = (list: readonly { code: string; label: string }[]) => (c: string) =>
  list.find((x) => x.code === c)?.label ?? c;
export const requestTypeLabel = lab(REQUEST_TYPES);
export const requestStatusLabel = lab(REQUEST_STATUSES);

/**
 * Délai légal de réponse (RGPD art. 12.3) : un mois à compter de la réception, prolongeable de deux mois (complexité ou
 * nombre de demandes) si la personne est prévenue dans le premier mois. Audit ChatGPT JUR-11 (v0.564).
 * Même jour du mois suivant ; s'il n'existe pas (31 janvier), dernier jour du mois suivant.
 */
export function privacyLegalDeadline(receivedOn: string, months = 1): string {
  const [y, m, d] = receivedOn.slice(0, 10).split("-").map(Number) as [number, number, number];
  const t = m - 1 + months;
  const ty = y + Math.floor(t / 12),
    tm = (t % 12) + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${String(tm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
export const PRIVACY_OPEN_STATUSES: readonly string[] = ["recue", "en_cours"];
export const requestChannelLabel = lab(REQUEST_CHANNELS);
export const subjectKindLabel = lab(SUBJECT_KINDS);
/** Texte neutre affiché à la place de tout compte à rebours (aucun délai légal n'est calculé, K-132). */
export const NO_DELAY_NOTE =
  "Délai légal de réponse : un mois après la réception (RGPD, article 12.3), prolongeable de deux mois pour une demande complexe ou des demandes nombreuses, en prévenant la personne dans le premier mois. ALTAIR le calcule et signale les demandes en retard.";
