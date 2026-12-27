import { sansAccent } from "@/lib/format/sans-accent";

/** Lettres à changer, ajouter, retirer ou inverser pour passer d'un mot à l'autre ; s'arrête dès que `max` est dépassé. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cur[j] = Math.min(cur[j]!, before[j - 2]! + 1);
    }
    if (Math.min(...cur) > max) return max + 1;
    before = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Mot connu le plus proche de celui qui est tapé : une faute jusqu'à six lettres, deux au-delà. Null si le mot est trop court,
 * déjà connu (seul ou au début d'un mot connu) ou trop éloigné. `strict` : une seule faute, et la même première lettre.
 */
export function closestWord(typed: string, words: readonly string[], strict = false): string | null {
  const t = sansAccent(typed);
  if (t.length < 4) return null;
  const max = strict || t.length <= 6 ? 1 : 2;
  let best: { word: string; d: number } | null = null;
  for (const word of words) {
    const w = sansAccent(word);
    if (w.includes(t)) return null;
    if (strict && w[0] !== t[0]) continue;
    const d = editDistance(t, w, max);
    if (d <= max && (!best || d < best.d)) best = { word, d };
  }
  return best?.word ?? null;
}

const cle = (v: string) => sansAccent(v).replace(/[^\p{L}\p{Nd}]/gu, "");

/**
 * Nom connu écrit autrement, collé ou séparé (C08-244) : « dangelo » pour « D'Angelo », « cocacola », « 7up », « st honoré » pour
 * « Saint-Honoré ». Rend le morceau du nom tel qu'il est écrit ; null si aucun nom n'a exactement ces lettres à la suite.
 */
export function gluedName(typed: string, names: readonly string[]): string | null {
  const t = cle(typed.replace(/(^|\s)st(e?)(?=[\s.-])\.?/giu, "$1saint$2"));
  if (t.length < 3 || !/\p{L}/u.test(t)) return null;
  for (const name of names) {
    if (!cle(name).includes(t)) continue;
    const words = [...name.matchAll(/[\p{L}\p{M}\p{Nd}]+/gu)];
    for (let i = 0; i < words.length; i++) {
      let run = "";
      for (let j = i; j < words.length && run.length < t.length; j++) {
        run += cle(words[j]![0]);
        if (run === t) return name.slice(words[i]!.index, words[j]!.index + words[j]![0].length);
      }
    }
  }
  return null;
}
