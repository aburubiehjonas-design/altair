import { RECHERCHE_MAX, sansAccent } from "@/lib/format/sans-accent";
import { valeurDe } from "@/lib/format/dictionnaire";
import { editDistance } from "@/lib/search/suggest";

/**
 * Recherche de produits au fil de la frappe (v0.420, demande du porteur) : « B » ne garde que les produits dont un mot commence
 * par B (« Beurre », « Eau San Benedetto »), « eau ga » ceux qui ont un mot en « eau » ET un mot en « ga ». Accents et majuscules
 * ignorés, ainsi que le pluriel tapé (« tomates » trouve « Tomate cerise »). Ceux dont le NOM commence par la saisie passent en premier.
 */
/**
 * Ce qui ne dépend que du texte est lu une seule fois : avec 2 000 produits, chaque lettre tapée relisait tous les noms et
 * figeait un téléphone 0,1 s (C10-181). Vidé quand il est plein : le serveur voit passer les noms de tous les restaurants.
 */
const NOMS_MAX = 20_000;
function retenu<T>(lire: (texte: string) => T): (texte: string) => T {
  const vus = new Map<string, T>();
  return (texte) => {
    let v = vus.get(texte);
    if (v === undefined) {
      if (vus.size >= NOMS_MAX) vus.clear();
      vus.set(texte, (v = lire(texte)));
    }
    return v;
  };
}
// Lettres de tous les alphabets : « 豆腐 » ne donnait aucun mot, et la liste entière restait affichée (C03-301).
const words = (s: string) =>
  sansAccent(s)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
/** Un nombre et sa mesure : « 33cl » et « 33 cl » sont la même chose, des deux côtés (C03-370). */
const splitMeasure = (s: string) =>
  s
    // « coca33cl » tout collé (contre-audit du 28/12) ; « T55 » reste un mot.
    .replace(/(\p{L}{3})(?=\d{1,4}(?:[.,]\d{1,3})?\s?(?:cl|ml|l|kg|gr?)(?![\p{L}\p{N}]))/giu, "$1 ")
    .replace(/(\d)(?=(?:cl|ml|l|kg|gr?)(?![\p{L}\p{N}]))/giu, "$1 ");
const SAINT: Record<string, string> = {
  st: "saint",
  saint: "st",
  ste: "sainte",
  sainte: "ste",
  sts: "saints",
  saints: "sts",
};
/**
 * Mots d'un nom, avec les autres façons de les taper : « St Jacques » et « Saint-Jacques », « pdt » et « Pommes de terre »,
 * « choufleur » et « Chou-fleur » (C03-370).
 */
const nameWords = retenu(readWords);
function readWords(raw: string): string[] {
  const plain = sansAccent(splitMeasure(raw));
  const ws = words(plain);
  const more = ws.flatMap((w) => valeurDe(SAINT, w) ?? []);
  if (ws.includes("pdt")) more.push("pomme", "de", "terre");
  if (/\bpommes? (?:de )?terre\b/.test(plain)) more.push("pdt");
  for (const m of plain.matchAll(/(?:^|[^a-z-])([a-z]{3,})-([a-z]{3,})(?![a-z-])/g)) more.push(`${m[1]}${m[2]}`);
  return more.length ? [...ws, ...more] : ws;
}
/** Mots tapés, sans doublon, huit au plus comme les autres recherches (C13-213). */
const terms = (query: string) => readTerms(query.trim().slice(0, RECHERCHE_MAX));
const readTerms = retenu((query) =>
  [...new Set(words(splitMeasure(query)).map((t) => (/^[a-z]{4,}[sx]$/.test(t) ? t.slice(0, -1) : t)))].slice(0, 8),
);
const startOf = retenu((name) => sansAccent(name).trimStart());
const typedStart = retenu((query) => sansAccent(query).trim());
/** Le chinois et le japonais n'ont pas d'espace entre les mots : le morceau tapé peut être au milieu. */
const begins = (word: string, term: string) =>
  word.startsWith(term) ||
  (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term) && word.includes(term));

export function searchRank(name: string, extra: string | null | undefined, query: string): number | null {
  const typed = terms(query);
  if (!typed.length) return 0;
  const nom = nameWords(name);
  const plus = nameWords(extra ?? "");
  if (!typed.every((t) => nom.some((w) => begins(w, t)) || plus.some((w) => begins(w, t)))) return null;
  return startOf(name).startsWith(typedStart(query.slice(0, RECHERCHE_MAX))) ? 0 : 1;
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
    const ws = nameWords(name);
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
