/** Documents et échéances (lot 8, étape 2) : catégories et état d'une échéance, fonctions pures. */

export const DOC_CATEGORIES = [
  { code: "assurance", label: "Assurances", hint: "Multirisque, responsabilité civile, prévoyance", reminder: 60 },
  { code: "bail", label: "Bail et locaux", hint: "Bail commercial, révision du loyer, état des lieux", reminder: 180 },
  { code: "licence", label: "Licences et autorisations", hint: "Licence de boissons, permis d'exploitation, terrasse, musique (Sacem)", reminder: 60 },
  { code: "controle", label: "Contrôles réglementaires", hint: "Extincteurs, électricité, gaz, hotte et extraction, ascenseur", reminder: 30 },
  { code: "hygiene", label: "Hygiène", hint: "Dératisation, plan de maîtrise sanitaire, analyses", reminder: 30 },
  { code: "contrat", label: "Contrats et abonnements", hint: "Prestataires, location de matériel, logiciels, téléphonie", reminder: 60 },
  { code: "banque", label: "Banque et emprunts", hint: "Prêts, crédit-bail, cautions", reminder: 60 },
  { code: "juridique", label: "Société", hint: "Kbis, statuts, procès-verbaux", reminder: 30 },
  { code: "fiscal", label: "Impôts", hint: "CFE, avis d'imposition, attestations", reminder: 30 },
  { code: "autre", label: "Autre", hint: "", reminder: 30 },
] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number]["code"];
export const isDocCategory = (c: string): c is DocCategory => DOC_CATEGORIES.some((x) => x.code === c);
export const docCategoryLabel = (c: string) => DOC_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export type DueState = "expired" | "soon" | "ok" | "none";
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** État d'une échéance à la date du jour : dépassée, à venir dans le délai de rappel, ou sans urgence. */
export function dueState(expiresOn: string | null, reminderDays: number, today: string): { state: DueState; days: number | null } {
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
