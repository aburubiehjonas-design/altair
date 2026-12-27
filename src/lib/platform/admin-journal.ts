/**
 * Journal des actions de l'administration ALTAIR (audit 360° chantier 14) : familles et résumés en français. Fonctions pures.
 */
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { centsLabel } from "@/lib/billing/pricing";
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import { formatEUR, Money } from "@/lib/finance/money";
import { pluriel } from "@/lib/format/pluriel";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { promoTitle } from "@/lib/platform/promotion-kit";

export const ADMIN_JOURNAL_KINDS = [
  { key: "actions", label: "Toutes les actions" },
  { key: "assistance", label: "Assistances" },
  { key: "clients", label: "Clients" },
  { key: "abonnements", label: "Abonnements" },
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
  abonnements: ["billing_"],
  comptes: ["account_"],
  groupes: ["group_"],
  site: ["signup_", "mail_organization", "promotion_", "cost_"],
  contenus: ["catalog_", "product_photo_", "family_icon"],
  consultations: [
    "db_",
    "data_room_",
    "billing_batch_read",
    "billing_invoices_export",
    "client_list_export",
    "journal_export",
  ],
};

const starts = (action: string, prefixes: readonly string[]) =>
  prefixes.some((p) => action.startsWith(`platform.${p}`));

/** Une consultation (page ouverte, fichier téléchargé) reste à part, pour ne pas noyer les vrais gestes (C14-163). */
export function inAdminJournalKind(action: string, kind: AdminJournalKind): boolean {
  if (kind === "consultations") return starts(action, ADMIN_JOURNAL_PREFIXES.consultations);
  if (starts(action, ADMIN_JOURNAL_PREFIXES.consultations)) return false;
  return kind === "actions" ? action.startsWith("platform.") : starts(action, ADMIN_JOURNAL_PREFIXES[kind]);
}

/** Le même geste répété à la suite tient sur une ligne, avec ses heures, du plus récent au plus ancien (C14-163). */
export function groupRepeated<
  T extends { at: Date; label: string; admin: string; client: { id: string } | null; detail: string | null },
>(lines: readonly T[]): (T & { times: Date[] })[] {
  const out: (T & { times: Date[] })[] = [];
  const key = (l: T) => JSON.stringify([l.label, l.admin, l.client?.id, l.detail]);
  for (const l of lines) {
    const last = out.at(-1);
    if (last && key(last) === key(l)) last.times.push(l.at);
    else out.push({ ...l, times: [l.at] });
  }
  return out;
}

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
const SETTINGS = [
  ["creditorId", "Identifiant créancier"],
  ["iban", "IBAN"],
  ["fileVersion", "Version du fichier"],
  ["pennylane", "Clé Pennylane"],
] as const;
const batch = (_b: Fields, a: Fields) =>
  [
    text(a.reference),
    typeof a.count === "number" ? pluriel(a.count, "prélèvement") : null,
    typeof a.paid === "number" ? pluriel(a.paid, "facture encaissée", "factures encaissées") : null,
    typeof a.totalCents === "number" ? centsLabel(a.totalCents) : null,
    a.what === "xml" ? "fichier téléchargé" : a.what === "liste" ? "IBAN affichés" : null,
  ]
    .filter(Boolean)
    .join(", ") || null;
const WHAT: Record<string, (b: Fields, a: Fields, entityId: string | null) => string | null> = {
  "platform.db_view": (_b, _a, id) => (id ? `Table ${id}` : null),
  "platform.db_cube_export": (_b, a, id) =>
    [id ? `Sujet : ${id}` : null, typeof a.lignesExportees === "number" ? pluriel(a.lignesExportees, "ligne") : null]
      .filter(Boolean)
      .join(", ") || null,
  "platform.data_room_export": (_b, a) => text(a.fileName),
  "platform.client_list_export": (_b, a) =>
    [text(a.fileName), typeof a.rows === "number" ? pluriel(a.rows, "client") : null].filter(Boolean).join(", ") ||
    null,
  "platform.journal_export": (_b, a) =>
    [text(a.fileName), typeof a.rows === "number" ? pluriel(a.rows, "action") : null].filter(Boolean).join(", ") ||
    null,
  "platform.account_sessions_closed": (_b, a) =>
    typeof a.closed === "number" ? pluriel(a.closed, "connexion fermée", "connexions fermées") : null,
  "platform.establishment_style": (b, a) => `${style(b.style)} → ${style(a.style)}`,
  "platform.product_photo_folder_create": (_b, a) => folder(a.label, a.folder),
  "platform.product_photo_folder_rename": (b, a) => `${folder(b.label, b.folder)} → ${folder(a.label, a.folder)}`,
  "platform.product_photo_folder_delete": (b, a) =>
    folder(b.label, b.folder) +
    (typeof a.moved === "number" && a.moved > 0 ? `, ${pluriel(a.moved, "photo")} vers ${folder(null, a.moveTo)}` : ""),
  "platform.product_photo_move": (_b, a) => `${pluriel(count(a.ids), "photo")} → ${folder(null, a.folder)}`,
  "platform.group_establishments": (b, a) =>
    `${count(b.establishments)} → ${pluriel(count(a.establishments), "établissement")}`,
  "platform.billing_batch": batch,
  "platform.billing_batch_read": batch,
  "platform.billing_batch_paid": batch,
  "platform.billing_batch_dropped": batch,
  "platform.billing_invoices_export": (_b, a) => text(a.fileName),
  "platform.billing_free_until": (_b, a) => {
    const end = Date.parse(text(a.freeUntil) ?? "");
    return Number.isNaN(end) ? null : `Gratuit jusqu'au ${dayFr(parisDay(new Date(end - 1)))}`;
  },
  "platform.billing_stopped": (_b, a) => text(a.place),
  // Le journal masque l'IBAN : seulement ce qui a changé.
  "platform.billing_settings": (b, a) =>
    SETTINGS.filter(([k]) => (b[k] ?? null) !== (a[k] ?? null) && (a[k] || b[k]))
      .map(([, label]) => label)
      .join(", ") || null,
  "platform.cost_price": (b, a) => {
    const [from, to] = [b.amount, a.amount].map((v) => (text(v) ? formatEUR(Money.of(text(v)!)) : null));
    return [text(a.name), from && to ? `${from} → ${to}${a.period === "an" ? " par an" : " par mois"}` : null]
      .filter(Boolean)
      .join(", ");
  },
  "platform.promotion_done": (b, a) => steps(a.done, b.done),
  "platform.promotion_undone": (b, a) => steps(b.done, a.done),
};
/** Étapes présentes d'un côté et pas de l'autre. */
const steps = (now: unknown, before: unknown) =>
  Object.keys(fields(now))
    .filter((k) => !(k in fields(before)))
    .map((k) => promoTitle(k) ?? k)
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
  // Une facture se retrouve par son numéro : il passe devant le motif (C14-163).
  const bill = r.action?.startsWith("platform.billing_") && text(a.number) ? `Facture ${text(a.number)}` : null;
  if (motif) return [bill, `Motif : ${motif}`].filter(Boolean).join(" · ");
  if (bill) return bill;
  const what = WHAT[r.action ?? ""]?.(b, a, r.entityId ?? null);
  if (what) return what;
  const from = text(b.name),
    to = text(a.name);
  if (from && to && from !== to) return `${from} → ${to}`;
  if (Array.isArray(a.packs) && Array.isArray(b.packs)) return `${packs(b.packs)} → ${packs(a.packs)}`;
  if (typeof a.emailed === "boolean") return a.emailed ? "E-mail envoyé" : "Aucun e-mail envoyé";
  return to ?? from;
}
