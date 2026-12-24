/**
 * Journal des actions de l'administration ALTAIR (audit 360° chantier 14) : familles et résumés en français. Fonctions pures.
 */
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";

export const ADMIN_JOURNAL_KINDS = [
  { key: "actions", label: "Toutes les actions" },
  { key: "assistance", label: "Assistances" },
  { key: "clients", label: "Clients" },
  { key: "comptes", label: "Comptes et accès" },
  { key: "groupes", label: "Groupes" },
  { key: "site", label: "Site" },
  { key: "contenus", label: "Contenus partagés" },
  { key: "consultations", label: "Consultations de données" },
] as const;
export type AdminJournalKind = (typeof ADMIN_JOURNAL_KINDS)[number]["key"];

/** Début de l'action (après « platform. ») par famille. Une action non rangée reste visible dans « Toutes les actions ». */
export const ADMIN_JOURNAL_PREFIXES: Record<Exclude<AdminJournalKind, "actions">, readonly string[]> = {
  assistance: ["assistance_"],
  clients: ["client_", "organization_", "module_packs", "establishment_style"],
  comptes: ["account_"],
  groupes: ["group_"],
  site: ["signup_", "mail_organization", "promotion_", "cost_"],
  contenus: ["catalog_", "product_photo_", "family_icon"],
  consultations: ["db_", "data_room_"],
};

/** Gestes de l'administration dont le code ne commence pas par « platform. » (C14-045) : absents du journal avant. */
export const ADMIN_JOURNAL_OTHERS: Partial<Record<AdminJournalKind, readonly string[]>> = {
  clients: ["feedback.answer", "feedback.close_without_answer"],
  groupes: ["price_list_inbox.create", "price_list_inbox.disable"],
};

export const parseAdminJournalKind = (v: string | undefined): AdminJournalKind =>
  ADMIN_JOURNAL_KINDS.some((k) => k.key === v) ? (v as AdminJournalKind) : "actions";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);

const packs = (l: unknown[]) => l.map((p) => (isPackCode(p) ? PACK_LABEL[p] : String(p))).join(", ");

/** Précision d'une ligne : le motif d'abord, sinon le nom avant → après, sinon la cible. Jamais une donnée personnelle. */
export function adminJournalDetail(r: { reason: string | null; before: unknown; after: unknown }): string | null {
  const a = (r.after && typeof r.after === "object" ? r.after : {}) as Record<string, unknown>;
  const b = (r.before && typeof r.before === "object" ? r.before : {}) as Record<string, unknown>;
  const motif = text(r.reason) ?? text(a.motif) ?? text(a.demande);
  if (motif) return `Motif : ${motif}`;
  const from = text(b.name),
    to = text(a.name);
  if (from && to && from !== to) return `${from} → ${to}`;
  if (Array.isArray(a.packs) && Array.isArray(b.packs)) return `${packs(b.packs)} → ${packs(a.packs)}`;
  if (typeof a.emailed === "boolean") return a.emailed ? "E-mail envoyé" : "Aucun e-mail envoyé";
  return to ?? from;
}
