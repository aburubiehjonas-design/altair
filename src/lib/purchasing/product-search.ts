import { RECHERCHE_MAX, sansAccent } from "@/lib/format/sans-accent";
import { editDistance } from "@/lib/search/suggest";

/**
 * Recherche de produits au fil de la frappe (v0.420, demande du porteur) : « B » ne garde que les produits dont un mot commence
 * par B (« Beurre », « Eau San Benedetto »), « eau ga » ceux qui ont un mot en « eau » ET un mot en « ga ». Accents et majuscules
 * ignorés, ainsi que le pluriel tapé (« tomates » trouve « Tomate cerise »). Ceux dont le NOM commence par la saisie passent en premier.
 */
// Lettres de tous les alphabets : « 豆腐 » ne donnait aucun mot, et la liste entière restait affichée (C03-301).
const words = (s: string) =>
  sansAccent(s)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
/** Mots tapés, sans doublon, huit au plus comme les autres recherches (C13-213). */
const terms = (query: string) =>
  [
    ...new Set(
      words(query.trim().slice(0, RECHERCHE_MAX)).map((t) => (/^[a-z]{4,}[sx]$/.test(t) ? t.slice(0, -1) : t)),
    ),
  ].slice(0, 8);
/** Le chinois et le japonais n'ont pas d'espace entre les mots : le morceau tapé peut être au milieu. */
const begins = (word: string, term: string) =>
  word.startsWith(term) ||
  (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term) && word.includes(term));

export function searchRank(name: string, extra: string | null | undefined, query: string): number | null {
  const typed = terms(query);
  if (!typed.length) return 0;
  const ws = [...words(name), ...words(extra ?? "")];
  if (!typed.every((t) => ws.some((w) => begins(w, t)))) return null;
  return sansAccent(name)
    .trimStart()
    .startsWith(sansAccent(query.slice(0, RECHERCHE_MAX)).trim())
    ? 0
    : 1;
}

/** Fautes entre un mot tapé et le début d'un mot du nom ; null au-delà d'une faute (deux dès sept lettres), et sous cinq lettres : trop court. */
function typos(term: string, word: string): number | null {
  if (begins(word, term)) return 0;
  if (term.length < 5 || !/^[a-z]+$/.test(term)) return null;
  if (word.includes(term)) return 0; // « aricot » dans « haricot »
  // Première lettre fausse : seulement dans un mot long (« aricot » pour « haricot »), sinon « lait » ramènerait « raie ».
  if (term.length < 6 && word[0] !== term[0]) return null;
  const max = term.length <= 6 ? 1 : 2;
  let best = max + 1;
  for (let n = term.length - max; n <= term.length + max && n - word.length < 1; n++)
    best = Math.min(best, editDistance(term, word.slice(0, n), max));
  return best <= max ? best : null;
}

/**
 * Noms les plus proches d'une saisie qui ne trouve rien (« mozarella », « parmezan », C03-301) ; null si rien n'y ressemble. À
 * appeler seulement quand la recherche exacte est vide. L'écran dit toujours que ce n'est pas le nom exact.
 */
export function closeNames(names: readonly string[], query: string): Set<string> | null {
  const typed = terms(query);
  if (!typed.length || !typed.some((t) => /^[a-z]{5,}$/.test(t))) return null;
  // Un catalogue répète toujours les mêmes mots : chacun n'est comparé qu'une fois à ce qui est tapé (C13-213).
  const known = typed.map(() => new Map<string, number>());
  const distance = (i: number, w: string) => {
    let d = known[i]!.get(w);
    if (d === undefined) known[i]!.set(w, (d = typos(typed[i]!, w) ?? Infinity));
    return d;
  };
  let best = Infinity;
  let close = new Set<string>();
  for (const name of new Set(names)) {
    const ws = words(name);
    let total = 0;
    // Un mot tapé sans rien d'approchant écarte le nom : les suivants ne changeraient rien.
    for (let i = 0; i < typed.length && total < Infinity; i++)
      total += Math.min(...ws.map((w) => distance(i, w)), Infinity);
    if (total > best || total === Infinity) continue;
    if (total < best) close = new Set();
    best = total;
    close.add(name);
  }
  return close.size ? close : null;
}
/** Phrase au-dessus des noms proches. */
export const closeNote = (query: string) => `Aucun nom exact pour « ${query.trim()} ». Voici les plus proches :`;
