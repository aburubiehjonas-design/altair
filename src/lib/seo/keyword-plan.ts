/**
 * Plan de mots-clés local (v0.677, Marketing lot 1 « SEO local ») : règles pures, sans IA payante et sans lecture d'autres sites.
 *
 * Les mots-clés proposés viennent uniquement de faits réels : ville et arrondissement (code postal), cuisines de la fiche
 * Référencement, catégories de la fiche Google, plats des fiches techniques cités dans les bons avis, thèmes cités dans les
 * avis (terrasse, brunch, groupe…) et recherches Google qui ont réellement fait apparaître la fiche (API Performance,
 * `searchkeywords/impressions/monthly`). Rien n'est une position dans Google : le suivi montre seulement combien de fois la
 * fiche est apparue sur chaque recherche, mois par mois, tel que Google l'annonce (valeur exacte, ou « moins de N »).
 */
import { nombre } from "@/lib/format/nombre";
import { placeName } from "@/lib/google-posts/rules";
import { otherCuisine, ownWords, searchCaution } from "./claims";
import { cuisineKeywords } from "./rules";
import { isBranded } from "./branded";
import { THEMES, plainText, textCovers, themesCited, tokens } from "./words";

export type KeywordSource = "quartier" | "cuisine" | "categorie" | "plat" | "avis" | "google";
export const SOURCE_LABELS: Record<KeywordSource, string> = {
  quartier: "Ville et quartier",
  cuisine: "Votre cuisine",
  categorie: "Catégorie Google",
  plat: "Plat cité dans les avis",
  avis: "Thème cité dans les avis",
  google: "Recherche Google réelle",
};

export interface MonthKeywords {
  /** « AAAA-MM » */
  month: string;
  keywords: readonly { keyword: string; count: number | null; below: number | null }[];
}
export interface KeywordPlanInput {
  name: string;
  city: string | null;
  postalCode: string | null;
  cuisines: readonly string[];
  googleCategories: readonly string[];
  /** Noms des fiches techniques (plats) de l'organisation. */
  dishes: readonly string[];
  /** Textes des avis 4 et 5 étoiles récents. */
  goodReviews: readonly string[];
  /** Recherches Google relevées, un mois par entrée (le plus récent en dernier ou non : trié ici). */
  history: readonly MonthKeywords[];
  /** Mots-clés choisis par le restaurant (fiche Référencement). */
  chosen: readonly string[];
  description: string | null;
  /** Textes des actualités Google des 30 derniers jours. */
  recentPosts: readonly string[];
}
export type KeywordStatus = "trouve" | "travaille" | "a_travailler";
export const STATUS_LABELS: Record<KeywordStatus, string> = {
  trouve: "Google vous montre déjà",
  travaille: "En cours",
  a_travailler: "À travailler",
};
export interface MonthValue {
  month: string;
  count: number | null;
  below: number | null;
}
export interface PlannedKeyword {
  keyword: string;
  sources: KeywordSource[];
  chosen: boolean;
  /** Un point par mois relevé (du plus ancien au plus récent) ; count et below null = absent des recherches ce mois-là. */
  months: MonthValue[];
  inDescription: boolean;
  inPosts: boolean;
  status: KeywordStatus;
  /**
   * Recherche relevée par Google à ne pas reprendre sans réfléchir : « nom » = contient un mot qui n'est ni courant ni à
   * vous (nom d'un autre restaurant, d'une rue…) ; « proche » = « près de moi », que Google comprend tout seul ;
   * « cuisine » = une cuisine qui n'est pas la vôtre (« restaurant japonais » pour un italien).
   */
  caution: "nom" | "proche" | "cuisine" | null;
  /** Recherche Google exacte retenue pour le suivi (peut être plus longue que le mot-clé). */
  matchedSearch: string | null;
}
export interface KeywordPlan {
  keywords: PlannedKeyword[];
  months: string[];
  /** Recherches sur le nom du restaurant (déjà gagnées), dernier mois relevé. */
  branded: { keyword: string; count: number | null; below: number | null }[];
  place: string | null;
  /**
   * Mots-clés comptés dans le score : les 10 premiers dans l'ordre du plan (choisis, ville, cuisine, catégorie, avis), quel que
   * soit leur statut. Triés par statut, un mot-clé que Google se mettait à montrer sortait du compte et le score baissait.
   */
  main: PlannedKeyword[];
}

export const MAIN_MAX = 10;
export const PLAN_MAX = 40;
export const CHOSEN_MAX = 15;

const clean = (s: string) => s.replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR");

/** Catégorie Google en mot-clé : « Restaurant italien » → « restaurant italien » ; « Restaurant » seul ignoré. */
function categoryWord(c: string): string | null {
  const t = clean(c);
  return t.length >= 4 && t !== "restaurant" && t.length <= 40 ? t : null;
}

/**
 * Thèmes et plats cités dans au moins `min` bons avis (un avis compte une fois par mot). Les plats viennent des fiches
 * techniques : un plat jamais cité n'est pas proposé (rien d'inventé).
 */
export function citedInReviews(
  reviews: readonly string[],
  dishes: readonly string[],
  min = 2,
): { themes: string[]; dishes: string[] } {
  const docs = reviews.map((r) => new Set(tokens(r)));
  const cited = (k: string) => {
    const need = tokens(k);
    if (!need.length) return 0;
    return docs.filter((d) => need.every((w) => d.has(w))).length;
  };
  const told = reviews.map(themesCited);
  const themes = THEMES.filter((t) => told.filter((x) => x.includes(t)).length >= min);
  const seen = new Set<string>();
  const ds = dishes
    .map(clean)
    .filter((d) => d.length >= 4 && d.length <= 30 && tokens(d).length <= 3)
    .filter((d) => {
      const k = plainText(d);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((d) => ({ d, n: cited(d) }))
    .filter((x) => x.n >= min)
    .sort((a, b) => b.n - a.n || a.d.localeCompare(b.d, "fr"))
    .slice(0, 5)
    .map((x) => x.d);
  return { themes: [...themes], dishes: ds };
}

/**
 * Recherche Google la plus proche d'un mot-clé dans un mois : même texte, sinon une recherche qui contient tous ses mots.
 * `apart` : « lion d'argent restaurant paris » cherche déjà ce restaurant, et « restaurant coréen paris » une autre cuisine
 * que la sienne : elles ne prouvent pas que Google le montre sur « restaurant paris » (C21-244).
 */
function matchIn(month: MonthKeywords, keyword: string, apart: (search: string) => boolean) {
  const key = plainText(keyword);
  const need = tokens(keyword);
  let best: { keyword: string; count: number | null; below: number | null } | null = null;
  const val = (k: { count: number | null; below: number | null }) => k.count ?? k.below ?? 0;
  for (const k of month.keywords) {
    const exact = plainText(k.keyword) === key;
    const covers = !exact && need.length > 0 && need.every((w) => tokens(k.keyword).includes(w)) && !apart(k.keyword);
    if (!exact && !covers) continue;
    if (exact) return k;
    if (!best || val(k) > val(best)) best = k;
  }
  return best;
}

/** Plan complet : mots-clés proposés, suivi mois par mois, statut et usage dans la description et les actualités. */
export function keywordPlan(i: KeywordPlanInput): KeywordPlan {
  const place = placeName(i.city, i.postalCode);
  const city = i.city ? clean(i.city) : null;
  const areas = [...new Set([place, city].filter((x): x is string => !!x).map(clean))];
  const at = areas[0] ?? null;
  const out = new Map<string, { keyword: string; sources: Set<KeywordSource> }>();
  const add = (k: string, s: KeywordSource, always = false) => {
    const t = clean(k);
    // Un mot-clé choisi se voit toujours, même court (« bar », « phở ») : sinon il compte parmi les choisis sans pouvoir être retiré.
    if (!t || (!always && (t.length < 4 || t.length > 60))) return;
    const key = plainText(t);
    const cur = out.get(key);
    if (cur) cur.sources.add(s);
    else out.set(key, { keyword: t, sources: new Set([s]) });
  };
  // Mots-clés choisis d'abord (ils restent en tête même sans autre source).
  for (const k of i.chosen) add(k, "quartier", true);
  const chosenKeys = new Set(i.chosen.map((k) => plainText(clean(k))));
  for (const k of i.chosen) out.get(plainText(clean(k)))?.sources.clear();

  if (at) {
    add(`restaurant ${at}`, "quartier");
    add(`où manger ${at}`, "quartier");
    add(`déjeuner ${at}`, "quartier");
    add(`dîner ${at}`, "quartier");
    if (city && city !== at) add(`restaurant ${city}`, "quartier");
  }
  for (const c of i.cuisines.slice(0, 5)) {
    const x = cuisineKeywords(c);
    if (!x) continue;
    add(at ? `${x.restaurant} ${at}` : x.restaurant, "cuisine");
    if (city) add(`${x.dish} ${city}`, "cuisine");
  }
  for (const c of i.googleCategories.slice(0, 4)) {
    const w = categoryWord(c);
    if (w) add(at ? `${w} ${at}` : w, "categorie");
  }
  const cited = citedInReviews(i.goodReviews, i.dishes);
  for (const d of cited.dishes) add(at ? `${d} ${at}` : d, "plat");
  for (const t of cited.themes) add(at ? `${t} ${at}` : t, "avis");

  const history = [...i.history].sort((a, b) => a.month.localeCompare(b.month));
  // Dernier mois pas encore publié par Google : il ne fait pas passer un mot-clé trouvé pour perdu.
  while (history.length && !history[history.length - 1]!.keywords.length) history.pop();
  const last = history[history.length - 1];
  const branded: KeywordPlan["branded"] = [];
  for (const k of last?.keywords ?? []) {
    if (isBranded(k.keyword, i.name, i.city)) branded.push(k);
    else add(k.keyword, "google");
  }
  for (const m of history.slice(0, -1))
    for (const k of m.keywords) if (!isBranded(k.keyword, i.name, i.city)) add(k.keyword, "google");

  const mine = [...i.cuisines, ...i.googleCategories, ...i.dishes, ...i.chosen];
  const own = new Set([...mine, ...areas].flatMap(tokens));
  // Sans cuisine ni catégorie renseignée, rien ne dit que « japonais » n'est pas la vôtre.
  const cuisineWords = i.cuisines.length || i.googleCategories.length ? ownWords([...mine, i.description]) : null;
  const posts = i.recentPosts.join("\n");
  const keywords: PlannedKeyword[] = [...out.entries()].map(([key, v]) => {
    const ownName = isBranded(v.keyword, i.name, i.city);
    const months = history.map((m) => {
      const hit = matchIn(m, v.keyword, (x) =>
        ownName ? false : isBranded(x, i.name, i.city) || (cuisineWords !== null && otherCuisine(x, cuisineWords)),
      );
      return { month: m.month, count: hit?.count ?? null, below: hit?.below ?? null, search: hit?.keyword ?? null };
    });
    const lastHit = months[months.length - 1];
    const inDescription = textCovers(i.description, v.keyword);
    const inPosts = textCovers(posts, v.keyword);
    const chosen = chosenKeys.has(key);
    const found = !!lastHit && (lastHit.count !== null || lastHit.below !== null);
    return {
      keyword: v.keyword,
      sources: [...v.sources],
      chosen,
      months: months.map(({ month, count, below }) => ({ month, count, below })),
      inDescription,
      inPosts,
      status: found ? "trouve" : chosen || inDescription || inPosts ? "travaille" : "a_travailler",
      caution:
        !chosen && v.sources.size === 1 && v.sources.has("google")
          ? (searchCaution(v.keyword, i.city, own) ??
            (cuisineWords && otherCuisine(v.keyword, cuisineWords) ? "cuisine" : null))
          : null,
      matchedSearch: [...months].reverse().find((m) => m.search)?.search ?? null,
    };
  });
  // Le nom d'un autre restaurant ne compte jamais dans le score : on ne demande pas de l'écrire.
  const main = keywords.filter((k) => !k.caution).slice(0, MAIN_MAX);
  const rank: Record<KeywordStatus, number> = { a_travailler: 1, travaille: 0, trouve: 2 };
  const lastVal = (k: PlannedKeyword) => {
    const m = k.months[k.months.length - 1];
    return m ? (m.count ?? m.below ?? 0) : 0;
  };
  keywords.sort(
    (a, b) =>
      Number(b.chosen) - Number(a.chosen) ||
      rank[a.status] - rank[b.status] ||
      lastVal(b) - lastVal(a) ||
      b.sources.length - a.sources.length ||
      a.keyword.localeCompare(b.keyword, "fr"),
  );
  return { keywords: keywords.slice(0, PLAN_MAX), months: history.map((m) => m.month), branded, place, main };
}

/** Affichage d'une valeur Google : « 120 », « moins de 15 », ou null (absent ce mois-là). */
export function searchesText(v: { count: number | null; below: number | null }): string | null {
  if (v.count !== null) return nombre(v.count);
  if (v.below !== null) return `moins de ${nombre(v.below)}`;
  return null;
}

/** Mot-clé choisi à mettre en avant dans une actualité : les choisis pas encore trouvés par Google d'abord, à tour de rôle. */
export function focusKeyword(chosen: readonly string[], found: readonly string[], turn: number): string | null {
  const foundKeys = new Set(found.map(plainText));
  const pool = chosen.filter((k) => !foundKeys.has(plainText(k)));
  const list = pool.length ? pool : [...chosen];
  if (!list.length) return null;
  return list[((turn % list.length) + list.length) % list.length] ?? null;
}

export interface LocalScoreInput {
  /** Points du contrôle de la fiche (auditScore). */
  fiche: { earned: number; total: number };
  /** 10 mots-clés principaux du plan : combien sont utilisés (description ou actualités) ou déjà trouvés par Google. */
  keywords: { covered: number; total: number };
  /** Actualités Google publiées ou planifiées sur 28 jours (objectif : 4, une par semaine). */
  posts28: number;
  /** Avis des 30 derniers jours et ceux qui ont une réponse ; aucun avis = partie non comptée. */
  reviews: { recent: number; replied: number };
}
export interface ScorePart {
  code: "fiche" | "mots_cles" | "activite" | "avis";
  label: string;
  earned: number;
  total: number;
  advice: string;
  href: string;
}
export const POSTS_TARGET = 4;
/** Arrondi entier d'une fraction n/d × max, en entiers (aucun flottant). */
const share = (n: number, d: number, max: number) => (d <= 0 ? 0 : Math.floor((n * max * 2 + d) / (d * 2)));

/**
 * Score SEO local sur 100 (contrôle de complétude et d'activité, pas une position Google) : fiche 40, mots-clés 20,
 * activité 20, avis 20. Une partie sans donnée (aucun avis récent) n'est pas comptée : le total baisse d'autant.
 */
export function localScore(i: LocalScoreInput): { parts: ScorePart[]; earned: number; total: number } {
  const parts: ScorePart[] = [
    {
      code: "fiche",
      label: "Fiche complète",
      earned: share(i.fiche.earned, i.fiche.total, 40),
      total: 40,
      advice: "Remplissez les critères manquants de la fiche Référencement.",
      href: "/referencement",
    },
    {
      code: "mots_cles",
      label: "Mots-clés utilisés",
      earned: share(Math.min(i.keywords.covered, i.keywords.total), i.keywords.total, 20),
      total: 20,
      advice: "Reprenez vos mots-clés « À travailler » dans la description et les actualités Google.",
      href: "/referencement/mots-cles",
    },
    {
      code: "activite",
      label: "Actualités Google (28 jours)",
      earned: share(Math.min(i.posts28, POSTS_TARGET), POSTS_TARGET, 20),
      total: 20,
      advice: "Publiez une actualité Google par semaine.",
      href: "/reputation/actualites",
    },
  ];
  if (i.reviews.recent > 0)
    parts.push({
      code: "avis",
      label: "Réponses aux avis (30 jours)",
      earned: share(Math.min(i.reviews.replied, i.reviews.recent), i.reviews.recent, 20),
      total: 20,
      advice: "Répondez à chaque avis, ou activez les réponses automatiques.",
      href: "/reputation",
    });
  if (i.keywords.total === 0) parts.splice(1, 1);
  return {
    parts,
    earned: parts.reduce((s, p) => s + p.earned, 0),
    total: parts.reduce((s, p) => s + p.total, 0),
  };
}
