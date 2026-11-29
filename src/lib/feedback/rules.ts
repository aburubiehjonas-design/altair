/**
 * Boîte à idées : types, statuts, rattachement d'une page à un module et détection des doublons.
 * Fonctions pures (testées dans tests/unit/feedback-rules.test.ts).
 */
import { MODULES } from "@/lib/modules/registry";

export const FEEDBACK_KINDS = [
  { code: "idee", label: "Idée", hint: "Une amélioration, une fonction qui vous manque" },
  { code: "probleme", label: "Problème", hint: "Quelque chose ne marche pas ou est faux" },
  { code: "question", label: "Question", hint: "Vous ne trouvez pas comment faire" },
] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]["code"];

/** Statuts dans l'ordre du parcours ; `tone` = couleur du badge, `promise` = ce que voit l'utilisateur. */
export const FEEDBACK_STATUSES = [
  { code: "recue", label: "Reçue", tone: "neutral", promise: "Merci ! Elle sera lue dans les 7 jours." },
  { code: "etude", label: "À l'étude", tone: "info", promise: "On en parle : votez et commentez." },
  { code: "prevue", label: "Prévue", tone: "accent", promise: "Elle est dans la feuille de route." },
  { code: "en_cours", label: "En cours", tone: "warning", promise: "Elle est en construction." },
  { code: "livree", label: "Livrée", tone: "success", promise: "C'est disponible dans ALTAIR." },
  { code: "pas_maintenant", label: "Pas pour l'instant", tone: "neutral", promise: "Pas retenue pour le moment ; elle peut revenir avec plus de votes." },
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]["code"];
export const STATUS_CODES = FEEDBACK_STATUSES.map((s) => s.code) as unknown as readonly [FeedbackStatus, ...FeedbackStatus[]];
export const KIND_CODES = FEEDBACK_KINDS.map((k) => k.code) as unknown as readonly [FeedbackKind, ...FeedbackKind[]];

export const statusDef = (code: string) => FEEDBACK_STATUSES.find((s) => s.code === code) ?? FEEDBACK_STATUSES[0];
export const kindDef = (code: string) => FEEDBACK_KINDS.find((k) => k.code === code) ?? FEEDBACK_KINDS[0];

/** Délai promis pour une première réponse de la direction. */
export const RESPONSE_DAYS = 7;

/** Un statut « ouvert » attend encore quelque chose ; livree et pas_maintenant sont des réponses définitives. */
export const isOpenStatus = (s: string) => s !== "livree" && s !== "pas_maintenant";

/** Modules proposés dans le formulaire (registre des modules + l'espace personnel et le reste). */
export function moduleOptions(): { slug: string; label: string }[] {
  return [...MODULES.map((m) => ({ slug: m.slug, label: m.label })), { slug: "espace-salarie", label: "Mon espace" }, { slug: "autre", label: "Autre / général" }];
}
export const moduleLabel = (slug: string | null | undefined) => (slug ? moduleOptions().find((m) => m.slug === slug)?.label ?? slug : "Général");

/** Rattache une page (« /stocks/inventaires/12 ») au module dont l'adresse est le plus long préfixe. */
export function moduleForPath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith("/")) return null;
  const clean = path.split(/[?#]/)[0]!;
  if (clean === "/") return "accueil";
  if (clean.startsWith("/moi") || clean.startsWith("/messages")) return "espace-salarie";
  let best: { slug: string; len: number } | null = null;
  for (const m of MODULES) {
    if (m.href === "/" || m.href.startsWith("/modules/")) continue;
    const root = "/" + m.href.split("/")[1];
    // L'adresse exacte du module l'emporte sur sa seule racine (« /banque/pennylane » = Comptabilité, « /banque/regles » = Banque).
    for (const [prefix, weight] of [[m.href, m.href.length], [root, root.length - (m.href === root ? 0 : 0.5)]] as const) {
      if ((clean === prefix || clean.startsWith(prefix + "/")) && (!best || weight > best.len)) best = { slug: m.slug, len: weight };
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

const STOP = new Set("a au aux avec ce ces cette dans de des du elle en est et il ils je la le les leur lui ma mais me mes mon ne nos notre nous on ou par pas pour qu que qui sa se ses son sur ta te tes toi ton tu un une vos votre vous y plus faire peut pouvoir serait bien tres trop sans quand comme tout tous".split(" "));

/** Mots significatifs : minuscules, sans accents, sans mots vides, pluriel simple retiré. */
export function keywords(text: string): string[] {
  const words = text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").split(" ");
  const out = new Set<string>();
  for (let w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    if (w.length > 4 && (w.endsWith("s") || w.endsWith("x"))) w = w.slice(0, -1);
    out.add(w);
  }
  return [...out];
}

/** Ressemblance entre deux textes (0 à 1) : mots communs / mots du plus court, pour qu'un titre court retrouve une idée détaillée. */
export function similarity(a: string, b: string): number {
  const A = keywords(a), B = new Set(keywords(b));
  if (!A.length || !B.size) return 0;
  const common = A.filter((w) => B.has(w)).length;
  return common / Math.min(A.length, B.size);
}

/** Seuil au-delà duquel une idée existante est proposée comme doublon possible. */
export const SIMILAR_THRESHOLD = 0.5;

/** Les idées existantes les plus proches du texte saisi (5 au plus), titre compté double. */
export function rankSimilar<T extends { title: string; body: string | null }>(text: string, items: T[], limit = 5): (T & { score: number })[] {
  if (keywords(text).length === 0) return [];
  return items
    .map((it) => ({ ...it, score: Math.max(similarity(text, it.title), similarity(text, `${it.title} ${it.body ?? ""}`) * 0.9) }))
    .filter((it) => it.score >= SIMILAR_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/* ──────────────── Lot 2 : micro-questions et feuille de route ──────────────── */

/** Nombre de visites d'une partie (pour cette version) avant de poser la micro-question. */
export const PULSE_MIN_VISITS = 3;
/** Délai minimal entre deux micro-questions pour une même personne, toutes parties confondues. */
export const PULSE_GAP_HOURS = 20;
/** Parties où l'on ne pose pas la question (accueil, la boîte à idées elle-même, le général). */
const PULSE_EXCLUDED = new Set(["accueil", "autre"]);
/** Chemins exclus même s'ils se rattachent à une partie (profil, nouveautés, notifications, idées). */
const PULSE_EXCLUDED_PATHS = ["/idees", "/notifications", "/nouveautes", "/profil", "/modules"];

/** Partie concernée par la micro-question pour cette page, ou null si l'on ne doit rien demander ici. */
export function pulseModuleFor(path: string | null | undefined): string | null {
  const p = safePagePath(path);
  if (!p) return null;
  const clean = p.split(/[?#]/)[0]!;
  if (PULSE_EXCLUDED_PATHS.some((x) => clean === x || clean.startsWith(x + "/"))) return null;
  const m = moduleForPath(clean);
  return m && !PULSE_EXCLUDED.has(m) ? m : null;
}

/** Colonnes de la feuille de route, dans l'ordre affiché. */
export const ROADMAP_COLUMNS = [
  { code: "prevue", title: "Prévu", hint: "Accepté, à faire dans les prochaines versions." },
  { code: "en_cours", title: "En cours", hint: "En train d'être construit. Les testeurs l'essaient en premier." },
  { code: "livree", title: "Livré récemment", hint: "Disponible maintenant, avec la version." },
] as const;
/** Une idée livrée reste sur la feuille de route pendant ce nombre de jours. */
export const ROADMAP_DELIVERED_DAYS = 90;

/** Part de « oui » en pourcentage entier (arrondi à l'unité), ou null sans réponse. Calcul entier, sans flottant. */
export function yesShare(yes: number, total: number): number | null {
  if (!Number.isInteger(yes) || !Number.isInteger(total) || total <= 0) return null;
  return Math.floor((yes * 200 + total) / (total * 2));
}

/* ──────────────── Lot 3 : entraide et contributeurs ──────────────── */

export const FORUM_CATEGORIES = [
  { code: "question", label: "Question", hint: "Vous cherchez comment faire quelque chose" },
  { code: "astuce", label: "Astuce", hint: "Vous partagez une façon de gagner du temps" },
  { code: "discussion", label: "Discussion", hint: "Un échange sur la façon de travailler" },
] as const;
export type ForumCategory = (typeof FORUM_CATEGORIES)[number]["code"];
export const FORUM_CATEGORY_CODES = FORUM_CATEGORIES.map((c) => c.code) as unknown as readonly [ForumCategory, ...ForumCategory[]];
export const forumCategoryDef = (code: string) => FORUM_CATEGORIES.find((c) => c.code === code) ?? FORUM_CATEGORIES[0];

/** Barème des points de contribution (entiers). */
export const CONTRIBUTION_POINTS = { idea: 2, delivered: 10, voteReceived: 1, reply: 1, solution: 5, topic: 1 } as const;
export type ContributionCounts = { ideas: number; delivered: number; votesReceived: number; replies: number; solutions: number; topics: number };

export function contributionPoints(c: ContributionCounts): number {
  const P = CONTRIBUTION_POINTS;
  return c.ideas * P.idea + c.delivered * P.delivered + c.votesReceived * P.voteReceived + c.replies * P.reply + c.solutions * P.solution + c.topics * P.topic;
}

/** Niveau affiché à côté du nom, selon les points. */
export const CONTRIBUTION_LEVELS = [
  { min: 50, label: "Pilier d'ALTAIR" },
  { min: 20, label: "Contributeur confirmé" },
  { min: 5, label: "Contributeur" },
  { min: 0, label: "Nouveau venu" },
] as const;
export const contributionLevel = (points: number) => CONTRIBUTION_LEVELS.find((l) => points >= l.min)!.label;
