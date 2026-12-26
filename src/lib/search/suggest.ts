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
