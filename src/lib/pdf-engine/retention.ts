/**
 * ALTAÏR PDF : ce que le contrôle final compare entre deux textes, mots et montants, par morceaux (C13-199). Serveur
 * seulement : la page AltairPDF lit `parse.ts` dans le navigateur, qui n'a pas de quoi rendre la main ainsi.
 */
import { parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { normalizedWords } from "./parse";

/** Signes comparés d'une traite, coupés à un espace : le découpage ne change aucun mot. */
const PER_STEP = 60_000;

function* pieces(text: string): Generator<string> {
  const space = /\s/g;
  for (let from = 0; from < text.length;) {
    space.lastIndex = from + PER_STEP;
    const to = space.exec(text)?.index ?? text.length;
    yield text.slice(from, to);
    from = to;
  }
}

/**
 * Ce qui se colle ou se coupe selon la largeur de la ligne, sans que rien ne manque : pointillés d'un sommaire, numéro
 * collé à son titre (« 3.1.Titre », « 3.1Titre »), écritures sans espaces, comparées alors signe par signe, symbole posé à part du
 * montant, décimales d'un calcul au-delà de la quatrième (« 1,333333 » pour 1,33333333333333).
 */
const loosened = (text: string) =>
  text
    .replace(/[.…_]{4,}/g, " ")
    .replace(/(\d\.)(?=\p{L})/gu, "$1 ")
    .replace(/(^|\s)(\d{1,3}(?:\.\d{1,3}){1,5})(?=\p{L})/gu, "$1$2 ")
    .replace(/[€$£%]/g, " $& ")
    .replace(/([.,]\d{4})\d+/g, "$1")
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu, " $& ");

/** Les mots de `normalizedWords`, donnés à `take` par petits paquets. */
function* eachWord(text: string, take: (word: string) => void): Morceaux<void> {
  for (const piece of pieces(text)) {
    for (const w of normalizedWords(loosened(piece))) take(w);
    yield;
  }
}

/** Vrai si le texte contient au moins un mot : la lecture s'arrête au premier trouvé. */
export function hasWords(text: string): boolean {
  for (const piece of pieces(text)) if (normalizedWords(piece).length) return true;
  return false;
}

/**
 * Part des mots de `before` retrouvés dans `after` (multiensemble), de 0 à 1. 1 si `before` est vide. Un mot collé à un
 * ajout voisin (« Total » suivi d'un numéro de page lu « TotalPage ») compte comme retrouvé : il est toujours là. Avec
 * `cuts`, un mot coupé en fin de ligne (« cli- » puis « mate ») et rendu en deux morceaux aussi ; jamais entre deux chiffres.
 */
function* wordRetentionParts(before: string, after: string, cuts: boolean): Morceaux<number> {
  const bag = new Map<string, number>();
  yield* eachWord(after, (w) => bag.set(w, (bag.get(w) ?? 0) + 1));
  let kept = 0;
  let total = 0;
  const lost: string[] = [];
  /** Mot perdu, avec ses voisins dans la source : deux cases qui se touchent se lisent d'un seul tenant (« 0a »). */
  const beside: { at: number; before: string; after: string }[] = [];
  let last = "";
  yield* eachWord(before, (w) => {
    const open = beside.at(-1);
    if (cuts && open?.at === total - 1) open.after = w;
    total++;
    const n = bag.get(w) ?? 0;
    if (n > 0) {
      kept++;
      bag.set(w, n - 1);
    } else if (lost.length <= MOST_LOST) {
      lost.push(w);
      beside.push({ at: total - 1, before: last, after: "" });
    }
    last = w;
  });
  if (!total) return 1;
  if (lost.length && lost.length <= MOST_LOST) {
    /** Deux nombres collés n'en font qu'un, faux : ils restent comptés comme perdus. */
    const together = (x: string, y: string) => (/\d$/.test(x) && /^\d/.test(y) ? "" : x && y && x + y);
    /** Chaque bloc lu d'un seul tenant rend deux mots au plus. */
    const joined = new Map<string, number>();
    for (const [i, { before: b, after: a }] of cuts ? beside.entries() : []) {
      const w = lost[i]!;
      const whole = [together(b, w), together(w, a)].find((x) => x && (joined.get(x) ?? 0) < 2 * (bag.get(x) ?? 0));
      if (!whole) continue;
      kept++;
      lost[i] = "";
      joined.set(whole, (joined.get(whole) ?? 0) + 1);
    }
    for (const x of joined.keys()) bag.delete(x);
    const spare = [...bag].filter(([, n]) => n > 0).map(([w]) => w);
    for (const w of lost) {
      const i = w.length >= 4 ? spare.findIndex((s) => s.includes(w)) : -1;
      if (i < 0) continue;
      kept++;
      spare[i] = spare[i]!.replace(w, " ");
    }
    const loose = new Map<string, number>();
    for (const s of cuts ? spare : []) loose.set(s, (loose.get(s) ?? 0) + 1);
    for (const w of cuts ? lost : []) {
      if (w.length > 60 || !/^\p{L}[\p{L}\p{N}-]*$/u.test(w)) continue;
      const [a, b] =
        Array.from({ length: Math.max(0, w.length - 1) }, (_, i) => [w.slice(0, i + 1), w.slice(i + 1)]).find(
          ([x, y]) => /[\p{L}-]$/u.test(x!) && /^[\p{L}-]/u.test(y!) && loose.get(x!) && loose.get(y!),
        ) ?? [];
      if (!a || !b) continue;
      kept++;
      lost[lost.indexOf(w)] = "";
      for (const x of [a, b]) loose.set(x, Math.max(0, loose.get(x)! - 1));
    }
    // Étiquettes écrites de biais sous un graphique : Poppler les rend en miettes (« t eg o ry »), coupées autrement une fois
    // redressées. Une miette compte comme retrouvée si ses lettres sont là, dans d'autres miettes ; jamais un chiffre.
    const letters = new Map<string, number>();
    const crumbs = [...loose].filter(([x, n]) => n > 0 && !/\d/.test(x) && x.length <= 40);
    for (const [x, n] of crumbs) for (const c of x) letters.set(c, (letters.get(c) ?? 0) + n);
    for (const w of cuts ? lost : []) {
      if (!/^\p{L}{1,3}$/u.test(w)) continue;
      const need = new Map<string, number>();
      for (const c of w) need.set(c, (need.get(c) ?? 0) + 1);
      if ([...need].some(([c, n]) => (letters.get(c) ?? 0) < n)) continue;
      kept++;
      for (const [c, n] of need) letters.set(c, letters.get(c)! - n);
    }
  }
  return kept / total;
}
/** Au-delà, les mots absents ne sont plus cherchés un par un dans ceux qui restent. */
const MOST_LOST = 200;

/** Comparés par morceaux : les autres personnes sont servies pendant le contrôle d'un long document (C13-199). */
export const wordRetention = (before: string, after: string, cuts = false) =>
  parMorceaux(wordRetentionParts(before, after, cuts));

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/**
 * Montants (« 12,50 », « 1 234.00 », « 12,50 € ») présents dans un texte, tels qu'écrits, pour vérifier leur conservation.
 * Lus à reculons depuis leurs centimes : une page de chiffres sans centimes ne se relit pas à chaque chiffre (C13-057).
 */
export function amountsIn(text: string): string[] {
  const out: string[] = [];
  const steps = eachAmount(text, (a) => out.push(a));
  while (!steps.next().done);
  return out;
}

function* eachAmount(text: string, take: (amount: string) => void): Morceaux<void> {
  let end = 0;
  let read = 0;
  /** Début du groupe de 1 à 3 chiffres qui finit juste avant `at` ; `at` s'il n'y en a pas. */
  const group = (at: number) => {
    let from = at;
    while (at - from < 3 && from > end && isDigit(text[from - 1])) from--;
    return from;
  };
  for (const m of text.matchAll(/[.,]\d{2}(?!\d)/g)) {
    if (m.index - read > PER_STEP) {
      read = m.index;
      yield;
    }
    let from = group(m.index);
    if (from === m.index) continue;
    for (let size = m.index - from; size === 3 && from > end && /[  .]/.test(text[from - 1]!);) {
      const next = group(from - 1);
      if (next === from - 1) break;
      size = from - 1 - next;
      from = next;
    }
    end = m.index + 3;
    take(text.slice(from, end).replace(/[  ]/g, ""));
  }
}

/** Montants de `before` absents de `after` (multiensemble). */
export const missingAmounts = (before: string, after: string) => parMorceaux(missingAmountsParts(before, after));

function* missingAmountsParts(before: string, after: string): Morceaux<string[]> {
  const bag = new Map<string, number>();
  yield* eachAmount(after, (a) => bag.set(a, (bag.get(a) ?? 0) + 1));
  const missing: string[] = [];
  yield* eachAmount(before, (a) => {
    const n = bag.get(a) ?? 0;
    if (n > 0) bag.set(a, n - 1);
    else missing.push(a);
  });
  return missing;
}

/** Signes écrits d'un texte, comptés un par un : ni espaces, ni signes de commande ; « ﬁ » vaut « fi ». */
function* countSigns(text: string): Morceaux<Map<string, number>> {
  const count = new Map<string, number>();
  for (const piece of pieces(text)) {
    for (const c of piece.normalize("NFKC")) if (!/[\s\p{C}]/u.test(c)) count.set(c, (count.get(c) ?? 0) + 1);
    yield;
  }
  return count;
}

/** Signes remplacés par d'autres : combien, et lesquels (quelques exemples, une fois chacun). */
export type SignsChanged = { count: number; signs: string[] };
const MOST_EXAMPLES = 50;

/**
 * Signes de `before` remplacés par d'autres dans `after` (« l’étude » devenu « l9étude ») : l'ordre de lecture ne compte
 * pas. Rien n'est remplacé quand des signes manquent sans qu'aucun autre n'apparaisse.
 */
function* signsChangedParts(before: string, after: string): Morceaux<SignsChanged> {
  const [a, b] = [yield* countSigns(before), yield* countSigns(after)];
  const changed: SignsChanged = { count: 0, signs: [] };
  if (![...b].some(([c, n]) => n > (a.get(c) ?? 0))) return changed;
  for (const [c, n] of a) {
    const lost = n - (b.get(c) ?? 0);
    if (lost <= 0) continue;
    changed.count += lost;
    if (changed.signs.length < MOST_EXAMPLES) changed.signs.push(c);
  }
  return changed;
}
export const signsChanged = (before: string, after: string) => parMorceaux(signsChangedParts(before, after));

/**
 * Lettres, chiffres et parenthèses de `before` absents de `after`, comptés un par un, même dans un autre ordre. Zéro : rien
 * n'est perdu, seul le découpage en mots peut différer (lettres posées une à une, signe dessiné entre deux chiffres).
 */
function* signsMissingParts(before: string, after: string): Morceaux<number> {
  const [a, b] = [yield* countSigns(before), yield* countSigns(after)];
  let missing = 0;
  for (const [c, n] of a) if (/[\p{L}\p{N}()[\]{}]/u.test(c)) missing += Math.max(0, n - (b.get(c) ?? 0));
  return missing;
}
export const signsMissing = (before: string, after: string) => parMorceaux(signsMissingParts(before, after));
