/** Journal d'administration : dates et mots communs (voir `page.tsx`). */
import { parseAuditFilters, auditAuthor, type ReadableAuditRow } from "@/lib/services/compliance/audit-journal";
import { dateFr } from "@/lib/format/premier-du-mois";

/** Filtres lus dans l'adresse, sans le numéro de page. */
export type Filtres = Omit<ReturnType<typeof parseAuditFilters>, "page">;
/** Adresse du journal avec les filtres en cours et ce qui change. */
export type Params = (extra: Record<string, string>) => string;

export const field = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto";
export const label = "mb-1.5 block text-meta font-medium text-fg";
const SOURCE_LABEL: Record<string, string> = {
  web: "Écran",
  systeme: "Automatique",
  planificateur: "Automatique",
  tablette: "Tablette",
  assistance: "Assistance ALTAIR",
};

// Formats créés une fois (PERF-13) : `toLocaleString` les recréait pour chacune des lignes affichées.
export const SHORT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  dateStyle: "short",
  timeStyle: "short",
});
const DAY = dateFr({ timeZone: "Europe/Paris", dateStyle: "full" });
export const HOUR = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", timeStyle: "short" });
export const author = (r: ReadableAuditRow) => auditAuthor(r);
export const place = (r: ReadableAuditRow) =>
  r.establishmentName ?? (r.establishmentId ? "Établissement supprimé" : null);

export const source = (r: ReadableAuditRow) => (r.source ? (SOURCE_LABEL[r.source] ?? r.source) : null);
/** Jour de la ligne, en titre au-dessus des événements de ce jour. */
export const jour = (r: ReadableAuditRow | undefined) => (r ? DAY.format(r.createdAt) : null);
