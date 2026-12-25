/**
 * Journal des actions de l'administration ALTAIR (audit 360° chantier 14) : familles et résumés en français. Fonctions pures.
 */
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import { pluriel } from "@/lib/format/pluriel";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { GOOGLE_ACTIONS } from "@/lib/platform/promotion-kit";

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

type Fields = Record<string, unknown>;
const fields = (v: unknown) => (v && typeof v === "object" ? v : {}) as Fields;
const style = (v: unknown) => RESTAURANT_STYLES[v as keyof typeof RESTAURANT_STYLES] ?? "Non précisé";
/** Une catégorie de photos par son nom, sinon par son code (« fruits-et-legumes » → « Fruits et legumes »). */
const folder = (label: unknown, code: unknown) => {
  const c = text(code);
  return text(label) ?? (c ? c.replace(/-/g, " ").replace(/^./, (x) => x.toUpperCase()) : "Sans catégorie");
};
const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/** Gestes dont la ligne ne disait pas sur quoi ils portent (C14-101) : table ouverte, catégorie, étape, type, export. */
const WHAT: Record<string, (b: Fields, a: Fields, entityId: string | null) => string | null> = {
  "platform.db_view": (_b, _a, id) => (id ? `Table ${id}` : null),
  "platform.db_cube_export": (_b, a, id) =>
    [id ? `Sujet : ${id}` : null, typeof a.lignesExportees === "number" ? pluriel(a.lignesExportees, "ligne") : null]
      .filter(Boolean)
      .join(", ") || null,
  "platform.data_room_export": (_b, a) => text(a.fileName),
  "platform.establishment_style": (b, a) => `${style(b.style)} → ${style(a.style)}`,
  "platform.product_photo_folder_create": (_b, a) => folder(a.label, a.folder),
  "platform.product_photo_folder_rename": (b, a) => `${folder(b.label, b.folder)} → ${folder(a.label, a.folder)}`,
  "platform.product_photo_folder_delete": (b, a) =>
    folder(b.label, b.folder) +
    (typeof a.moved === "number" && a.moved > 0 ? `, ${pluriel(a.moved, "photo")} vers ${folder(null, a.moveTo)}` : ""),
  "platform.product_photo_move": (_b, a) => `${pluriel(count(a.ids), "photo")} → ${folder(null, a.folder)}`,
  "platform.group_establishments": (b, a) =>
    `${count(b.establishments)} → ${pluriel(count(a.establishments), "établissement")}`,
  "platform.promotion_done": (b, a) => steps(a.done, b.done),
  "platform.promotion_undone": (b, a) => steps(b.done, a.done),
};
/** Étapes présentes d'un côté et pas de l'autre. */
const steps = (now: unknown, before: unknown) =>
  Object.keys(fields(now))
    .filter((k) => !(k in fields(before)))
    .map((k) => GOOGLE_ACTIONS.find((x) => x.id === k)?.title ?? k)
    .join(", ") || null;

/** Précision d'une ligne : le motif d'abord, sinon le nom avant → après, sinon la cible. Jamais une donnée personnelle. */
export function adminJournalDetail(r: {
  reason: string | null;
  before: unknown;
  after: unknown;
  action?: string;
  entityId?: string | null;
}): string | null {
  const a = fields(r.after);
  const b = fields(r.before);
  const motif = text(r.reason) ?? text(a.motif) ?? text(a.demande);
  if (motif) return `Motif : ${motif}`;
  const what = WHAT[r.action ?? ""]?.(b, a, r.entityId ?? null);
  if (what) return what;
  const from = text(b.name),
    to = text(a.name);
  if (from && to && from !== to) return `${from} → ${to}`;
  if (Array.isArray(a.packs) && Array.isArray(b.packs)) return `${packs(b.packs)} → ${packs(a.packs)}`;
  if (typeof a.emailed === "boolean") return a.emailed ? "E-mail envoyé" : "Aucun e-mail envoyé";
  return to ?? from;
}
