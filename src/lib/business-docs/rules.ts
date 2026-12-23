/** Documents et échéances (lot 8, étape 2) : catégories et état d'une échéance, fonctions pures. Lot 12 (v0.87) : sensibilité et préavis. */
import { hasPermission, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * Niveaux de sensibilité (ADR-096) : « normal » (consultation libre pour documents.view), « confidentiel » (téléchargements tracés),
 * « restreint » (documents.sensitive, téléchargements tracés et audités). Chaque catégorie impose un minimum ; un document peut être
 * relevé au-dessus, jamais abaissé en dessous.
 */
export const SENSITIVITY = ["normal", "confidentiel", "restreint"] as const;
export type Sensitivity = (typeof SENSITIVITY)[number];
export const isSensitivity = (s: string): s is Sensitivity => (SENSITIVITY as readonly string[]).includes(s);
export const sensitivityRank = (s: string) => Math.max(0, SENSITIVITY.indexOf(s as Sensitivity));

export const DOC_CATEGORIES = [
  {
    code: "assurance",
    label: "Assurances",
    hint: "Multirisque, responsabilité civile, prévoyance",
    reminder: 60,
    sensitivity: "normal",
  },
  {
    code: "bail",
    label: "Bail et locaux",
    hint: "Bail commercial, révision du loyer, état des lieux",
    reminder: 180,
    sensitivity: "confidentiel",
  },
  {
    code: "licence",
    label: "Licences et autorisations",
    hint: "Licence de boissons, permis d'exploitation, terrasse, musique (Sacem)",
    reminder: 60,
    sensitivity: "normal",
  },
  {
    code: "controle",
    label: "Contrôles réglementaires",
    hint: "Extincteurs, électricité, gaz, hotte et extraction, ascenseur",
    reminder: 30,
    sensitivity: "normal",
  },
  {
    code: "hygiene",
    label: "Hygiène",
    hint: "Dératisation, plan de maîtrise sanitaire, analyses",
    reminder: 30,
    sensitivity: "normal",
  },
  {
    code: "contrat",
    label: "Contrats et abonnements",
    hint: "Prestataires, location de matériel, logiciels, téléphonie",
    reminder: 60,
    sensitivity: "confidentiel",
  },
  {
    code: "banque",
    label: "Banque et emprunts",
    hint: "Prêts, crédit-bail, cautions",
    reminder: 60,
    sensitivity: "restreint",
  },
  {
    code: "juridique",
    label: "Société",
    hint: "Kbis, statuts, procès-verbaux",
    reminder: 30,
    sensitivity: "confidentiel",
  },
  {
    code: "fiscal",
    label: "Impôts",
    hint: "CFE, avis d'imposition, attestations",
    reminder: 30,
    sensitivity: "restreint",
  },
  { code: "autre", label: "Autre", hint: "", reminder: 30, sensitivity: "normal" },
] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number]["code"];
export const isDocCategory = (c: string): c is DocCategory => DOC_CATEGORIES.some((x) => x.code === c);
/** Niveau minimum de la catégorie (« normal » si inconnue). */
export const categorySensitivity = (c: string): Sensitivity =>
  (DOC_CATEGORIES.find((x) => x.code === c)?.sensitivity ?? "normal") as Sensitivity;
/** Niveau effectif : le plus élevé entre celui de la catégorie et celui choisi (jamais en dessous de la catégorie). */
export function effectiveSensitivity(category: string, chosen?: string | null): Sensitivity {
  const min = categorySensitivity(category);
  return chosen && isSensitivity(chosen) && sensitivityRank(chosen) > sensitivityRank(min) ? chosen : min;
}
/** « restreint » exige documents.sensitive ; les autres niveaux, documents.view. */
export const canReadSensitivity = (role: PermissionSubject, s: string) =>
  hasPermission(role, "documents.view") && (s !== "restreint" || hasPermission(role, "documents.sensitive"));
/** Niveaux lisibles par un rôle (filtre des listes, alertes, recherche). */
export const readableLevels = (role: PermissionSubject): Sensitivity[] =>
  SENSITIVITY.filter((s) => canReadSensitivity(role, s));
/** Seuls les téléchargements « confidentiel » et « restreint » sont tracés (file_downloads). */
export const mustLogDownload = (s: string) => s !== "normal";

export const docCategoryLabel = (c: string) => DOC_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export type DueState = "expired" | "soon" | "ok" | "none";
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** État d'une échéance à la date du jour : dépassée, à venir dans le délai de rappel, ou sans urgence. */
export function dueState(
  expiresOn: string | null,
  reminderDays: number,
  today: string,
): { state: DueState; days: number | null } {
  if (!expiresOn) return { state: "none", days: null };
  const days = daysBetween(today, expiresOn);
  return { state: days < 0 ? "expired" : days <= reminderDays ? "soon" : "ok", days };
}

export function dueLabel(state: DueState, days: number | null): string {
  if (state === "none" || days === null) return "Sans échéance";
  if (days < 0) return `Échue depuis ${-days} jour${-days > 1 ? "s" : ""}`;
  if (days === 0) return "Échéance aujourd'hui";
  return `Échéance dans ${days} jour${days > 1 ? "s" : ""}`;
}

export type NoticeState = "passed" | "soon" | "ok" | "none";
/**
 * Date de préavis (date limite pour résilier ou dénoncer) : elle est SAISIE par l'utilisateur d'après son contrat.
 * ALTAIR ne calcule jamais un délai de préavis contractuel ou légal ; il compare seulement la date saisie au jour.
 */
export function noticeState(
  noticeOn: string | null,
  reminderDays: number,
  today: string,
): { state: NoticeState; days: number | null } {
  if (!noticeOn) return { state: "none", days: null };
  const days = daysBetween(today, noticeOn);
  return { state: days < 0 ? "passed" : days <= reminderDays ? "soon" : "ok", days };
}

/** Préavis à signaler : proche, ou passé tant que l'échéance n'est pas atteinte (ou sans échéance). */
export const noticeToSignal = (state: string, expiresOn: string | null, today: string) =>
  state === "soon" || (state === "passed" && (!expiresOn || expiresOn >= today));

export function noticeLabel(state: NoticeState, days: number | null): string {
  if (state === "none" || days === null) return "Sans date de préavis";
  if (days < 0) return `Date de préavis passée depuis ${-days} jour${-days > 1 ? "s" : ""}`;
  if (days === 0) return "Préavis à envoyer aujourd'hui (date saisie)";
  return `Préavis à envoyer d'ici ${days} jour${days > 1 ? "s" : ""} (date saisie)`;
}
