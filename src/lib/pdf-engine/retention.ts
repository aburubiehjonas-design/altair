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

/** Les mots de `normalizedWords`, donnés à `take` par petits paquets. */
function* eachWord(text: string, take: (word: string) => void): Morceaux<void> {
  for (const piece of pieces(text)) {
    for (const w of normalizedWords(piece)) take(w);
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
 * `cuts`, un mot coupé en fin de ligne (« cli- » puis « mate ») et rendu en deux morceaux aussi ; jamais un nombre.
 */
function* wordRetentionParts(before: string, after: string, cuts: boolean): Morceaux<number> {
  const bag = new Map<string, number>();
  yield* eachWord(after, (w) => bag.set(w, (bag.get(w) ?? 0) + 1));
  let kept = 0;
  let total = 0;
  const lost: string[] = [];
  yield* eachWord(before, (w) => {
    total++;
    const n = bag.get(w) ?? 0;
    if (n > 0) {
      kept++;
      bag.set(w, n - 1);
    } else if (lost.length <= MOST_LOST) lost.push(w);
  });
  if (!total) return 1;
  if (lost.length && lost.length <= MOST_LOST) {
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
      if (w.length > 60 || !/^[\p{L}-]+$/u.test(w)) continue;
      const [a, b] =
        Array.from({ length: Math.max(0, w.length - 1) }, (_, i) => [w.slice(0, i + 1), w.slice(i + 1)]).find(
          ([x, y]) => loose.get(x!) && loose.get(y!),
        ) ?? [];
      if (!a || !b) continue;
      kept++;
      for (const x of [a, b]) loose.set(x, Math.max(0, loose.get(x)! - 1));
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
