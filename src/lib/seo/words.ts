/** Comparaison de mots partagée par le référencement (règles pures) : plan de mots-clés, tâches de la semaine et contrôles. */
const STOP = new Set([
  "a",
  "à",
  "au",
  "aux",
  "de",
  "des",
  "du",
  "en",
  "et",
  "la",
  "le",
  "les",
  "l",
  "d",
  "pour",
  "sur",
  "un",
  "une",
  "pres",
  "près",
  "chez",
]);
/** Texte simplifié pour comparer : minuscules, sans accents ni ponctuation. */
export const plainText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("fr-FR")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/['’]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** Mots qui comptent (sans petits mots), au singulier simple (« pizzas » = « pizza »). */
export function tokens(s: string): string[] {
  return plainText(s)
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && /[sx]$/.test(w) && !/(ss|us)$/.test(w) ? w.slice(0, -1) : w));
}
/** Le texte contient-il tous les mots du mot-clé (dans n'importe quel ordre) ? */
export function textCovers(text: string | null | undefined, keyword: string): boolean {
  if (!text) return false;
  const have = new Set(tokens(text));
  const need = tokens(keyword);
  return need.length > 0 && need.every((w) => have.has(w));
}

/** Thèmes qu'un client cherche et qu'une actualité Google ou la description peuvent montrer. */
export const THEMES = [
  "brunch",
  "terrasse",
  "privatisation",
  "groupe",
  "vegan",
  "végétarien",
  "sans gluten",
  "happy hour",
  "petit déjeuner",
  "à emporter",
  "livraison",
  "menu du jour",
  "anniversaire",
  "match",
] as const;

const THEME_RES = THEMES.map((t) => ({ t, re: new RegExp(` ${plainText(t).split(" ").join("s? ")}s? `, "g") }));
/** « Pas de terrasse », « aucun plat vegan », « il manque une terrasse » : le thème est cité parce qu'il n'y est pas. */
const ABSENT = / (?:pas|aucune?|sans|manquai?t?|manque|ni|dommage|jamais|absence)(?: \S+){0,3}$/;
/** Thèmes cités en bien dans un texte : l'expression entière (« petit bistrot, déjeuner » n'est pas « petit déjeuner »). */
export const themesCited = (text: string): (typeof THEMES)[number][] => {
  const t = ` ${plainText(text)} `;
  return THEME_RES.filter(({ re }) => [...t.matchAll(re)].some((m) => !ABSENT.test(t.slice(0, m.index)))).map(
    (x) => x.t,
  );
};
