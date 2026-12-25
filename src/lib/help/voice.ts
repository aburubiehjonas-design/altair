/**
 * Façon de parler (tour 42) : chaque guide a ses phrases de tous les jours ; on compte les bouts de mots qu'elles
 * emploient, puis on regarde pour quel guide la question est la plus probable (Bayes naïf). « Il a pas badgé » et « j'ai
 * oublié de badger » se ressemblent même mal conjugués ou mal tapés. Rien à entraîner : tout est compté au premier appel.
 */
import { searchKey } from "@/lib/search/pages";

/** Bouts de 3 à 5 lettres, début et fin de mot compris : « badger » donne « _ba », « bad », « adge »… */
function pieces(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const word of searchKey(text).split(" ")) {
    if (!word) continue;
    const w = `_${word}_`;
    for (let n = 3; n <= 5; n++) {
      for (let i = 0; i + n <= w.length; i++) {
        const p = w.slice(i, i + n);
        out.set(p, (out.get(p) ?? 0) + 1);
      }
      if (w.length <= n) break;
    }
  }
  return out;
}

export type Voice = { classes: number; ids: Map<string, number>; rarity: Float64Array; odds: Float32Array };

/** Un bout de mot jamais entendu pour un guide n'est pas impossible, seulement peu probable. */
const SMOOTH = 0.02;

const weigh = (v: Pick<Voice, "ids" | "rarity">, text: string): [number, number][] => {
  const l: [number, number][] = [];
  for (const [p, n] of pieces(text)) {
    const id = v.ids.get(p);
    if (id !== undefined) l.push([id, (1 + Math.log(n)) * v.rarity[id]!]);
  }
  const size = Math.hypot(...l.map((x) => x[1])) || 1;
  return l.map(([id, x]) => [id, x / size]);
};

/** Une liste de phrases par guide. */
export function listen(groups: readonly (readonly string[])[]): Voice {
  const ids = new Map<string, number>();
  const seen: number[] = [];
  let total = 0;
  for (const text of groups.flat()) {
    total++;
    for (const p of pieces(text).keys()) {
      const id = ids.get(p) ?? ids.size;
      ids.set(p, id);
      seen[id] = (seen[id] ?? 0) + 1;
    }
  }
  const rarity = Float64Array.from(seen, (n) => Math.log((1 + total) / (1 + n)) + 1);
  const odds = new Float32Array(groups.length * ids.size);
  groups.forEach((texts, c) => {
    const row = new Float64Array(ids.size).fill(SMOOTH);
    for (const t of texts) for (const [id, x] of weigh({ ids, rarity }, t)) row[id]! += x;
    const sum = row.reduce((n, x) => n + x, 0);
    for (let i = 0; i < row.length; i++) odds[c * ids.size + i] = Math.log(row[i]! / sum);
  });
  return { classes: groups.length, ids, rarity, odds };
}

/** Pour chaque guide : à quel point la question lui ressemble (plus grand = mieux). `null` si rien n'est reconnu. */
export function voiceOf(v: Voice, question: string): Float64Array | null {
  const asked = weigh(v, question);
  if (!asked.length) return null;
  const width = v.ids.size;
  const out = new Float64Array(v.classes);
  for (const [id, x] of asked) for (let c = 0; c < v.classes; c++) out[c]! += x * v.odds[c * width + id]!;
  return out;
}
