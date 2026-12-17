/**
 * Mots interdits dans les réponses aux avis (v0.90) : fonctions pures, sans aucune dépendance, utilisables côté client
 * (vérification en direct dans la zone de réponse) comme côté serveur (refus à l'enregistrement).
 */

/** Minuscules, accents retirés, apostrophes typographiques ramenées à « ' » (saisie iOS/macOS), espaces resserrés. */
export const normalizeWord = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Mots interdits présents dans un texte, tels que saisis dans la liste (sans doublon, ordre de la liste).
 * Comparaison sur des mots entiers, sans tenir compte des accents ni des majuscules ; une expression de plusieurs mots
 * est permise (« pas de chance »). Pas de variantes : un pluriel ou une faute ne sont pas reconnus (K-154).
 */
export function findForbiddenWords(text: string | null | undefined, words: readonly string[]): string[] {
  if (!text || !words.length) return [];
  const t = normalizeWord(text);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    const n = normalizeWord(w);
    if (!n || seen.has(n)) continue;
    const parts = n.split(" ").map(esc).join("[^a-z0-9]+");
    if (new RegExp(`(^|[^a-z0-9])${parts}($|[^a-z0-9])`).test(t)) {
      out.push(w.trim());
      seen.add(n);
    }
  }
  return out;
}
