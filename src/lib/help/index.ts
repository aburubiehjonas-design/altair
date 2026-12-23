/**
 * Moteur de l'aide (audit 360° du 23/12/2026, chantier 17) : quels guides montrer à ce compte, lesquels parlent de la page
 * ouverte, et la recherche. Règles pures, sans base : testées dans `tests/unit/help-guides.test.ts`.
 */
import { nearWord, searchKey } from "@/lib/search/pages";
import type { SearchGroup } from "@/lib/services/core/search";
import { ACHATS_GUIDES } from "./guides-achats";
import { COMPTE_GUIDES, SALARIE_GUIDES } from "./guides-compte";
import { GESTION_GUIDES } from "./guides-gestion";
import { HACCP_GUIDES } from "./guides-haccp";
import { RH_GUIDES } from "./guides-rh";
import { GLOSSARY } from "./glossary";
import type { GlossaryTerm, HelpGuide } from "./types";

export { GLOSSARY, SALARIE_GUIDES };
export * from "./types";

export const HELP_GUIDES: readonly HelpGuide[] = [
  ...COMPTE_GUIDES,
  ...HACCP_GUIDES,
  ...RH_GUIDES,
  ...ACHATS_GUIDES,
  ...GESTION_GUIDES,
  ...SALARIE_GUIDES,
];

export const guideBySlug = (slug: string): HelpGuide | null => HELP_GUIDES.find((g) => g.slug === slug) ?? null;

/** Ce que le compte peut faire : ses droits, et les pages ouvertes par son abonnement. */
export type HelpAccess = { can: (permission: HelpGuide["needs"][number]) => boolean; open: (path: string) => boolean };

/**
 * Guides utilisables par ce compte : tous les droits du geste, et une page ouverte (jamais un guide « Accès refusé »).
 * Les guides du salarié sont dans Mon espace : un responsable qui cherche « fiche de paie » veut distribuer les bulletins.
 */
export const guidesFor = (a: HelpAccess, guides: readonly HelpGuide[] = HELP_GUIDES): HelpGuide[] =>
  guides.filter(
    (g) =>
      g.needs.every(a.can) &&
      a.open(g.href) &&
      (g.area !== "salarie" || guides === SALARIE_GUIDES || !a.can("team.view")),
  );

/** « /menus/* » : les pages en dessous de /menus, mais pas /menus. */
export function pageMatches(pattern: string, path: string): boolean {
  return pattern.endsWith("/*") ? path.startsWith(pattern.slice(0, -1)) : pattern === path;
}

/** Chemin seul : sans paramètres, sans ancre, sans barre finale. */
export const cleanPath = (path: string) => path.split(/[?#]/)[0]!.replace(/(.)\/+$/, "$1");

/**
 * Aide de la page ouverte : d'abord les gestes faits ici, puis ceux qui la citent. Une page de détail sans guide
 * (« /achats/avoirs/123 ») reprend ceux de la page au-dessus.
 */
export function guidesForPage(path: string, guides: readonly HelpGuide[], limit = 5): HelpGuide[] {
  for (let p = cleanPath(path); p && p !== "/"; p = p.slice(0, p.lastIndexOf("/"))) {
    const here = guides.filter((g) => g.href === p);
    const near = guides.filter((g) => g.href !== p && g.pages?.some((x) => pageMatches(x, p)));
    if (here.length + near.length) return [...here, ...near].slice(0, limit);
  }
  return cleanPath(path) === "/" ? guides.filter((g) => g.area === "depart").slice(0, limit) : [];
}

/** Mots de la page ouverte, dans l'ordre du lexique. */
export function termsForPage(path: string, limit = 4): GlossaryTerm[] {
  const p = cleanPath(path);
  const exact = GLOSSARY.filter((t) => t.pages?.includes(p));
  const under = GLOSSARY.filter((t) => !exact.includes(t) && t.pages?.some((x) => pageMatches(x, p)));
  return [...exact, ...under].slice(0, limit);
}

/** Mots vides d'une question tapée comme on parle : « comment je fais pour ajouter un frigo ? ». */
const EMPTY = new Set(
  searchKey(
    "a ai au aux avec c ca ce ces cette comment d dan de des do doi dois du elle en est et etre faire fai fait faut il ils j je l la le les leur m ma me mes mettre mon n ne nou nous on ou par pas plus pour pourquoi quand que quel quelle qui quoi s sa se ses si son sont suis sui sur t te tu un une utiliser veut veux vou vous y",
  ).split(" "),
);

/** Note de 0 (rien) à 100+ : chaque mot utile de la question doit se retrouver, dans le titre de préférence. */
function score(tokens: readonly string[], title: string, words: readonly string[], body: string): number {
  const t = searchKey(title).split(" ");
  const w = words.map(searchKey).join(" ").split(" ");
  const b = searchKey(body).split(" ");
  let total = 0;
  for (const x of tokens) {
    const start = (list: readonly string[]) => list.some((y) => y === x || (x.length >= 3 && y.startsWith(x)));
    const near = (list: readonly string[]) => list.some((y) => nearWord(x, y));
    const s = start(t) ? 10 : start(w) ? 8 : near(t) ? 6 : near(w) ? 5 : start(b) ? 2 : 0;
    total += s === 0 ? -4 : s;
  }
  return total;
}

export type HelpHits = { guides: HelpGuide[]; terms: GlossaryTerm[] };

/** Recherche dans l'aide : accents, pluriels, fautes de frappe et phrases entières acceptés. */
export function searchHelp(raw: string, guides: readonly HelpGuide[], limit = 8): HelpHits {
  const all = searchKey(raw).split(" ").filter(Boolean);
  const useful = all.filter((x) => !EMPTY.has(x));
  if (!useful.length || useful.join("").length < 2) return { guides: [], terms: [] };
  const rank = <T>(items: readonly T[], of: (x: T) => number): T[] =>
    items
      .map((x, i) => ({ x, i, s: of(x) }))
      // Une question longue peut contenir un ou deux mots inconnus : la moitié du sens doit être là.
      .filter((r) => r.s >= Math.max(5, useful.length * 2.5))
      .sort((p, q) => q.s - p.s || p.i - q.i)
      .slice(0, limit)
      .map((r) => r.x);
  return {
    guides: rank(guides, (g) => score(useful, g.title, g.words, g.steps.join(" "))),
    terms: rank(GLOSSARY, (t) => score(useful, t.term, t.words, "")).slice(0, 4),
  };
}

/** Groupe « Aide » de la recherche générale (Ctrl K et /recherche) : quelques guides, après les pages et les fiches. */
export function helpGroup(q: string, guides: readonly HelpGuide[], limit = 3): SearchGroup | null {
  const items = searchHelp(q, guides, limit).guides.map((g) => ({
    id: `aide:${g.slug}`,
    title: g.title,
    detail: "Étape par étape",
    href: `/aide/${g.slug}`,
  }));
  return items.length ? { key: "aide", label: "Comment faire", items } : null;
}

/** Libellés de l'écran cités dans une étape : « Enregistrer » → Enregistrer. */
export const quotedLabels = (text: string): string[] => [...text.matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => m[1]!);
