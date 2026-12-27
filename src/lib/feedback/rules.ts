/**
 * Idées et demandes envoyées à ALTAIR : types, statuts, rattachement d'une page à un module.
 * Fonctions pures (testées dans tests/unit/feedback-rules.test.ts).
 */

export const FEEDBACK_KINDS = [
  { code: "idee", label: "Idée", hint: "Une fonction qui vous manque" },
  { code: "modification", label: "Modification", hint: "Changer quelque chose qui existe" },
  { code: "probleme", label: "Problème", hint: "Quelque chose ne marche pas" },
  { code: "question", label: "Question", hint: "Vous ne trouvez pas comment faire" },
] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]["code"];

/** Statuts dans l'ordre du parcours ; `tone` = couleur du badge, `promise` = ce que lit le restaurant sans autre message. */
export const FEEDBACK_STATUSES = [
  { code: "recue", label: "Reçue", tone: "neutral", promise: "L'équipe ALTAIR va la lire et vous répondre." },
  { code: "etude", label: "À l'étude", tone: "info", promise: "L'équipe ALTAIR regarde comment y répondre." },
  { code: "prevue", label: "Prévue", tone: "accent", promise: "Elle sera faite dans une prochaine mise à jour." },
  { code: "en_cours", label: "En cours", tone: "warning", promise: "L'équipe ALTAIR y travaille." },
  { code: "livree", label: "Faite", tone: "success", promise: "C'est disponible dans ALTAIR." },
  { code: "pas_maintenant", label: "Non retenue", tone: "neutral", promise: "Elle n'est pas retenue pour le moment." },
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]["code"];
export const STATUS_CODES = FEEDBACK_STATUSES.map((s) => s.code) as unknown as readonly [
  FeedbackStatus,
  ...FeedbackStatus[],
];
export const KIND_CODES = FEEDBACK_KINDS.map((k) => k.code) as unknown as readonly [FeedbackKind, ...FeedbackKind[]];

export const statusDef = (code: string) => FEEDBACK_STATUSES.find((s) => s.code === code) ?? FEEDBACK_STATUSES[0];
export const kindDef = (code: string) => FEEDBACK_KINDS.find((k) => k.code === code) ?? FEEDBACK_KINDS[0];

/** Au plus ce nombre de demandes et de messages par personne en 24 heures. */
export const DAILY_LIMIT = 20;

/** Filtres de la liste d'Admin ALTAIR › Demandes. « À traiter » : le dernier mot est au restaurant. */
export const ADMIN_FILTERS = [
  { key: "a-traiter", label: "À traiter" },
  { key: "en-cours", label: "En cours" },
  { key: "faites", label: "Faites" },
  { key: "non-retenues", label: "Non retenues" },
  { key: "toutes", label: "Toutes" },
] as const;
export type AdminFilter = (typeof ADMIN_FILTERS)[number]["key"];
export const parseAdminFilter = (v: unknown): AdminFilter => ADMIN_FILTERS.find((f) => f.key === v)?.key ?? "a-traiter";

/**
 * Message du restaurant classé sans réponse par ALTAIR (C14-053) : un changement de statut vers le même statut. Le restaurant
 * ne le voit pas, puisque rien ne lui est dit.
 */
export const isSilentClose = (m: { kind: string; fromStatus: string | null; toStatus: string | null }) =>
  m.kind === "statut" && m.toStatus !== null && m.fromStatus === m.toStatus;

/** Texte propre : sans caractère de contrôle ni caractère invisible, qui casseraient l'enregistrement ou l'objet d'un e-mail. */
export const cleanText = (v: string) =>
  v.replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "");

/** Page d'origine acceptée : un chemin interne court, jamais une adresse externe. */
export function safePagePath(path: string | null | undefined): string | null {
  if (!path) return null;
  const p = path.trim().slice(0, 300);
  return /^\/(?!\/)[\w\-./%?=&]*$/.test(p) ? p : null;
}

/**
 * Demande à ouvrir après celle-ci : celle qui attend depuis le plus longtemps, et combien il en reste d'autres (C14-202).
 * Comme dans la liste, une demande attend une réponse tant qu'elle est sans échange ou que le dernier mot est au restaurant.
 */
export function nextToHandle<T extends { id: string }>(
  waiting: readonly T[],
  total: number,
  current: string,
  lastKind: string | null,
): { next: T | null; others: number } {
  const others = total - (lastKind === null || lastKind === "commentaire" ? 1 : 0);
  return { next: waiting.find((x) => x.id !== current) ?? null, others: Math.max(0, others) };
}
