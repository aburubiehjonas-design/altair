/**
 * Idées et demandes envoyées à ALTAIR : types, statuts, rattachement d'une page à un module.
 * Fonctions pures (testées dans tests/unit/feedback-rules.test.ts).
 */
import { MODULES } from "@/lib/modules/registry";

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

export const moduleLabel = (slug: string | null | undefined) =>
  !slug ? "Général" : slug === "espace-salarie" ? "Mon espace" : (MODULES.find((m) => m.slug === slug)?.label ?? slug);

/** Rattache une page (« /stocks/inventaires/12 ») au module dont l'adresse est le plus long préfixe. */
export function moduleForPath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith("/")) return null;
  const clean = path.split(/[?#]/)[0]!;
  if (clean === "/") return "accueil";
  if (clean.startsWith("/moi")) return "espace-salarie";
  let best: { slug: string; len: number } | null = null;
  for (const m of MODULES) {
    if (m.href === "/" || m.href.startsWith("/modules/")) continue;
    const root = "/" + m.href.split("/")[1];
    // L'adresse exacte du module l'emporte sur sa seule racine (« /banque/pennylane » = Comptabilité, « /banque/regles » = Banque).
    for (const [prefix, weight] of [
      [m.href, m.href.length],
      [root, root.length - (m.href === root ? 0 : 0.5)],
    ] as const) {
      if ((clean === prefix || clean.startsWith(prefix + "/")) && (!best || weight > best.len))
        best = { slug: m.slug, len: weight };
    }
  }
  return best?.slug ?? null;
}

/** Page d'origine acceptée : un chemin interne court, jamais une adresse externe. */
export function safePagePath(path: string | null | undefined): string | null {
  if (!path) return null;
  const p = path.trim().slice(0, 300);
  return /^\/(?!\/)[\w\-./%?=&]*$/.test(p) ? p : null;
}
